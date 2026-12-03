import { useLingui } from "@lingui/react/macro";
import type { KeyboardEvent, RefObject } from "react";
import { toast } from "sonner";
import { focusOutside } from "../../lib/tab-out";
import type { CatalogColumn, RowItem } from "../../lib/types";
import { editingOf, opensPanel } from "../fields/field-editing";
import { rowLets } from "../record/row-status-model";
import { useTable } from "../table/table-context";
import { isEditableColumn, isEditableLink } from "./grid-clipboard";
import type { EditDirection } from "./grid-cell";
import { gridKeyAction, togglesCheckbox } from "./grid-keys";
import type { Cell, GridSelection, Range } from "./selection";

/**
 * What the grid's own keys do: move the active cell or stretch the
 * selection, start an edit, open a row or a field's menu, clear or fill a
 * range. The selection is read when a key is pressed, never while drawing.
 */
export function useGridKeys(input: {
  selection: GridSelection;
  columns: readonly CatalogColumn[];
  /** How many rows the view shows, folded groups aside. */
  rowCount: number;
  rowAt: (position: number) => RowItem | undefined;
  scroller: RefObject<HTMLDivElement | null>;
  scrollTo: (cell: Cell) => void;
  canEdit: boolean;
  clearRange: () => Promise<void>;
  fillDown: (range: Range) => Promise<void>;
  openFieldMenu: (cell: Cell) => void;
}): {
  startEdit: (cell: Cell, text?: string) => void;
  endEdit: (done: Cell, direction: EditDirection) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
} {
  const { selection, columns, rowCount, rowAt, scrollTo } = input;
  const { t } = useLingui();
  const table = useTable();

  function move(cell: Cell, extend: boolean) {
    const { active, anchor } = selection.getState();
    const next = {
      r: Math.max(0, Math.min(rowCount - 1, cell.r)),
      c: Math.max(0, Math.min(columns.length - 1, cell.c)),
    };
    selection.update({
      anchor: extend ? (anchor ?? active) : null,
      active: next,
    });
    scrollTo(next);
  }

  function startEdit(cell: Cell, text?: string) {
    const column = columns[cell.c];
    const row = rowAt(cell.r);
    if (
      !column ||
      !row ||
      !input.canEdit ||
      (!isEditableColumn(column) && !isEditableLink(column))
    )
      return;
    if (!rowLets(row, table.states, { fields: [column.name] })) {
      toast.error(t`Row locked`);
      return;
    }
    if (editingOf(column.fieldType).by === "checkbox") {
      if (!togglesCheckbox(text)) return;
      void table.updateCells([
        {
          rowId: row.id,
          values: { [column.name]: !row[column.name as keyof RowItem] },
        },
      ]);
      return;
    }
    selection.update({
      editing: {
        rowId: row.id,
        column: column.name,
        cell,
        text: opensPanel(column.fieldType) ? undefined : text,
      },
    });
  }

  function endEdit(done: Cell, direction: EditDirection) {
    // Where the row now stands, if it moved while it was edited.
    const cell = selection.getState().editing?.cell ?? done;
    selection.update({ editing: null });
    input.scroller.current?.focus({ preventScroll: true });
    if (direction === "down") move({ r: cell.r + 1, c: cell.c }, false);
    if (direction === "right") move({ r: cell.r, c: cell.c + 1 }, false);
    if (direction === "left") move({ r: cell.r, c: cell.c - 1 }, false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Keys pressed on a control the grid holds (a field's menu, the line
    // that adds a row) are that control's: only the grid's own drive it.
    if (event.target !== event.currentTarget) return;
    const { active, editing } = selection.getState();
    if (editing) return;
    const action = gridKeyAction(event, {
      active,
      rows: rowCount,
      columns: columns.length,
    });
    if (!action || !active) {
      if (action?.kind === "move") {
        event.preventDefault();
        move(action.cell, action.extend);
      }
      return;
    }
    const range = selection.getRange();
    switch (action.kind) {
      case "move":
        event.preventDefault();
        move(action.cell, action.extend);
        return;
      case "leave":
        // The key is the browser's unless the grid found where to go.
        if (focusOutside(event.currentTarget, action.backward)) {
          event.preventDefault();
        }
        return;
      case "edit":
        event.preventDefault();
        startEdit(active, action.text);
        return;
      case "open": {
        event.preventDefault();
        const row = rowAt(active.r);
        if (row) table.openRecord(row.id);
        return;
      }
      case "deselect":
        selection.update({ anchor: null });
        return;
      case "clear":
        event.preventDefault();
        void input.clearRange();
        return;
      case "fillDown":
        event.preventDefault();
        if (range) void input.fillDown(range);
        return;
      case "fieldMenu":
        event.preventDefault();
        input.openFieldMenu(active);
        return;
      case "selectAll":
        event.preventDefault();
        selection.update({
          anchor: { r: 0, c: 0 },
          active: { r: rowCount - 1, c: columns.length - 1 },
        });
        return;
    }
  }

  return { startEdit, endEdit, onKeyDown };
}
