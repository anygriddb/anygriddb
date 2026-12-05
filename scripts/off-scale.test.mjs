import assert from "node:assert/strict";
import { test } from "node:test";
import { offScaleIn, SCALE_CHECKED } from "./off-scale.mjs";

test("finds a size or a stacking written as a value", () => {
  const text = [
    '<span className="text-[13px] leading-5">',
    'const PINNED = "sticky left-0 z-[1] bg-card";',
    '"fixed inset-0 z-40 bg-black/40"',
    '<h1 className="text-2xl font-semibold">',
    'cn("focus-visible:z-50", open && "md:text-lg")',
    '"absolute -z-10"',
  ].join("\n");
  assert.deepEqual(offScaleIn(text), [1, 2, 3, 4, 5, 6]);
});

test("lets through the scale's names and what is no size", () => {
  const text = [
    '<span className="text-micro text-xs text-sm text-base">',
    '<h1 className="text-title">',
    '<p className="text-display z-menu z-sticky focus-visible:z-menu">',
    '"text-[var(--ag-series-7)] border-[var(--ag-series-7)]"',
    "z-index: 40;",
    'const size = "xl";',
    '"maze-12 text-large"',
  ].join("\n");
  assert.deepEqual(offScaleIn(text), []);
});

test("holds the app's and the shared controls' sources, not their tests", () => {
  const held = (path) => SCALE_CHECKED.some((pattern) => pattern.test(path));
  assert.equal(held("apps/web/components/grid/grid-cell.tsx"), true);
  assert.equal(held("apps/web/lib/format.ts"), true);
  assert.equal(held("packages/ui/src/styles.css"), true);
  assert.equal(held("apps/web/e2e/table.spec.ts"), false);
  assert.equal(held("apps/api/src/mail.ts"), false);
});
