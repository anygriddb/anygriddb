/**
 * What a table's own circuit closes, for what the row trigger does not
 * see (ADR 0124): a many-to-many link, which has no row of its own, from
 * either side; the links a deletion takes away; and a field's conversion,
 * which writes past it. Compliance's two sealed states are not the only
 * ones.
 */
import { randomBytes } from "node:crypto";
import type { CircuitDefinition } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import { loadEngine } from "./engine.js";
import { addRelation, setLinks } from "./relations.js";
import { deleteRows, insertRows, transitionRow } from "./rows.js";
import { insertBase, insertTable, updateColumn } from "./schema-ops.js";
import { saveTableCircuit } from "./status-circuits.js";

const suffix = randomBytes(6).toString("hex");

type State = CircuitDefinition["states"][number];
const state = (key: string, more: Partial<State> = {}): State => ({
  key,
  label: key,
  initial: false,
  writable: true,
  writableFields: null,
  delete: true,
  seal: false,
  ...more,
});
const CIRCUIT: CircuitDefinition = {
  name: "Letters",
  states: [
    state("draft", { initial: true }),
    // Its text may still be corrected, and nothing else.
    state("proofread", { writableFields: ["title"] }),
    state("approved", { writable: false, delete: false, seal: true }),
  ],
  steps: ["proofread", "approved"].map((to) => ({
    key: to,
    label: to,
    from: "draft",
    to,
    reason: false,
    fields: [],
    signature: "none" as const,
    fourEyes: false,
    roles: ["owner" as const],
    madeRoles: [],
  })),
};

describe("what a table's own circuit closes", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let owner = "";
  let baseId = "";
  let letters = "";
  let tags = "";
  const letter: Record<string, string> = {};
  const tag: Record<string, string> = {};

  const physicalOf = async (tableId: string) =>
    (
      await db
        .selectFrom("dataTables")
        .select("physicalName")
        .where("id", "=", tableId)
        .executeTakeFirstOrThrow()
    ).physicalName;
  const context = async (tableId: string) => ({
    userId: owner,
    tableId,
    physicalName: await physicalOf(tableId),
    baseId,
    reason: null,
    source: "test",
  });
  const add = async (tableId: string, titles: string[]) => {
    const { engine } = await loadEngine(db, tableId, () => true);
    const ids = await insertRows(
      db,
      engine,
      await context(tableId),
      titles.map((title) => ({ title })),
    );
    return Object.fromEntries(titles.map((title, i) => [title, ids[i] ?? ""]));
  };
  const link = async (
    tableId: string,
    name: string,
    rowId: string,
    targetIds: string[],
  ) => {
    const { engine } = await loadEngine(db, tableId, () => true);
    const column = engine.table.columns.find((item) => item.name === name);
    if (!column) throw new Error(`no link ${name}`);
    return setLinks(db, engine, {
      userId: owner,
      tableId,
      physicalName: await physicalOf(tableId),
      column,
      rowId,
      targetIds,
      reason: null,
    });
  };
  /** The links kept, letter by letter. */
  const linked = async () => {
    const { engine } = await loadEngine(db, letters, () => true);
    const junction = engine.table.columns.find((item) => item.name === "tags")
      ?.relation?.junction;
    const { rows } = await sql<{ letter: string; tag: string }>`
      select l.title as letter, t.title as tag
        from ${sql.table(junction ?? "")} j
        join ${sql.table(await physicalOf(letters))} l on l.id = j.left_id
        join ${sql.table(await physicalOf(tags))} t on t.id = j.right_id
       order by 1, 2
    `.execute(db);
    return rows.map((row) => `${row.letter}-${row.tag}`);
  };
  const KEPT = ["approved-kept", "draft-kept", "proofread-kept"];

  beforeAll(async () => {
    const created = await createTestDatabase("circuit_links");
    db = created.db;
    close = created.close;
    owner = (
      await db
        .insertInto("users")
        .values({ email: `owner-${suffix}@example.com`, displayName: "Owner" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    baseId = (await insertBase(db, owner, { name: "Letters" })).id;
    const table = async (name: string) =>
      (
        await insertTable(db, owner, {
          baseId,
          name,
          columns: [
            { name: "title", label: "Title", fieldType: "text" },
            { name: "amount", label: "Amount", fieldType: "text" },
          ],
        })
      ).id;
    letters = await table("Letters");
    tags = await table("Tags");
    await addRelation(db, owner, {
      tableId: letters,
      name: "tags",
      label: "Tags",
      kind: "many_to_many",
      targetTableId: tags,
      twoWay: true,
      inverseLabel: "Letters",
      inverseName: "letters",
    });
    await saveTableCircuit(db, {
      userId: owner,
      tableId: letters,
      circuit: CIRCUIT,
      physicalName: await physicalOf(letters),
      storage: "native",
      keyed: true,
    });
    Object.assign(
      letter,
      await add(letters, ["draft", "proofread", "approved"]),
    );
    Object.assign(tag, await add(tags, ["kept", "other"]));
    for (const key of ["draft", "proofread", "approved"]) {
      await link(letters, "tags", letter[key] ?? "", [tag.kept ?? ""]);
    }
    for (const transitionKey of ["proofread", "approved"]) {
      await transitionRow(db, {
        userId: owner,
        role: "owner",
        table: { id: letters, physicalName: await physicalOf(letters) },
        rowId: letter[transitionKey] ?? "",
        transitionKey,
      });
    }
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it.each(["approved", "proofread"])(
    "keeps the links of a row that is %s, from its own side",
    async (key) => {
      for (const targets of [[], [tag.kept ?? "", tag.other ?? ""]]) {
        await expect(
          link(letters, "tags", letter[key] ?? "", targets),
        ).rejects.toMatchObject({ code: "row_locked" });
      }
      expect(await linked()).toEqual(KEPT);
    },
  );

  it("keeps them from the other side, which shows them", async () => {
    // Taken from the tag that has them, or given to the one that has not.
    await expect(
      link(tags, "letters", tag.kept ?? "", [letter.draft ?? ""]),
    ).rejects.toMatchObject({ code: "row_locked" });
    for (const key of ["approved", "proofread"]) {
      await expect(
        link(tags, "letters", tag.other ?? "", [letter[key] ?? ""]),
      ).rejects.toMatchObject({ code: "row_locked" });
    }
    expect(await linked()).toEqual(KEPT);
  });

  it("refuses to delete a row a closed one is linked to", async () => {
    await expect(
      deleteRows(db, await context(tags), [tag.kept ?? ""]),
    ).rejects.toMatchObject({ code: "row_locked" });
    expect(await linked()).toEqual(KEPT);
  });

  it("refuses to convert a field of a table with a sealed row", async () => {
    const table = await db
      .selectFrom("dataTables")
      .selectAll()
      .where("id", "=", letters)
      .executeTakeFirstOrThrow();
    await expect(
      updateColumn(db, owner, table, {
        name: "amount",
        fieldType: "number",
      }),
    ).rejects.toMatchObject({ code: "row_locked" });
  });

  it("changes the links of a row its circuit leaves open", async () => {
    await link(letters, "tags", letter.draft ?? "", [tag.other ?? ""]);
    expect(await linked()).toEqual([
      "approved-kept",
      "draft-other",
      "proofread-kept",
    ]);
  });
});
