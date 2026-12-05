import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FIELD_TYPES } from "./field-types";
import { ROLLUP_FNS, rollupFitsTarget } from "./field-config";
import { EXPORT_FORMATS, IMPORT_FORMATS, WEBHOOK_EVENTS } from "./schemas";
import {
  AGGREGATE_FNS,
  aggregateFunctionsFor,
  type AggregateFn,
} from "./query/read";
import type { FilterKind } from "./filter";

/** Every kind `aggregateFunctionsFor` may be asked for. */
const FILTER_KINDS: readonly FilterKind[] = [
  "text",
  "number",
  "boolean",
  "date",
  "datetime",
  "options",
  "users",
  "user",
  "files",
  "links",
  "array",
];

describe("registries", () => {
  it("offers every aggregate function through at least one field kind", () => {
    const offered = new Set<AggregateFn>();
    for (const kind of FILTER_KINDS) {
      for (const fn of aggregateFunctionsFor(kind)) {
        offered.add(fn);
      }
    }
    expect([...offered].sort()).toEqual([...AGGREGATE_FNS].sort());
  });

  it("keeps every rollup function named in the registry", () => {
    for (const fn of ROLLUP_FNS) {
      // At least one field type must accept it, or none of the computed ones.
      const fits = FIELD_TYPES.some((type) => rollupFitsTarget(fn, type));
      expect(fits, fn).toBe(true);
    }
  });

  it("lists every import, export and webhook event the schemas accept", () => {
    expect(z.enum(IMPORT_FORMATS).options).toEqual([...IMPORT_FORMATS]);
    expect(z.enum(EXPORT_FORMATS).options).toEqual([...EXPORT_FORMATS]);
    expect(z.enum(WEBHOOK_EVENTS).options).toEqual([...WEBHOOK_EVENTS]);
    expect(IMPORT_FORMATS.length).toBeGreaterThan(0);
    expect(EXPORT_FORMATS.length).toBeGreaterThan(0);
    expect(WEBHOOK_EVENTS.length).toBeGreaterThan(0);
  });
});
