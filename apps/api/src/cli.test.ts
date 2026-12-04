import { isBuiltin } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const here = fileURLToPath(new URL(".", import.meta.url));

/**
 * Bundles an entry split, as the build does the CLI, and names the
 * packages it loads before running a line: those its files import, and
 * theirs, leaving out what a command imports when it runs.
 */
async function packagesAtStart(source: string): Promise<string[]> {
  const { metafile } = await build({
    stdin: { contents: source, resolveDir: here, loader: "ts" },
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "node",
    target: "node26",
    packages: "external",
    outdir: "out",
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  const found = new Set<string>();
  const reached = new Set<string>();
  const pending = ["out/stdin.js"];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (reached.has(file)) continue;
    reached.add(file);
    for (const entry of metafile.outputs[file]?.imports ?? []) {
      if (entry.kind !== "import-statement") continue;
      if (!entry.external) pending.push(entry.path);
      else if (!isBuiltin(entry.path)) found.add(entry.path);
    }
  }
  return [...found].sort();
}

describe("the CLI's start", () => {
  it("loads no package, so a container's health check stays light", async () => {
    await expect(packagesAtStart(`import "./cli.js";`)).resolves.toEqual([]);
  });

  it("would show one the commands load, were they imported from the start", async () => {
    const loaded = await packagesAtStart(`import "./cli-commands.js";`);
    expect(loaded).toContain("@anygriddb/db");
    expect(loaded).toContain("zod");
  });
});
