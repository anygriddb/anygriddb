import { useSyncExternalStore } from "react";

/** Under this width the navigation folds away: a phone, a narrow window. */
const NARROW_SCREEN = "(max-width: 767px)";

/**
 * Under this width a table's bar folds the view's settings behind one
 * button: beside the navigation, the whole bar no longer holds on one
 * line, and a second one is taken from the rows.
 */
export const FOLDED_TOOLS = "(max-width: 1279px)";

/** A media query, to follow with `useSyncExternalStore`. */
export function watched(query: string) {
  return {
    subscribe: (onChange: () => void): (() => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    matches: () => window.matchMedia(query).matches,
  };
}

const narrowScreen = watched(NARROW_SCREEN);
const foldedTools = watched(FOLDED_TOOLS);

/**
 * Where the navigation stands: beside the page on a wide screen; on a
 * narrow one, folded away, or open over the page.
 */
export type NavigationMode = "docked" | "closed" | "open";

/**
 * The navigation is open only on the page it was opened on, so going to
 * another page closes it, and a wide screen never has it open or closed.
 */
export function navigationMode(
  narrow: boolean,
  openedOn: string | null,
  page: string,
): NavigationMode {
  if (!narrow) return "docked";
  return openedOn === page ? "open" : "closed";
}

/** Whether the window is narrow now; follows the window as it changes. */
export function useNarrowScreen(): boolean {
  return useSyncExternalStore(
    narrowScreen.subscribe,
    narrowScreen.matches,
    () => false,
  );
}

/** Whether a table's bar folds the view's settings, now. */
export function useFoldedTools(): boolean {
  return useSyncExternalStore(
    foldedTools.subscribe,
    foldedTools.matches,
    () => false,
  );
}
