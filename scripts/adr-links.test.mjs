import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { adrProblems } from "./adr-links.mjs";

const record = (number, title, fields) =>
  `# ${number} — ${title}\n\n${Object.entries({ Date: "2026-11-30", ...fields })
    .map(([name, value]) => `- ${name}: ${value}`)
    .join("\n")}\n\n## Context\n\nAmends: 0001, in a text that is no header.\n`;
const index = (rows) =>
  `# Records\n\n| Number | Title | Status |\n| --- | --- | --- |\n${rows
    .map(
      ([number, title, status]) =>
        `| [${number}](${number}-x.md) | ${title} | ${status} |`,
    )
    .join("\n")}\n`;

const files = (records) =>
  new Map(
    records.map(([number, title, fields]) => [
      `${number}-x.md`,
      record(number, title, fields),
    ]),
  );

describe("adrProblems", () => {
  it("takes records that name each other, in their files and in the index", () => {
    assert.deepEqual(
      adrProblems(
        files([
          ["0001", "One", { Status: "Accepted; its count amended by\n  0003" }],
          ["0002", "Two", { Status: "Superseded by [0003](0003-x.md)" }],
          [
            "0003",
            "Three",
            {
              Status: "Accepted (supersedes 0002)",
              Amends: "0001 (which had no count)",
              "Relates to": "0002",
            },
          ],
        ]),
        index([
          ["0001", "One", "Accepted; amended by 0003"],
          ["0002", "Two", "Superseded by 0003"],
          ["0003", "Three", "Accepted (supersedes 0002)"],
        ]),
      ),
      [],
    );
  });

  it("says when the record that is changed does not", () => {
    assert.deepEqual(
      adrProblems(
        files([
          ["0001", "One", { Status: "Accepted" }],
          ["0002", "Two", { Status: "Accepted", Amends: "0001" }],
        ]),
        index([
          ["0001", "One", "Accepted; amended by 0002"],
          ["0002", "Two", "Accepted (amends 0001)"],
        ]),
      ),
      [
        "0001-x.md: its status does not name 0002, as the index does",
        "0001-x.md: its status does not name 0002, which changes it",
      ].toSorted(),
    );
  });

  it("says when the index or the later record does not", () => {
    const problems = adrProblems(
      files([
        ["0001", "One", { Status: "Accepted; amended by 0002" }],
        ["0002", "Two", { Status: "Accepted (extends 0001)" }],
      ]),
      index([
        ["0001", "One", "Accepted"],
        ["0002", "Two", "Accepted (extends 0001)"],
      ]),
    );
    assert.deepEqual(problems.toSorted(), [
      "0001-x.md: its status names 0002, which does not say that it changes 0001",
      "README.md: the status of 0001 does not name 0002, as 0001-x.md does",
    ]);
  });

  it("says when the index names a change its record does not", () => {
    assert.deepEqual(
      adrProblems(
        files([
          ["0001", "One", { Status: "Accepted" }],
          ["0002", "Two", { Status: "Accepted" }],
        ]),
        index([
          ["0001", "One", "Accepted"],
          ["0002", "Two", "Accepted (amends 0001)"],
        ]),
      ),
      ["README.md: 0002 changes 0001 there, which 0002-x.md does not say"],
    );
  });

  it("says what a row or a record lacks", () => {
    const problems = adrProblems(
      new Map([
        ["0001-x.md", "# 0001 — One\n\n- Date: 2026-11-30\n"],
        ["0002-x.md", record("0003", "Two", { Status: "Accepted" })],
      ]),
      index([
        ["0001", "", ""],
        ["0004", "Four", "Accepted"],
      ]),
    );
    assert.deepEqual(
      problems.toSorted(),
      [
        '0002-x.md: it does not start with "# 0002 — "',
        "0001-x.md: it has no status",
        "README.md: 0001 has no status",
        "README.md: 0001 has no title",
        "README.md: 0002-x.md has no row",
        "README.md: 0004 has no file",
      ].toSorted(),
    );
  });

  it("reads a remark that holds a link as a remark", () => {
    assert.deepEqual(
      adrProblems(
        files([
          ["0001", "One", { Status: "Accepted; amended by 0003" }],
          ["0002", "Two", { Status: "Accepted" }],
          [
            "0003",
            "Three",
            {
              Status: "Accepted",
              Amends: "0001 (in the light of [0002](0002-x.md))",
            },
          ],
        ]),
        index([
          ["0001", "One", "Accepted; amended by 0003"],
          ["0002", "Two", "Accepted"],
          ["0003", "Three", "Accepted"],
        ]),
      ),
      [],
    );
  });
});
