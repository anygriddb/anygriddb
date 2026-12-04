import type { Parameters } from "fast-check";

/**
 * How a property is run: a fixed seed and a few hundred cases by default,
 * so that a run is the same everywhere; `FC_SEED` and `FC_NUM_RUNS` to
 * search further on a bench. A failure prints its seed, its path and the
 * smallest counterexample found, which replay it.
 */
export function propertyRuns<T>(runs: number): Parameters<T> {
  const seed = Number(process.env.FC_SEED ?? 20_261_204);
  const asked = Number(process.env.FC_NUM_RUNS ?? runs);
  return {
    seed: Number.isSafeInteger(seed) ? seed : 20_261_204,
    numRuns: Number.isSafeInteger(asked) && asked > 0 ? asked : runs,
  };
}

/** A property's time: the usual, or an hour when a bench asks for more runs. */
export const PROPERTY_TIMEOUT =
  process.env.FC_NUM_RUNS === undefined ? 30_000 : 3_600_000;
