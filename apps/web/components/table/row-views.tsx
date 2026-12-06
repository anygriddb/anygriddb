import { Loading, SkeletonRows } from "@anygriddb/ui";
import { RowsError } from "../grid/rows-error";
import { CalendarView } from "../views/calendar-view";
import { FormView } from "../views/form-view";
import { GalleryView } from "../views/gallery-view";
import { KanbanView } from "../views/kanban-view";
import { ListView } from "../views/list-view";
import { MapView } from "../views/map-view";
import { TimelineView } from "../views/timeline-view";
import type { ViewProps } from "../views/view-common";
import type { useViewRows } from "./use-view-rows";

/**
 * A view that draws its rows as cards, days, a timeline, a form or a map:
 * every view but the grid, which reads its rows as it scrolls. Each waits
 * for its rows, and says why they could not be read.
 */
export function RowViews(props: {
  viewType: string;
  viewId: string | undefined;
  view: ViewProps;
  read: ReturnType<typeof useViewRows>;
  /** A client's table, whose fields an administrator may bring in line. */
  clientTableId: string | undefined;
  /** Whether the person may add rows: a form does nothing else. */
  canAdd: boolean;
}) {
  const { view, read } = props;
  const { rows } = read;
  if (rows.error) {
    return (
      <RowsError
        error={rows.error}
        onRetry={rows.refresh}
        tableId={props.clientTableId}
      />
    );
  }
  if (rows.loading) {
    return (
      <Loading className="flex-1 overflow-hidden p-3">
        <SkeletonRows rows={12} columns={6} />
      </Loading>
    );
  }
  switch (props.viewType) {
    case "kanban":
      return <KanbanView {...view} />;
    case "gallery":
      return <GalleryView {...view} />;
    case "list":
      return <ListView {...view} />;
    case "calendar":
      return (
        <CalendarView
          {...view}
          month={read.calendarMonth}
          onMonth={read.setCalendarMonth}
          pickedDay={read.pickedDay}
          onPickDay={read.setPickedDay}
          {...(props.viewId ? { viewId: props.viewId } : {})}
        />
      );
    case "timeline":
      return (
        <TimelineView
          {...view}
          focus={read.timelineFocus}
          onFocus={read.setTimelineFocus}
        />
      );
    case "form":
      return <FormView {...view} canEdit={props.canAdd} />;
    default:
      return <MapView {...view} />;
  }
}
