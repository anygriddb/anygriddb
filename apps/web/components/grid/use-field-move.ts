import type { Virtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef } from "react";
import type { CatalogColumn } from "../../lib/types";
import { placeAfterMove } from "../table/column-layout";
import type { GridSelection } from "./selection";

/**
 * Moves a field to the place of another. Once the view has it at its new
 * place, the page shows it there, and the active cell stays on it.
 */
export function useFieldMove(input: {
  columns: readonly CatalogColumn[];
  frozenCount: number;
  columnVirtualizer: Virtualizer<HTMLDivElement, Element>;
  selection: GridSelection;
  onReorder: (from: string, to: string) => void;
}): (from: string, to: string) => void {
  const { columns, frozenCount, columnVirtualizer, selection } = input;
  const movedField = useRef<{
    name: string;
    from: number;
    active: boolean;
  } | null>(null);
  useEffect(() => {
    const moved = movedField.current;
    if (!moved) return;
    const index = columns.findIndex((column) => column.name === moved.name);
    if (index === moved.from) return;
    movedField.current = null;
    if (index < 0) return;
    if (index >= frozenCount) {
      columnVirtualizer.scrollToIndex(index - frozenCount, { align: "auto" });
    }
    const { active } = selection.getState();
    if (moved.active && active) {
      selection.update({ anchor: null, active: { r: active.r, c: index } });
    }
  }, [columns, frozenCount, columnVirtualizer, selection]);

  return function reorderField(from: string, to: string) {
    const index = columns.findIndex((column) => column.name === from);
    // A drop that changes nothing leaves nothing to follow later.
    movedField.current =
      placeAfterMove(columns, from, to) === index
        ? null
        : {
            name: from,
            from: index,
            active: selection.getState().active?.c === index,
          };
    input.onReorder(from, to);
  };
}
