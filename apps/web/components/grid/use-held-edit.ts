import { useLingui } from "@lingui/react/macro";
import type { Virtualizer } from "@tanstack/react-virtual";
import { type RefObject, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { useCopy } from "../../lib/clipboard";
import type { CatalogColumn, RowItem } from "../../lib/types";
import { type GridItem, positionOf } from "./group-layout";
import type { GridSelection } from "./selection";
import type { RowsState } from "./use-rows";

/** The row being edited, as last seen, and where it was drawn. */
export type HeldEdit = { row: RowItem; index: number; top: number };

/**
 * The row being edited, as last seen: it stays drawn, and its editor
 * open, while it is out of the rows read or scrolled out of view. Rows
 * added or removed around it move it: the edit goes with it. A field or
 * a row that is gone ends the edit, with nothing written, and gives back
 * what was typed.
 */
export function useHeldEdit(input: {
  selection: GridSelection;
  columns: readonly CatalogColumn[];
  rows: RowsState;
  items: readonly GridItem[];
  visibleRowIndexes: readonly number[];
  rowVirtualizer: Virtualizer<HTMLDivElement, Element>;
  scroller: RefObject<HTMLDivElement | null>;
}): RefObject<HeldEdit | null> {
  const { selection, columns, rows, items, visibleRowIndexes } = input;
  const { t } = useLingui();
  const copy = useCopy();
  const editedRow = useRef<HeldEdit | null>(null);
  const askedAfter = useRef<number | null>(null);

  /** The edit can go nowhere: nothing is written, and the text comes back. */
  function giveUpEdit(rowId: string, reason: string) {
    if (selection.getState().editing?.rowId !== rowId) return;
    const text = selection.takeDraft().trim();
    // Gone before the keyboard moves: leaving an open editor saves it.
    // No cell stays active: the next keys would start an edit of whichever
    // row came to that place.
    flushSync(() =>
      selection.update({ editing: null, anchor: null, active: null }),
    );
    editedRow.current = null;
    input.scroller.current?.focus({ preventScroll: true });
    toast.warning(reason, {
      duration: Number.POSITIVE_INFINITY,
      ...(text
        ? {
            description: t`What you typed: ${text}`,
            action: { label: t`Copy`, onClick: () => copy(text) },
          }
        : {}),
    });
  }

  useLayoutEffect(() => {
    const { editing } = selection.getState();
    if (!editing) {
      editedRow.current = null;
      return;
    }
    const c = columns.findIndex((column) => column.name === editing.column);
    if (c < 0) {
      const { rowId } = editing;
      queueMicrotask(() =>
        giveUpEdit(
          rowId,
          t`The field you were editing is gone. Nothing was saved.`,
        ),
      );
      return;
    }
    const index = rows.indexOfRow(editing.rowId);
    const r = index === undefined ? -1 : positionOf(visibleRowIndexes, index);
    if (index !== undefined && r >= 0) {
      const row = rows.rowAt(index);
      const place = items.findIndex(
        (item) => item.type === "row" && item.index === index,
      );
      const top = input.rowVirtualizer.measurementsCache[place]?.start;
      if (row) {
        editedRow.current = {
          row,
          index,
          top: top ?? editedRow.current?.top ?? 0,
        };
      }
      selection.followEdit({ r, c });
      return;
    }
    if (askedAfter.current === rows.version) return;
    askedAfter.current = rows.version;
    const { rowId } = editing;
    void rows.rowExists(rowId).then((exists) => {
      if (exists === false) {
        giveUpEdit(
          rowId,
          t`The row you were editing was deleted. Nothing was saved.`,
        );
      }
    });
  });

  return editedRow;
}
