import { expect, it } from "vitest";
import { compilerChanges } from "./react-compiler.test-helpers";

it("compiles every component and hook of part 3 but those listed", async () => {
  expect(await compilerChanges(3)).toEqual({ givenUp: [], compiledSince: [] });
}, 120_000);
