import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// A page, a list or a panel that waits draws the shape of what is coming,
// after 150 ms (`Loading` and the `Skeleton` shapes of packages/ui): a
// spinner in its place moved everything once the content came. A spinner
// stays for a control at work, drawn while a state of its own says so
// (`busy`, `creating`, jobs `active`), and for the app's very first load,
// before anything of it is known: the shell before the session, a public
// page before its link is read.

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const FOLDERS = ["apps/web/app", "apps/web/components"];
const FIRST_LOAD = new Set([
  "apps/web/components/shell/app-shell.tsx",
  "apps/web/components/public/public-base.tsx",
  "apps/web/components/public/public-view.tsx",
  // The gallery shows the control itself.
  "apps/web/components/dev/ui-gallery.tsx",
]);

function sources(folder: string, found: string[] = []): string[] {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) sources(path, found);
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) {
      found.push(path);
    }
  }
  return found;
}

/**
 * The spinners of a source that no state of work guards: what opens the
 * expression a spinner is drawn in (from the last `{` before it) names
 * no `busy`, `creating` or `active`.
 */
function idleSpinners(source: string): string[] {
  return [...source.matchAll(/<Spinner\b/g)].flatMap((found) => {
    const before = source.slice(0, found.index);
    const guard = before.slice(before.lastIndexOf("{"));
    if (/\b(busy|creating|active)\b/.test(guard)) return [];
    const line = before.split("\n").length;
    return [`line ${line}: ${guard.split("\n")[0]?.trim() ?? ""}`];
  });
}

describe("idleSpinners", () => {
  it("finds a spinner drawn while a page or a list waits", () => {
    expect(idleSpinners("  if (!data) {\n    return <Spinner />;")).toEqual([
      "line 2: {",
    ]);
    expect(
      idleSpinners("  {list.isLoading ? <Spinner /> : null}"),
    ).toHaveLength(1);
  });

  it("leaves a spinner in a control at work", () => {
    expect(
      idleSpinners(
        '  {busy ? <Spinner /> : <Plus className="h-4 w-4" aria-hidden />}',
      ),
    ).toEqual([]);
    expect(
      idleSpinners("  {busy === entry.id ? (\n    <Spinner />\n  ) : null}"),
    ).toEqual([]);
  });
});

describe("the app's pages, lists and panels", () => {
  it("wait with the shape of their content, not a spinner", () => {
    const found = FOLDERS.flatMap((folder) =>
      sources(join(ROOT, folder))
        .filter((path) => !FIRST_LOAD.has(relative(ROOT, path)))
        .flatMap((path) =>
          idleSpinners(readFileSync(path, "utf8")).map(
            (line) => `${relative(ROOT, path)}: ${line}`,
          ),
        ),
    );
    expect(found).toEqual([]);
  });
});
