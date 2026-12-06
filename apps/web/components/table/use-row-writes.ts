import type { FilterGroup } from "@anygriddb/core";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useErrorText } from "../../lib/errors";
import type { RowPlace } from "../../lib/row-place";
import { trpc } from "../../lib/trpc";
import { whileUnsent } from "../../lib/unsent-changes";
import type { CatalogColumn, RowItem } from "../../lib/types";
import type { RowsState } from "../grid/use-rows";
import { useUndo } from "../grid/use-undo";
import { CellSaves } from "./cell-saves";
import {
  lastInOrder,
  linkChange,
  linkedIds,
  rowCopies,
  touchedFields,
  valuesBefore,
  valuesSeen,
  writeInParts,
  writeValues,
  type CellUpdate,
} from "./row-writes";
import { sayLinksLeft, sayValuesCleared } from "./restored-links";
import type { CellValue } from "./table-context";
import type { Reason } from "./use-reason";
import { prefillFromFilter } from "./view-read";

/** A page of rows is written this many at a time. */
const WRITE_BATCH = 500;

/** A promise settled from outside: a save's outcome, known later. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/**
 * Every change a table's page makes to its rows: cells and links written,
 * rows added, copied, deleted, and moved. A change shows at once and is
 * saved behind it; each can be undone and redone, asks for a reason where
 * a field wants one, and says when the server refuses it.
 */
export function useRowWrites(input: {
  tableId: string;
  columns: readonly CatalogColumn[];
  rows: RowsState;
  rowsById: ReadonlyMap<string, RowItem>;
  /** A client's table: a row deleted there has no trash to come back from. */
  external: boolean;
  /** A kanban's stacks: a card changed may belong to another stack. */
  stacked: boolean;
  /** Rows keep the order given by hand: a copy goes under its row. */
  byHand: boolean;
  /** The view's filter: a new row takes the values it asks for. */
  filter: FilterGroup | undefined;
  reason: Reason;
}) {
  const { tableId, columns, rows, rowsById, external, stacked, byHand } = input;
  const { ask, askForStep, everyField } = input.reason;
  const { t } = useLingui();
  const errorText = useErrorText();
  const { push, undo, redo, canUndo, canRedo } = useUndo();
  // The saves of cells in flight: what a failed one puts back.
  const [cellSaves] = useState(() => new CellSaves());
  // When the last write reached the database: the toolbar says so.
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  /**
   * Shows a change of cells at once and saves it behind. Refused, the rows
   * not saved go back to what they held, and the page says why. Says how
   * many of `updates` were saved, from the first: a change of more rows
   * than one request takes goes request by request, and one refused after
   * the first keeps what the ones before it wrote. `seen` is what the
   * person saw in the fields they change.
   */
  const saveCells = useCallback(
    async (
      updates: CellUpdate[],
      previous: CellUpdate[],
      reason: string | undefined,
      seen: ReadonlyArray<Record<string, CellValue>>,
    ): Promise<number> => {
      const rowIds = updates.map((update) => update.rowId);
      const settle = cellSaves.begin(updates, previous);
      for (const update of updates)
        rows.patchLocal(update.rowId, update.values);
      // Until the save answers, a read made elsewhere may still hold the
      // rows as they were: it must not put that back under an open editor.
      const release = rows.holdRows(rowIds);
      setSaveStatus("saving");
      // The server compares what the person saw with what the row holds
      // now, and refuses the change if a value moved (ADR 0028, ADR 0103).
      const sent = updates.map((update, index) => ({
        ...update,
        expected: seen[index] ?? {},
      }));
      const writeAll = () =>
        writeInParts(sent, WRITE_BATCH, (part) =>
          trpc.rows.updateMany.mutate({ tableId, updates: part, reason }),
        );
      // Written in several requests, one after the other: a page left
      // meanwhile would send none of the rest, and asks first.
      const outcome = await (sent.length > WRITE_BATCH
        ? whileUnsent(writeAll)
        : writeAll());
      if (!outcome.refused) {
        settle(updates.length);
        release();
        // A card moved to another stack moves where every stack starts.
        if (stacked) rows.refresh();
        else void rows.refetchIds(rowIds);
        setSavedAt(new Date());
        setSaveStatus("saved");
        return updates.length;
      }
      const { written, cause } = outcome;
      for (const update of settle(written))
        rows.patchLocal(update.rowId, update.values);
      release();
      // What the rows hold now, which may not be what was shown.
      void rows.refetchIds(rowIds);
      setSaveStatus("error");
      toast.error(
        errorText(cause),
        written > 0
          ? {
              description: plural(written, {
                one: "The first row was saved, the others were not.",
                other: "The first # rows were saved, the others were not.",
              }),
            }
          : undefined,
      );
      return written;
    },
    [rows, tableId, errorText, stacked, cellSaves],
  );

  /**
   * A change of cells undone or redone: written again, with the reason it
   * needs, and not kept a second time. `left` is what the step it reverses
   * left in those cells: the write is refused if someone changed them
   * since, as any change to a value that moved is.
   */
  const replayCells = useCallback(
    async (given: CellUpdate[], left: CellUpdate[]) => {
      const updates = writeValues(given, columns);
      const reason = await askForStep(touchedFields(updates));
      await saveCells(
        updates,
        valuesBefore(updates, rowsById),
        reason,
        valuesSeen(updates, left, columns),
      );
    },
    [columns, askForStep, saveCells, rowsById],
  );

  /**
   * A change of cells, kept as one step to undo, however many requests it
   * takes. Says whether every cell was saved: not when the person did not
   * give the reason asked, nor when the server refused.
   */
  const updateCells = useCallback(
    async (given: CellUpdate[]): Promise<boolean> => {
      if (given.length === 0) return true;
      const updates = writeValues(given, columns);
      const reason = await ask(touchedFields(updates));
      if (reason === false) return false;
      const previous = valuesBefore(updates, rowsById);
      // Kept as soon as it is sent: an undo right away waits for the save,
      // and takes back what it saved, all of it or the rows before a
      // refusal.
      const saved = deferred<boolean>();
      const kept = { rows: updates.length };
      push({
        label: t`Edit`,
        undo: () =>
          replayCells(
            previous.slice(0, kept.rows),
            updates.slice(0, kept.rows),
          ),
        redo: () =>
          replayCells(
            updates.slice(0, kept.rows),
            previous.slice(0, kept.rows),
          ),
        settled: saved.promise,
      });
      kept.rows = await saveCells(
        updates,
        previous,
        reason,
        valuesSeen(given, previous, columns),
      );
      saved.resolve(kept.rows > 0);
      return kept.rows === updates.length;
    },
    [ask, columns, rowsById, t, push, saveCells, replayCells],
  );

  /** Sets a link cell's rows; says whether the server took them. */
  const saveLinks = useCallback(
    async (
      rowId: string,
      column: string,
      targetIds: string[],
      reason: string | undefined,
    ): Promise<boolean> => {
      try {
        await trpc.rows.setLinks.mutate({
          tableId,
          rowId,
          column,
          ...linkChange(
            linkedIds(rowsById.get(rowId)?.[column as keyof RowItem]),
            targetIds,
          ),
          reason,
        });
        await rows.refetchIds([rowId]);
        return true;
      } catch (cause) {
        toast.error(errorText(cause));
        return false;
      }
    },
    [tableId, rows, rowsById, errorText],
  );

  /** A change of links undone or redone, with the reason it needs. */
  const replayLinks = useCallback(
    async (rowId: string, column: string, targetIds: string[]) => {
      const reason = await askForStep([column]);
      await saveLinks(rowId, column, targetIds, reason);
    },
    [askForStep, saveLinks],
  );

  const setLinks = useCallback(
    async (
      rowId: string,
      column: string,
      targetIds: string[],
    ): Promise<void> => {
      const reason = await ask([column]);
      if (reason === false) return;
      const previous = linkedIds(
        rowsById.get(rowId)?.[column as keyof RowItem],
      );
      const saved = deferred<boolean>();
      push({
        label: t`Edit`,
        undo: () => replayLinks(rowId, column, previous),
        redo: () => replayLinks(rowId, column, targetIds),
        settled: saved.promise,
      });
      saved.resolve(await saveLinks(rowId, column, targetIds, reason));
    },
    [rowsById, ask, push, t, saveLinks, replayLinks],
  );

  /** Deletes rows as a step undone or redone, with the reason it needs. */
  const removeAsStep = useCallback(
    async (rowIds: string[]) => {
      const reason = await askForStep(everyField);
      await trpc.rows.deleteMany.mutate({ tableId, rowIds, reason });
      rows.refresh();
    },
    [askForStep, everyField, tableId, rows],
  );

  /** Brings rows back as a step undone or redone, with its reason. */
  const restoreAsStep = useCallback(
    async (rowIds: string[]) => {
      const reason = await askForStep(everyField);
      const { linksNotRestored, valuesCleared } =
        await trpc.rows.restore.mutate({
          tableId,
          rowIds,
          reason,
        });
      sayLinksLeft(linksNotRestored);
      sayValuesCleared(valuesCleared);
      rows.refresh();
    },
    [askForStep, everyField, tableId, rows],
  );

  const insertRows = useCallback(
    async (
      list: Array<Record<string, CellValue>>,
      track = true,
      place?: RowPlace,
    ): Promise<string[]> => {
      // A client's row has no trash to come back from: no undo there.
      const undoable = track && !external;
      try {
        const reason = await ask([
          ...new Set(list.flatMap((values) => Object.keys(values))),
        ]);
        if (reason === false) return [];
        const created = await trpc.rows.insertMany.mutate({
          tableId,
          rows: list,
          reason,
          place,
        });
        rows.refresh();
        setSavedAt(new Date());
        setSaveStatus("saved");
        if (undoable) {
          push({
            label: t`Insert`,
            undo: () => removeAsStep(created.ids),
            redo: () => restoreAsStep(created.ids),
          });
        }
        return created.ids;
      } catch (cause) {
        setSaveStatus("error");
        toast.error(errorText(cause));
        return [];
      }
    },
    [
      tableId,
      rows,
      push,
      t,
      ask,
      removeAsStep,
      restoreAsStep,
      errorText,
      external,
    ],
  );

  const deleteRows = useCallback(
    async (rowIds: string[]) => {
      if (rowIds.length === 0) return;
      try {
        const reason = await ask(everyField);
        if (reason === false) return;
        await trpc.rows.deleteMany.mutate({ tableId, rowIds, reason });
        rows.refresh();
        setSavedAt(new Date());
        setSaveStatus("saved");
        if (external) {
          // Deleted in the client's database: nothing to restore from.
          toast.success(
            plural(rowIds.length, {
              one: `# row deleted from the client's database`,
              other: `# rows deleted from the client's database`,
            }),
          );
          return;
        }
        toast.success(
          plural(rowIds.length, {
            one: "# row deleted",
            other: "# rows deleted",
          }),
          {
            action: {
              label: t`Cancel`,
              onClick: () => {
                void (async () => {
                  const back = await ask(everyField);
                  if (back === false) return;
                  const { linksNotRestored, valuesCleared } =
                    await trpc.rows.restore.mutate({
                      tableId,
                      rowIds,
                      reason: back,
                    });
                  sayLinksLeft(linksNotRestored);
                  sayValuesCleared(valuesCleared);
                  rows.refresh();
                })().catch((cause: unknown) => toast.error(errorText(cause)));
              },
            },
          },
        );
        push({
          label: t`Delete`,
          undo: () => restoreAsStep(rowIds),
          redo: () => removeAsStep(rowIds),
        });
      } catch (cause) {
        setSaveStatus("error");
        toast.error(errorText(cause));
      }
    },
    [
      tableId,
      rows,
      push,
      t,
      ask,
      everyField,
      removeAsStep,
      restoreAsStep,
      errorText,
      external,
    ],
  );

  const duplicateRows = useCallback(
    async (rowIds: string[]) => {
      // The copies go under the last row copied, where rows keep an order
      // of their own; at the end otherwise.
      const last = lastInOrder(rowIds, rows.loadedRows());
      const list = rowCopies(rowIds, rowsById, columns);
      if (list.length > 0) {
        await insertRows(
          list,
          true,
          byHand && last ? { after: last } : undefined,
        );
      }
    },
    [rowsById, rows, columns, insertRows, byHand],
  );

  const addRow = useCallback(
    async (
      values: Record<string, unknown> = {},
      place?: RowPlace,
    ): Promise<string | undefined> => {
      const ids = await insertRows(
        [
          {
            ...prefillFromFilter(input.filter, columns),
            ...(values as Record<string, CellValue>),
          },
        ],
        true,
        place,
      );
      return ids[0];
    },
    [insertRows, input.filter, columns],
  );

  // Rows put beside another by hand; undone by putting them back beside
  // the row they followed.
  const moveRows = useCallback(
    async (rowIds: string[], place: RowPlace, back: RowPlace | null) => {
      const move = async (to: RowPlace) => {
        await trpc.rows.move.mutate({ tableId, rowIds, place: to });
        rows.refresh();
      };
      try {
        await move(place);
        setSavedAt(new Date());
        setSaveStatus("saved");
        if (back) {
          push({
            label: t`Move`,
            undo: () => move(back),
            redo: () => move(place),
          });
        }
      } catch (cause) {
        setSaveStatus("error");
        toast.error(errorText(cause));
      }
    },
    [tableId, rows, push, t, errorText],
  );

  // A step that cannot be undone or redone says why.
  const undoLast = useCallback(() => {
    void undo().catch((cause: unknown) => toast.error(errorText(cause)));
  }, [undo, errorText]);
  const redoLast = useCallback(() => {
    void redo().catch((cause: unknown) => toast.error(errorText(cause)));
  }, [redo, errorText]);

  return {
    updateCells,
    setLinks,
    insertRows,
    deleteRows,
    duplicateRows,
    addRow,
    moveRows,
    undo: undoLast,
    redo: redoLast,
    canUndo,
    canRedo,
    savedAt,
    saveStatus,
  };
}
