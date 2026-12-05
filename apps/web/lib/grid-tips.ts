import { browserFlag } from "./browser-flag";

/**
 * Whether the grid's tips were hidden in this browser, as the theme and
 * the language are kept: once hidden, they stay so on every table.
 */
const tips = browserFlag("ag_grid_tips", "hidden");

export const gridTipsHidden = tips.isSet;
export const hideGridTips = tips.set;
