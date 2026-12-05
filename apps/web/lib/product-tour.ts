import { browserFlag } from "./browser-flag";

/**
 * Whether the product tour was finished or skipped in this browser, as
 * the grid's tips and the theme are kept: once done, it stays so on
 * every table.
 */
const tour = browserFlag("ag_product_tour", "done");

export const productTourDone = tour.isSet;
export const finishProductTour = tour.set;
