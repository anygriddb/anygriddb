/**
 * What a view, a link, a feed, a link field or a webhook lets out never
 * grows because something its filter depends on changed or went: a field
 * converted, an option renamed, a field in the trash or deleted for good, a
 * setting stored that no longer reads. It shows no row, and says why to
 * whoever may change it.
 */
import { tmpdir } from "node:os";
import type { Database } from "@anygriddb/db";
import { TRPCError } from "@trpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requestActor } from "../auth/access.js";
import { createApiToken } from "../auth/tokens.js";
import { withAudit } from "../data/audit-context.js";
import { calendarFeedDocument } from "../data/calendar-feeds.js";
import { DiskStore } from "../files/index.js";
import { jobRunners } from "../job-runners.js";
import { type JobRow, runJob } from "../jobs.js";
import { registry } from "../observability.js";
import { listRecords } from "../public-api/operations.js";
import { recordingBus } from "../realtime/recording-bus.test-helpers.js";
import { handleWebhookEvent } from "../webhooks.js";
import { adminBench } from "./admin-bench.test-helpers.js";
import { describeTRPCError } from "./map-error.js";
import {
  enrollTotp,
  errorCode,
  joinBase,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const PASSWORD = "correct horse battery staple";
const DAY = 86_400_000;

type Value = string | boolean;
type Condition = { column: string; op: "is" | "is_not"; value: Value };

const where = (...conditions: Condition[]) => ({
  conjunction: "and" as const,
  conditions,
});

describe("a stored filter whose field changed or went", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let owner: TestBrowser;
  let keeper: TestBrowser;
  let visitor: TestBrowser;
  let baseId = "";
  let ownerId = "";
  let keeperId = "";
  const { browser, account, start } = adminBench("stored_filters", PASSWORD);
  let serial = 0;

  beforeAll(async () => {
    const bench = await start();
    ({ db, close } = bench);
    owner = browser();
    ownerId = await signUpProved(owner, db, account("owner"));
    await enrollTotp(owner);
    baseId = (await owner.call().catalog.createBase({ name: "Cases" })).id;
    // A made role that may change fields, and neither views nor links.
    const role = await bench.admin.call().admin.roles.create({
      name: "Field keeper",
      permissions: ["rows.read", "schema.manage"],
    });
    keeper = browser();
    keeperId = await signUpProved(keeper, db, account("keeper"));
    await enrollTotp(keeper);
    await joinBase(db, { baseId, userId: keeperId, role: "viewer" });
    await owner.call().catalog.grant({
      baseId,
      email: account("keeper").email,
      role: role.id,
    });
    visitor = browser();
  }, 180_000);

  afterAll(async () => {
    await close?.();
  });

  /** A table, its rows, and a view of it filtered on `secret`, shared. */
  async function shared(input: {
    secret: {
      fieldType: "text" | "number" | "boolean" | "single_select";
      config?: Record<string, unknown>;
    };
    values: Value[];
    filter: Condition;
    hiddenFields?: string[];
  }) {
    serial += 1;
    const { id } = await owner.call().catalog.createTable({
      baseId,
      name: `Cases ${String(serial)}`,
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        {
          name: "secret",
          label: "Secret",
          fieldType: input.secret.fieldType,
          ...(input.secret.config ? { config: input.secret.config } : {}),
        },
      ],
    });
    for (const [index, secret] of input.values.entries()) {
      await owner.call().rows.insert({
        tableId: id,
        values: { title: `Case ${String(index + 1)}`, secret },
      });
    }
    const view = await owner
      .call()
      .catalog.createView({ tableId: id, name: "Public", viewType: "grid" });
    await owner.call().catalog.updateView({
      viewId: view.id,
      config: {
        filter: where(input.filter),
        ...(input.hiddenFields ? { hiddenFields: input.hiddenFields } : {}),
      },
    });
    const { token } = await owner
      .call()
      .catalog.createShare({ viewId: view.id });
    return { id, viewId: view.id, token };
  }

  const shown = async (token: string) =>
    (await visitor.call().share.rows({ token, limit: 100 })).rows.length;
  const refusal = (token: string) =>
    errorCode(visitor.call().share.rows({ token, limit: 100 }));
  const page = (tableId: string, viewId: string) =>
    owner.call().rows.read({ tableId, viewId, limit: 100 });
  const unreadable = async (tableId: string, viewId: string) =>
    (await owner.call().catalog.views({ tableId })).views.find(
      (view) => view.id === viewId,
    )?.config.unreadable;

  /** The nightly purge, run now for fields in the trash for 90 days. */
  async function purgeTrash(tableId: string, name: string) {
    await withAudit(db, { userId: keeperId, source: "web" }, (tx) =>
      tx
        .updateTable("dataColumns")
        .set({ deletedAt: new Date(Date.now() - 90 * DAY) })
        .where("tableId", "=", tableId)
        .where("name", "=", name)
        .execute(),
    );
    const job: JobRow = await db
      .insertInto("jobs")
      .values({
        kind: "trash_purge",
        userId: null,
        input: JSON.stringify({ due: true }),
        status: "running",
        attempts: 1,
        startedAt: new Date(),
        leaseUntil: new Date(Date.now() + 60_000),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const { bus } = recordingBus();
    const files = new DiskStore(tmpdir());
    const log = () => undefined;
    const done = await runJob(
      { db, bus, files, log },
      job,
      jobRunners({ db, bus, files, log }).trash_purge,
      new AbortController().signal,
    );
    expect(done?.status).toBe("done");
  }

  describe("by a role that may change fields, not views", () => {
    it("may not change the view itself", async () => {
      const { id, viewId } = await shared({
        secret: { fieldType: "boolean" },
        values: [false],
        filter: { column: "secret", op: "is", value: false },
      });
      expect(
        await errorCode(
          keeper.call().catalog.updateView({ viewId, config: {} }),
        ),
      ).toBe("access_denied");
      expect(
        await errorCode(keeper.call().catalog.createShare({ viewId })),
      ).toBe("access_denied");
      expect(id).not.toBe("");
    });

    it("converting the field a link filters on shows no more rows", async () => {
      const { id, viewId, token } = await shared({
        secret: { fieldType: "text" },
        values: ["no", "no", "yes"],
        filter: { column: "secret", op: "is", value: "no" },
      });
      expect(await shown(token)).toBe(2);
      // Asked first, the conversion names the view it stops.
      const preview = await keeper.call().catalog.previewConversion({
        tableId: id,
        name: "secret",
        fieldType: "boolean",
      });
      expect(preview.views.map((view) => view.name)).toEqual(["Public"]);
      await keeper.call().catalog.updateColumn({
        tableId: id,
        name: "secret",
        fieldType: "boolean",
      });
      expect(await refusal(token)).toBe("invalid_filter");
      const read = await page(id, viewId);
      expect(read.rows).toEqual([]);
      expect(read.viewFilterBroken).toBe("changed");
    });

    it("renaming an option a link keeps out shows no more rows", async () => {
      const options = (...names: string[]) =>
        names.map((name) => ({ name, color: "gray" }));
      const { id, viewId, token } = await shared({
        secret: {
          fieldType: "single_select",
          config: { options: options("Open", "Restricted") },
        },
        values: ["Open", "Open", "Restricted"],
        filter: { column: "secret", op: "is_not", value: "Restricted" },
      });
      expect(await shown(token)).toBe(2);
      await keeper.call().catalog.updateColumn({
        tableId: id,
        name: "secret",
        config: { options: options("Open", "Internal") },
        optionRenames: [{ from: "Restricted", to: "Internal" }],
      });
      expect(await refusal(token)).toBe("invalid_filter");
      expect((await page(id, viewId)).viewFilterBroken).toBe("changed");
    });

    it("relabelling a field changes nothing a link shows or hides", async () => {
      const { id, token } = await shared({
        secret: { fieldType: "text" },
        values: ["CODE-A", "CODE-A", "CODE-B"],
        filter: { column: "secret", op: "is", value: "CODE-A" },
        hiddenFields: ["secret"],
      });
      expect(await shown(token)).toBe(2);
      await keeper.call().catalog.updateColumn({
        tableId: id,
        name: "secret",
        label: "Title 2",
      });
      const rows = await visitor.call().share.rows({ token, limit: 100 });
      expect(rows.rows).toHaveLength(2);
      expect(JSON.stringify(rows)).not.toContain("CODE-");
    });

    it("a field in the trash, then deleted for good, shows no more rows, even under its name again", async () => {
      const { id, viewId, token } = await shared({
        secret: { fieldType: "boolean" },
        values: [false, false, true],
        filter: { column: "secret", op: "is", value: false },
      });
      expect(await shown(token)).toBe(2);
      await keeper.call().catalog.deleteColumn({ tableId: id, name: "secret" });
      expect(await refusal(token)).toBe("invalid_filter");
      expect((await page(id, viewId)).viewFilterBroken).toBe("gone");
      expect(await unreadable(id, viewId)).toEqual(["filter"]);

      await purgeTrash(id, "secret");
      expect(await refusal(token)).toBe("invalid_filter");
      expect((await page(id, viewId)).viewFilterBroken).toBe("gone");
      // A field made later under the same name takes up no condition.
      await keeper.call().catalog.addColumn({
        tableId: id,
        name: "secret",
        label: "Secret",
        fieldType: "boolean",
      });
      expect(await refusal(token)).toBe("invalid_filter");
      // An editor of the view saves its filter without the condition.
      await owner
        .call()
        .catalog.updateView({ viewId, patch: { filter: null } });
      expect(await shown(token)).toBe(3);
      expect(await unreadable(id, viewId)).toBeUndefined();
    });

    it("a field a rollup reads, converted, lets no more rows through the rollup", async () => {
      const target = await shared({
        secret: { fieldType: "number" },
        values: ["2", "3"],
        filter: { column: "secret", op: "is", value: "2" },
      });
      const targetRows = (
        await owner.call().rows.read({ tableId: target.id, limit: 10 })
      ).rows.map((row) => row.id);
      const { id } = await owner.call().catalog.createTable({
        baseId,
        name: `Holders ${String(serial)}`,
        columns: [{ name: "title", label: "Title", fieldType: "text" }],
      });
      await owner.call().catalog.addRelation({
        tableId: id,
        name: "link",
        kind: "many_to_many",
        targetTableId: target.id,
      });
      for (const linked of [targetRows[0], targetRows[1], targetRows[0]]) {
        const row = await owner
          .call()
          .rows.insert({ tableId: id, values: { title: "Holder" } });
        await owner.call().rows.setLinks({
          tableId: id,
          rowId: row.id,
          column: "link",
          targetIds: [linked ?? ""],
        });
      }
      await owner.call().catalog.addRollup({
        tableId: id,
        name: "total",
        label: "Total",
        relation: "link",
        target: "secret",
        fn: "sum",
      });
      const view = await owner
        .call()
        .catalog.createView({ tableId: id, name: "Small", viewType: "grid" });
      await owner.call().catalog.updateView({
        viewId: view.id,
        config: {
          filter: where({ column: "total", op: "is_not", value: "3" }),
        },
      });
      const { token } = await owner
        .call()
        .catalog.createShare({ viewId: view.id });
      expect(await shown(token)).toBe(2);
      // Asked first, the conversion names the rollup it stops.
      const preview = await keeper.call().catalog.previewConversion({
        tableId: target.id,
        name: "secret",
        fieldType: "text",
      });
      expect(preview.fields.map((field) => field.label)).toEqual(["Total"]);
      await keeper.call().catalog.updateColumn({
        tableId: target.id,
        name: "secret",
        fieldType: "text",
      });
      // The rollup reads as empty: its condition is not read against that.
      expect(await refusal(token)).toBe("invalid_filter");
      expect((await page(id, view.id)).viewFilterBroken).toBe("changed");
    });
  });

  it("a member's calendar feed shows no more events once the base's owner converts its field", async () => {
    const member = browser();
    const memberId = await signUpProved(member, db, account("member"));
    await enrollTotp(member);
    await joinBase(db, { baseId, userId: memberId, role: "editor" });
    const { id } = await owner.call().catalog.createTable({
      baseId,
      name: "Agenda",
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "day", label: "Day", fieldType: "date" },
        { name: "secret", label: "Secret", fieldType: "text" },
      ],
    });
    const today = new Date().toISOString().slice(0, 10);
    for (const [title, secret] of [
      ["Visit", "no"],
      ["Review", "no"],
      ["Board", "yes"],
    ] as const) {
      await owner
        .call()
        .rows.insert({ tableId: id, values: { title, day: today, secret } });
    }
    const view = await member.call().catalog.createView({
      tableId: id,
      name: "Mine",
      viewType: "calendar",
      personal: true,
    });
    await member.call().catalog.updateView({
      viewId: view.id,
      config: {
        startColumn: "day",
        filter: where({ column: "secret", op: "is", value: "no" }),
      },
    });
    // The owner may not change a member's own view.
    expect(
      await errorCode(
        owner.call().catalog.updateView({ viewId: view.id, config: {} }),
      ),
    ).toBe("access_denied");
    const { url } = await member
      .call()
      .catalog.renewCalendarFeed({ viewId: view.id });
    const token = /\/ical\/([^/]+)\.ics$/.exec(url)?.[1] ?? "";
    const events = async () => {
      const document = await calendarFeedDocument(
        db,
        token,
        "https://grid.example.org",
      );
      return document === null
        ? null
        : document.split("BEGIN:VEVENT").length - 1;
    };
    expect(await events()).toBe(2);
    await owner.call().catalog.updateColumn({
      tableId: id,
      name: "secret",
      fieldType: "boolean",
    });
    // Answered as a feed it may no longer read: no event leaves.
    expect(await events()).toBeNull();
    expect(
      (
        await member
          .call()
          .rows.read({ tableId: id, viewId: view.id, limit: 100 })
      ).viewFilterBroken,
    ).toBe("changed");
  });

  it("a webhook whose filter no longer reads sends nothing, says so, and holds back no other", async () => {
    const { id } = await owner.call().catalog.createTable({
      baseId,
      name: "Hooked",
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "secret", label: "Secret", fieldType: "text" },
        { name: "note", label: "Note", fieldType: "text" },
      ],
    });
    const row = await owner.call().rows.insert({
      tableId: id,
      values: { title: "Case", secret: "yes", note: "kept" },
    });
    const hook = async (name: string, filter?: Condition) =>
      (
        await owner.call().catalog.createWebhook({
          tableId: id,
          name,
          kind: "smtp",
          target: `${name}@example.org`,
          events: ["update"],
          includeValues: true,
          ...(filter ? { filter: where(filter) } : {}),
        })
      ).id;
    const converted = await hook("converted", {
      column: "secret",
      op: "is",
      value: "no",
    });
    const trashed = await hook("trashed", {
      column: "note",
      op: "is",
      value: "kept",
    });
    const plain = await hook("plain");
    await keeper.call().catalog.updateColumn({
      tableId: id,
      name: "secret",
      fieldType: "boolean",
    });
    await keeper.call().catalog.deleteColumn({ tableId: id, name: "note" });

    const refused = async () =>
      (
        await registry
          .getSingleMetric("anygriddb_webhook_filters_refused_total")
          ?.get()
      )?.values[0]?.value ?? 0;
    const before = await refused();
    await handleWebhookEvent(
      { db, key: new Map() as never, smtp: {}, log: () => undefined },
      { tableId: id, rowId: row.id, event: "update" } as never,
    );
    const sent = await db
      .selectFrom("deliveries")
      .select("webhookId")
      .where("webhookId", "in", [converted, trashed, plain])
      .execute();
    expect(sent.map((delivery) => delivery.webhookId)).toEqual([plain]);
    expect(await refused()).toBe(before + 2);
    const listed = (await owner.call().catalog.webhooks({ tableId: id }))
      .webhooks;
    expect(
      Object.fromEntries(listed.map((item) => [item.name, item.filterBroken])),
    ).toEqual({ converted: true, trashed: true, plain: false });
    // A filter saved again is checked as deliveries read it.
    expect(
      await errorCode(
        owner.call().catalog.updateWebhook({
          webhookId: converted,
          filter: where({ column: "secret", op: "is", value: "no" }),
        }),
      ),
    ).toBe("invalid_webhook");
  });

  it("one webhook whose filter names a field in the trash holds back none of the table's others", async () => {
    const { id } = await owner.call().catalog.createTable({
      baseId,
      name: "Hooked twice",
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "note", label: "Note", fieldType: "text" },
      ],
    });
    const row = await owner.call().rows.insert({
      tableId: id,
      values: { title: "Case", note: "kept" },
    });
    const hook = async (name: string, filter?: Condition) =>
      (
        await owner.call().catalog.createWebhook({
          tableId: id,
          name,
          kind: "smtp",
          target: `${name}@example.org`,
          events: ["update"],
          includeValues: false,
          ...(filter ? { filter: where(filter) } : {}),
        })
      ).id;
    // Made first, it is met first.
    const broken = await hook("broken", {
      column: "note",
      op: "is",
      value: "kept",
    });
    const other = await hook("other");
    await owner.call().catalog.deleteColumn({ tableId: id, name: "note" });

    await handleWebhookEvent(
      { db, key: new Map() as never, smtp: {}, log: () => undefined },
      { tableId: id, rowId: row.id, event: "update" } as never,
    );
    const sent = await db
      .selectFrom("deliveries")
      .select("webhookId")
      .where("webhookId", "in", [broken, other])
      .execute();
    expect(sent.map((delivery) => delivery.webhookId)).toEqual([other]);
  });

  it("a link field offers no more rows once the field its selection filters on is converted", async () => {
    const people = await owner.call().catalog.createTable({
      baseId,
      name: "People",
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "secret", label: "Secret", fieldType: "text" },
      ],
    });
    const ids: string[] = [];
    for (const [title, secret] of [
      ["Ada", "no"],
      ["Grace", "no"],
      ["Linus", "yes"],
    ] as const) {
      ids.push(
        (
          await owner
            .call()
            .rows.insert({ tableId: people.id, values: { title, secret } })
        ).id,
      );
    }
    const cases = await owner.call().catalog.createTable({
      baseId,
      name: "Assigned",
      columns: [{ name: "title", label: "Title", fieldType: "text" }],
    });
    const assigned = await owner
      .call()
      .rows.insert({ tableId: cases.id, values: { title: "First" } });
    await owner.call().catalog.addRelation({
      tableId: cases.id,
      name: "person",
      kind: "many_to_many",
      targetTableId: people.id,
    });
    await owner.call().catalog.updateColumn({
      tableId: cases.id,
      name: "person",
      config: {
        selectFrom: {
          filter: where({ column: "secret", op: "is", value: "no" }),
        },
      },
    });
    const offered = () =>
      owner.call().rows.linkCandidates({ tableId: cases.id, column: "person" });
    expect((await offered()).rows.map((item) => item.label).sort()).toEqual([
      "Ada",
      "Grace",
    ]);
    await keeper.call().catalog.updateColumn({
      tableId: people.id,
      name: "secret",
      fieldType: "boolean",
    });
    expect(await errorCode(offered())).toBe("invalid_filter");
    expect(
      await errorCode(
        owner.call().rows.setLinks({
          tableId: cases.id,
          rowId: assigned.id,
          column: "person",
          targetIds: [ids[2] ?? ""],
        }),
      ),
    ).toBe("invalid_filter");
  });

  it("a form field shown only on a field's answer stays hidden once that field is deleted for good", async () => {
    serial += 1;
    const { id } = await owner.call().catalog.createTable({
      baseId,
      name: `Requests ${String(serial)}`,
      columns: [
        { name: "title", label: "Title", fieldType: "text" },
        { name: "reason", label: "Reason", fieldType: "text" },
        { name: "detail", label: "Detail", fieldType: "text" },
      ],
    });
    const form = await owner
      .call()
      .catalog.createView({ tableId: id, name: "Ask", viewType: "form" });
    await owner.call().catalog.updateView({
      viewId: form.id,
      config: {
        form: {
          fields: [
            { column: "title" },
            { column: "reason" },
            {
              column: "detail",
              showIf: where({ column: "reason", op: "is", value: "other" }),
            },
          ],
        },
      },
    });
    const { token } = await owner
      .call()
      .catalog.createShare({ viewId: form.id });
    await keeper.call().catalog.deleteColumn({ tableId: id, name: "reason" });
    await purgeTrash(id, "reason");
    // A field made since under the deleted one's name answers nothing for it.
    await keeper.call().catalog.addColumn({
      tableId: id,
      name: "reason",
      label: "Reason",
      fieldType: "text",
    });
    await visitor.call().share.submit({
      token,
      values: { title: "Laptop", reason: "other", detail: "Sent anyway" },
    });
    const rows = (await owner.call().rows.read({ tableId: id, limit: 10 }))
      .rows;
    expect(rows.map((row) => [row.title, row.reason, row.detail])).toEqual([
      ["Laptop", null, null],
    ]);
    // The link and the form's editor both read the condition as held.
    const opened = await visitor.call().share.open({ token });
    const marked = {
      column: "detail",
      showIf: {
        conjunction: "and",
        conditions: [{ column: "ag_removed", op: "is_not_empty" }],
      },
    };
    expect(opened.view?.config.form?.fields?.at(-1)).toEqual(marked);
    const edited = (
      await owner.call().catalog.views({ tableId: id })
    ).views.find((view) => view.id === form.id);
    expect(edited?.config.form?.fields?.at(-1)?.showIf).toEqual(
      where({ column: "ag_removed", op: "is", value: "other" }),
    );
  });

  describe("a stored setting that no longer reads", () => {
    async function stored(config: Record<string, unknown>) {
      const made = await shared({
        secret: { fieldType: "text" },
        values: ["no", "no", "yes"],
        filter: { column: "secret", op: "is", value: "no" },
      });
      await withAudit(db, { userId: ownerId, source: "web" }, (tx) =>
        tx
          .updateTable("views")
          .set({ config })
          .where("id", "=", made.viewId)
          .execute(),
      );
      return made;
    }
    const broken = {
      conjunction: "and",
      conditions: [{ column: "secret", op: "is_like", value: "no" }],
    };

    it("keeps every row out wherever the view's filter is applied", async () => {
      const { id, viewId, token } = await stored({ filter: broken });
      expect(await refusal(token)).toBe("invalid_filter");
      const read = await page(id, viewId);
      expect(read.rows).toEqual([]);
      expect(read.viewFilterBroken).toBe("unreadable");
      expect(await unreadable(id, viewId)).toEqual(["filter"]);

      const actor = await requestActor(
        db,
        {
          authorization: `Bearer ${(await createApiToken(db, ownerId, "Script", { days: 1 })).token}`,
        },
        undefined,
      );
      if (!actor) throw new Error("no actor");
      const api = {
        db,
        bus: recordingBus().bus,
        publicUrl: "https://grid.example.org",
        log: () => undefined,
      } as never;
      expect(
        await errorCode(listRecords(api, actor, id, { view: viewId })),
      ).toBe("invalid_filter");

      const dashboard = await owner
        .call()
        .dashboards.create({ baseId, name: `Board ${String(serial)}` });
      const widget = await owner.call().dashboards.upsertWidget({
        dashboardId: dashboard.id,
        title: "Count",
        kind: "metric",
        config: { tableId: id, viewId, column: "title", fn: "count_all" },
      });
      expect(
        await errorCode(
          owner.call().dashboards.widgetData({
            dashboardId: dashboard.id,
            widgetId: widget.id,
          }),
        ),
      ).toBe("invalid_filter");

      // Another setting saved keeps it apart; the filter saved replaces it.
      await owner
        .call()
        .catalog.updateView({ viewId, patch: { rowHeight: "tall" } });
      expect(await refusal(token)).toBe("invalid_filter");
      await owner.call().catalog.updateView({
        viewId,
        patch: { filter: where({ column: "secret", op: "is", value: "no" }) },
      });
      expect(await shown(token)).toBe(2);
    });

    it("closes a link whose shown fields no longer read", async () => {
      const { id, viewId, token } = await stored({ hiddenFields: "secret" });
      expect(await refusal(token)).toBe("invalid_view");
      expect(await unreadable(id, viewId)).toEqual(["hiddenFields"]);
      await owner
        .call()
        .catalog.updateView({ viewId, patch: { hiddenFields: ["secret"] } });
      expect(await shown(token)).toBe(3);
    });
  });

  it("refuses a range without two ends at the door, as an invalid filter", async () => {
    const { id, viewId } = await shared({
      secret: { fieldType: "number" },
      values: ["2"],
      filter: { column: "secret", op: "is", value: "2" },
    });
    const range = (value: unknown) => ({
      conjunction: "and" as const,
      conditions: [{ column: "secret", op: "is_between" as const, value }],
    });
    // What a page is told, as the server words a refusal.
    const told = (call: Promise<unknown>) =>
      call.then(
        () => "ok",
        (error: unknown) =>
          error instanceof TRPCError ? describeTRPCError(error).code : "other",
      );
    for (const value of ["10", ["10"]]) {
      expect(
        await told(
          owner
            .call()
            .rows.read({ tableId: id, limit: 10, filter: range(value) }),
        ),
      ).toBe("invalid_filter");
      // Saved, it was refused as a view that does not fit its table.
      expect(
        await told(
          owner
            .call()
            .catalog.updateView({ viewId, config: { filter: range(value) } }),
        ),
      ).toBe("invalid_filter");
    }
    expect(
      await told(
        owner
          .call()
          .rows.read({ tableId: id, limit: 10, filter: range(["", "5"]) }),
      ),
    ).toBe("ok");
  });
});
