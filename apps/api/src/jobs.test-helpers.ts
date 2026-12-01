/** For tests that call a job's runner, or run a job, by themselves. */
import type { FileStore } from "./files/index.js";
import type { NoteMade } from "./jobs.js";

/** A runner called with no job in the database: what it makes is not noted. */
export const unnoted = (): NoteMade => () => Promise.resolve();

/** For a job that keeps no file: any use of the store fails the test. */
export const noFiles = new Proxy({} as FileStore, {
  get: (_store, name) => {
    throw new Error(`unexpected use of the file store: ${String(name)}`);
  },
});
