/**
 * A role on a base given table by table (ADR 0131): the same role on each
 * table, trashed ones included, and none on the base, so that a rule may
 * narrow one table alone. A base keeps an owner, and a group's role is not
 * a person's own to split.
 */
import { randomBytes } from "node:crypto";
import { effectiveTableRole } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBindings } from "../auth/access.js";
import {
  addLocalGroupMember,
  createLocalGroup,
  setGroupRole,
} from "../scim/groups.js";
import { createTestDatabase } from "../test-database.js";
import { withAudit } from "./audit-context.js";
import {
  isMember,
  listMembers,
  setMemberRole,
  splitBaseRole,
} from "./members.js";
import { insertBase, insertTable } from "./schema-ops.js";
import { setTableRole } from "./sharing.js";

const suffix = randomBytes(4).toString("hex");

describe("a role on a base given table by table", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let owner = "";
  let editor = "";
  let member = "";
  let baseId = "";
  const tables: string[] = [];

  async function person(name: string): Promise<string> {
    const { id } = await db
      .insertInto("users")
      .values({
        email: `${name}-${suffix}@example.org`,
        displayName: name,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return id;
  }

  beforeAll(async () => {
    const created = await createTestDatabase("split_base_role");
    db = created.db;
    close = created.close;
    owner = await person("owner");
    editor = await person("editor");
    member = await person("member");
    baseId = (await insertBase(db, owner, { name: `Split ${suffix}` })).id;
    for (const name of ["Visits", "Notes", "Archive"]) {
      tables.push(
        (await insertTable(db, owner, { baseId, name, columns: [] })).id,
      );
    }
    await withAudit(db, { userId: owner }, (tx) =>
      tx
        .updateTable("dataTables")
        .set({ deletedAt: new Date(), deletedBy: owner })
        .where("id", "=", tables[2] ?? "")
        .execute(),
    );
    await setMemberRole(db, owner, { baseId, userId: editor, role: "editor" });
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("gives the same role on each table, keeps a wider one, and none on the base", async () => {
    const [visits, notes, archive] = tables as [string, string, string];
    await setTableRole(
      db,
      owner,
      { id: notes, baseId },
      { userId: editor },
      "owner",
    );
    await splitBaseRole(db, owner, { baseId, userId: editor });
    const bindings = await loadBindings(db, editor);
    expect(bindings.filter((binding) => binding.scope === "base")).toHaveLength(
      0,
    );
    expect(effectiveTableRole(bindings, visits, baseId)).toBe("editor");
    expect(effectiveTableRole(bindings, notes, baseId)).toBe("owner");
    expect(effectiveTableRole(bindings, archive, baseId)).toBe("editor");
    // Still a member of the base, by their tables.
    const listed = (await listMembers(db, baseId)).find(
      (row) => row.userId === editor,
    );
    expect(listed).toMatchObject({ role: null, tablesOnly: true });
    // And given a role on the base again, at once.
    expect(await isMember(db, baseId, `editor-${suffix}@example.org`)).toBe(
      true,
    );
  });

  it("refuses to leave a base without an owner", async () => {
    await expect(
      splitBaseRole(db, owner, { baseId, userId: owner }),
    ).rejects.toThrow("Invalid owner");
  });

  it("refuses a role a group gives", async () => {
    const group = await createLocalGroup(db, owner, {
      displayName: `Team ${suffix}`,
      description: null,
    });
    await addLocalGroupMember(db, owner, { groupId: group.id, userId: member });
    await setGroupRole(db, owner, {
      baseId,
      groupId: group.id,
      role: "viewer",
    });
    await expect(
      splitBaseRole(db, owner, { baseId, userId: member }),
    ).rejects.toThrow("No role of their own on the base");
  });

  // A role past its end gives nothing, and stays until the hourly purge
  // (ADR 0146): to whoever gives or splits a role, it is not there.
  describe("and an end", () => {
    const soon = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    const past = new Date(Date.now() - 60_000);
    const day = (value: Date | null | undefined) =>
      value ? value.toISOString() : null;

    /** Someone whose role, on the base or on one table, has this end. */
    async function until(
      name: string,
      scope: "base" | "table",
      endsAt: Date,
    ): Promise<string> {
      const userId = await person(name);
      if (scope === "base") {
        await setMemberRole(db, owner, { baseId, userId, role: "editor" });
      } else {
        await setTableRole(
          db,
          owner,
          { id: tables[0] ?? "", baseId },
          { userId },
          "viewer",
        );
      }
      await end({ userId }, endsAt);
      return userId;
    }
    const end = (
      subject: { userId: string } | { groupId: string },
      endsAt: Date,
    ) =>
      withAudit(db, { userId: owner }, (tx) =>
        tx
          .updateTable("attributions")
          .set({ endsAt })
          .where(
            "userId" in subject ? "userId" : "groupId",
            "=",
            "userId" in subject ? subject.userId : subject.groupId,
          )
          .execute(),
      );
    const held = async (userId: string) =>
      (
        await db
          .selectFrom("attributions")
          .select(["scope", "role", "endsAt"])
          .where("userId", "=", userId)
          .orderBy("scopeId")
          .execute()
      ).map((row) => [row.scope, row.role, day(row.endsAt)]);

    it("is kept on each table", async () => {
      const userId = await until("locum", "base", soon);
      await splitBaseRole(db, owner, { baseId, userId });
      expect(await held(userId)).toEqual(
        tables.map(() => ["table", "editor", day(soon)]),
      );
    });

    it("that has passed leaves nothing to give table by table", async () => {
      const userId = await until("gone", "base", past);
      await expect(
        splitBaseRole(db, owner, { baseId, userId }),
      ).rejects.toThrow("No role of their own on the base");
      expect(await loadBindings(db, userId)).toEqual([]);
    });

    it("that has passed on one table does not keep the role from it", async () => {
      const userId = await until("back", "table", past);
      await withAudit(db, { userId: owner }, (tx) =>
        tx
          .insertInto("attributions")
          .values({ userId, role: "editor", scope: "base", scopeId: baseId })
          .execute(),
      );
      await splitBaseRole(db, owner, { baseId, userId });
      expect(await held(userId)).toEqual(
        tables.map(() => ["table", "editor", null]),
      );
    });

    it("that has passed is not the end of a role given again", async () => {
      const onBase = await until("base-again", "base", past);
      const again = await setMemberRole(db, owner, {
        baseId,
        userId: onBase,
        role: "viewer",
      });
      // Nothing was held before: the owners are told.
      expect(again.previous).toBeNull();
      expect(await held(onBase)).toEqual([["base", "viewer", null]]);

      const onTable = await until("table-again", "table", past);
      const table = { id: tables[0] ?? "", baseId };
      await setTableRole(db, owner, table, { userId: onTable }, "editor");
      expect(await held(onTable)).toEqual([["table", "editor", null]]);

      const group = await createLocalGroup(db, owner, {
        displayName: `Again ${suffix}`,
        description: null,
      });
      const role = { baseId, groupId: group.id, role: "viewer" } as const;
      await setGroupRole(db, owner, role);
      await end({ groupId: group.id }, past);
      expect(
        await setGroupRole(db, owner, { ...role, role: "editor" }),
      ).toEqual({ previous: null });
      const [given] = await db
        .selectFrom("attributions")
        .select(["role", "endsAt"])
        .where("groupId", "=", group.id)
        .execute();
      expect(given).toEqual({ role: "editor", endsAt: null });
    });

    it("still to come stays when the role is changed", async () => {
      const onBase = await until("base-until", "base", soon);
      await setMemberRole(db, owner, {
        baseId,
        userId: onBase,
        role: "viewer",
      });
      expect(await held(onBase)).toEqual([["base", "viewer", day(soon)]]);

      const onTable = await until("table-until", "table", soon);
      const table = { id: tables[0] ?? "", baseId };
      await setTableRole(db, owner, table, { userId: onTable }, "editor");
      expect(await held(onTable)).toEqual([["table", "editor", day(soon)]]);
    });
  });
});
