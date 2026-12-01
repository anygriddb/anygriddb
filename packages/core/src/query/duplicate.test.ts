import { describe, expect, it } from "vitest";
import {
  buildDuplicateComments,
  buildDuplicateJunction,
  buildDuplicateRows,
  buildDuplicateSelfLinks,
  buildDuplicateStates,
  buildSequenceAfter,
} from "./duplicate";

const USER = "11111111-1111-4111-8111-111111111111";
const TABLE = "22222222-2222-4222-8222-222222222222";

describe("copying a table's rows in SQL", () => {
  it("copies a range by sequence number, keeping the number and the place", () => {
    const statement = buildDuplicateRows({
      from: "t_tasks",
      to: "t_copy",
      columns: [
        { from: "title", to: "title" },
        { from: "team", to: "team_2" },
      ],
      after: "5000",
      limit: 5_000,
    });
    expect(statement.text).toContain(
      `insert into "t_copy" ("id", "ag_seq", "ag_position", "ag_created_at", "ag_updated_at", "ag_created_by", "ag_updated_by", "title", "team_2") select ag_uuidv7(), s."ag_seq", s."ag_position", s."ag_created_at", s."ag_updated_at", s."ag_created_by", s."ag_updated_by", s."title", s."team" from "t_tasks" s where s."ag_seq" > $1::bigint order by s."ag_seq" limit $2`,
    );
    expect(statement.values).toEqual(["5000", 5_000]);
    expect(
      buildSequenceAfter({ table: "t_copy", last: "6001" }).values,
    ).toEqual(["t_copy", "6001"]);
  });

  it("points links at the copied rows through their numbers", () => {
    expect(
      buildDuplicateSelfLinks({
        from: "t_tasks",
        to: "t_copy",
        fromColumn: "parent",
        toColumn: "parent",
        after: "0",
        upto: "5000",
      }).text,
    ).toContain(
      `join "t_tasks" r on r."id" = s."parent" join "t_copy" t on t."ag_seq" = r."ag_seq"`,
    );
    const junction = buildDuplicateJunction({
      from: "t_tasks",
      to: "t_copy",
      fromJunction: "j_related",
      toJunction: "j_related_2",
      self: true,
      field: "related",
      userId: USER,
      tableId: TABLE,
      after: "0",
      upto: "5000",
    });
    expect(junction.text).toContain(`select d."id", t."id" from "j_related" j`);
    expect(junction.text).toContain(`insert into "audit_events"`);
    expect(junction.values).toEqual(["0", "5000", USER, TABLE, "related"]);
    const other = buildDuplicateJunction({
      from: "t_tasks",
      to: "t_copy",
      fromJunction: "j_helpers",
      toJunction: "j_helpers_2",
      self: false,
      field: "helpers",
      userId: USER,
      tableId: TABLE,
      after: "0",
      upto: "5000",
    });
    expect(other.text).toContain(`select d."id", j."right_id"`);
    expect(other.text).not.toContain(`r."ag_seq"`);
  });

  it("keeps each row's dates and authors, and moves its status a step at a time", () => {
    const statement = buildDuplicateRows({
      from: "t_tasks",
      to: "t_copy",
      columns: [{ from: "title", to: "title" }],
      after: "0",
      limit: 10,
    });
    expect(statement.text).toContain(
      `("id", "ag_seq", "ag_position", "ag_created_at", "ag_updated_at", "ag_created_by", "ag_updated_by", "title") select ag_uuidv7(), s."ag_seq", s."ag_position", s."ag_created_at", s."ag_updated_at", s."ag_created_by", s."ag_updated_by", s."title"`,
    );
  });

  it("reads the state of each copied row that left the first one", () => {
    const read = {
      from: "t_tasks",
      to: "t_copy",
      first: "draft",
      after: "0",
      upto: "10",
      limit: 1000,
    };
    expect(buildDuplicateStates(read)).toEqual({
      text: `select s."ag_seq"::text as "seq", s."ag_status" as "status" from "t_tasks" s join "t_copy" d on d."ag_seq" = s."ag_seq" where s."ag_seq" > $1::bigint and s."ag_seq" <= $2::bigint and s."ag_status" <> $3 and d."ag_updated_at" = s."ag_updated_at" order by s."ag_seq" limit $4`,
      values: ["0", "10", "draft", 1000],
    });
    for (const wrong of [
      { after: "x" },
      { upto: "-1" },
      { limit: 0 },
      { limit: 1001 },
      { to: 't"; drop table x; --' },
    ]) {
      expect(() => buildDuplicateStates({ ...read, ...wrong })).toThrow();
    }
  });

  it("refuses names that are not identifiers and numbers that are not sequence numbers", () => {
    expect(() =>
      buildDuplicateRows({
        from: 't"; drop table x; --',
        to: "t_copy",
        columns: [],
        after: "0",
        limit: 10,
      }),
    ).toThrow();
    expect(() =>
      buildDuplicateRows({
        from: "t_tasks",
        to: "t_copy",
        columns: [{ from: "title", to: "a b" }],
        after: "0",
        limit: 10,
      }),
    ).toThrow();
    expect(() =>
      buildDuplicateSelfLinks({
        from: "t_tasks",
        to: "t_copy",
        fromColumn: "parent",
        toColumn: "parent",
        after: "1 or 1=1",
        upto: "5000",
      }),
    ).toThrow();
    expect(() =>
      buildDuplicateRows({
        from: "t_tasks",
        to: "t_copy",
        columns: [],
        after: "0",
        limit: 0,
      }),
    ).toThrow("Invalid limit");
  });
});

describe("copying the comments of a table's rows", () => {
  const ids = {
    fromTableId: "11111111-1111-4111-8111-111111111111",
    toTableId: "22222222-2222-4222-8222-222222222222",
  };

  it("puts each range's comments on the rows of the same numbers", () => {
    const statement = buildDuplicateComments({
      from: "t_notes",
      to: "t_notes_copy",
      ...ids,
      after: "0",
      upto: "5000",
    });
    expect(statement.values).toEqual([
      ids.fromTableId,
      ids.toTableId,
      "0",
      "5000",
    ]);
    expect(statement.text).toContain(
      `join "t_notes_copy" t on t."ag_seq" = s."ag_seq"`,
    );
    // A reply is put on the copy of what it answers.
    expect(statement.text).toContain(
      `left join source p on p."id" = c."parent_id"`,
    );
  });

  it("refuses a name, a number, or a table id it cannot bind", () => {
    const base = {
      from: "t_notes",
      to: "t_copy",
      ...ids,
      after: "0",
      upto: "9",
    };
    expect(() => buildDuplicateComments({ ...base, to: 'x"; drop' })).toThrow();
    expect(() => buildDuplicateComments({ ...base, upto: "9 or 1" })).toThrow();
    expect(() =>
      buildDuplicateComments({ ...base, toTableId: "not an id" }),
    ).toThrow();
  });
});
