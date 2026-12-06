import type { CellUpdate } from "./row-writes";
import type { CellValue } from "./table-context";

type Save = { wrote: CellValue; state: "sending" | "saved" | "failed" };

/** A cell some save still writes: what it showed first, and each save. */
type Cell = { before: CellValue; saves: Save[] };

const keyOf = (rowId: string, field: string) => `${rowId}\u0000${field}`;

/**
 * The saves of cells in flight, cell by cell. A save that fails puts back
 * what the server holds as far as the page knows: the value of the last
 * save of that cell still being sent or saved, or what the cell showed
 * before the first. Putting back what the page showed when the save began
 * would show a value another save, sent before and failed, never wrote.
 */
export class CellSaves {
  private readonly cells = new Map<string, Cell>();

  /**
   * A save begins: `updates` written over `shown`, what the page showed.
   * Returns what settles it, given how many of `updates` were saved, from
   * the first: the values to show again in the cells of those not saved.
   */
  begin(
    updates: readonly CellUpdate[],
    shown: readonly CellUpdate[],
  ): (saved: number) => CellUpdate[] {
    const saves = updates.map((update, index) =>
      Object.entries(update.values).map(([field, wrote]) => {
        const key = keyOf(update.rowId, field);
        const save: Save = { wrote, state: "sending" };
        const cell = this.cells.get(key) ?? {
          before: shown[index]?.values[field] ?? null,
          saves: [],
        };
        cell.saves.push(save);
        this.cells.set(key, cell);
        return { key, field, save };
      }),
    );
    return (saved) => {
      saves.forEach((row, index) => {
        for (const { save } of row)
          save.state = index < saved ? "saved" : "failed";
      });
      const back: CellUpdate[] = [];
      saves.forEach((row, index) => {
        const values: Record<string, CellValue> = {};
        for (const { key, field } of row) {
          const cell = this.cells.get(key);
          if (!cell) continue;
          if (index >= saved) values[field] = this.held(cell);
          if (cell.saves.every((save) => save.state !== "sending"))
            this.cells.delete(key);
        }
        const rowId = updates[index]?.rowId;
        if (rowId && Object.keys(values).length > 0)
          back.push({ rowId, values });
      });
      return back;
    };
  }

  /** What a cell holds as far as the page knows. */
  private held(cell: Cell): CellValue {
    const last = cell.saves.findLast((save) => save.state !== "failed");
    return last ? last.wrote : cell.before;
  }
}
