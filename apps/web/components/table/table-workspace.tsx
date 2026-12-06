import { isCopySourceEngine } from "@anygriddb/core";
import { Button, Loading, Skeleton, SkeletonRows } from "@anygriddb/ui";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useLocale } from "../../lib/i18n";
import { useNarrowScreen } from "../../lib/narrow-screen";
import { productTourDone } from "../../lib/product-tour";
import { useChannel, usePresence } from "../../lib/realtime";
import { useCatalog, useSession } from "../../lib/session";
import { trpc, useTRPC } from "../../lib/trpc";
import type { CatalogColumn, Collaborator, RowItem } from "../../lib/types";
import type { FieldEditorTarget } from "../fields/field-editor";
import { useCircuitStates } from "../fields/use-row-states";
import { GridTips } from "../grid/grid-tips";
import { GridView } from "../grid/grid-view";
import { RecordPanel } from "../record/record-panel";
import { LoadFailed } from "../shell/load-failed";
import { EmptyState } from "../shell/notebook-page";
import { ProductTour } from "../shell/product-tour";
import { RowCards } from "../views/row-cards";
import type { ViewProps } from "../views/view-common";
import { DEFAULT_FROZEN, orderColumns, visibleColumns } from "./column-layout";
import { EmptyTableHint } from "./empty-table-hint";
import { emptyTableHint } from "./empty-table-hint-model";
import {
  aggregatePatch,
  fieldMenuPatch,
  orderPatch,
  widthPatch,
} from "./field-menu";
import { NewRowDialog } from "./new-row-dialog";
import { ReasonDialog } from "./reason-dialog";
import { resolveRowTint } from "./row-tint";
import { RowViews } from "./row-views";
import { TableContext, type TableContextValue } from "./table-context";
import { type TableDialog, TableDialogs } from "./table-dialogs";
import { CopyNote, TableHeader } from "./table-header";
import { tableRights } from "./table-rights";
import { useAggregates } from "./use-aggregates";
import { useFieldChanges } from "./use-field-changes";
import { useNewRow } from "./use-new-row";
import { useReason } from "./use-reason";
import { useRecordPanel } from "./use-record-panel";
import { useRowWrites } from "./use-row-writes";
import { useUndoKeys } from "./use-undo-keys";
import { useViewExport } from "./use-view-export";
import { useViewPrint } from "./use-view-print";
import { useViewRows } from "./use-view-rows";
import { useViewSettings } from "./use-view-settings";
import { PrintedView } from "./view-print";
import { shownSettings } from "./view-read";
import { ViewToolbar, type ViewPatch } from "./view-toolbar";

/** A table not read yet has no field: one list, the same every time. */
const NO_COLUMNS: readonly CatalogColumn[] = [];

/**
 * A table's page, for a table the reader's catalog holds. One that is
 * not theirs, or does not exist, is said so here, before its views, its
 * people and its rows are asked for: the server refused each, and the
 * page offered to try again what it would refuse again.
 */
export function TableWorkspace(props: TableWorkspaceProps) {
  const { t } = useLingui();
  const catalog = useCatalog();
  const theirs = catalog.data
    ?.find((base) => base.id === props.baseId)
    ?.tables.some((table) => table.id === props.tableId);
  if (catalog.data && !theirs) {
    return (
      <div className="flex-1 overflow-y-auto p-6">
        <EmptyState
          title={t`This table is not available.`}
          description={t`This table does not exist or is not shared with you.`}
        />
      </div>
    );
  }
  return <OpenTable {...props} />;
}

type TableWorkspaceProps = {
  baseId: string;
  tableId: string;
  viewId?: string;
  /** A record to open in the side panel on arrival. */
  rowId?: string;
};

/**
 * The page itself: its header, the toolbar of the view shown, the view
 * itself, the panel of an open row, and the dialogs they call. What each
 * part needs is read and written by a hook of its own; this component
 * gives them to each other.
 *
 * It holds no `useMemo` and no `useCallback`: the React Compiler keeps
 * what it computes from one render to the next, the value the rows and
 * the cells read from its context among them.
 */
function OpenTable({ baseId, tableId, viewId, rowId }: TableWorkspaceProps) {
  const { t } = useLingui();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const session = useSession();
  const catalog = useCatalog();
  const base = catalog.data?.find((item) => item.id === baseId);
  const table = base?.tables.find((item) => item.id === tableId);
  const role = table?.role ?? base?.role ?? null;
  const views = useQuery(api.catalog.views.queryOptions({ tableId }));
  // A view someone else made, renamed, ordered or removed: the tabs are
  // read again.
  useChannel(baseId, {
    message: (message) => {
      if (message.type === "views" && message.tableId === tableId) {
        void views.refetch();
      }
    },
    resync: () => {
      void views.refetch();
    },
  });
  const collaborators = useQuery(
    api.catalog.collaborators.queryOptions({ baseId }),
  );
  const viewList = views.data?.views ?? [];
  const activeView = viewList.find((view) => view.id === viewId) ?? viewList[0];

  // The home lists the tables a person opened last; a failure there
  // changes nothing on this page.
  const openedId = table?.id;
  useEffect(() => {
    if (!openedId) return;
    void trpc.shortcuts.touchTable
      .mutate({ tableId: openedId })
      .then(() =>
        queryClient.invalidateQueries({
          queryKey: api.shortcuts.list.queryKey(),
        }),
      )
      .catch(() => undefined);
  }, [openedId, api, queryClient]);

  useEffect(() => {
    if (!viewId && activeView)
      void navigate({
        to: "/b/$baseId/t/$tableId/{-$viewId}",
        params: { baseId: baseId, tableId: tableId, viewId: activeView.id },
        replace: true,
      });
  }, [viewId, activeView, navigate, baseId, tableId]);

  // The view: its settings, its fields in its order, and its rows.
  const settings = useViewSettings({ tableId, view: activeView, role });
  const { config } = settings;
  const patchView = settings.patch;
  // What the person may do on the page, and to its rows.
  const external = table?.external ?? null;
  const rights = tableRights({
    role,
    external,
    // Each field says whether AnyGridDB keeps it beside a client's.
    hasSide: table?.columns.some((column) => column.side) ?? false,
    sorted: (config.sort?.length ?? 0) > 0,
  });
  const { writable, canAdd, canDelete, byHand } = rights;
  const [search, setSearch] = useState("");
  // The product tour runs once; when it finishes, the grid tips may show.
  const [tourDone, setTourDone] = useState(() => productTourDone());
  const onTourFinished = useCallback(() => setTourDone(true), []);
  const viewType = activeView?.viewType ?? "grid";
  const isGrid = viewType === "grid";
  // A phone has no room for a grid's columns: its rows are cards.
  const narrow = useNarrowScreen();
  const allColumns = table?.columns ?? NO_COLUMNS;
  const ordered = orderColumns(allColumns, config.fieldOrder);
  const visible = visibleColumns(ordered, config.hiddenFields);
  const groupBy = isGrid ? (config.groupBy ?? []) : [];
  const tintContext = {
    kinds: new Map(visible.map((column) => [column.name, column.kind])),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    me: session.data?.id,
  };
  const read = useViewRows({
    baseId,
    tableId,
    view: activeView,
    config,
    local: settings.local,
    search,
    columns: ordered,
  });
  const { rows } = read;
  const people = new Map<string, Collaborator>(
    (collaborators.data?.users ?? []).map((person) => [person.id, person]),
  );
  const rowsById = new Map(rows.loadedRows().map((row) => [row.id, row]));
  const states = useCircuitStates(tableId);
  const aggregates = useAggregates({
    tableId,
    viewId: activeView?.id,
    search,
    config,
    columns: allColumns,
    enabled: isGrid,
    version: rows.version,
  });

  // Who else is here, and on which cell.
  const [activeCell, setActiveCell] = useState<{
    rowId?: string;
    column?: string;
  }>({});
  const presence = usePresence(tableId, session.data?.id, {
    viewId: activeView?.id,
    ...activeCell,
  });
  const onActiveCell = (
    rowId: string | undefined,
    column: string | undefined,
  ) => setActiveCell({ rowId, column });

  // The changes the person makes.
  const reason = useReason(allColumns);
  const writes = useRowWrites({
    tableId,
    columns: allColumns,
    rows,
    rowsById,
    external: external !== null,
    stacked: read.layout === "stacks",
    byHand,
    filter: config.filter,
    reason,
  });
  const { addRow, deleteRows, duplicateRows, insertRows, moveRows } = writes;
  useUndoKeys(writes.undo, writes.redo);

  // The row open in the panel, and a row being added.
  const loaded = rows.loadedRows();
  const record = useRecordPanel({
    tableId,
    initial: rowId,
    rowsById,
    loaded,
  });
  // A client's table checks a new row as a whole, and a table with a
  // required field refuses an empty one: the row is filled first.
  const fillFirst =
    external !== null || allColumns.some((column) => column.required);
  const newRow = useNewRow({
    fillFirst,
    addRow,
    openRecord: record.open,
    start: read.newRowValues,
  });

  // What an empty grid says under its last line.
  const hint = emptyTableHint({
    total: rows.total,
    loading: rows.loading,
    grouped: groupBy.length > 0,
    searched: search.trim() !== "",
    // A filter the view cannot apply keeps every row out: the table is
    // not empty for that.
    filtered:
      rows.viewFilterBroken !== undefined ||
      (!config.filtersDisabled && (config.filter?.conditions.length ?? 0) > 0),
    canAdd,
    canImport: rights.import,
    copyPending:
      external?.synced != null &&
      external.synced.at === null &&
      isCopySourceEngine(external.engine),
  });

  // The dialogs the page opens.
  const [dialog, setDialog] = useState<TableDialog | null>(null);
  const editField = (target: FieldEditorTarget) =>
    setDialog({ kind: "field", target });
  const openDialog = (kind: "trash") => setDialog({ kind });
  // The automations, the status circuit and an import are pages of their
  // own under the table's address.
  const openPage = (page: "automations" | "circuit" | "import") => {
    const params = { baseId, tableId };
    void (page === "automations"
      ? navigate({
          to: "/b/$baseId/t/$tableId/automations/{-$automationId}",
          params,
        })
      : page === "circuit"
        ? navigate({ to: "/b/$baseId/t/$tableId/circuit", params })
        : navigate({ to: "/b/$baseId/t/$tableId/import", params }));
  };
  const [filterOpen, setFilterOpen] = useState(false);
  const fields = useFieldChanges({ tableId, refreshRows: rows.refresh });
  // A print and a file hold what the page shows.
  const shown = shownSettings(config, settings.local, isGrid);
  const exportView = useViewExport({
    tableId,
    tableName: table?.name ?? "",
    viewId: activeView?.id,
    search,
    settings: shown,
  });
  const viewPrint = useViewPrint({
    tableId,
    viewId: activeView?.id,
    viewName: activeView?.name,
    search,
    settings: shown,
  });

  function onHeaderAction(action: string, column: CatalogColumn) {
    const patch = fieldMenuPatch(action, column, { config, visible });
    if (patch) {
      // A condition added to the filter opens ready to be filled.
      void patchView(patch).then(() => {
        if (action === "filter") setFilterOpen(true);
      });
      return;
    }
    switch (action) {
      case "insert-left":
      case "insert-right":
        editField({
          mode: "create",
          position: column.position + (action === "insert-right" ? 1 : 0),
        });
        return;
      case "primary":
        fields.makePrimary(column);
        return;
      case "duplicate":
        fields.duplicate(column);
        return;
      case "delete":
        setDialog({ kind: "delete-field", column });
        return;
    }
  }

  if (!catalog.data || !views.data) {
    const failed = catalog.error ?? views.error;
    if (failed) {
      return (
        <LoadFailed
          error={failed}
          onRetry={() => {
            void catalog.refetch();
            void views.refetch();
          }}
        />
      );
    }
    return (
      <Loading className="flex flex-1 flex-col gap-3 overflow-hidden p-3">
        <Skeleton className="h-6 w-48" />
        <SkeletonRows rows={12} columns={6} />
      </Loading>
    );
  }
  if (!base || !table) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        {t`This table does not exist or is not shared with you.`}
      </p>
    );
  }

  const contextValue: TableContextValue = {
    baseId,
    table,
    tables: base.tables,
    columns: allColumns,
    role,
    view: activeView ?? null,
    people,
    locale,
    search,
    updateCells: (updates) => writes.updateCells(updates),
    setLinks: (row, column, targetIds) =>
      writes.setLinks(row, column, targetIds),
    openRecord: record.open,
    rowsById,
    saveStatus: writes.saveStatus,
    states,
  };

  const tintOf = (row: RowItem) =>
    resolveRowTint(row, visible, config.color, tintContext);
  const viewProps: ViewProps = {
    rows: loaded,
    total: rows.total,
    rowAt: rows.rowAt,
    ensure: rows.ensure,
    columns: visible,
    allColumns: ordered,
    config,
    canEdit: writable,
    onPatch: (patch: ViewPatch) => void patchView(patch),
    // A form fills its own fields; a card or a day added elsewhere opens
    // the new row with what it already knows.
    onCreate:
      viewType === "form"
        ? (values: Record<string, unknown>) => addRow(values)
        : newRow.addWith,
    tintOf,
    ...(byHand ? { onMoveRows: moveRows } : {}),
    groups: rows.groups,
    ...(read.counts ? { counts: read.counts } : {}),
    ...(read.dayQuery ? { dayQuery: read.dayQuery } : {}),
    ...(rights.manage && !external
      ? { onOpenFieldEditor: () => editField({ mode: "create" }) }
      : {}),
  };
  const openRow = record.row;

  return (
    <TableContext.Provider value={contextValue}>
      <div className="flex min-h-0 flex-1 flex-col">
        <TableHeader
          baseId={baseId}
          table={table}
          views={viewList}
          activeId={activeView?.id}
          role={role}
          presence={presence}
        />
        {table.external ? (
          <CopyNote external={table.external} locale={locale} />
        ) : null}
        <ViewToolbar
          config={config}
          columns={ordered}
          people={people}
          search={search}
          onSearch={setSearch}
          onPatch={(patch) => void patchView(patch)}
          canUndo={writes.canUndo}
          canRedo={writes.canRedo}
          onUndo={writes.undo}
          onRedo={writes.redo}
          onExport={rights.export ? exportView : undefined}
          onPrint={
            rights.export && viewType !== "form"
              ? () => void viewPrint.printView()
              : undefined
          }
          onImport={rights.import ? () => openPage("import") : undefined}
          onTrash={rights.trash ? () => openDialog("trash") : undefined}
          onAutomations={
            rights.automations ? () => openPage("automations") : undefined
          }
          // A client's rows have states when a key names them (ADR 0137);
          // without one, the editor says why.
          onCircuit={rights.manage ? () => openPage("circuit") : undefined}
          onAddField={
            rights.manage ? () => editField({ mode: "create" }) : undefined
          }
          onEditField={
            rights.manage
              ? (column) => editField({ mode: "edit", column })
              : undefined
          }
          // A form adds its own rows, and draws none.
          onNewRow={
            canAdd && viewType !== "form" ? newRow.addAndOpen : undefined
          }
          shape={isGrid ? "grid" : viewType === "form" ? "form" : "rows"}
          filterOpen={filterOpen}
          onFilterOpen={setFilterOpen}
          localSettings={
            !settings.editable && activeView
              ? { locked: activeView.locked }
              : undefined
          }
          savedAt={writes.savedAt}
          saveStatus={writes.saveStatus}
        />
        {rows.viewFilterBroken ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 border-b border-warning/40 bg-warning-surface px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1">
              {rows.viewFilterBroken === "gone"
                ? t`This view filters on a field that was deleted: it shows no rows until its filter is saved without it.`
                : rows.viewFilterBroken === "unreadable"
                  ? t`This view's filter can no longer be read: it shows no rows until a filter is saved again.`
                  : t`A field this view filters on no longer takes what the filter compares: the view shows no rows until its filter is corrected.`}
            </span>
            {settings.editable && rows.viewFilterBroken !== "changed" ? (
              <Button
                variant="outline"
                size="sm"
                // What the page shows of the filter is what reads: saved,
                // it replaces the one that does not. The page asks for the
                // same rows as before, so they are read again.
                onClick={() =>
                  void patchView({ filter: config.filter ?? null }).then(
                    rows.refresh,
                  )
                }
              >
                {rows.viewFilterBroken === "gone"
                  ? t`Save the filter without it`
                  : t`Remove the filter`}
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFilterOpen(true)}
            >
              {t`Correct the filter`}
            </Button>
          </div>
        ) : null}
        {settings.editable &&
        activeView?.config.unreadable?.some((key) => key !== "filter") ? (
          <div
            role="status"
            className="border-b border-warning/40 bg-warning-surface px-3 py-2 text-sm"
          >
            {t`Which fields this view shows or its form asks can no longer be read: its public link stays closed until they are saved again.`}
          </div>
        ) : null}
        {isGrid && rows.total > 0 && !tourDone ? (
          <ProductTour onFinished={onTourFinished} />
        ) : null}
        {isGrid && rows.total > 0 && tourDone ? (
          <GridTips canEdit={writable} />
        ) : null}
        <div
          className="flex min-h-0 flex-1 overflow-hidden"
          data-tour-anchor="rows"
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {isGrid && narrow && rows.loading ? (
              // A phone draws the grid's rows as cards: their shape waits.
              <Loading className="flex flex-col gap-3 overflow-hidden p-3">
                {[0, 1, 2, 3].map((card) => (
                  <Skeleton key={card} className="h-24 rounded-md" />
                ))}
              </Loading>
            ) : isGrid && narrow ? (
              <RowCards {...viewProps} groupBy={groupBy} canAdd={canAdd} />
            ) : isGrid ? (
              <GridView
                rows={rows}
                columns={visible}
                widths={config.columnWidths ?? {}}
                frozen={config.frozenColumns ?? DEFAULT_FROZEN}
                rowHeight={config.rowHeight ?? "short"}
                groupBy={groupBy}
                tintOf={tintOf}
                canEdit={writable}
                canAdd={canAdd}
                canDelete={canDelete}
                canManage={rights.manage}
                tableKeepsValues={!external || external.enrichable}
                aggregations={aggregates.aggregations}
                aggregateValues={aggregates.values}
                presence={presence.filter(
                  (peer) => peer.viewId === activeView?.id,
                )}
                onActiveCell={onActiveCell}
                onAddRow={newRow.addInGrid}
                emptyHint={
                  hint ? (
                    <EmptyTableHint
                      hint={hint}
                      canImport={rights.import}
                      onImport={() => openPage("import")}
                      hasSearch={search.trim() !== ""}
                      hasFilters={
                        !config.filtersDisabled &&
                        (config.filter?.conditions.length ?? 0) > 0
                      }
                      onClearSearch={() => setSearch("")}
                      onClearFilters={() => void patchView({ filter: null })}
                    />
                  ) : null
                }
                onInsertRows={async (list) => {
                  await insertRows(list);
                }}
                onDeleteRows={deleteRows}
                onDuplicateRows={duplicateRows}
                onInsertBeside={byHand && canAdd ? newRow.addBeside : undefined}
                onMoveRows={byHand ? moveRows : undefined}
                onResize={(column, width) =>
                  void patchView(widthPatch(config, column, width))
                }
                onReorder={(from, to) => {
                  const patch = orderPatch(ordered, from, to);
                  if (patch) void patchView(patch);
                }}
                onAggregate={(column, fn) =>
                  void patchView(aggregatePatch(config, column, fn))
                }
                onAddField={(position) =>
                  editField({ mode: "create", position })
                }
                onEditField={(column) => editField({ mode: "edit", column })}
                onHeaderAction={onHeaderAction}
              />
            ) : (
              <RowViews
                viewType={viewType}
                viewId={activeView?.id}
                view={viewProps}
                read={read}
                clientTableId={table.external ? table.id : undefined}
                canAdd={canAdd}
              />
            )}
          </div>
          {openRow ? (
            <RecordPanel
              row={openRow}
              columns={visible}
              onClose={record.close}
              onPrevious={record.previous}
              onNext={record.next}
              onDuplicate={
                canAdd && rowsById.has(openRow.id)
                  ? () => void duplicateRows([openRow.id])
                  : undefined
              }
              onDelete={
                canDelete
                  ? () => {
                      record.close();
                      void deleteRows([openRow.id]);
                    }
                  : undefined
              }
            />
          ) : null}
        </div>
      </div>

      <TableDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        table={table}
        tables={base.tables}
        removeField={fields.remove}
        refreshRows={rows.refresh}
        askReason={() => reason.ask(reason.everyField)}
      />
      {reason.asking ? <ReasonDialog onAnswer={reason.answer} /> : null}
      {viewPrint.printed ? (
        <PrintedView
          printed={viewPrint.printed.sheet}
          baseName={base.name}
          viewName={viewPrint.printed.viewName}
          printedBy={session.data?.displayName ?? ""}
        />
      ) : null}
      {newRow.filling ? (
        <NewRowDialog
          open
          columns={ordered}
          external={external !== null}
          initial={newRow.filling}
          onClose={newRow.stopFilling}
          onCreate={(values) => addRow(values, newRow.place)}
        />
      ) : null}
    </TableContext.Provider>
  );
}
