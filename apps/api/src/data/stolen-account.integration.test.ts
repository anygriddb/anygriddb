/**
 * What the application's own account may do beside the rows themselves
 * (ADR 0119, 0180), asked in SQL as whoever stole it would: the links of a
 * sealed row, and the entry that seals a client's row. Each refusal has a
 * twin that must pass.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import { loadEngine } from "./engine.js";
import { addRelation, setLinks } from "./relations.js";
import { insertRows, transitionRow } from "./rows.js";
import { insertBase, insertTable } from "./schema-ops.js";
import { saveTableCircuit } from "./status-circuits.js";

const suffix = randomBytes(6).toString("hex");

type Table = { id: string; physicalName: string };

describe("the application's account, stolen", () => {
  let db: Database;
  let pool: pg.Pool;
  let ownerPool: pg.Pool;
  let close: (() => Promise<void>) | undefined;
  let owner = "";
  let baseId = "";
  const letters: Table = { id: "", physicalName: "" };
  const tags: Table = { id: "", physicalName: "" };
  const notes: Table = { id: "", physicalName: "" };
  /** Letters to tags, shown on both sides. */
  let shown = "";
  /** Letters to notes, shown on the letters' side alone. */
  let oneWay = "";
  let add: (table: Table, titles: string[]) => Promise<string[]>;
  let seal: (table: Table, rowId: string) => Promise<void>;
  let link: (
    rowId: string,
    field: string,
    targetIds: string[],
  ) => Promise<void>;

  /** Runs them in one transaction as the account, and keeps what it may. */
  const attack = async (
    statements: ReadonlyArray<readonly [string, unknown[]]>,
  ): Promise<string> => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(
        "select set_config('anygrid.user_id', $1, true), set_config('anygrid.table_id', $2, true)",
        [owner, letters.id],
      );
      let count = 0;
      for (const [statement, values] of statements) {
        count = (await client.query(statement, values)).rowCount ?? 0;
      }
      await client.query("commit");
      return `done: ${String(count)}`;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      return error instanceof Error ? error.message : "refused";
    } finally {
      client.release();
    }
  };
  const one = (statement: string, values: unknown[]) =>
    attack([[statement, values]]);
  const links = async (junction: string, column: string, id: string) =>
    (
      await ownerPool.query<{ id: string }>(
        `select ${column === "left_id" ? "right_id" : "left_id"} as id
           from "${junction}" where ${column} = $1 order by 1`,
        [id],
      )
    ).rows.map((row) => row.id);

  beforeAll(async () => {
    const created = await createTestDatabase("stolen_account");
    db = created.db;
    pool = created.pool;
    ownerPool = created.owner.pool;
    close = created.close;
    owner = (
      await db
        .insertInto("users")
        .values({ email: `owner-${suffix}@example.org`, displayName: "Owner" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    baseId = (await insertBase(db, owner, { name: "Letters" })).id;
    const make = async (table: Table, name: string) => {
      table.id = (
        await insertTable(db, owner, {
          baseId,
          name,
          columns: [{ name: "title", label: "Title", fieldType: "text" }],
        })
      ).id;
      table.physicalName = (
        await db
          .selectFrom("dataTables")
          .select("physicalName")
          .where("id", "=", table.id)
          .executeTakeFirstOrThrow()
      ).physicalName;
    };
    await make(letters, "Letters");
    await make(tags, "Tags");
    await make(notes, "Notes");
    await addRelation(db, owner, {
      tableId: letters.id,
      targetTableId: tags.id,
      name: "tags",
      label: "Tags",
      kind: "many_to_many",
      twoWay: true,
      inverseLabel: "Letters",
      inverseName: "letters",
    });
    await addRelation(db, owner, {
      tableId: letters.id,
      targetTableId: notes.id,
      name: "notes",
      label: "Notes",
      kind: "many_to_many",
    });
    const { engine } = await loadEngine(db, letters.id, () => true);
    const junctionOf = (name: string) => {
      const junction = engine.table.columns.find((item) => item.name === name)
        ?.relation?.junction;
      if (!junction) throw new Error(`no junction for ${name}`);
      return junction;
    };
    shown = junctionOf("tags");
    oneWay = junctionOf("notes");
    add = async (table, titles) => {
      const loaded = await loadEngine(db, table.id, () => true);
      return insertRows(
        db,
        loaded.engine,
        {
          userId: owner,
          tableId: table.id,
          physicalName: table.physicalName,
          baseId,
          reason: null,
          source: "test",
        },
        titles.map((title) => ({ title })),
      );
    };
    seal = async (table, rowId) => {
      for (const transitionKey of ["submit", "lock"]) {
        await transitionRow(db, {
          userId: owner,
          role: "owner",
          table,
          rowId,
          transitionKey,
        });
      }
      const { rows } = await ownerPool.query<{ status: string }>(
        `select ag_status as status from "${table.physicalName}" where id = $1`,
        [rowId],
      );
      if (rows[0]?.status !== "locked") {
        throw new Error(`it is ${String(rows[0]?.status)}`);
      }
    };
    link = async (rowId, field, targetIds) => {
      const column = engine.table.columns.find((item) => item.name === field);
      if (!column) throw new Error(`no field ${field}`);
      await setLinks(db, engine, {
        userId: owner,
        tableId: letters.id,
        physicalName: letters.physicalName,
        column,
        rowId,
        targetIds,
        reason: null,
      });
    };
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  /** A letter of its own, linked to a tag and a note of its own. */
  const letter = async (sealed: { letter?: boolean; others?: boolean }) => {
    const [rowId = ""] = await add(letters, [randomBytes(4).toString("hex")]);
    const [tag = "", otherTag = ""] = await add(tags, ["kept", "other"]);
    const [note = "", otherNote = ""] = await add(notes, ["kept", "other"]);
    await link(rowId, "tags", [tag]);
    await link(rowId, "notes", [note]);
    if (sealed.others) {
      await seal(tags, tag);
      await seal(notes, note);
    }
    if (sealed.letter) await seal(letters, rowId);
    return { rowId, tag, otherTag, note, otherNote };
  };

  /** Each gesture on the link of `from` to `to`, `other` the row it adds or moves to. */
  type Values = (from: string, to: string, other: string) => string[];
  const GESTURES: ReadonlyArray<readonly [string, string, Values]> = [
    [
      "add",
      "insert into %j values ($1, $2)",
      (from, _to, other) => [from, other],
    ],
    [
      "move",
      "update %j set right_id = $3 where left_id = $1 and right_id = $2",
      (from, to, other) => [from, to, other],
    ],
    [
      "remove",
      "delete from %j where left_id = $1 and right_id = $2",
      (from, to) => [from, to],
    ],
  ];
  const gesture = (
    junction: string,
    [, statement, values]: (typeof GESTURES)[number],
    from: string,
    to: string,
    other: string,
  ) => one(statement.replace("%j", `"${junction}"`), values(from, to, other));

  describe("on a sealed row's links", () => {
    it.each(GESTURES)("may %s a draft's link", async (...given) => {
      const { rowId, tag, otherTag } = await letter({});
      expect(await gesture(shown, given, rowId, tag, otherTag)).toBe("done: 1");
    });

    it.each(GESTURES)("cannot %s a sealed row's link", async (...given) => {
      const { rowId, tag, otherTag } = await letter({ letter: true });
      const answer = await gesture(shown, given, rowId, tag, otherTag);
      expect({ answer, links: await links(shown, "left_id", rowId) }).toEqual({
        answer: expect.stringMatching(/Row locked/) as string,
        links: [tag],
      });
    });

    it.each(GESTURES)(
      "cannot %s a one-way link of a sealed row",
      async (...given) => {
        const { rowId, note, otherNote } = await letter({ letter: true });
        const answer = await gesture(oneWay, given, rowId, note, otherNote);
        expect({
          answer,
          links: await links(oneWay, "left_id", rowId),
        }).toEqual({
          answer: expect.stringMatching(/Row locked/) as string,
          links: [note],
        });
      },
    );

    it.each(GESTURES)(
      "cannot %s a link a sealed row shows on the other side",
      async (...given) => {
        // The other tag is sealed too: whichever the gesture names.
        const { rowId, tag, otherTag } = await letter({ others: true });
        await seal(tags, otherTag);
        const answer = await gesture(shown, given, rowId, tag, otherTag);
        expect({ answer, links: await links(shown, "right_id", tag) }).toEqual({
          answer: expect.stringMatching(/Row locked/) as string,
          links: [rowId],
        });
      },
    );

    it.each(GESTURES)(
      "may %s a link to a sealed row that shows nothing of it",
      async (...given) => {
        const { rowId, note, otherNote } = await letter({ others: true });
        await seal(notes, otherNote);
        expect(await gesture(oneWay, given, rowId, note, otherNote)).toBe(
          "done: 1",
        );
      },
    );

    it("cannot take a sealed row's link away by deleting the row it names", async () => {
      const { rowId, tag, note } = await letter({ letter: true });
      for (const [table, id] of [
        [tags, tag],
        [notes, note],
      ] as const) {
        const answer = await one(
          `delete from "${table.physicalName}" where id = $1`,
          [id],
        );
        expect(answer).toMatch(/Row locked/);
      }
      expect(await links(shown, "left_id", rowId)).toEqual([tag]);
      expect(await links(oneWay, "left_id", rowId)).toEqual([note]);
    });

    it("cannot take a link away from a sealed row that shows it by deleting the other row", async () => {
      const { rowId, tag } = await letter({ others: true });
      // The letter's links to its tag and its note go with it: the tag
      // shows the letter, the note does not.
      const answer = await one(
        `delete from "${letters.physicalName}" where id = $1`,
        [rowId],
      );
      expect({ answer, links: await links(shown, "right_id", tag) }).toEqual({
        answer: expect.stringMatching(/Row locked/) as string,
        links: [rowId],
      });
    });

    it("deletes a row linked to a sealed one that shows nothing of it", async () => {
      const { rowId, note } = await letter({});
      await seal(notes, note);
      expect(
        await one(`delete from "${letters.physicalName}" where id = $1`, [
          rowId,
        ]),
      ).toBe("done: 1");
    });

    it("writes a draft's whole list of links, one of them to a sealed row that shows it", async () => {
      const { rowId, tag, otherTag } = await letter({ others: true });
      await link(rowId, "tags", [tag, otherTag]);
      expect(await links(shown, "left_id", rowId)).toEqual(
        [tag, otherTag].sort(),
      );
    });

    it("does not take a link the catalog forgets for one-way", async () => {
      const { rowId, tag } = await letter({ others: true });
      const answer = await attack([
        ["delete from relations where junction_name = $1", [shown]],
        [
          `delete from "${shown}" where left_id = $1 and right_id = $2`,
          [rowId, tag],
        ],
      ]);
      expect({ answer, links: await links(shown, "right_id", tag) }).toEqual({
        answer: expect.stringMatching(/Row locked/) as string,
        links: [rowId],
      });
    });

    it("gives a row its links where it is born, in a first state that seals", async () => {
      const log: Table = { id: "", physicalName: "" };
      log.id = (
        await insertTable(db, owner, {
          baseId,
          name: "Log",
          columns: [{ name: "title", label: "Title", fieldType: "text" }],
        })
      ).id;
      log.physicalName = (
        await db
          .selectFrom("dataTables")
          .select("physicalName")
          .where("id", "=", log.id)
          .executeTakeFirstOrThrow()
      ).physicalName;
      await saveTableCircuit(db, {
        userId: owner,
        tableId: log.id,
        circuit: {
          name: "Log",
          states: [
            {
              key: "kept",
              label: "Kept",
              initial: true,
              writable: false,
              writableFields: null,
              delete: false,
              seal: true,
            },
          ],
          steps: [],
        },
        physicalName: log.physicalName,
        storage: "native",
        keyed: true,
      });
      await addRelation(db, owner, {
        tableId: log.id,
        targetTableId: notes.id,
        name: "notes",
        label: "Notes",
        kind: "many_to_many",
      });
      const { engine } = await loadEngine(db, log.id, () => true);
      const column = engine.table.columns.find((item) => item.name === "notes");
      const [rowId = ""] = await add(log, ["entry"]);
      const [note = ""] = await add(notes, ["named"]);
      if (!column?.relation?.junction) throw new Error("no junction");
      await setLinks(db, engine, {
        userId: owner,
        tableId: log.id,
        physicalName: log.physicalName,
        column,
        rowId,
        targetIds: [note],
        reason: null,
        deferRule: true,
      });
      expect(await links(column.relation.junction, "left_id", rowId)).toEqual([
        note,
      ]);
    });

    // Last: the link is one-way after it.
    it("believes the catalog only when it takes the other side's field away, which its trail keeps", async () => {
      const { rowId, tag } = await letter({ others: true });
      const trail = async () =>
        Number(
          (
            await ownerPool.query<{ n: string }>(
              `select count(*) as n from audit_events
                where catalog_table = 'relations'`,
            )
          ).rows[0]?.n,
        );
      const before = await trail();
      const answer = await attack([
        [
          "update relations set inverse_column_id = null where junction_name = $1",
          [shown],
        ],
        [
          `delete from "${shown}" where left_id = $1 and right_id = $2`,
          [rowId, tag],
        ],
      ]);
      expect({ answer, told: (await trail()) > before }).toEqual({
        answer: "done: 1",
        told: true,
      });
    });
  });

  describe("on the entry that seals a client's row", () => {
    /** An entry of its own, sealed unless it is still being sealed. */
    const entry = async (sealed = true) => {
      const rowId = randomBytes(6).toString("hex");
      await ownerPool.query(
        `insert into external_statuses
           (table_id, row_id, status, sealed, fingerprint, sealed_at, version)
         values ($1, $2, 'locked', $3, $4, $5, 1)`,
        sealed
          ? [letters.id, rowId, '{"title":"kept"}', "f", new Date()]
          : [letters.id, rowId, null, null, null],
      );
      return rowId;
    };
    const held = async (rowId: string) =>
      (
        await ownerPool.query<{ status: string; fingerprint: string | null }>(
          `select status, fingerprint from external_statuses
            where table_id = $1 and row_id = $2`,
          [letters.id, rowId],
        )
      ).rows[0] ?? null;
    const event = (action: string) =>
      [
        `insert into external_status_events (user_id, table_id, row_id, action, source)
         values ($1, $2, $3, '${action}', 'web')`,
      ] as const;
    const CHANGES = [
      [
        "changing its state",
        "update external_statuses set status = 'submitted'",
      ],
      ["forgetting it", "delete from external_statuses"],
      [
        "sealing other values",
        `update external_statuses set sealed = '{"title":"other"}'`,
      ],
      [
        "giving it another fingerprint",
        "update external_statuses set fingerprint = 'g'",
      ],
      [
        "dating it otherwise",
        "update external_statuses set sealed_at = sealed_at - interval '1 day'",
      ],
      [
        "reading it in another format",
        "update external_statuses set seal_format = 1",
      ],
      [
        "moving it to another row",
        "update external_statuses set row_id = 'x' || row_id",
      ],
      [
        "moving it to another table",
        "update external_statuses set table_id = (select id from data_tables where id <> table_id limit 1)",
      ],
    ] as const;
    const change = (statement: string) =>
      `${statement} where table_id = $1 and row_id = $2`;

    it.each(CHANGES)("cannot take a seal away by %s", async (_how, sql) => {
      const rowId = await entry();
      const answer = await one(change(sql), [letters.id, rowId]);
      expect({ answer, held: await held(rowId) }).toEqual({
        answer: expect.stringMatching(/Row locked/) as string,
        held: { status: "locked", fingerprint: "f" },
      });
    });

    it.each(CHANGES)(
      "takes it away by %s with the row's step on its trail",
      async (_how, sql) => {
        const rowId = await entry();
        // The event after the change, as a step writes it: asked at the commit.
        const answer = await attack([
          [change(sql), [letters.id, rowId]],
          [event("unlock")[0], [owner, letters.id, rowId]],
        ]);
        expect(answer).toBe("done: 1");
      },
    );

    it.each([
      ["a step of another transaction", "unlock", true],
      ["a check's finding", "changed", false],
    ] as const)(
      "does not take %s for the step",
      async (_what, action, apart) => {
        const rowId = await entry();
        const told: [string, unknown[]] = [
          event(action)[0],
          [owner, letters.id, rowId],
        ];
        if (apart) expect(await attack([told])).toBe("done: 1");
        const answer = await attack([
          ...(apart ? [] : [told]),
          [change(CHANGES[0][1]), [letters.id, rowId]],
        ]);
        expect(answer).toMatch(/Row locked/);
      },
    );

    it("changes an entry not sealed yet, as a step that stopped goes back", async () => {
      const rowId = await entry(false);
      expect(
        await one(change("update external_statuses set status = 'submitted'"), [
          letters.id,
          rowId,
        ]),
      ).toBe("done: 1");
    });

    it("lets the seals go with their table, whose removal is on the trail", async () => {
      const gone: Table = { id: "", physicalName: "" };
      gone.id = (
        await insertTable(db, owner, {
          baseId,
          name: "Gone",
          columns: [{ name: "title", label: "Title", fieldType: "text" }],
        })
      ).id;
      gone.physicalName = (
        await db
          .selectFrom("dataTables")
          .select("physicalName")
          .where("id", "=", gone.id)
          .executeTakeFirstOrThrow()
      ).physicalName;
      await ownerPool.query(
        `insert into external_statuses
           (table_id, row_id, status, sealed, fingerprint, sealed_at, version)
         values ($1, 'r1', 'locked', '{}', 'f', now(), 1)`,
        [gone.id],
      );
      await ownerPool.query(`drop table "${gone.physicalName}"`);
      const answer = await one("delete from data_tables where id = $1", [
        gone.id,
      ]);
      const left = await ownerPool.query(
        "select 1 from external_statuses where table_id = $1",
        [gone.id],
      );
      expect({ answer, left: left.rows.length }).toEqual({
        answer: "done: 1",
        left: 0,
      });
    });
  });
});
