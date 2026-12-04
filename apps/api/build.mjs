// Bundles the API for production: our code and the workspace packages
// (TypeScript sources) go into dist/index.js, dist/import-worker.js,
// dist/script-runner.js, and dist/cli.js (the operator commands, split in
// chunks beside it); npm packages stay external and are installed next to
// them, native ones included.
import { execFileSync } from "node:child_process";
import { cp, readFile, rm } from "node:fs/promises";
import { builtinModules, isBuiltin } from "node:module";
import { build } from "esbuild";

const manifest = JSON.parse(await readFile("package.json", "utf8"));
const declared = new Set(Object.keys(manifest.dependencies ?? {}));

// Which AnyGridDB the bundle is (ADR 0048): the root package.json's
// version, the commit (ANYGRIDDB_COMMIT, else the checkout's when git
// answers), and when it was built. A release build names its version in
// ANYGRIDDB_VERSION: it must be package.json's.
const { version } = JSON.parse(await readFile("../../package.json", "utf8"));
if (typeof version !== "string") {
  console.error("The root package.json has no version.");
  process.exit(1);
}
const wanted = process.env.ANYGRIDDB_VERSION?.replace(/^v/, "");
if (wanted && wanted !== version) {
  console.error(
    `ANYGRIDDB_VERSION is ${wanted}, but package.json says ${version}.`,
  );
  process.exit(1);
}
function checkoutCommit() {
  try {
    return (
      execFileSync(
        "git", // NOSONAR: a build step, run with the developer's own tools
        ["rev-parse", "HEAD"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ).trim() || null
    );
  } catch {
    return null;
  }
}
const commit =
  process.env.ANYGRIDDB_COMMIT?.trim().toLowerCase() || checkoutCommit();
if (commit !== null && !/^[0-9a-f]{7,64}$/.test(commit)) {
  console.error(`ANYGRIDDB_COMMIT is not a commit hash: ${commit}`);
  process.exit(1);
}
const buildInfo = { version, commit, builtAt: new Date().toISOString() };

await rm("dist", { recursive: true, force: true });

const options = {
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  sourcemap: true,
  metafile: true,
  // Its own summary marks a file over a megabyte with a warning sign, a
  // hint meant for what a browser downloads: the sizes are printed below.
  logLevel: "warning",
  define: {
    // The migrations ship in dist/migrations, next to the bundle.
    __ANYGRID_MIGRATIONS__: JSON.stringify("./migrations"),
    __ANYGRID_BUILD__: JSON.stringify(buildInfo),
  },
  plugins: [
    {
      name: "external-packages",
      setup(context) {
        // A bare specifier is an npm package, except our own workspace.
        context.onResolve({ filter: /^[^./]/ }, (args) =>
          args.path.startsWith("@anygriddb/")
            ? undefined
            : { path: args.path, external: true },
        );
      },
    },
  ],
};
const server = await build({
  ...options,
  // The import parser runs in a worker thread of its own (ADR 0025), and
  // an automation's scripts in a process of their own (ADR 0099).
  entryPoints: {
    index: "src/index.ts",
    "import-worker": "src/import-worker.ts",
    "script-runner": "src/automation-scripts/runner.ts",
  },
});
// Split, so that a command loads what it needs when it is asked for: the
// container's health check runs `anygriddb health` every few seconds. The
// chunks sit beside the other files, which some commands find from their
// own place (the migrations, the script runner).
const cli = await build({
  ...options,
  entryPoints: { cli: "src/cli.ts" },
  splitting: true,
});
const outputs = { ...server.metafile.outputs, ...cli.metafile.outputs };

// What dist/cli.js loads before it runs a line: the files it imports, and
// theirs. A package there is loaded by every health check.
const atStart = new Set();
const reached = new Set();
const pending = ["dist/cli.js"];
while (pending.length > 0) {
  const file = pending.pop();
  if (reached.has(file)) continue;
  reached.add(file);
  for (const entry of outputs[file]?.imports ?? []) {
    if (entry.kind !== "import-statement") continue;
    if (!entry.external) pending.push(entry.path);
    else if (!isBuiltin(entry.path)) atStart.add(entry.path);
  }
}
if (atStart.size > 0) {
  console.error(
    `dist/cli.js loads packages before any command needs them: ${[...atStart].join(", ")}`,
  );
  process.exit(1);
}

// Every package the bundle imports must be a dependency of this package,
// or the production install would leave it out.
const builtins = new Set(builtinModules);
const missing = new Set();
for (const output of Object.values(outputs)) {
  for (const entry of output.imports) {
    if (!entry.external) continue;
    const specifier = entry.path.replace(/^node:/, "");
    if (
      builtins.has(specifier.split("/")[0]) ||
      entry.path.startsWith("node:")
    ) {
      continue;
    }
    const parts = entry.path.split("/");
    const name = entry.path.startsWith("@")
      ? parts.slice(0, 2).join("/")
      : parts[0];
    if (!declared.has(name)) missing.add(name);
  }
}
if (missing.size > 0) {
  console.error(`Undeclared runtime packages: ${[...missing].join(", ")}`);
  process.exit(1);
}

await cp("../../packages/db/migrations", "dist/migrations", {
  recursive: true,
});

for (const [file, output] of Object.entries(outputs)) {
  if (file.endsWith(".map")) continue;
  console.log(`  ${file.padEnd(28)} ${(output.bytes / 1024).toFixed(1)} kB`);
}
