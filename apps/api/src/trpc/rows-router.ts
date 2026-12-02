import { rulesOwner } from "../data/acting-context.js";
import {
  addCommentInputSchema,
  andFilters,
  AppError,
  buildReadRows,
  auditReadInputSchema,
  deleteCommentInputSchema,
  deleteRowsInputSchema,
  type EngineCatalog,
  importCommitInputSchema,
  insertRowInputSchema,
  insertRowsInputSchema,
  legacyFiltersToGroup,
  linkCandidatesInputSchema,
  listCommentsInputSchema,
  moveRowsInputSchema,
  normalizeViewConfig,
  parseMentions,
  pruneViewConfig,
  type ReadSpec,
  resolveCommentInputSchema,
  restoreRowsInputSchema,
  revertRowInputSchema,
  roleGrants,
  rowsAggregateInputSchema,
  rowsGetInputSchema,
  rowsPrintInputSchema,
  rowsReadInputSchema,
  setLinksInputSchema,
  setStatusInputSchema,
  signRowInputSchema,
  transitionRowInputSchema,
  trashInputSchema,
  updateCommentInputSchema,
  updateRowsInputSchema,
  viewFilter,
  takingOut,
} from "@anygriddb/core";
import { granted } from "../access/declaration.js";
import {
  addComment,
  commentPlace,
  commentTableId,
  deleteComment,
  listComments,
  resolveComment,
  updateComment,
} from "../data/comments.js";
import { assertJobCapacity, enqueueJob } from "../jobs.js";
import { readerEngine } from "../data/acl.js";
import { splitRowFields } from "../data/split-row-fields.js";
import { listExternalTrash, readExternalAudit } from "../sources/writes.js";
import {
  attachExternalStatuses,
  type Drift,
  readStatusEvents,
} from "../sources/statuses.js";
import { loadEngine, type CatalogRows } from "../data/engine.js";
import {
  keepStagedImport,
  loadStagedImport,
  newTableColumns,
} from "../data/import-commit.js";
import { insertTable } from "../data/schema-ops.js";
import { linkCandidates } from "../data/relations.js";
import {
  aggregateRows,
  assertFieldsWritable,
  assertRowExists,
  assertRowsInScope,
  fieldsHiddenOnRow,
  attachSignatures,
  listTrash,
  readAudit,
  readByIds,
  readPage,
  safeTimeZone,
  visibleFields,
  writeColumns,
  type RowRecord,
} from "../data/rows.js";
import { revertRow } from "../services/revert-row.js";
import { loadView } from "../data/views.js";
import { proveSigner } from "../auth/proofs.js";
import { recordExport } from "../data/export-audit.js";
import { readViewPrint } from "../data/view-print.js";
import { publishCatalog } from "../realtime/channels.js";
import { enrichAttachments } from "../attachments.js";
import {
  commentNotifications,
  notify,
  type NotifyDeps,
} from "../notifications.js";
import {
  trashScope,
  changeStatus,
  createRows,
  deleteRows,
  loadRowScope,
  moveRows,
  replaceLinks,
  restoreRows,
  signRowAs,
  transitionRowAs,
  updateRows,
  type RowScope,
  type RowServiceDeps,
} from "../services/rows.js";
import type { Context } from "./context.js";
import { queueDeps } from "./jobs-router.js";
import {
  assertGrants,
  authorize,
  guardBase,
  guardTable,
  guardTableRows,
  handle,
  tableAccess,
  type TableAccess,
} from "./guard.js";
import { asking, requestNames, requireUser, t } from "./init.js";
import { liveColumnNames } from "../data/live.js";
import { resolveSmtp } from "../integrations/smtp.js";

/** AnyGridDB's own rows are named by a uuid. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The engine for the caller: their roles, and their field and row rules. */
async function engineFor(
  ctx: Context,
  access: TableAccess,
): Promise<{ engine: EngineCatalog; rows: CatalogRows }> {
  return readerEngine(ctx.db, access.table.id, {
    userId: access.user.id,
    bindings: access.bindings,
  });
}

/** What the row service needs from a request. */
function serviceDeps(ctx: Context): RowServiceDeps {
  return {
    db: ctx.db,
    bus: ctx.bus,
    log: (error, message) => ctx.req.log.error({ err: error }, message),
    proveSigner: (userId, signature, given) =>
      proveSigner(ctx, userId, signature, given),
  };
}

function scopeOf(ctx: Context, access: TableAccess): Promise<RowScope> {
  return loadRowScope(
    ctx.db,
    {
      userId: access.user.id,
      bindings: access.bindings,
      noDelete: ctx.tokenScope?.allowDelete === false,
    },
    access.table,
  );
}

/** The caller's view of a table they may write, or delete from. */
async function writeScope(
  ctx: Context,
  tableId: string,
  permission: "rows.write" | "rows.delete" = "rows.write",
): Promise<RowScope> {
  // A token kept from deleting is refused by what it was entrusted; it
  // is told why, which says nothing of the table. Who calls is read first:
  // the token's scope comes with it.
  await requireUser(ctx);
  if (permission === "rows.delete" && ctx.tokenScope?.allowDelete === false) {
    throw new AppError("token_cannot_delete");
  }
  return scopeOf(ctx, await guardTable(ctx, tableId, permission));
}

async function notifyDeps(ctx: Context): Promise<NotifyDeps> {
  const { config: smtp } = await resolveSmtp(ctx.db, ctx.env);
  return {
    db: ctx.db,
    bus: ctx.bus,
    smtp,
    webOrigin: ctx.env.PUBLIC_URL,
    log: (error, message) => ctx.req.log.error({ err: error }, message),
    keys: ctx.env.AUTH_ENCRYPTION_KEY,
  };
}

async function readSpec(
  ctx: Context,
  access: TableAccess,
  input: {
    viewId?: string;
    filter?: ReadSpec["filter"];
    filters?: Parameters<typeof legacyFiltersToGroup>[0];
    search?: string;
    sort?: ReadSpec["sort"];
    groupBy?: string | ReadSpec["groupBy"];
    fields?: readonly string[];
    offset?: number;
    limit: number;
    timeZone?: string;
    ignoreViewFilter?: boolean;
  },
  engine: EngineCatalog,
): Promise<ReadSpec> {
  let viewConfig = {};
  if (input.viewId) {
    const view = await loadView(ctx.db, input.viewId);
    if (
      view.tableId !== access.table.id ||
      (view.ownerId && view.ownerId !== access.user.id)
    ) {
      throw new AppError("invalid_view");
    }
    viewConfig = pruneViewConfig(
      normalizeViewConfig(view.config, view.viewType),
      await liveColumnNames(ctx.db, access.table.id),
    );
  }
  const config = normalizeViewConfig(viewConfig);
  const groupBy =
    typeof input.groupBy === "string"
      ? [{ column: input.groupBy, direction: "asc" as const }]
      : (input.groupBy ?? (input.viewId ? config.groupBy : undefined));
  const fields = visibleFields(engine, input.fields);
  return {
    filter: andFilters(
      input.ignoreViewFilter ? undefined : viewFilter(config),
      input.filter,
      input.filters && input.filters.length > 0
        ? legacyFiltersToGroup(input.filters)
        : undefined,
    ),
    search: input.search ?? (input.viewId ? config.search : undefined),
    sort:
      input.sort ??
      (input.viewId && !input.ignoreViewFilter ? config.sort : undefined),
    groupBy,
    fields,
    offset: input.offset ?? 0,
    limit: input.limit,
    timeZone: safeTimeZone(input.timeZone),
    me: rulesOwner(access.user.id),
  };
}

function attachmentColumns(engine: EngineCatalog): string[] {
  return engine.table.columns
    .filter((column) => column.fieldType === "attachment")
    .map((column) => column.name);
}

/**
 * Statuses, signatures, and attachment metadata, added after the SQL read.
 * A client's row gets its status from AnyGridDB's database, and `ag_drift`
 * when a check found it changed since it was sealed (ADR 0033). Both carry
 * the `ag_` no field can be named, so a client's column named `signature`
 * or `drift` keeps its value (ADR 0118).
 */
async function withSignatures(
  ctx: Context,
  engine: EngineCatalog,
  rows: RowRecord[],
) {
  await enrichAttachments(
    ctx.db,
    engine.table.id,
    attachmentColumns(engine),
    rows,
  );
  const drifts = await attachExternalStatuses(ctx.db, engine, rows);
  const signed = await attachSignatures(
    ctx.db,
    { id: engine.table.id, external: engine.table.external !== undefined },
    rows,
  );
  return signed.map((row) =>
    Object.assign(row, {
      ag_drift: drifts.get(row.id) ?? (null as Drift | null),
    }),
  );
}

/**
 * Whether a read was refused because of its view's stored filter alone: a
 * field it names was converted, and an operator no longer fits. The page
 * then opens with no rows and says so. It never reads the table without
 * that filter, which would show rows the view keeps out.
 */
async function stoppedByViewFilter(
  ctx: Context,
  access: TableAccess,
  input: Parameters<typeof readSpec>[2],
  engine: EngineCatalog,
  error: unknown,
): Promise<boolean> {
  if (
    !input.viewId ||
    input.ignoreViewFilter ||
    !(error instanceof AppError) ||
    (error.code !== "invalid_filter" && error.code !== "not_comparable")
  ) {
    return false;
  }
  const without = await readSpec(
    ctx,
    access,
    { ...input, ignoreViewFilter: true },
    engine,
  );
  try {
    buildReadRows(engine, without);
    return true;
  } catch (cause) {
    // The filter asked with this read is at fault: it is refused as such.
    if (cause instanceof AppError) return false;
    throw cause;
  }
}

export const rowsRouter = t.router({
  read: asking({ asks: ["rows.read"], also: ["data.export"] })
    .input(rowsReadInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTableRows(ctx, input.tableId);
        const { engine } = await engineFor(ctx, access);
        const spec = await readSpec(ctx, access, input, engine);
        let page: Awaited<ReturnType<typeof readPage>>;
        try {
          page = await readPage(ctx.db, engine, spec, {
            total: input.withTotal,
            exact: input.exactTotal,
            groups: input.withGroups,
            budget: ctx.readBudget,
          });
        } catch (error) {
          if (!(await stoppedByViewFilter(ctx, access, input, engine, error))) {
            throw error;
          }
          return {
            rows: [],
            total: 0,
            totalEstimated: false,
            groups: [],
            offset: spec.offset ?? 0,
            viewFilterBroken: true as const,
          };
        }
        return {
          rows: await withSignatures(ctx, engine, page.rows),
          // Null when the page was read without its count.
          total: page.total,
          totalEstimated: page.totalEstimated,
          groups: page.groups,
          offset: spec.offset ?? 0,
          viewFilterBroken: undefined as true | undefined,
        };
      }),
    ),
  get: asking({ asks: ["rows.read"], also: ["data.export"] })
    .input(rowsGetInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTableRows(ctx, input.tableId);
        const { engine } = await engineFor(ctx, access);
        const rows = await readByIds(
          ctx.db,
          engine,
          input.rowIds,
          safeTimeZone(input.timeZone),
          visibleFields(engine),
          ctx.readBudget,
        );
        return { rows: await withSignatures(ctx, engine, rows) };
      }),
    ),
  aggregate: asking({ asks: ["rows.read"], also: ["data.export"] })
    .input(rowsAggregateInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTableRows(ctx, input.tableId);
        const { engine } = await engineFor(ctx, access);
        const asked = { ...input, limit: 1 };
        const spec = await readSpec(ctx, access, asked, engine);
        try {
          const values = await aggregateRows(ctx.db, engine, spec, input.items);
          return { values };
        } catch (error) {
          if (!(await stoppedByViewFilter(ctx, access, asked, engine, error))) {
            throw error;
          }
          return { values: input.items.map(() => null) };
        }
      }),
    ),
  /**
   * A view printed (ADR 0153): its rows whole, for a person at a screen,
   * who may take them out of the base. Kept on the change trail as an
   * export is, with how many rows it held.
   */
  print: asking({ asks: ["rows.read", "data.export"] })
    .input(rowsPrintInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTable(ctx, input.tableId, "rows.read");
        assertGrants(access.role, "data.export");
        const { engine } = await engineFor(ctx, {
          ...access,
          bindings: takingOut(access.bindings),
        });
        const printed = await readViewPrint(
          ctx.db,
          engine,
          access.user.id,
          input,
          ctx.readBudget,
        );
        await recordExport(ctx.db, {
          userId: access.user.id,
          tableId: access.table.id,
          source: "web",
          export: {
            kind: "print",
            format: "print",
            rows: printed.rows.length,
            ...(input.viewId ? { viewId: input.viewId } : {}),
          },
        });
        return printed;
      }),
    ),
  insert: asking({ asks: ["rows.write"] })
    .input(insertRowInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const scope = await writeScope(ctx, input.tableId);
        const row = splitRowFields(scope.engine, input.values);
        const [id] = await createRows(
          serviceDeps(ctx),
          scope,
          [
            {
              values: row.values,
              ...(row.links.length > 0 ? { links: row.links } : {}),
            },
          ],
          { reason: input.reason, source: "web" },
          input.place,
        );
        if (!id) throw new AppError("no_row");
        return { id };
      }),
    ),
  insertMany: asking({ asks: ["rows.write"] })
    .input(insertRowsInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const scope = await writeScope(ctx, input.tableId);
        const ids = await createRows(
          serviceDeps(ctx),
          scope,
          input.rows.map((values) => {
            const row = splitRowFields(scope.engine, values);
            return {
              values: row.values,
              ...(row.links.length > 0 ? { links: row.links } : {}),
            };
          }),
          { reason: input.reason, source: "web" },
          input.place,
        );
        return { ids };
      }),
    ),
  move: asking({ asks: ["rows.write"] })
    .input(moveRowsInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const scope = await writeScope(ctx, input.tableId);
        const ids = await moveRows(
          serviceDeps(ctx),
          scope,
          input.rowIds,
          input.place,
          { source: "web" },
        );
        return { ids };
      }),
    ),
  updateMany: asking({ asks: ["rows.write"] })
    .input(updateRowsInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const scope = await writeScope(ctx, input.tableId);
        const ids = await updateRows(
          serviceDeps(ctx),
          scope,
          input.updates.map((update) => {
            const row = splitRowFields(scope.engine, update.values);
            return {
              rowId: update.rowId,
              values: row.values,
              ...(row.links.length > 0 ? { links: row.links } : {}),
              ...(update.expected !== undefined
                ? { expected: update.expected }
                : {}),
            };
          }),
          {
            reason: input.reason,
            source: "web",
          },
        );
        return { ids };
      }),
    ),
  deleteMany: asking({ asks: ["rows.delete"] })
    .input(deleteRowsInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const scope = await writeScope(ctx, input.tableId, "rows.delete");
        const ids = await deleteRows(serviceDeps(ctx), scope, input.rowIds, {
          reason: input.reason,
          source: "web",
        });
        return { ids };
      }),
    ),
  trash: asking({ asks: ["rows.delete"], also: ["data.export"] })
    .input(trashInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTableRows(ctx, input.tableId, "rows.delete");
        const { engine } = await engineFor(ctx, access);
        const deletedBy = trashScope({
          actorId: access.user.id,
          table: access.table,
          engine,
        });
        // A deleted row is compared with no rule any more: a token held to
        // some rows is given no name, its author's own deletions included.
        const named = <T extends { rowId: string; label: string }>(
          rows: T[],
        ) =>
          ctx.tokenScope && engine.access?.rowFilter(access.table.id)
            ? rows.map((row) => ({ ...row, label: row.rowId }))
            : rows;
        // A client's rows: those deleted through AnyGridDB (ADR 0007).
        if (access.table.storage === "external") {
          return {
            own: false,
            rows: named(await listExternalTrash(ctx.db, engine, input.limit)),
          };
        }
        return {
          own: deletedBy !== undefined,
          rows: named(
            await listTrash(
              ctx.db,
              engine,
              {
                tableId: access.table.id,
                physicalName: access.table.physicalName,
              },
              input.limit,
              deletedBy,
            ),
          ),
        };
      }),
    ),
  restore: asking({ asks: ["rows.delete"] })
    .input(restoreRowsInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const scope = await writeScope(ctx, input.tableId, "rows.delete");
        return restoreRows(serviceDeps(ctx), scope, input.rowIds, {
          reason: input.reason,
          source: "restore",
        });
      }),
    ),
  setLinks: asking({ asks: ["rows.write"], also: ["rows.read"] })
    .input(setLinksInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const scope = await writeScope(ctx, input.tableId);
        await replaceLinks(
          serviceDeps(ctx),
          scope,
          input.rowId,
          input.targetIds
            ? { column: input.column, targetIds: input.targetIds }
            : {
                column: input.column,
                add: input.add ?? [],
                remove: input.remove ?? [],
              },
          { reason: input.reason, source: "web" },
        );
        const [row] = await readByIds(
          ctx.db,
          scope.engine,
          [input.rowId],
          "UTC",
        );
        return { link: row?.[input.column] ?? [] };
      }),
    ),
  linkCandidates: asking({ asks: ["rows.read"], also: ["data.export"] })
    .input(linkCandidatesInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTableRows(ctx, input.tableId);
        const { engine } = await engineFor(ctx, access);
        const column = engine.table.columns.find(
          (item) => item.name === input.column,
        );
        if (!column?.relation) {
          throw new AppError("invalid_relation");
        }
        return {
          rows: await linkCandidates(
            ctx.db,
            engine,
            column,
            input.search,
            input.limit,
          ),
        };
      }),
    ),
  setStatus: asking({ asks: ["rows.transition"] })
    .input(setStatusInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        // Each move is a step of the circuit, given to whom the step names.
        const access = await guardTable(ctx, input.tableId, "rows.transition");
        const scope = await scopeOf(ctx, access);
        await changeStatus(
          serviceDeps(ctx),
          { ...scope, role: access.role },
          input.rowId,
          input.status,
          { source: "web" },
        );
        return { ok: true as const };
      }),
    ),
  transition: asking({ asks: ["rows.transition"] })
    .input(transitionRowInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTable(ctx, input.tableId, "rows.transition");
        const scope = await scopeOf(ctx, access);
        return transitionRowAs(
          serviceDeps(ctx),
          { ...scope, role: access.role },
          input,
          { source: "web" },
        );
      }),
    ),
  sign: asking({ asks: ["rows.transition"] })
    .input(signRowInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTable(ctx, input.tableId, "rows.transition");
        await signRowAs(
          serviceDeps(ctx),
          { ...(await scopeOf(ctx, access)), role: access.role },
          input,
          { source: "web" },
        );
        return { ok: true as const };
      }),
    ),
  revert: asking({ asks: ["rows.write"] })
    .input(revertRowInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const scope = await writeScope(ctx, input.tableId);
        await revertRow(serviceDeps(ctx), scope, input);
        return { ok: true as const };
      }),
    ),
  audit: asking({ asks: ["rows.read"], also: ["data.export"] })
    .input(auditReadInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTableRows(ctx, input.tableId);
        const { engine } = await engineFor(ctx, access);
        await assertRowsInScope(ctx.db, engine, [input.recordId], "rows.read");
        const rules = engine.access;
        // A field shown on other rows only is hidden from this one's past.
        const onRow = await fieldsHiddenOnRow(ctx.db, engine, input.recordId);
        const hidden = (name: string) =>
          rules !== undefined &&
          name !== "id" &&
          !name.startsWith("ag_") &&
          (rules.hidden(input.tableId, name) || onRow.has(name));
        // A client's row: the writes made through AnyGridDB (ADR 0007).
        if (access.table.storage === "external") {
          const writes = await readExternalAudit(
            ctx.db,
            input.tableId,
            input.recordId,
            hidden,
            ctx.readBudget,
          );
          const statuses = await readStatusEvents(
            ctx.db,
            input.tableId,
            input.recordId,
            hidden,
            ctx.readBudget,
          );
          return {
            events: [
              ...writes.map((event) => ({
                ...event,
                actingName: null as string | null,
                fingerprint: null as string | null,
                missing: false,
              })),
              ...statuses.map((event) => ({
                ...event,
                actingName: null as string | null,
              })),
            ]
              .sort((left, right) =>
                right.occurredAt.localeCompare(left.occurredAt),
              )
              .slice(0, 200),
          };
        }
        if (!UUID.test(input.recordId)) return { events: [] };
        return {
          events: (
            await readAudit(
              ctx.db,
              input.tableId,
              input.recordId,
              hidden,
              ctx.readBudget,
            )
          ).map((event) => ({
            ...event,
            actingName: event.actingName,
            state: null,
            fingerprint: null as string | null,
            missing: false,
          })),
        };
      }),
    ),
  /**
   * Writes a file staged by `POST /api/import/preview`. A new table takes
   * its columns from the mapping; an existing one may get new columns and
   * select options when the caller manages it.
   */
  importCommit: asking({
    asks: ["data.import"],
    also: ["schema.manage", "bases.create"],
  })
    .input(importCommitInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        let access: TableAccess;
        let created: string[] | undefined;
        let canManage: boolean;
        await assertJobCapacity(ctx.db, (await requireUser(ctx)).id);
        if (input.target.kind === "new") {
          const { user, role } = await guardBase(
            ctx,
            input.target.baseId,
            "schema.manage",
          );
          assertGrants(role, "data.import");
          const staged = await loadStagedImport(
            ctx.db,
            input.importId,
            user.id,
          );
          if (
            input.mapping.some(
              (entry) => entry.source >= staged.shape.headers.length,
            )
          ) {
            throw new AppError("invalid_mapping");
          }
          // A select takes its options from the file when the job reads it.
          const columns = newTableColumns(input.mapping);
          const table = await insertTable(ctx.db, user.id, {
            baseId: input.target.baseId,
            name: input.target.name,
            columns,
            viewName: (await requestNames(ctx)).grid,
          });
          access = await guardTable(ctx, table.id, "data.import");
          const { rows } = await loadEngine(ctx.db, table.id, () => true);
          created = rows.columns
            .filter((column) => column.tableId === table.id)
            .sort((a, b) => a.position - b.position)
            .map((column) => column.name);
          canManage = true;
        } else {
          access = await guardTable(ctx, input.target.tableId, "data.import");
          canManage = roleGrants(access.role, "schema.manage");
          const { engine } = await engineFor(ctx, access);
          const writable = new Set(
            writeColumns(engine).map((column) => column.name),
          );
          if (
            input.mapping.some(
              (entry) => entry.column && !writable.has(entry.column),
            )
          ) {
            throw new AppError("invalid_mapping");
          }
          assertFieldsWritable(
            engine,
            input.mapping.flatMap((entry) =>
              entry.column ? [entry.column] : [],
            ),
          );
        }
        // The file must still be staged: fail now rather than in the worker.
        const staged = await loadStagedImport(
          ctx.db,
          input.importId,
          access.user.id,
        );
        if (
          input.mapping.some(
            (entry) => entry.source >= staged.shape.headers.length,
          )
        ) {
          throw new AppError("invalid_mapping");
        }
        await keepStagedImport(ctx.db, input.importId);
        if (
          !canManage &&
          input.mapping.some((entry) => entry.create && !created)
        ) {
          throw new AppError("access_denied");
        }
        const job = await enqueueJob(queueDeps(ctx), {
          kind: "import",
          userId: access.user.id,
          baseId: access.table.baseId,
          tableId: access.table.id,
          input: {
            importId: input.importId,
            tableId: access.table.id,
            mapping: input.mapping,
            upsertSource: input.upsertSource,
            addOptions: input.addOptions,
            reason: input.reason,
            created,
            decimalMark: input.decimalMark,
            dayOrder: input.dayOrder,
            timeZone: input.timeZone,
            ...(input.stripTextGuard ? { stripTextGuard: true } : {}),
          },
        });
        if (created) {
          await publishCatalog(ctx.bus, access.table.baseId, (error) => {
            ctx.req.log.error({ err: error }, "realtime publish failed");
          });
        }
        return { jobId: job.id, tableId: access.table.id };
      }),
    ),
  comments: asking({ asks: ["rows.read"], also: ["data.export"] })
    .input(listCommentsInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTableRows(ctx, input.tableId);
        const { engine } = await engineFor(ctx, access);
        await assertRowsInScope(ctx.db, engine, [input.rowId], "rows.read");
        return {
          comments: await listComments(ctx.db, input.tableId, input.rowId),
        };
      }),
    ),
  commentCounts: asking({ asks: ["rows.read"] })
    .input(rowsGetInputSchema.pick({ tableId: true, rowIds: true }))
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        await guardTable(ctx, input.tableId, "rows.read");
        const { countComments } = await import("../data/comments.js");
        return {
          counts: await countComments(ctx.db, input.tableId, input.rowIds),
        };
      }),
    ),
  addComment: asking({ asks: ["rows.comment"] })
    .input(addCommentInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await guardTable(ctx, input.tableId, "rows.comment");
        const { engine } = await engineFor(ctx, access);
        await assertRowsInScope(ctx.db, engine, [input.rowId], "rows.comment");
        await assertRowExists(ctx.db, engine, input.rowId);
        const created = await addComment(ctx.db, {
          tableId: input.tableId,
          rowId: input.rowId,
          authorId: access.user.id,
          body: input.body,
          parentId: input.parentId,
        });
        const parent = input.parentId
          ? await ctx.db
              .selectFrom("comments")
              .select("authorId")
              .where("id", "=", input.parentId)
              .executeTakeFirst()
          : undefined;
        await notify(
          await notifyDeps(ctx),
          commentNotifications({
            tableId: input.tableId,
            rowId: input.rowId,
            commentId: created.id,
            authorId: access.user.id,
            mentioned: parseMentions(input.body),
            parentAuthorId: parent?.authorId,
          }),
        );
        return created;
      }),
    ),
  updateComment: asking({ asks: ["rows.comment"] })
    .input(updateCommentInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await tableAccess(
          ctx,
          await authorize(ctx),
          await commentTableId(ctx.db, input.commentId),
          "rows.comment",
          "no_row",
        );
        const before = await ctx.db
          .selectFrom("comments")
          .select(["body", "rowId"])
          .where("id", "=", input.commentId)
          .executeTakeFirst();
        await updateComment(
          ctx.db,
          input.commentId,
          access.user.id,
          input.body,
        );
        if (before) {
          await notify(
            await notifyDeps(ctx),
            commentNotifications({
              tableId: access.table.id,
              rowId: before.rowId,
              commentId: input.commentId,
              authorId: access.user.id,
              mentioned: parseMentions(input.body),
              alreadyMentioned: parseMentions(before.body),
            }),
          );
        }
        return { ok: true as const };
      }),
    ),
  /**
   * A thread resolved, or opened again, by anyone who may comment on its
   * row: a row the person's rules keep from them is not theirs to close.
   */
  resolveComment: asking({ asks: ["rows.comment"] })
    .input(resolveCommentInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const actor = await authorize(ctx);
        const place = await commentPlace(ctx.db, input.commentId);
        const access = await tableAccess(
          ctx,
          actor,
          place.tableId,
          "rows.comment",
          "no_row",
        );
        const { engine } = await engineFor(ctx, access);
        await assertRowsInScope(ctx.db, engine, [place.rowId], "rows.comment");
        await resolveComment(ctx.db, {
          commentId: input.commentId,
          userId: access.user.id,
          resolved: input.resolved,
        });
        return { ok: true as const };
      }),
    ),
  deleteComment: asking({ asks: ["rows.comment"], also: ["base.manage"] })
    .input(deleteCommentInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const access = await tableAccess(
          ctx,
          await authorize(ctx),
          await commentTableId(ctx.db, input.commentId),
          "rows.comment",
          "no_row",
        );
        await deleteComment(
          ctx.db,
          input.commentId,
          access.user.id,
          granted(access.role, "base.manage"),
        );
        return { ok: true as const };
      }),
    ),
});
