import {
  type CatalogTable,
  grants,
  type Grant,
  type ViewItem,
} from "../../lib/types";

/**
 * Whether a person's settings of a view are stored with it. A personal
 * view is its owner's, a locked one the base's owners', any other an
 * editor's too. Where they are not stored, they stay the person's own for
 * as long as the page is open.
 */
export function canEditView(
  view: ViewItem | undefined,
  role: Grant | null,
  personalOwner: boolean,
): boolean {
  if (!view) return false;
  if (view.personal) return personalOwner;
  return grants(role, view.locked ? "schema.manage" : "views.manage");
}

/**
 * What a person may do on a table's page, from their role and the table.
 * A client's table is read where it lives, and written only as an
 * administrator enabled it: editing, adding and deleting apart. Fields
 * AnyGridDB added to it are edited even when the client's own are
 * read-only (ADR 0032). Imports, the row trash and automations stay with
 * AnyGridDB's own tables.
 */
export function tableRights(input: {
  role: Grant | null;
  /** A client's table, as far as what an administrator enabled on it. */
  external: Pick<NonNullable<CatalogTable["external"]>, "writes"> | null;
  /** Whether the table has fields AnyGridDB keeps beside a client's. */
  hasSide: boolean;
  /** Whether the view puts its rows in an order of its own. */
  sorted: boolean;
}) {
  const { external } = input;
  const may = (permission: Parameters<typeof grants>[1]) =>
    grants(input.role, permission);
  const own = external === null;
  return {
    writable:
      may("rows.write") && (own || external.writes.update || input.hasSide),
    canAdd: may("rows.write") && (own || external.writes.insert),
    canDelete: may("rows.delete") && (own || external.writes.delete),
    /** Fields, the status circuit (a client's rows have states when a key names them, ADR 0137). */
    manage: may("schema.manage"),
    /**
     * AnyGridDB's own rows keep the order people give them, which a view
     * shows when it sorts nothing (ADR 0060); a client's keep its
     * database's.
     */
    byHand: own && may("rows.write") && !input.sorted,
    export: may("data.export"),
    import: own && may("data.import"),
    trash: own && may("rows.delete"),
    automations: own && may("automations.manage"),
  };
}

export type TableRights = ReturnType<typeof tableRights>;
