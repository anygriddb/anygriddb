import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// A control's hint is the shared `Tooltip`, which the keyboard opens as
// the pointer does; a native `title` shows to the pointer alone, late, and
// in the browser's own look. `title` stays on text nothing can focus, on a
// frame (which it names), and on a control drawn once per cell, where a
// tooltip each would weigh on the grid.

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const FOLDERS = ["apps/web/app", "apps/web/components"];
const FOCUSABLE = new Set([
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "Button",
  "Checkbox",
  "DropdownMenuTrigger",
  "Input",
  "Link",
  "ToolButton",
]);
/** A value's control, drawn once per cell. */
const PER_CELL = new Set(["apps/web/components/fields/cell-value.tsx"]);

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
 * The elements of a source that carry a native `title` and take the
 * keyboard: the tag a `title=` belongs to is the last one opened before
 * it, outside braces.
 */
function focusableTitles(source: string): string[] {
  return [...source.matchAll(/(?<![\w.])title=/g)].flatMap((found) => {
    let depth = 0;
    let at = found.index - 1;
    for (; at > 0; at -= 1) {
      const char = source[at];
      if (char === "}") depth += 1;
      else if (char === "{") depth -= 1;
      else if (
        char === "<" &&
        depth === 0 &&
        /[A-Za-z]/.test(source[at + 1] ?? "")
      )
        break;
    }
    const tag = /^<([\w.]+)/.exec(source.slice(at))?.[1] ?? "";
    if (!FOCUSABLE.has(tag)) return [];
    const line = source.slice(0, found.index).split("\n").length;
    return [`line ${String(line)}: <${tag}>`];
  });
}

describe("focusableTitles", () => {
  it("finds a native title on a button or a link", () => {
    expect(
      focusableTitles(
        '<Button\n  onClick={() => go({ a: 1 })}\n  title="Copy">',
      ),
    ).toEqual(["line 3: <Button>"]);
    expect(focusableTitles('<Link to="/" title={name}>')).toEqual([
      "line 1: <Link>",
    ]);
  });

  it("leaves text, a frame, and a component's own title prop", () => {
    expect(focusableTitles("<span title={full}>{short}</span>")).toEqual([]);
    expect(focusableTitles('<iframe title="Preview" src={url} />')).toEqual([]);
    expect(focusableTitles("<NotebookPage title={t`Home`}>")).toEqual([]);
  });
});

describe("the app's controls", () => {
  it("say their hint with Tooltip, not a native title", () => {
    const found = FOLDERS.flatMap((folder) =>
      sources(join(ROOT, folder))
        .filter((path) => !PER_CELL.has(relative(ROOT, path)))
        .flatMap((path) =>
          focusableTitles(readFileSync(path, "utf8")).map(
            (line) => `${relative(ROOT, path)}: ${line}`,
          ),
        ),
    );
    expect(found).toEqual([]);
  });
});
