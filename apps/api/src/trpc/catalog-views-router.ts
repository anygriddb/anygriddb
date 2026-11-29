/**
 * Views of a table.
 */
import {
  AppError,
  createViewInputSchema,
  deleteViewInputSchema,
  duplicateViewInputSchema,
  listViewsInputSchema,
  reorderViewsInputSchema,
  roleGrants,
  updateViewInputSchema,
} from "@anygriddb/core";
import { granted } from "../access/declaration.js";
import { loadEngine } from "../data/engine.js";
import {
  canEditView,
  createView,
  duplicateView,
  listViews,
  loadView,
  reorderViews,
  trashView,
  updateView,
} from "../data/views.js";
import { hiddenColumnNames, readableTables } from "../data/acl.js";
import { publishViews } from "../realtime/channels.js";
import { logPublish } from "./catalog-shared.js";
import type { Context } from "./context.js";
import { authorize, guardTable, handle, tableAccess } from "./guard.js";
import { asking, requestNames } from "./init.js";

/**
 * Tells the open screens of a base that the views of a table changed, for
 * a view everyone of the table sees. A person's own view is theirs alone:
 * nobody else is told of it.
 */
async function tellViews(
  ctx: Context,
  table: { id: string; baseId: string },
  shared: boolean,
): Promise<void> {
  if (!shared) return;
  await publishViews(ctx.bus, table.baseId, table.id, logPublish(ctx));
}

export const catalogViewProcedures = {
  views: asking({ asks: ["rows.read"] })
    .input(listViewsInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const { user, bindings, table } = await guardTable(
          ctx,
          input.tableId,
          "rows.read",
        );
        const hidden = await hiddenColumnNames(
          ctx.db,
          { userId: user.id, bindings },
          table,
        );
        return {
          views: await listViews(ctx.db, input.tableId, user.id, hidden),
        };
      }),
    ),
  createView: asking({ asks: ["views.manage"], also: ["rows.read"] })
    .input(createViewInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const personal = input.personal === true;
        const { user, bindings, table } = await guardTable(
          ctx,
          input.tableId,
          personal ? "rows.read" : "views.manage",
        );
        const { engine } = await loadEngine(
          ctx.db,
          input.tableId,
          readableTables(bindings, new Map()),
        );
        const made = await createView(
          ctx.db,
          engine,
          user.id,
          {
            tableId: input.tableId,
            name: input.name,
            viewType: input.viewType,
            config: input.config,
            ownerId: personal ? user.id : null,
          },
          await hiddenColumnNames(ctx.db, { userId: user.id, bindings }, table),
        );
        await tellViews(ctx, table, !personal);
        return made;
      }),
    ),
  updateView: asking({
    asks: ["rows.read"],
    also: ["views.manage", "schema.manage"],
  })
    .input(updateViewInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const actor = await authorize(ctx);
        const view = await loadView(ctx.db, input.viewId);
        const { user, role, table } = await tableAccess(
          ctx,
          actor,
          view.tableId,
          "rows.read",
          "unknown_view",
        );
        if (
          !canEditView(view, user.id, role) ||
          (input.locked !== undefined && !granted(role, "schema.manage"))
        ) {
          throw new AppError("access_denied");
        }
        const { engine } = await loadEngine(ctx.db, view.tableId, () => true);
        const updated = await updateView(
          ctx.db,
          engine,
          user.id,
          view,
          input,
          "web",
          await hiddenColumnNames(
            ctx.db,
            { userId: user.id, bindings: actor.bindings },
            table,
          ),
        );
        await tellViews(ctx, table, view.ownerId === null);
        return updated;
      }),
    ),
  duplicateView: asking({ asks: ["rows.read"], also: ["views.manage"] })
    .input(duplicateViewInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const actor = await authorize(ctx);
        const view = await loadView(ctx.db, input.viewId);
        const { user, role, table } = await tableAccess(
          ctx,
          actor,
          view.tableId,
          "rows.read",
          "unknown_view",
        );
        const personal = !roleGrants(role, "views.manage");
        if (view.ownerId && view.ownerId !== user.id) {
          throw new AppError("access_denied");
        }
        const shared = !(personal || view.ownerId);
        const copy = await duplicateView(
          ctx.db,
          user.id,
          view,
          input.name ?? (await requestNames(ctx)).copy(view.name).slice(0, 80),
          personal || view.ownerId ? user.id : null,
          await hiddenColumnNames(
            ctx.db,
            { userId: user.id, bindings: actor.bindings },
            table,
          ),
        );
        await tellViews(ctx, table, shared);
        return copy;
      }),
    ),
  reorderViews: asking({ asks: ["views.manage"] })
    .input(reorderViewsInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const { user, table } = await guardTable(
          ctx,
          input.tableId,
          "views.manage",
        );
        await reorderViews(ctx.db, user.id, input.tableId, input.order);
        await tellViews(ctx, table, true);
        return { ok: true as const };
      }),
    ),
  deleteView: asking({ asks: ["rows.read"], also: ["views.manage"] })
    .input(deleteViewInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const actor = await authorize(ctx);
        const view = await loadView(ctx.db, input.viewId);
        const { user, role, table } = await tableAccess(
          ctx,
          actor,
          view.tableId,
          "rows.read",
          "unknown_view",
        );
        if (!canEditView(view, user.id, role)) {
          throw new AppError("access_denied");
        }
        await trashView(ctx.db, user.id, view);
        await tellViews(ctx, table, view.ownerId === null);
        return { ok: true as const };
      }),
    ),
};
