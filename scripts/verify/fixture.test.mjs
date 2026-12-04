import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { differences, ITEM_FIELDS, itemFields } from "./fixture.mjs";

describe("itemFields", () => {
  it("writes the same row for the same number", () => {
    assert.deepEqual(itemFields(7), itemFields(7));
  });

  it("gives every field of the table a value but the files", () => {
    const written = Object.keys(itemFields(3));
    for (const field of ITEM_FIELDS) {
      if (field.fieldType === "attachment") continue;
      assert.ok(written.includes(field.name), field.name);
    }
  });
});

describe("differences", () => {
  const before = { rows: [{ id: "a", fields: { n: 1, tags: ["x"] } }] };

  it("finds none in what reads back the same, a new key included", () => {
    const after = {
      rows: [{ id: "a", fields: { n: 1, tags: ["x"], added: true } }],
    };
    assert.deepEqual(differences(before, after), []);
  });

  it("names a value that changed, a key gone, and a list that shrank", () => {
    assert.deepEqual(
      differences(before, {
        rows: [{ id: "a", fields: { n: 2, tags: ["x"] } }],
      }),
      ["$.rows[0].fields.n: 1 before, 2 after"],
    );
    assert.deepEqual(differences(before, { rows: [{ id: "a" }] }), [
      "$.rows[0].fields: gone",
    ]);
    assert.deepEqual(differences(before, { rows: [] }), [
      "$.rows: 1 items before, 0 after",
    ]);
  });
});
