import { type RefObject, useRef, useState } from "react";
import type { CatalogColumn } from "../../lib/types";
import type { Cell } from "./selection";

/**
 * A field's menu, and the width it asks for, opened from a cell by the
 * keyboard. When either ends, the keyboard comes back to the grid, unless
 * a dialog the menu opened has taken it.
 */
export function useCellMenus(input: {
  scroller: RefObject<HTMLDivElement | null>;
  scrollTo: (cell: Cell) => void;
}): {
  openFieldMenu: (cell: Cell) => void;
  menuClosed: () => void;
  askedWidth: CatalogColumn | null;
  askWidth: (column: CatalogColumn) => void;
  widthClosed: () => void;
} {
  const { scroller } = input;
  const openedFromCell = useRef(false);
  const widthFromCell = useRef(false);
  const [askedWidth, setAskedWidth] = useState<CatalogColumn | null>(null);

  function focusGridIfFree() {
    const held = document.activeElement;
    if (
      held === document.body ||
      (held instanceof HTMLElement && held.closest('[role="columnheader"]'))
    ) {
      scroller.current?.focus({ preventScroll: true });
    }
  }

  function openFieldMenu(cell: Cell) {
    input.scrollTo(cell);
    requestAnimationFrame(() => {
      const trigger = scroller.current?.querySelector<HTMLElement>(
        `[role="columnheader"][aria-colindex="${String(cell.c + 2)}"] button[aria-haspopup]`,
      );
      if (!trigger) return;
      openedFromCell.current = true;
      // As the key opens a menu from its button: on its first entry.
      trigger.focus();
      trigger.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  }

  function menuClosed() {
    if (!openedFromCell.current) return;
    requestAnimationFrame(() => {
      openedFromCell.current = false;
      focusGridIfFree();
    });
  }

  function askWidth(column: CatalogColumn) {
    widthFromCell.current = openedFromCell.current;
    setAskedWidth(column);
  }

  function widthClosed() {
    setAskedWidth(null);
    if (!widthFromCell.current) return;
    widthFromCell.current = false;
    requestAnimationFrame(focusGridIfFree);
  }

  return { openFieldMenu, menuClosed, askedWidth, askWidth, widthClosed };
}
