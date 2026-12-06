import { WIDGET_SIZES, firstFreeSpot } from "@anygriddb/core";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DragHandle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Loading,
  Skeleton,
} from "@anygriddb/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  Grid3x3,
  Hash,
  History,
  LayoutDashboard,
  MoreHorizontal,
  Pencil,
  Plus,
  Table2,
  Trash2,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useNarrowScreen } from "../../lib/narrow-screen";
import { useCatalog } from "../../lib/session";
import { LoadFailed } from "../shell/load-failed";
import { BlockedSourcesBanner } from "../table/source-reach";
import { trpc, useTRPC } from "../../lib/trpc";
import { grants } from "../../lib/types";
import { PromptDialog } from "../shell/dialogs";
import { Earlier } from "../history/earlier";
import {
  moveWidget,
  placeWidget,
  readingOrder,
  widgetCell,
} from "./widget-layout";
import { ViewWidget } from "./view-widget";
import { WidgetForm } from "./widget-form";
import {
  configString,
  isWidgetKind,
  type WidgetDraft,
} from "./widget-form-model";
import { lastValueText, measuredColumn, settingLabel } from "./widget-view";
import { PivotView } from "./pivot-view";
import { DashboardHistory, type WidgetBody } from "./dashboard-history";
import { useWidgetDrag, useWidgetDrop } from "./widget-drag";
import { useUndo } from "../grid/use-undo";
import { tableTakesUndo, undoShortcut } from "../../lib/keyboard-undo";
import { useLingui } from "@lingui/react/macro";
import { reasonOf, useErrorText } from "../../lib/errors";
import {
  formatAggregate,
  formatInstant,
  numberFormatOf,
} from "../../lib/format";
import { useLocale } from "../../lib/i18n";
import { useChannel, useTableChanges } from "../../lib/realtime";
// ECharts loads with the dashboards only (ADR 0035).
const ChartView = lazy(() =>
  import("./chart-view").then((module) => ({ default: module.ChartView })),
);

type WidgetModel = {
  id: string;
  kind: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  config: Record<string, unknown>;
};

type OpenForm = { mode: "add" } | { mode: "edit"; widget: WidgetModel };

/** Icon that matches the widget's kind: a figure, a chart, a pivot, a view. */
function WidgetKindIcon({ kind }: { kind: string }) {
  const className = "h-3.5 w-3.5 shrink-0 text-muted-foreground";
  if (kind === "metric") return <Hash className={className} aria-hidden />;
  if (kind === "pivot") return <Grid3x3 className={className} aria-hidden />;
  if (kind === "view_embed")
    return <Table2 className={className} aria-hidden />;
  return <BarChart3 className={className} aria-hidden />;
}

function bodyOf(widget: WidgetModel): WidgetBody {
  if (!isWidgetKind(widget.kind)) throw new Error("Internal error");
  return {
    title: widget.title,
    kind: widget.kind,
    x: widget.x,
    y: widget.y,
    w: widget.w,
    h: widget.h,
    config: widget.config,
  };
}

function placeOf(widget: WidgetModel) {
  return {
    id: widget.id,
    x: widget.x,
    y: widget.y,
    w: widget.w,
    h: widget.h,
  };
}

export function DashboardBoard(props: { baseId: string; dashboardId: string }) {
  return <DashboardEditor key={props.dashboardId} {...props} />;
}

function DashboardEditor(props: { baseId: string; dashboardId: string }) {
  const { t, i18n } = useLingui();
  const api = useTRPC();
  // A phone has no room for twelve columns: its widgets stand in one.
  const narrow = useNarrowScreen();
  const queryClient = useQueryClient();
  const catalog = useCatalog();
  const base = catalog.data?.find((item) => item.id === props.baseId);
  const manage = grants(base?.role, "dashboards.manage");
  const board = useQuery(
    api.dashboards.get.queryOptions({ dashboardId: props.dashboardId }),
  );
  const errorText = useErrorText();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<OpenForm | null>(null);
  // After a version was put back from the trail: the dashboard, the list
  // of dashboards (its name), and the widget's own figures.
  async function reread(widgetId?: string) {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: api.dashboards.get.queryKey({
          dashboardId: props.dashboardId,
        }),
      }),
      queryClient.invalidateQueries({
        queryKey: api.dashboards.list.queryKey({ baseId: props.baseId }),
      }),
      ...(widgetId
        ? [
            queryClient.invalidateQueries({
              queryKey: api.dashboards.widgetData.queryKey({
                dashboardId: props.dashboardId,
                widgetId,
              }),
            }),
          ]
        : []),
    ]);
  }
  const [renaming, setRenaming] = useState(false);
  const undo = useUndo({ keepFailed: true });
  const [history] = useState(() => new DashboardHistory(undo));
  const undoLast = undo.undo;
  const redoLast = undo.redo;

  useEffect(() => {
    const refresh = async () => {
      await queryClient.invalidateQueries({
        queryKey: api.dashboards.get.queryKey({
          dashboardId: props.dashboardId,
        }),
      });
    };
    history.setWrites({
      create: async (body) => {
        const created = await trpc.dashboards.upsertWidget.mutate({
          dashboardId: props.dashboardId,
          title: body.title,
          kind: body.kind,
          x: body.x,
          y: body.y,
          w: body.w,
          h: body.h,
          config: body.config,
        });
        await refresh();
        return { id: created.id };
      },
      update: async (id, body) => {
        await trpc.dashboards.upsertWidget.mutate({
          dashboardId: props.dashboardId,
          widgetId: id,
          title: body.title,
          kind: body.kind,
          x: body.x,
          y: body.y,
          w: body.w,
          h: body.h,
          config: body.config,
        });
        await Promise.all([
          refresh(),
          queryClient.invalidateQueries({
            queryKey: api.dashboards.widgetData.queryKey({
              dashboardId: props.dashboardId,
              widgetId: id,
            }),
          }),
        ]);
      },
      remove: async (id) => {
        await trpc.dashboards.deleteWidget.mutate({
          dashboardId: props.dashboardId,
          widgetId: id,
        });
        await refresh();
      },
      layout: async (widgets) => {
        await trpc.dashboards.layout.mutate({
          dashboardId: props.dashboardId,
          widgets: widgets.map((widget) => ({
            id: widget.id,
            x: widget.x,
            y: widget.y,
            w: widget.w,
            h: widget.h,
          })),
        });
        await refresh();
      },
      rename: async (name) => {
        await trpc.dashboards.update.mutate({
          dashboardId: props.dashboardId,
          name,
        });
        await Promise.all([
          refresh(),
          queryClient.invalidateQueries({
            queryKey: api.dashboards.list.queryKey({ baseId: props.baseId }),
          }),
        ]);
      },
    });
  }, [api, history, props.baseId, props.dashboardId, queryClient]);

  // Ctrl Z and Ctrl Y (or Ctrl Shift Z) undo this dashboard's changes,
  // as the Undo button beside Edit does once editing is done. Text being
  // typed, and a dialog, keep their own.
  useEffect(() => {
    if (!manage) return;
    const onKey = (event: KeyboardEvent) => {
      const action = undoShortcut(event);
      if (!action || !event.isTrusted || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!tableTakesUndo(target)) return;
      event.preventDefault();
      const run = action === "undo" ? undoLast : redoLast;
      void run().catch((cause: unknown) => {
        toast.error(errorText(cause));
      });
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [manage, undoLast, redoLast, errorText]);

  if (!base) return null;
  if (board.isLoading) {
    return (
      <Loading className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((widget) => (
          <Skeleton key={widget} className="h-64 rounded-md" />
        ))}
      </Loading>
    );
  }
  // A dashboard that is not there, or no longer: said so, where trying
  // again could only be refused again.
  if (
    !board.data &&
    (!board.isError || reasonOf(board.error).code === "unknown_dashboard")
  ) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        {t`This dashboard does not exist.`}
      </p>
    );
  }
  if (board.isError) {
    return (
      <LoadFailed error={board.error} onRetry={() => void board.refetch()} />
    );
  }

  const { dashboard, widgets } = board.data;
  const widgetTables = widgets.flatMap((widget) => {
    const tableId = configString(widget.config, "tableId");
    const table = base.tables.find((item) => item.id === tableId);
    return table ? [table] : [];
  });
  let oldestCopy: number | null = null;
  for (const table of widgetTables) {
    const at = table.external?.synced?.at;
    if (!at) continue;
    const time = new Date(at).getTime();
    if (oldestCopy === null || time < oldestCopy) oldestCopy = time;
  }
  const ordered = readingOrder(widgets);
  const modifying = manage && editing;
  const boardLocale = i18n.locale === "fr" ? "fr" : "en";

  function fail(cause: unknown) {
    toast.error(errorText(cause));
  }

  async function run(action: () => Promise<void>) {
    try {
      await action();
    } catch (cause) {
      fail(cause);
    }
  }

  async function commitLayout(layout: readonly WidgetModel[]) {
    await history.move(widgets.map(placeOf), layout.map(placeOf), t`Move`);
  }

  async function saveWidget(draft: WidgetDraft) {
    const title = draft.title.trim();
    if (form?.mode === "edit") {
      const before = bodyOf(form.widget);
      const after: WidgetBody = {
        ...before,
        title,
        kind: draft.kind,
        config: draft.config,
      };
      await history.edit(form.widget.id, before, after, t`Edit`);
      return;
    }
    const size = WIDGET_SIZES[draft.kind];
    const spot = firstFreeSpot(widgets, size);
    await history.add(
      {
        title,
        kind: draft.kind,
        ...size,
        ...spot,
        config: draft.config,
      },
      t`Add`,
    );
  }

  async function removeWidget(widget: WidgetModel) {
    await history.remove(widget.id, bodyOf(widget), t`Delete`);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
      <BlockedSourcesBanner
        tables={widgetTables}
        locale={boardLocale}
        surface="dashboard"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild size="icon" variant="ghost">
          <Link
            to="/b/$baseId/dashboards"
            params={{ baseId: props.baseId }}
            aria-label={t`Back`}
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <LayoutDashboard className="h-4 w-4 text-primary" aria-hidden />
        {/* Wide enough to be read: on a narrow screen what follows goes
            to the next line, where the name was cut to two letters. */}
        <div className="min-w-40 flex-1">
          <h1 className="truncate text-title font-semibold">
            {dashboard.name}
          </h1>
          {oldestCopy !== null ? (
            <p role="note" className="text-xs text-muted-foreground">
              {t`Figures follow the copy of ${{
                date: formatInstant(oldestCopy, i18n.locale),
              }}`}
            </p>
          ) : null}
        </div>
        {manage && !modifying ? (
          <>
            {undo.canUndo || undo.canRedo ? (
              <UndoRedo
                canUndo={undo.canUndo}
                canRedo={undo.canRedo}
                onUndo={() => void undoLast().catch(fail)}
                onRedo={() => void redoLast().catch(fail)}
              />
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditing(true)}
            >
              <Pencil className="h-4 w-4" aria-hidden />
              {t`Edit`}
            </Button>
          </>
        ) : null}
      </div>
      {modifying ? (
        <div className="flex flex-wrap items-center gap-2 rounded-sm bg-muted px-3 py-2">
          <p className="text-sm font-medium" role="status">
            {t`Editing`}
          </p>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <UndoRedo
              canUndo={undo.canUndo}
              canRedo={undo.canRedo}
              onUndo={() => void undoLast().catch(fail)}
              onRedo={() => void redoLast().catch(fail)}
            />
            <Button size="sm" variant="ghost" onClick={() => setRenaming(true)}>
              {t`Rename the dashboard`}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setForm({ mode: "add" })}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {t`Add a widget`}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEditing(false);
                setForm(null);
              }}
            >
              {t`Done editing`}
            </Button>
          </div>
        </div>
      ) : null}
      <div
        className="grid gap-3"
        style={{
          gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
          gridAutoRows: "4.5rem",
        }}
      >
        {ordered.map((widget, index) => (
          <WidgetCard
            key={widget.id}
            baseId={props.baseId}
            dashboardId={props.dashboardId}
            widget={widget}
            stacked={narrow}
            editing={modifying}
            first={index === 0}
            last={index === ordered.length - 1}
            onMove={(by) => {
              const layout = moveWidget(widgets, widget.id, by);
              if (!layout) return;
              void run(() => commitLayout(layout));
            }}
            onEdit={() => setForm({ mode: "edit", widget })}
            onReverted={() => void reread(widget.id)}
            onDelete={() => void run(() => removeWidget(widget))}
            onDropWidget={(draggedId) => {
              const layout = placeWidget(widgets, draggedId, index);
              if (!layout) return;
              void run(() => commitLayout(layout));
            }}
          />
        ))}
      </div>
      {widgets.length === 0 ? (
        <p className="rounded-sm border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          {t`Add a metric, a chart, or a view.`}
        </p>
      ) : null}
      <Dialog
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) setForm(null);
        }}
      >
        <DialogContent
          title={form?.mode === "edit" ? t`Edit the widget` : t`Add a widget`}
          wide
          fullOnPhone
        >
          {form ? (
            <WidgetForm
              key={form.mode === "edit" ? form.widget.id : "add"}
              baseId={props.baseId}
              mode={form.mode}
              initial={
                form.mode === "edit"
                  ? {
                      title: form.widget.title,
                      kind: isWidgetKind(form.widget.kind)
                        ? form.widget.kind
                        : "metric",
                      config: form.widget.config,
                    }
                  : null
              }
              onSubmit={async (draft) => {
                await saveWidget(draft);
                setForm(null);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <PromptDialog
        open={renaming}
        onOpenChange={setRenaming}
        title={t`Rename the dashboard`}
        label={t`Name`}
        initial={dashboard.name}
        submitLabel={t`Rename`}
        onSubmit={async (name) => {
          try {
            await history.rename(dashboard.name, name.trim(), t`Rename`);
          } catch (cause) {
            fail(cause);
          }
        }}
      >
        <Earlier
          kind="dashboard"
          id={props.dashboardId}
          seen={() => ({
            name: dashboard.name,
            description: dashboard.description,
          })}
          onReverted={() => void reread()}
        />
      </PromptDialog>
    </div>
  );
}

function UndoRedo(props: {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={!props.canUndo}
        onClick={props.onUndo}
      >
        {t`Undo`}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={!props.canRedo}
        onClick={props.onRedo}
      >
        {t`Redo`}
      </Button>
    </>
  );
}

function WidgetCard(props: {
  baseId: string;
  dashboardId: string;
  editing: boolean;
  /** The first or last in reading order: it moves no further that way. */
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onEdit: () => void;
  /** An earlier version was put back from the trail (ADR 0089). */
  onReverted: () => void;
  onDelete: () => void;
  onDropWidget: (draggedId: string) => void;
  widget: WidgetModel;
  /** On a narrow screen: under the widget before it, the page's width. */
  stacked: boolean;
}) {
  const { t } = useLingui();
  const errorText = useErrorText();
  const api = useTRPC();
  const [earlier, setEarlier] = useState(false);
  const { locale } = useLocale();
  const catalog = useCatalog();
  // A sum or a mean is written as its field is: euros stay euros.
  const tables = catalog.data?.find((item) => item.id === props.baseId)?.tables;
  const measured = measuredColumn(tables, props.widget.config);
  const data = useQuery(
    api.dashboards.widgetData.queryOptions({
      dashboardId: props.dashboardId,
      widgetId: props.widget.id,
    }),
  );
  // A figure and a chart follow their table: once its rows change, they
  // are read again. A view's widget reads its own rows, and follows them.
  useTableChanges(
    props.widget.kind === "view_embed"
      ? undefined
      : configString(props.widget.config, "tableId") || undefined,
    () => void data.refetch(),
  );
  // And the fields of its base: a figure of a field that was removed is
  // no figure any more, and must not stay on the screen as one.
  useChannel(props.baseId, {
    message: (message) => {
      if (message.type === "catalog") void data.refetch();
    },
    resync: () => {
      void data.refetch();
    },
  });
  // What a read that failed had read before is no longer what the widget
  // holds: the figure of a field since removed must not stay as one.
  const shown = data.isError ? undefined : data.data;
  const name = props.widget.title;
  const { dragProps, dragButtonProps, isDragging } = useWidgetDrag(
    props.widget.id,
    name,
    props.editing,
  );
  const ref = useRef<HTMLElement>(null);
  const { dropProps, isDropTarget } = useWidgetDrop(
    ref,
    props.widget.id,
    props.onDropWidget,
    props.editing,
  );

  return (
    <>
      <article
        ref={ref}
        {...dropProps}
        // While widgets are arranged, each is a place to drop another,
        // reached with Tab: it takes the keyboard and says its name.
        {...(props.editing ? { "aria-label": name, tabIndex: -1 } : {})}
        className={cn(
          "flex min-h-0 flex-col overflow-hidden rounded-sm border bg-card focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
          props.editing
            ? "border-dashed border-strong-border"
            : "border-border",
          isDropTarget && "ring-2 ring-primary",
          isDragging && "opacity-50",
        )}
        style={widgetCell(props.widget, props.stacked)}
      >
        <header
          className="flex items-center gap-2 border-b border-border px-3 py-2"
          {...(props.editing ? dragProps : {})}
        >
          {props.editing ? (
            <DragHandle {...dragButtonProps} label={t`Move ${name}`} />
          ) : null}
          <WidgetKindIcon kind={props.widget.kind} />
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium">
            {name}
          </h2>
          {props.editing ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  aria-label={t`Actions for ${{ widget: name }}`}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={props.onEdit}>
                  <Pencil className="h-4 w-4" aria-hidden />
                  {t`Edit`}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setEarlier(true)}>
                  <History className="h-4 w-4" aria-hidden />
                  {t`Earlier`}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={props.first}
                  onSelect={() => props.onMove(-1)}
                >
                  <ArrowUp className="h-4 w-4" aria-hidden />
                  {t`Move earlier`}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={props.last}
                  onSelect={() => props.onMove(1)}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden />
                  {t`Move later`}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem danger onSelect={props.onDelete}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                  {t`Delete`}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </header>
        <div className="min-h-0 flex-1 p-3">
          {data.isLoading ? (
            <Loading className="h-full">
              <Skeleton className="h-full" />
            </Loading>
          ) : shown?.kind === "metric" ? (
            <p className="flex h-full items-center justify-center text-display font-semibold tabular-nums">
              {shown.fn === "last"
                ? lastValueText(shown.value, measured, locale)
                : formatAggregate(shown.value, shown.fn, measured, locale, 2)}
            </p>
          ) : shown?.kind === "chart" ? (
            <Suspense
              fallback={
                <Loading className="h-full">
                  <Skeleton className="h-full" />
                </Loading>
              }
            >
              <ChartView
                data={shown}
                title={name}
                numberFormat={numberFormatOf(measured)}
              />
            </Suspense>
          ) : shown?.kind === "pivot" ? (
            <PivotView
              data={shown}
              title={name}
              measured={measured}
              rowsLabel={
                settingLabel(tables, props.widget.config, "rowsBy") ?? "—"
              }
              columnsLabel={
                settingLabel(tables, props.widget.config, "columnsBy") ?? "—"
              }
            />
          ) : shown?.kind === "view_embed" ? (
            <ViewWidget
              baseId={props.baseId}
              tableId={shown.tableId}
              viewId={shown.viewId}
              title={name}
            />
          ) : (
            <div className="flex h-full flex-col items-start justify-center gap-2">
              <p className="text-sm text-danger">{errorText(data.error)}</p>
              <Button
                size="xs"
                variant="outline"
                disabled={data.isFetching}
                onClick={() => void data.refetch()}
              >
                {t`Try again`}
              </Button>
            </div>
          )}
        </div>
      </article>
      {earlier ? (
        <Dialog open onOpenChange={setEarlier}>
          <DialogContent title={t`Earlier`}>
            <Earlier
              kind="widget"
              id={props.widget.id}
              seen={() => ({
                title: props.widget.title,
                kind: props.widget.kind,
                config: props.widget.config,
              })}
              onReverted={props.onReverted}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
