import { MAX_GROUPS } from "@anygriddb/core";
import { Checkbox, cn } from "@anygriddb/ui";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Expand,
  Lock,
  MessageSquare,
  Plus,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useRef } from "react";
import { useRowDrag, useRowPlaceDrop, type ListSlot } from "../../lib/drag";
import { formatNumber } from "../../lib/format";
import { useLocale } from "../../lib/i18n";
import type { RowPlace } from "../../lib/row-place";
import type { RowItem } from "../../lib/types";
import {
  type RowStateChoice,
  rowStateWord,
  useRowStates,
} from "../fields/use-row-states";
import { rowLets } from "../record/row-status-model";
import type { GridItem } from "./group-layout";
import { GUTTER, marginColumn } from "./margin-column";
import { type GridSelection, useEditingRow } from "./selection";

/** The grid's rows, as one list to move rows within. */
export const GRID_LIST = "grid";

/** A row whose state lets nothing change, which keeps its place. */
export function isFixed(
  row: RowItem,
  states: readonly RowStateChoice[],
): boolean {
  return !rowLets(row, states, { fields: [] });
}

/** Where a line of the grid is drawn, and how wide the sheet is. */
type Line = { top: number; height: number; width: number };

/**
 * A group's header: its value, how many rows it holds, and whether it is
 * folded. A group of the first level also folds or opens them all.
 */
export function GridGroupRow(props: {
  item: Extract<GridItem, { type: "group" }>;
  line: Line;
  /** How many columns the line spans: the fields and the row header. */
  span: number;
  folded: boolean;
  onFold: () => void;
  allFolded: boolean;
  onFoldAll: () => void;
}) {
  const { t } = useLingui();
  const { item, line, folded } = props;
  return (
    <div
      role="row"
      className="group/group absolute left-0 flex items-center gap-2 border-b border-rule bg-head px-2 text-sm font-medium"
      style={{
        top: line.top,
        height: line.height,
        width: line.width,
        paddingLeft: 8 + item.depth * 20,
      }}
    >
      <div role="gridcell" aria-colspan={props.span} className="contents">
        {/* Named by what it shows; folded or not, it says. */}
        <button
          type="button"
          aria-expanded={!folded}
          className="sticky left-2 flex min-h-6 items-center gap-2"
          onClick={props.onFold}
        >
          {folded ? (
            <ChevronRight className="h-4 w-4" aria-hidden />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden />
          )}
          {item.color ? (
            <span className={`opt-${item.color} rounded-full px-2 text-xs`}>
              {item.label || t`No value`}
            </span>
          ) : (
            <span>{item.label || t`No value`}</span>
          )}
          <span className="text-xs font-normal text-muted-foreground">
            {item.count}
          </span>
        </button>
        {item.depth === 0 ? (
          <button
            type="button"
            className="sticky right-2 ml-auto rounded-md px-2 text-xs font-normal text-muted-foreground opacity-100 hover:bg-card hover:text-foreground [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/group:opacity-100 focus-visible:opacity-100"
            onClick={props.onFoldAll}
          >
            {props.allFolded ? t`Expand all` : t`Collapse all`}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Says that the view has more groups than the grid shows. */
export function GridLimitRow(props: { line: Line; span: number }) {
  const { t } = useLingui();
  const { locale } = useLocale();
  const limit = formatNumber(MAX_GROUPS, locale);
  return (
    <div
      role="row"
      className="absolute left-0 flex items-center border-b border-rule px-3 text-sm text-muted-foreground"
      style={{
        top: props.line.top,
        height: props.line.height,
        width: props.line.width,
      }}
    >
      <div role="gridcell" aria-colspan={props.span} className="sticky left-3">
        {t`The first ${limit} groups are shown: filter the view to see the others.`}
      </div>
    </div>
  );
}

/** The grid's last line, which adds a row. */
export function GridAddRow(props: {
  line: Line;
  span: number;
  /** Up to the end of the last field: the line is as wide as the sheet. */
  sheetWidth: number;
  frozenCount: number;
  /** A row is being added: another press waits for it. */
  adding: boolean;
  onAdd: () => void;
}) {
  const { t } = useLingui();
  return (
    <div
      role="row"
      className="absolute left-0 flex"
      style={{
        top: props.line.top,
        height: props.line.height,
        width: props.line.width,
      }}
    >
      <div role="gridcell" aria-colspan={props.span} className="contents">
        <button
          type="button"
          className="group/add flex h-full items-center border-b border-rule text-sm text-muted-foreground hover:text-foreground"
          style={{ width: props.sheetWidth }}
          // Stays focusable, so that the keyboard adds the next one from here.
          aria-disabled={props.adding || undefined}
          onClick={props.onAdd}
        >
          {/* The gutter's share of the row: the plus sits where the numbers do. */}
          <span
            className={cn(
              "sticky left-0 flex h-full shrink-0 items-center justify-end border-r border-rule bg-head px-2 group-hover/add:bg-muted",
              marginColumn(props.frozenCount) === -1 &&
                "border-r-2 border-r-margin",
            )}
            style={{ width: GUTTER }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
          </span>
          <span className="px-2 group-hover/add:bg-muted">{t`Add a row`}</span>
        </button>
      </div>
    </div>
  );
}

/**
 * A row of the table: its gutter (its rank in the view, the box that
 * ticks it, what opens it, its comments, its lock), then its cells. A
 * right click outside the range makes it the active row, so that the menu
 * acts on the row under the pointer.
 */
export function GridDataRow(props: {
  selection: GridSelection;
  /** The row, once read. */
  row: RowItem | undefined;
  /** Its place in the view, from 0. */
  index: number;
  /** Its place among the rows shown, folded groups aside. */
  position: number;
  line: Line;
  rowHeight: number;
  frozenCount: number;
  /** The colour the view gives it, if any. */
  tint: string | undefined;
  checked: boolean;
  onCheck: (checked: boolean) => void;
  /** How many comments it has. */
  comments: number;
  onOpen: () => void;
  /** Where it stands among rows moved by hand; unset where they are not. */
  slot: ListSlot | undefined;
  onPlace: (rowId: string, place: RowPlace, from: number | undefined) => void;
  /** Its cells. */
  children: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const states = useRowStates();
  const { row, index, position, selection, checked, comments } = props;
  const slot = row ? props.slot : undefined;
  const fixed = row !== undefined && isFixed(row, states);
  // One mark beside the number, the most pressing: a change made
  // elsewhere, then a state that holds the row, then its comments.
  const mark = row?.ag_drift ? "drift" : fixed ? "fixed" : null;
  return (
    <EditingRow
      selection={selection}
      rowId={row?.id}
      rowIndex={index + 2}
      className="group/row absolute left-0 flex"
      style={{
        top: props.line.top,
        height: props.line.height,
        width: props.line.width,
      }}
      drop={
        slot && row
          ? { ...slot, rowId: row.id, onPlace: props.onPlace }
          : undefined
      }
      onContextMenu={() => {
        const range = selection.getRange();
        if (!range || position < range.r1 || position > range.r2) {
          selection.update({
            anchor: null,
            active: {
              r: position,
              c: selection.getState().active?.c ?? 0,
            },
          });
        }
      }}
    >
      <RowGutter
        rowId={row?.id}
        label={t`Row ${{ number: String(index + 1) }}`}
        // A row whose state lets nothing change stays where it is;
        // others can still be put beside it.
        slot={fixed ? undefined : slot}
        className={cn(
          "sticky left-0 z-gutter flex shrink-0 items-center gap-1.5 border-r border-b border-rule bg-head px-1.5 font-mono text-xs text-muted-foreground",
          marginColumn(props.frozenCount) === -1 &&
            "border-r-2 border-r-margin",
          props.tint && `row-tint-${props.tint}`,
        )}
        style={{ width: GUTTER, height: props.rowHeight }}
      >
        <Checkbox
          aria-label={t`Select row ${{ index: index + 1 }}`}
          // Over the number, which it takes the place of when shown.
          className={cn(
            "absolute left-1.5 h-3.5 w-3.5 shrink-0",
            !checked &&
              "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
          )}
          checked={checked}
          onChange={(event) => {
            if (row) props.onCheck(event.target.checked);
          }}
        />
        <span
          className={cn(
            "flex-1 text-right tabular-nums",
            checked
              ? "hidden"
              : "group-hover/row:hidden group-focus-within/row:hidden",
          )}
        >
          {/* Its rank in the view, as a spreadsheet numbers
              its lines: the row's own number, which never
              changes, is the record panel's. */}
          {index + 1}
        </span>
        {row && comments > 0 && mark === null ? (
          <button
            type="button"
            className="ml-auto inline-flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-md px-0.5 text-micro text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={plural(props.comments, {
              one: `# comment`,
              other: `# comments`,
            })}
            onClick={props.onOpen}
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden />
            {comments}
          </button>
        ) : null}
        {row && mark === "fixed" && typeof row.ag_status === "string" ? (
          <span
            role="img"
            aria-label={rowStateWord(states, row.ag_status, i18n)}
            title={rowStateWord(states, row.ag_status, i18n)}
            className="ml-auto inline-flex shrink-0"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden />
          </span>
        ) : null}
        {mark === "drift" ? (
          <span
            role="img"
            aria-label={t`Changed outside AnyGridDB since it was sealed`}
            title={t`Changed outside AnyGridDB since it was sealed`}
            className="ml-auto inline-flex shrink-0"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-danger" aria-hidden />
          </span>
        ) : null}
        {row ? (
          <button
            type="button"
            aria-label={t`Expand row`}
            className="ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={props.onOpen}
          >
            <Expand className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : null}
      </RowGutter>
      {props.children}
    </EditingRow>
  );
}

/**
 * A body row that rises above later virtualized rows while one of its
 * cells is edited, so an overflowing list panel keeps the pointer.
 */
function EditingRow(props: {
  selection: GridSelection;
  rowId: string | undefined;
  rowIndex: number;
  className?: string;
  style?: CSSProperties;
  onContextMenu?: () => void;
  /** Where a row dropped on this one goes, when rows move by hand. */
  drop?: ListSlot & {
    rowId: string;
    onPlace: (rowId: string, place: RowPlace, from: number | undefined) => void;
  };
  children: ReactNode;
}) {
  const editing = useEditingRow(props.selection, props.rowId);
  const ref = useRef<HTMLDivElement>(null);
  const drop = props.drop;
  const { dropProps, side } = useRowPlaceDrop(
    ref,
    {
      list: drop?.list ?? GRID_LIST,
      index: drop?.index ?? -1,
      rowId: drop?.rowId ?? "",
    },
    (rowId, place, from) => drop?.onPlace(rowId, place, from),
    drop !== undefined,
  );
  return (
    <div // NOSONAR: the grid holds the focus and names the active cell (aria-activedescendant)
      {...(drop ? dropProps : {})}
      ref={ref}
      role="row"
      aria-rowindex={props.rowIndex}
      className={cn(props.className, editing && "z-editing")}
      style={props.style}
      onContextMenu={props.onContextMenu}
    >
      {props.children}
      {side ? (
        // Where the row dropped would land: a rule above or below this one.
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute right-0 left-0 z-frozen h-0.5 bg-primary",
            side === "before" ? "top-0" : "bottom-0",
          )}
        />
      ) : null}
    </div>
  );
}

/**
 * A row's gutter. Where rows move by hand, it is what one drags the row by;
 * the keyboard moves it from the row's menu.
 */
function RowGutter(props: {
  rowId: string | undefined;
  label: string;
  slot: ListSlot | undefined;
  className: string;
  style: CSSProperties;
  children: ReactNode;
}) {
  const movable = props.slot !== undefined && props.rowId !== undefined;
  const { dragProps, isDragging } = useRowDrag(
    props.rowId ?? "",
    props.label,
    movable,
    props.slot,
  );
  return (
    <div
      role="rowheader"
      aria-colindex={1}
      // Only the pointer's drag: the row's menu moves it by keyboard.
      {...(movable ? dragProps : {})}
      className={cn(
        props.className,
        movable && "cursor-grab",
        isDragging && "opacity-50",
      )}
      style={props.style}
    >
      {props.children}
    </div>
  );
}
