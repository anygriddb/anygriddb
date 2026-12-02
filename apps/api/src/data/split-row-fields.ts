import {
  AppError,
  type CellValue,
  type EngineCatalog,
  isRelationType,
  isWritableType,
  rowIdSchema,
} from "@anygriddb/core";
import { z } from "zod";

/**
 * Splits a row's fields into scalar values and link writes, as the public
 * API's `prepareWrites` does. tRPC's insert / update used to leave link
 * keys in `values`, which the SQL builder refused (`unknown_column`).
 */
export function splitRowFields(
  engine: EngineCatalog,
  fields: Readonly<Record<string, unknown>>,
): {
  values: Record<string, CellValue>;
  links: Array<{ column: string; targetIds: string[] }>;
} {
  const values: Record<string, CellValue> = {};
  const links: Array<{ column: string; targetIds: string[] }> = [];
  for (const [key, raw] of Object.entries(fields)) {
    const column = engine.table.columns.find((item) => item.name === key);
    if (!column) throw new AppError("unknown_column", key);
    if (isRelationType(column.fieldType)) {
      const ids: unknown[] = Array.isArray(raw)
        ? raw
        : raw === null || raw === undefined
          ? []
          : [raw];
      const parsed = z
        .array(rowIdSchema)
        .max(500)
        .safeParse(
          ids.map((item) =>
            item && typeof item === "object" && "id" in item
              ? (item as { id: unknown }).id
              : item,
          ),
        );
      if (!parsed.success) throw new AppError("invalid_relation");
      links.push({ column: column.name, targetIds: parsed.data });
      continue;
    }
    if (!isWritableType(column.fieldType)) {
      throw new AppError("formula_column_is_computed", key);
    }
    values[key] = raw as CellValue;
  }
  return { values, links };
}
