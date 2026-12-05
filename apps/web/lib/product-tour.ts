/**
 * Whether the product tour was finished or skipped in this browser, as
 * the grid's tips and the theme are kept: once done, it stays so on
 * every table.
 */
const STORAGE_KEY = "ag_product_tour";

type TourStorage = Pick<Storage, "getItem" | "setItem">;

/** Finished on this page, even where the browser keeps nothing. */
let doneHere = false;

function browserStorage(): TourStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function productTourDone(
  storage: TourStorage | undefined = browserStorage(),
): boolean {
  if (doneHere) return true;
  try {
    return storage?.getItem(STORAGE_KEY) === "done";
  } catch {
    return false;
  }
}

export function finishProductTour(
  storage: TourStorage | undefined = browserStorage(),
): void {
  doneHere = true;
  try {
    storage?.setItem(STORAGE_KEY, "done");
  } catch {
    // Storage can be blocked: the tour stays finished until the page reloads.
  }
}
