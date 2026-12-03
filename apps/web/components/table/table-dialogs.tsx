import type { CatalogColumn, CatalogTable } from "../../lib/types";
import { FieldEditor, type FieldEditorTarget } from "../fields/field-editor";
import { AutomationsDialog } from "./automations-dialog";
import { CircuitEditor } from "./circuit-editor";
import { DeleteFieldDialog } from "./delete-field-dialog";
import { ImportDialog } from "./import-dialog";
import { RowTrashDialog } from "./row-trash-dialog";
import type { ReasonAnswer } from "./use-reason";

/** The dialog a table's page has open: one at a time, each modal. */
export type TableDialog =
  | { kind: "field"; target: FieldEditorTarget }
  | { kind: "delete-field"; column: CatalogColumn }
  | { kind: "circuit" }
  | { kind: "automations" }
  | { kind: "import" }
  | { kind: "trash" };

/**
 * The dialog the page opened, with what it changes read again once it
 * is done: the catalog, the rows, or both.
 */
export function TableDialogs(props: {
  dialog: TableDialog | null;
  onClose: () => void;
  table: CatalogTable;
  tables: readonly CatalogTable[];
  /** Whether the person may add fields to the table (an import's columns). */
  canManage: boolean;
  removeField: (column: CatalogColumn) => Promise<void>;
  readCatalog: () => Promise<void>;
  refreshRows: () => void;
  /** Asks why, for a restore out of the trash. */
  askReason: () => Promise<ReasonAnswer>;
}) {
  const { dialog, onClose, table } = props;
  switch (dialog?.kind) {
    case undefined:
      return null;
    case "field":
      return (
        <FieldEditor
          open
          onOpenChange={(open) => !open && onClose()}
          target={dialog.target}
          table={table}
          tables={props.tables}
        />
      );
    case "delete-field":
      return (
        <DeleteFieldDialog
          column={dialog.column}
          onClose={onClose}
          onDelete={props.removeField}
        />
      );
    case "circuit":
      return <CircuitEditor tableId={table.id} onClose={onClose} />;
    case "automations":
      return <AutomationsDialog onClose={onClose} />;
    case "import":
      return (
        <ImportDialog
          open
          onOpenChange={(open) => !open && onClose()}
          target={{
            kind: "existing",
            tableId: table.id,
            columns: table.columns,
            canManage: props.canManage,
            external: table.external !== null,
          }}
          onDone={() => {
            void props.readCatalog();
            props.refreshRows();
          }}
        />
      );
    case "trash":
      return (
        <RowTrashDialog
          tableId={table.id}
          askReason={props.askReason}
          onClose={onClose}
          onRestored={props.refreshRows}
        />
      );
  }
}
