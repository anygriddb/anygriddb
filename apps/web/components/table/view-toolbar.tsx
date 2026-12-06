import { MAX_VIEW_GROUPS, MAX_VIEW_SORTS } from "@anygriddb/core";
import { cn, Input, Tooltip } from "@anygriddb/ui";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  ArrowDownUp,
  ChevronDown,
  Download,
  EyeOff,
  Filter,
  Group,
  Palette,
  Plus,
  Printer,
  Redo2,
  Rows3,
  Search,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
  Workflow,
  Zap,
} from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { useFoldedTools, useNarrowScreen } from "../../lib/narrow-screen";
import type { CatalogColumn, Collaborator, ViewConfig } from "../../lib/types";
import { ColorRulesEditor } from "./color-rules-editor";
import { canGroupBy, canSortBy } from "./field-roles";
import { SaveState } from "../shell/save-state";
import { useScreenActions, type ScreenAction } from "../shell/screen-actions";
import { DataMenu, LocalSettings, RulesMenu } from "./view-actions";
import {
  ActiveFilters,
  ColorControl,
  FieldsControl,
  FilterControl,
  HeightControl,
  LevelsControl,
  type Opened,
  ToolButton,
  useFilterDraft,
} from "./view-tools";

/** The bar's tools that open a menu or a popover of their own. */
type Tool = "fields" | "sort" | "group" | "height" | "colour";

export type ViewPatch = Partial<{
  [K in keyof ViewConfig]: ViewConfig[K] | null;
}>;

export function ViewToolbar(props: {
  config: ViewConfig;
  /** Every field of the table in the view's order, hidden ones included. */
  columns: readonly CatalogColumn[];
  people: ReadonlyMap<string, Collaborator>;
  search: string;
  onSearch: (value: string) => void;
  onPatch: (patch: ViewPatch) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Each set only for those who may: export, import, the row trash. */
  onExport?: ((format: "csv" | "json" | "xlsx") => void) | undefined;
  /** Prints the view whole; set with the export, which it is (ADR 0153). */
  onPrint?: (() => void) | undefined;
  onImport?: (() => void) | undefined;
  onTrash?: (() => void) | undefined;
  /** Shown to those who manage the table's automations. */
  onAutomations?: (() => void) | undefined;
  /** Opens the table's status circuit, for whoever manages its structure. */
  onCircuit?: (() => void) | undefined;
  /** Opens the dialog that adds a field; unset when the person may not. */
  onAddField?: (() => void) | undefined;
  /** Opens a field's settings; given when the reader may change them. */
  onEditField?: ((column: CatalogColumn) => void) | undefined;
  /** Shown to those who may add rows. */
  onNewRow?: () => void;
  /**
   * What the view draws, which says the tools it takes: a grid, all of
   * them; another view of rows, all but groups and the rows' height; a
   * form, which draws no row, none of those that choose or arrange rows.
   */
  shape: "grid" | "rows" | "form";
  filterOpen: boolean;
  onFilterOpen: (open: boolean) => void;
  /**
   * Set when the reader's settings stay in this browser: they may not
   * change the view, which may be locked.
   */
  localSettings?: { locked: boolean };
  /** When the last change reached the database: the bar says so. */
  savedAt?: Date | null;
  saveStatus?: "idle" | "saving" | "saved" | "error";
}) {
  const { t } = useLingui();
  const { config, columns, onPatch } = props;
  const [draft, setDraft] = useFilterDraft(config.filter);
  const [searchText, setSearchText] = useState(props.search);
  const [rulesOpen, setRulesOpen] = useState(false);
  const narrow = useNarrowScreen();
  const folded = useFoldedTools();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsId = useId();
  // The tool open, when the command palette opened it; otherwise each
  // opens from its own button.
  const [tool, setTool] = useState<Tool | null>(null);
  const opened = (which: Tool): Opened => ({
    open: tool === which,
    onOpenChange: (open) => setTool(open ? which : null),
  });
  const openTool = (which: Tool) => {
    // Under a wide screen the tools fold behind one button: unfold them
    // first.
    if (folded) setSettingsOpen(true);
    setTool(which);
  };
  const searchId = useId();
  const search = useEffectEvent((text: string) => props.onSearch(text));
  useEffect(() => {
    const timer = setTimeout(() => search(searchText.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchText]);

  const isGrid = props.shape === "grid";
  const drawsRows = props.shape !== "form";
  const hidden = new Set(config.hiddenFields ?? []);
  const sorts = config.sort ?? [];
  const groups = config.groupBy ?? [];

  // The controls of the view, laid out in one line on a wide screen;
  // under it (`useFoldedTools`), the filter stays in the line and the
  // others fold behind one button, which unfolds them in a second band.
  const fieldsControl = (
    <FieldsControl
      opened={opened("fields")}
      columns={columns}
      hidden={hidden}
      onHidden={(names) => onPatch({ hiddenFields: names })}
      onAddField={props.onAddField}
      onEditField={props.onEditField}
    />
  );
  const filterControl = (
    <FilterControl
      filter={config.filter}
      disabled={config.filtersDisabled === true}
      columns={columns}
      people={props.people}
      open={props.filterOpen}
      onOpenChange={props.onFilterOpen}
      draft={draft}
      onDraft={setDraft}
      onFilter={(filter) => onPatch({ filter })}
      onDisabled={(filtersDisabled) => onPatch({ filtersDisabled })}
    />
  );
  const sortControl = (
    <LevelsControl
      opened={opened("sort")}
      icon={<ArrowDownUp className="h-3.5 w-3.5" aria-hidden />}
      label={
        sorts.length > 0
          ? t`Sorted by ${plural(sorts.length, { one: "# field", other: "# fields" })}`
          : t`Sort`
      }
      levels={sorts}
      fields={columns.filter(canSortBy)}
      max={MAX_VIEW_SORTS}
      addLabel={t`Add a sort`}
      onLevels={(sort) => onPatch({ sort })}
    />
  );
  const groupControl = isGrid ? (
    <LevelsControl
      opened={opened("group")}
      icon={<Group className="h-3.5 w-3.5" aria-hidden />}
      label={
        groups.length > 0
          ? t`Grouped by ${plural(groups.length, { one: "# field", other: "# fields" })}`
          : t`Group`
      }
      levels={groups}
      fields={columns.filter(canGroupBy)}
      max={MAX_VIEW_GROUPS}
      addLabel={t`Add a level`}
      onLevels={(groupBy) => onPatch({ groupBy })}
    />
  ) : null;
  const heightControl = isGrid ? (
    <HeightControl
      opened={opened("height")}
      height={config.rowHeight}
      onHeight={(rowHeight) => onPatch({ rowHeight })}
    />
  ) : null;
  const colorControl = (
    <ColorControl
      opened={opened("colour")}
      color={config.color}
      selectable={columns.filter(
        (column) =>
          column.fieldType === "single_select" ||
          column.fieldType === "multi_select",
      )}
      onColor={(color) => onPatch({ color })}
      onEditRules={() => setRulesOpen(true)}
    />
  );
  // Every tool of the bar, offered by the command palette as well: what
  // the bar does not draw for this reader, the palette does not offer.
  const actions: ScreenAction[] = [];
  const offer = (action: ScreenAction | false | undefined) => {
    if (action) actions.push(action);
  };
  const { onNewRow, onExport, onPrint, onImport, onTrash } = props;
  const { onAutomations, onCircuit } = props;
  offer(
    onNewRow && {
      id: "table.add-row",
      label: t`Add a row`,
      icon: Plus,
      run: onNewRow,
    },
  );
  if (drawsRows) {
    offer({
      id: "table.fields",
      label: t`Show or hide fields`,
      icon: EyeOff,
      run: () => openTool("fields"),
    });
    offer({
      id: "table.filter",
      label: t`Filter the rows`,
      icon: Filter,
      run: () => props.onFilterOpen(true),
    });
    offer({
      id: "table.sort",
      label: t`Sort the rows`,
      icon: ArrowDownUp,
      run: () => openTool("sort"),
    });
    offer(
      isGrid && {
        id: "table.group",
        label: t`Group the rows`,
        icon: Group,
        run: () => openTool("group"),
      },
    );
    offer(
      isGrid && {
        id: "table.height",
        label: t`Row height`,
        icon: Rows3,
        run: () => openTool("height"),
      },
    );
    offer({
      id: "table.colour",
      label: t`Colour the rows`,
      icon: Palette,
      run: () => openTool("colour"),
    });
    offer({
      id: "table.search",
      label: t`Search this view`,
      icon: Search,
      run: () => document.getElementById(searchId)?.focus(),
    });
  }
  offer(
    props.canUndo && {
      id: "table.undo",
      label: t`Undo`,
      icon: Undo2,
      shortcut: "undo",
      run: props.onUndo,
    },
  );
  offer(
    props.canRedo && {
      id: "table.redo",
      label: t`Redo`,
      icon: Redo2,
      shortcut: "redo",
      run: props.onRedo,
    },
  );
  if (onExport) {
    offer({
      id: "table.export-csv",
      label: t`Export view as CSV`,
      icon: Download,
      run: () => onExport("csv"),
    });
    offer({
      id: "table.export-xlsx",
      label: t`Export view to Excel`,
      icon: Download,
      run: () => onExport("xlsx"),
    });
    offer({
      id: "table.export-json",
      label: t`Export view to JSON`,
      icon: Download,
      run: () => onExport("json"),
    });
    offer(
      onPrint && {
        id: "table.print",
        label: t`Print the view`,
        icon: Printer,
        run: onPrint,
      },
    );
  }
  offer(
    onImport && {
      id: "table.import",
      label: t`Import a file`,
      icon: Upload,
      run: onImport,
    },
  );
  offer(
    onTrash && {
      id: "table.trash",
      label: t`Row trash`,
      icon: Trash2,
      run: onTrash,
    },
  );
  offer(
    onAutomations && {
      id: "table.automations",
      label: t`Automations`,
      icon: Zap,
      run: onAutomations,
    },
  );
  offer(
    onCircuit && {
      id: "table.circuit",
      label: t`Status circuit`,
      icon: Workflow,
      run: onCircuit,
    },
  );
  useScreenActions(actions);

  const settingsActive =
    hidden.size > 0 ||
    sorts.length > 0 ||
    groups.length > 0 ||
    config.color?.mode === "select" ||
    config.color?.mode === "rules";

  return (
    <div className="border-b border-border bg-card">
      <div
        className={cn(
          "flex min-h-9 items-center gap-0.5 px-2 py-0.5",
          narrow ? "flex-nowrap" : "flex-wrap",
        )}
      >
        {props.onNewRow ? (
          <>
            {/* Same verb as the grid's last row; this one opens the new row. */}
            <Tooltip content={t`Add a row and open it`}>
              <ToolButton
                onClick={props.onNewRow}
                className="text-primary"
                aria-label={t`Add a row and open it`}
              >
                <Plus className="h-4 w-4" aria-hidden />
                <span className="max-md:hidden">{t`Add a row`}</span>
              </ToolButton>
            </Tooltip>
            <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />
          </>
        ) : null}
        {!drawsRows ? null : folded ? (
          <>
            <span data-tour-anchor="filter" className="inline-flex">
              {filterControl}
            </span>
            <Tooltip content={t`View settings`}>
              <ToolButton
                active={settingsActive}
                aria-label={t`View settings`}
                aria-expanded={settingsOpen}
                aria-controls={settingsId}
                onClick={() => setSettingsOpen((open) => !open)}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
                <ChevronDown
                  className={cn("h-3.5 w-3.5", settingsOpen && "rotate-180")}
                  aria-hidden
                />
              </ToolButton>
            </Tooltip>
          </>
        ) : (
          <>
            {fieldsControl}
            <span data-tour-anchor="filter" className="inline-flex">
              {filterControl}
            </span>
            {sortControl}
            {groupControl}
            {heightControl}
            {colorControl}
          </>
        )}
        <ColorRulesEditor
          open={drawsRows && rulesOpen}
          onOpenChange={setRulesOpen}
          columns={columns}
          people={props.people}
          rules={
            config.color?.mode === "rules" ? (config.color.rules ?? []) : []
          }
          onSave={(rules) =>
            onPatch({
              color: rules.length > 0 ? { mode: "rules", rules } : null,
            })
          }
        />

        <div className="ml-auto flex min-w-0 items-center gap-1">
          {props.localSettings ? (
            <LocalSettings locked={props.localSettings.locked} />
          ) : null}
          <SaveState
            status={props.saveStatus}
            savedAt={props.savedAt}
            compact
          />
          <ToolButton
            aria-label={t`Undo`}
            disabled={!props.canUndo}
            onClick={props.onUndo}
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden />
          </ToolButton>
          <ToolButton
            aria-label={t`Redo`}
            disabled={!props.canRedo}
            onClick={props.onRedo}
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden />
          </ToolButton>
          {drawsRows ? (
            <div className="relative min-w-20 flex-1 md:flex-none">
              <Search
                className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 opacity-50"
                aria-hidden
              />
              <Input
                id={searchId}
                aria-label={t`Search this view`}
                placeholder={t`Search`}
                className="h-7 w-full pl-7 text-xs md:w-44"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
              />
            </div>
          ) : null}
          <DataMenu
            onExport={onExport}
            onPrint={onPrint}
            onImport={onImport}
            onTrash={onTrash}
          />
          <RulesMenu onAutomations={onAutomations} onCircuit={onCircuit} />
        </div>
      </div>
      {drawsRows && folded && settingsOpen ? (
        <div
          id={settingsId}
          className="flex flex-wrap items-center gap-0.5 border-t border-border px-2 py-0.5"
        >
          {fieldsControl}
          {sortControl}
          {groupControl}
          {heightControl}
          {colorControl}
        </div>
      ) : null}
      {drawsRows && !config.filtersDisabled ? (
        <ActiveFilters
          filter={config.filter}
          columns={columns}
          people={props.people}
          onOpen={() => props.onFilterOpen(true)}
          onFilter={(filter) => onPatch({ filter })}
        />
      ) : null}
    </div>
  );
}
