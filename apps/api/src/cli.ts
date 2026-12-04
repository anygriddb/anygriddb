/**
 * `anygriddb`, the operator commands (`cli-commands.ts` lists them).
 *
 * A container asks `anygriddb health` every few seconds, beside the API:
 * it loads the probe alone, some 50 MiB, where the other commands bring
 * PostgreSQL's client and the drivers of every client engine, some 145.
 * They load only when one of them is asked for. The build splits the
 * bundle here and refuses one whose start loads any package.
 */
import { healthAuthorities, probeHealth, publicHost } from "./health-probe.js";

async function health(): Promise<number> {
  const port = Number(process.env.PORT ?? "4000");
  return probeHealth({
    port,
    host: publicHost(process.env, port),
    ca: await healthAuthorities(process.env),
    say: (reason) => process.stderr.write(`${reason}\n`),
  });
}

const argv = process.argv.slice(2);
process.exitCode =
  argv.length === 1 && argv[0] === "health"
    ? await health()
    : await (await import("./cli-commands.js")).main(argv);
