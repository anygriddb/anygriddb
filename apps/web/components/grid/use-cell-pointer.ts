import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
} from "react";
import type { Cell, GridSelection } from "./selection";

/**
 * What the pointer does on cells: a press makes a cell active (with Shift,
 * stretches the selection to it), a drag selects a range, and a drag from
 * the fill handle fills down to where it is let go.
 */
export function useCellPointer(input: {
  selection: GridSelection;
  scroller: RefObject<HTMLDivElement | null>;
  applyFill: (to: number) => Promise<void>;
}): {
  onPointerDown: (event: ReactPointerEvent, cell: Cell) => void;
  onPointerEnter: (cell: Cell) => void;
} {
  const { selection, applyFill } = input;
  const dragging = useRef(false);

  useEffect(() => {
    const up = () => {
      dragging.current = false;
      const { fillTo } = selection.getState();
      if (fillTo === null) return;
      selection.update({ fillTo: null });
      void applyFill(fillTo);
    };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, [selection, applyFill]);

  function onPointerDown(event: ReactPointerEvent, cell: Cell) {
    if (event.button !== 0) return;
    const { active, anchor, editing } = selection.getState();
    input.scroller.current?.focus({ preventScroll: true });
    // A row kept drawn for its edit, which the view no longer holds.
    if (cell.r < 0) {
      selection.update({ editing: null });
      return;
    }
    if (event.shiftKey && active) {
      selection.update({ anchor: anchor ?? active, active: cell });
      return;
    }
    const leaving =
      editing && (editing.cell.r !== cell.r || editing.cell.c !== cell.c);
    selection.update({
      anchor: null,
      active: cell,
      ...(leaving ? { editing: null } : {}),
    });
    dragging.current = true;
  }

  function onPointerEnter(cell: Cell) {
    if (cell.r < 0) return;
    const { active, anchor, fillTo } = selection.getState();
    const range = selection.getRange();
    if (fillTo !== null && range) {
      selection.update({ fillTo: Math.max(range.r2, cell.r) });
      return;
    }
    if (dragging.current && active) {
      selection.update({ anchor: anchor ?? active, active: cell });
    }
  }

  return { onPointerDown, onPointerEnter };
}
