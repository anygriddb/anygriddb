import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ClipboardEvent } from "react";
import { toast } from "sonner";
import { readingIn } from "../../lib/cell-reading";
import type { CatalogColumn, RowItem } from "../../lib/types";
import { useTable, type CellValue } from "../table/table-context";
import { copyBuffer } from "./copy-buffer";
import {
  copiedCells,
  isEditableColumn,
  parseClipboard,
  pasteWarnings,
  planPaste,
} from "./grid-clipboard";
import {
  clearUpdates,
  fillDownUpdates,
  fillSeriesUpdates,
  MAX_SERIES_ROWS,
} from "./grid-edits";
import type { GridSelection, Range } from "./selection";

/** Updates are sent this many rows at a time. */
const UPDATES_AT_ONCE = 500;

/**
 * What a range of the grid does to its cells: clear them, fill them down
 * or with a series, copy them, and take a paste. Each first reads the rows
 * it writes, those the page has not read yet included, and refuses with a
 * toast when they cannot be read.
 */
export function useRangeEdits(input: {
  selection: GridSelection;
  columns: readonly CatalogColumn[];
  /** How many rows the view shows, folded groups aside. */
  rowCount: number;
  /** The row shown at a place, if it is read. */
  rowAt: (position: number) => RowItem | undefined;
  /** Reads the rows shown from one place to another. */
  waitFor: (from: number, to: number) => Promise<boolean>;
  canEdit: boolean;
  /** Whether a paste may add the rows it needs below the last. */
  canInsert: boolean;
  onInsertRows: (rows: Array<Record<string, CellValue>>) => Promise<void>;
}) {
  const { t } = useLingui();
  const table = useTable();
  const { selection, columns, rowCount, rowAt, waitFor, canEdit } = input;

  function selectedRows(): RowItem[] {
    const range = selection.getRange();
    if (!range) return [];
    const list: RowItem[] = [];
    for (let r = range.r1; r <= range.r2; r += 1) {
      const row = rowAt(r);
      if (row) list.push(row);
    }
    return list;
  }

  /** The fields of a range, first to last. */
  const columnsOf = (range: Range) => columns.slice(range.c1, range.c2 + 1);

  /** The rows shown from one place to another, a hole for one not read. */
  const rowsBetween = (from: number, to: number) =>
    Array.from({ length: Math.max(to - from + 1, 0) }, (_, offset) =>
      rowAt(from + offset),
    );

  async function clearRange() {
    const range = selection.getRange();
    if (!range || !canEdit) return;
    const updates = clearUpdates(selectedRows(), columnsOf(range));
    if (updates.length > 0) await table.updateCells(updates);
  }

  async function fillDown(target: Range) {
    const ready = await waitFor(target.r1, target.r2);
    if (!ready) {
      toast.error(t`Could not load the rows to fill`);
      return;
    }
    const updates = fillDownUpdates(
      rowsBetween(target.r1, target.r2),
      columnsOf(target),
    );
    if (updates.length > 0) await table.updateCells(updates);
  }

  async function applyFill(to: number) {
    const held = selection.getState();
    const range = selection.getRange();
    if (!range) return;
    const count = to - range.r2;
    if (count <= 0) return;
    const ready = await waitFor(range.r1, range.r2 + count);
    if (!ready) {
      toast.error(t`Could not load the rows to fill`);
      return;
    }
    const updates = fillSeriesUpdates(
      selectedRows(),
      rowsBetween(range.r2 + 1, range.r2 + count),
      columnsOf(range),
    );
    if (updates.length > 0) await table.updateCells(updates);
    // The range grows over what it filled.
    selection.updateIfStill(held, {
      anchor: { r: range.r1, c: range.c1 },
      active: { r: range.r2 + count, c: range.c2 },
    });
  }

  /** How many rows under the selection a series can reach. */
  function seriesRoom() {
    const range = selection.getRange();
    if (!range || !columnsOf(range).some(isEditableColumn)) return 0;
    return Math.min(Math.max(rowCount - 1 - range.r2, 0), MAX_SERIES_ROWS);
  }

  /** The range's text, its stored cells kept for a paste in this tab. */
  function copyRange(range: Range): string {
    const { text, cells } = copiedCells(
      selectedRows(),
      columnsOf(range),
      table.locale,
      table.people,
    );
    copyBuffer.keep(text, cells);
    return text;
  }

  function onCopy(event: ClipboardEvent<HTMLDivElement>) {
    const range = selection.getRange();
    if (selection.getState().editing || !range) return;
    event.preventDefault();
    const text = copyRange(range);
    event.clipboardData.setData("text/plain", text);
    const cells = (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1);
    toast.success(
      plural(cells, { one: "# cell copied", other: "# cells copied" }),
    );
  }

  /** The rows a paste writes, from its first: none when one cannot be read. */
  async function pasteRows(
    start: number,
    needed: number,
  ): Promise<RowItem[] | null> {
    const end = Math.min(start + needed - 1, Math.max(rowCount - 1, 0));
    if (end >= start && !(await waitFor(start, end))) return null;
    const loaded: RowItem[] = [];
    for (let r = start; r < start + needed; r += 1) {
      const row = rowAt(r);
      if (row) loaded[r - start] = row;
      else if (r < rowCount) return null;
    }
    return loaded;
  }

  async function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    const held = selection.getState();
    const { active, editing } = held;
    const range = selection.getRange();
    if (editing || !active || !canEdit) return;
    event.preventDefault();
    const pasted = event.clipboardData.getData("text/plain");
    const matrix = parseClipboard(pasted);
    const exact = copyBuffer.recall(pasted);
    const start = range ? { r: range.r1, c: range.c1 } : active;
    const needed = Math.max(matrix.length, range ? range.r2 - range.r1 + 1 : 1);
    const loadedRows = await pasteRows(start.r, needed);
    if (!loadedRows) {
      toast.error(t`Could not load the rows to paste into`);
      return;
    }
    const people = [...table.people.values()];
    const plan = planPaste({
      matrix,
      exact,
      reading: readingIn(table.locale),
      canInsert: input.canInsert,
      rows: loadedRows,
      columns,
      startRow: 0,
      startColumn: start.c,
      range: range
        ? { rows: range.r2 - range.r1 + 1, columns: range.c2 - range.c1 + 1 }
        : undefined,
      resolveUser: (text) =>
        people.find(
          (person) => person.displayName.toLowerCase() === text.toLowerCase(),
        )?.id,
    });
    for (let index = 0; index < plan.updates.length; index += UPDATES_AT_ONCE) {
      await table.updateCells(
        plan.updates.slice(index, index + UPDATES_AT_ONCE),
      );
    }
    if (plan.inserts.length > 0) {
      await input.onInsertRows(plan.inserts);
    }
    for (const warning of pasteWarnings(plan)) toast.warning(warning);
    // What was pasted becomes the selection.
    selection.updateIfStill(held, {
      anchor: start,
      active: {
        r: start.r + Math.max(matrix.length, 1) - 1,
        c: Math.min(columns.length - 1, start.c + (matrix[0]?.length ?? 1) - 1),
      },
    });
  }

  return {
    selectedRows,
    clearRange,
    fillDown,
    applyFill,
    seriesRoom,
    copyRange,
    onCopy,
    onPaste,
  };
}
