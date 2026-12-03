import { describe, expect, it } from "vitest";
import type { Permission, ViewItem } from "../../lib/types";
import { canEditView, tableRights } from "./table-rights";

function view(partial: Partial<ViewItem>): ViewItem {
  return { id: "v1", personal: false, locked: false, ...partial } as ViewItem;
}

describe("canEditView", () => {
  it("stores an editor's settings on a shared view, and an owner's on a locked one", () => {
    expect(canEditView(view({}), "editor", true)).toBe(true);
    expect(canEditView(view({ locked: true }), "owner", true)).toBe(true);
    expect(canEditView(view({ personal: true }), "viewer", true)).toBe(true);
  });

  it("keeps local what a viewer changes, and what an editor changes on a locked view", () => {
    expect(canEditView(view({}), "viewer", true)).toBe(false);
    expect(canEditView(view({ locked: true }), "editor", true)).toBe(false);
    expect(canEditView(view({ personal: true }), "owner", false)).toBe(false);
    expect(canEditView(undefined, "owner", true)).toBe(false);
  });
});

describe("tableRights", () => {
  const own = { external: null, hasSide: false, sorted: false };
  const client = (
    writes: Partial<Record<"update" | "insert" | "delete", boolean>>,
  ) => ({
    external: {
      writes: { update: false, insert: false, delete: false, ...writes },
    },
    hasSide: false,
    sorted: false,
  });
  const made = (...permissions: Permission[]) => ({
    role: null,
    shipped: [],
    made: [{ id: "r1", name: "Made" }],
    permissions,
  });

  it("gives an editor everything on AnyGridDB's own table but its schema", () => {
    expect(tableRights({ role: "editor", ...own })).toEqual({
      writable: true,
      canAdd: true,
      canDelete: true,
      manage: false,
      byHand: true,
      export: true,
      import: true,
      trash: true,
      automations: false,
    });
  });

  it("gives a viewer nothing but the export", () => {
    const rights = tableRights({ role: "viewer", ...own });
    expect(Object.entries(rights).filter(([, may]) => may)).toEqual([
      ["export", true],
    ]);
    expect(tableRights({ role: null, ...own }).export).toBe(false);
  });

  it("writes a client's table only as an administrator enabled it", () => {
    const readOnly = tableRights({ role: "owner", ...client({}) });
    expect(readOnly).toMatchObject({
      writable: false,
      canAdd: false,
      canDelete: false,
      manage: true,
      byHand: false,
      import: false,
      trash: false,
      automations: false,
    });
    expect(
      tableRights({ role: "owner", ...client({ insert: true }) }),
    ).toMatchObject({ writable: false, canAdd: true, canDelete: false });
    expect(
      tableRights({ role: "owner", ...client({ delete: true }) }),
    ).toMatchObject({ writable: false, canAdd: false, canDelete: true });
  });

  it("edits the fields AnyGridDB keeps beside a client's read-only ones", () => {
    expect(
      tableRights({ role: "editor", ...client({}), hasSide: true }).writable,
    ).toBe(true);
    expect(
      tableRights({ role: "viewer", ...client({}), hasSide: true }).writable,
    ).toBe(false);
  });

  it("moves rows by hand only while the view sorts nothing", () => {
    expect(tableRights({ role: "editor", ...own, sorted: true }).byHand).toBe(
      false,
    );
  });

  it("offers an import to whoever may import, not to whoever may write", () => {
    expect(tableRights({ role: made("rows.write"), ...own })).toMatchObject({
      writable: true,
      import: false,
    });
    expect(tableRights({ role: made("data.import"), ...own })).toMatchObject({
      writable: false,
      import: true,
    });
  });
});
