/**
 * Who may answer a line of a review as one who manages a base's members
 * (ADR 0150, 3), and what a line gave: without a database.
 */
import type { Binding } from "@anygriddb/core";
import { describe, expect, it } from "vitest";
import { lineGiven, mayAnswerAsManager } from "./access-reviews.js";

const BASE = "00000000-0000-4000-8000-000000000001";
const TABLE = "00000000-0000-4000-8000-000000000002";
const ME = "00000000-0000-4000-8000-0000000000aa";
const NINA = "00000000-0000-4000-8000-0000000000bb";

const onBase = (role: Binding["role"]): Binding => ({
  role,
  scope: "base",
  scopeId: BASE,
});

const line = (over: Partial<Parameters<typeof mayAnswerAsManager>[1]>) => ({
  scope: "base",
  baseId: BASE,
  tableId: null,
  userId: NINA,
  given: "viewer" as const,
  ...over,
});

describe("who answers a line of a review", () => {
  it("lets an owner answer the roles of others on their base and its tables", () => {
    const mine = [onBase("owner")];
    expect(mayAnswerAsManager(mine, line({}), ME)).toBe(true);
    expect(
      mayAnswerAsManager(
        mine,
        line({ scope: "table", tableId: TABLE, given: "editor" }),
        ME,
      ),
    ).toBe(true);
    expect(mayAnswerAsManager(mine, line({ given: "owner" }), ME)).toBe(true);
  });

  it("refuses their own role, a role beyond theirs, and one of Administration", () => {
    const mine = [onBase("owner")];
    expect(mayAnswerAsManager(mine, line({ userId: ME }), ME)).toBe(false);
    expect(
      mayAnswerAsManager(
        mine,
        line({ scope: "instance", baseId: null, given: null }),
        ME,
      ),
    ).toBe(false);
    // An editor manages no members.
    expect(mayAnswerAsManager([onBase("editor")], line({}), ME)).toBe(false);
    // A manager made of fewer permissions than a viewer's holds.
    const lead = {
      id: "00000000-0000-4000-8000-0000000000cc",
      name: "Lead",
      permissions: ["rows.read", "rows.comment", "members.manage"] as const,
    };
    expect(mayAnswerAsManager([onBase(lead)], line({}), ME)).toBe(false);
    expect(
      mayAnswerAsManager([onBase(lead)], line({ given: "reader" }), ME),
    ).toBe(true);
    expect(
      mayAnswerAsManager([onBase(lead)], line({ given: "owner" }), ME),
    ).toBe(false);
  });

  it("reads what a line gave: a shipped role, a made role, or nothing", () => {
    const made = {
      role: null,
      madeRoleId: "00000000-0000-4000-8000-0000000000dd",
      madeRoleName: "Nurse",
      madePermissions: ["rows.read"],
    };
    expect(
      lineGiven({
        role: "viewer",
        madeRoleId: null,
        madeRoleName: null,
        madePermissions: null,
      }),
    ).toBe("viewer");
    expect(lineGiven(made)).toEqual({
      id: made.madeRoleId,
      name: "Nurse",
      permissions: ["rows.read"],
    });
    // A role of Administration gives nothing on a base.
    expect(
      lineGiven({
        role: "auditor",
        madeRoleId: null,
        madeRoleName: null,
        madePermissions: null,
      }),
    ).toBeNull();
  });
});
