/**
 * What is written off the scale of docs/brand.md: a text size or a
 * z-index given as a value (`text-[13px]`, `z-[7]`, `z-40`), or a text
 * step the theme does not have (`text-lg`, `text-2xl`). The scale's
 * steps are named in packages/ui/src/styles.css: `micro`, `xs`, `sm`,
 * `base`, `title`, `display` for type, `z-lifted` to `z-menu` for
 * stacking. A size the scale lacks is added to it, not written by hand.
 */
const OFF_SCALE = [
  /(?<![\w-])text-\[\d/,
  /(?<![\w-])text-(?:lg|xl|[2-9]xl)(?![\w-])/,
  /(?<![\w-])-?z-(?:\[[^\]]*\]|\d+)(?![\w-])/,
];

/** The files the scale holds: the app's and the shared controls' sources. */
export const SCALE_CHECKED = [
  /^apps\/web\/(?:app|components|lib)\/.*\.tsx?$/,
  /^packages\/ui\/src\/.*\.(?:tsx?|css)$/,
];

/** The lines of `text` that write a size or a stacking off the scale. */
export function offScaleIn(text) {
  return text
    .split("\n")
    .flatMap((line, index) =>
      OFF_SCALE.some((pattern) => pattern.test(line)) ? [index + 1] : [],
    );
}
