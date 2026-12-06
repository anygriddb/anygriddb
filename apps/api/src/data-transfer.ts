import { declaredRoute } from "./access/routes.js";
import { once } from "node:events";
import { createReadStream, createWriteStream, type WriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  type Permission,
  AppError,
  type Binding,
  ceilingOf,
  cellText,
  effectiveTableRole,
  listText,
  type EngineColumn,
  type ErrorCode,
  EXPORT_FORMATS,
  type ExportFormat,
  type ExportJobInput,
  exportJobInputSchema,
  MAX_SNAPSHOT_ARCHIVE_BYTES,
  pageSettingsSchema,
  roleFor,
  snapshotSummary,
  toCsv,
  toCsvRows,
  takingOut,
} from "@anygriddb/core";
import { granted, holds } from "./access/declaration.js";
import type { Database } from "@anygriddb/db";
import ExcelJS from "exceljs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Bus } from "./realtime/bus.js";
import { z } from "zod";
import {
  cleanFilename,
  contentDisposition,
  denyBusy,
  enrichAttachments,
} from "./attachments.js";
import { cutIdleUpload, type UploadSlots } from "./upload-slots.js";
import { requestActor } from "./auth/access.js";
import { SESSION_COOKIE } from "./auth/session.js";
import { MAX_COPY_ROWS, readAll } from "./data/data-ops.js";
import type { TableRow } from "./data/engine.js";
import { stageImport } from "./data/import-commit.js";
import { listCollaborators, readPage, type RowRecord } from "./data/rows.js";
import { viewReading } from "./data/view-read.js";
import {
  detectImportFormat,
  IMPORT_LIMITS,
  linkedFilename,
  maxImportBytes,
} from "./import-file.js";
import { downloadOutbound, type OutboundReach } from "./outbound/index.js";
import { type LinkWant, shareFileAddress } from "./share-address.js";
import {
  scanImportFileIsolated,
  scanWorkbookIsolated,
} from "./import-isolated.js";
import { stageWorkbook } from "./data/workbook-import.js";
import { madeNamesFor, readGateSettings } from "./settings.js";
import { findLiveTable } from "./services/rows.js";
import { stageSnapshotFile } from "./data/snapshot-stage.js";
import { localFolder } from "./files/local-folder.js";
import { jobFileReadableBy, loadOwnJob } from "./jobs.js";
import { readerEngine } from "./data/acl.js";
import { recordExport } from "./data/export-audit.js";
import type { FileStore } from "./files/index.js";
import { publicErrorBody } from "./http.js";
import { importCeiling, type RowsFixed } from "./row-ceilings.js";

type Deps = {
  db: Database;
  bus: Bus;
  files: FileStore;
  /** Uploads read at once, shared with attachments. */
  uploads: UploadSlots;
  /** The rows of a file the environment fixes: they win when set (ADR 0083). */
  rowsFixed?: RowsFixed;
  /** How a file read from a link reaches its host: tests pin their own. */
  linkReach?: Omit<OutboundReach, "allowPrivate">;
};

const DOWNLOAD_TIMEOUT_MS = ceilingOf("timeout.download_ms");

/** What reading a link may answer a person, by the status it is sent with. */
const LINK_REFUSALS: Partial<Record<ErrorCode, 400 | 413>> = {
  download_address_refused: 400,
  download_unreadable: 400,
  download_is_a_page: 400,
  invalid_import: 400,
  download_too_large: 413,
};

type Actor = NonNullable<Awaited<ReturnType<typeof requestActor>>>;

const PEOPLE_TYPES = new Set(["user", "created_by", "last_modified_by"]);
const DATE_TYPES = new Set(["date"]);
const DATETIME_TYPES = new Set([
  "datetime",
  "created_time",
  "last_modified_time",
]);
const EXCEL_CELL = 32_767;
/** The rows a sheet holds under its header: 2^20 in all. */
const XLSX_ROWS = 1_048_575;

/**
 * How many rows an export may hold, and what it answers past them: the
 * instance's ceiling, and for a spreadsheet no more than one sheet holds.
 * A sheet's rows past that are a file no spreadsheet opens.
 */
export function exportRowCeiling(
  format: ExportFormat,
  maxRows: number,
): { max: number; over: "export_too_large" | "export_xlsx_rows" } {
  if (format === "xlsx" && maxRows > XLSX_ROWS) {
    return { max: XLSX_ROWS, over: "export_xlsx_rows" };
  }
  return { max: maxRows, over: "export_too_large" };
}

const MIME: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  json: "application/json; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

async function actorOf(
  db: Database,
  request: FastifyRequest,
): Promise<Actor | null> {
  try {
    return await requestActor(
      db,
      request.headers,
      request.cookies[SESSION_COOKIE],
    );
  } catch (error) {
    request.log.warn({ err: error }, "actor rejected");
    return null;
  }
}

/** A token kept to reading or to some bases makes no base, so stages no file for one. */
function keptFromNewBases(actor: Actor): boolean {
  return Boolean(actor.scope?.readOnly || actor.scope?.baseIds);
}

/**
 * The status a body that could not be read as an upload is refused with:
 * 415 when it is no upload at all (not `multipart/form-data`), 413 when
 * it stopped at a size limit or was cut on the way.
 */
export function uploadRefusal(error: unknown): 413 | 415 {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String(error.code)
      : "";
  return code === "FST_INVALID_MULTIPART_CONTENT_TYPE" ? 415 : 413;
}

function deny(reply: FastifyReply, status: number, code?: ErrorCode) {
  return reply.code(status).send(publicErrorBody(status, code));
}

function allowed(
  bindings: readonly Binding[],
  table: { id: string; baseId: string },
  permission: Permission,
): boolean {
  return granted(
    effectiveTableRole(bindings, table.id, table.baseId),
    permission,
  );
}

async function loadTable(
  db: Database,
  tableId: string,
): Promise<TableRow | null> {
  return (await findLiveTable(db, tableId)) ?? null;
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

/**
 * A cell as exported: people by name, links and attachments by label,
 * other arrays as lists. JSON keeps lists; CSV and XLSX write them as one
 * text (`listText`), which an import reads back item by item.
 */
export function exportValue(
  column: EngineColumn,
  value: unknown,
  people: ReadonlyMap<string, string>,
): string | number | boolean | string[] | null {
  if (value === null || value === undefined) return null;
  if (PEOPLE_TYPES.has(column.fieldType)) {
    const ids = Array.isArray(value) ? value : [value];
    return ids.map((id) => people.get(String(id)) ?? String(id));
  }
  if (Array.isArray(value)) {
    return value.map((item) => cellText([item]));
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return cellText(value);
}

/**
 * What a workbook's XML cannot hold, and an underscore that would read as
 * the escape of one: both written as the format escapes them (`_x0001_`).
 */
const XML_UNSAFE = /_(?=x[0-9A-Fa-f]{4}_)|[\p{Cc}\uFFFE\uFFFF]/gu;

function excelEscaped(text: string): string {
  return text.replace(XML_UNSAFE, (char) => {
    const code = char.charCodeAt(0);
    if (char === "\t" || char === "\n" || (code > 0x7f && code < 0xa0)) {
      return char;
    }
    return `_x${code.toString(16).toUpperCase().padStart(4, "0")}_`;
  });
}

/** A text as a cell holds it, cut at the cell's limit, never inside an escape. */
function excelString(text: string): string {
  const escaped = excelEscaped(text);
  if (escaped.length <= EXCEL_CELL) return escaped;
  const cut = escaped.slice(0, EXCEL_CELL);
  const open = cut.lastIndexOf("_x");
  return open > EXCEL_CELL - 7 ? cut.slice(0, open) : cut;
}

/** Whether an instant says more than the milliseconds a date cell keeps. */
function isFinerThanMillis(value: string): boolean {
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? "";
  return /[1-9]/.test(fraction.slice(3));
}

function excelValue(
  column: EngineColumn,
  value: ReturnType<typeof exportValue>,
): string | number | boolean | Date | null {
  if (value === null) return null;
  if (Array.isArray(value)) return excelString(listText(value));
  if (typeof value === "string") {
    if (DATE_TYPES.has(column.fieldType) && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return new Date(`${value}T00:00:00Z`);
    }
    if (DATETIME_TYPES.has(column.fieldType) && !isFinerThanMillis(value)) {
      const time = Date.parse(value);
      if (Number.isFinite(time)) return new Date(time);
    }
    return excelString(value);
  }
  return value;
}

/** Worksheet names allow 31 characters and none of `[]:*?/\`. */
export function sheetName(name: string): string {
  return (
    name
      .replace(/[[\]:*?/\\]/g, " ")
      .trim()
      .slice(0, 31) || "Export"
  );
}

/** What writes an export to its file, one page of rows after another. */
type ExportWriter = {
  /** Writes the next rows, in order. */
  add(rows: readonly RowRecord[]): Promise<void>;
  /** Ends the file and says its size in bytes. */
  finish(): Promise<number>;
  /** Stops writing after a failure; the caller removes the file. */
  abandon(): void;
};

async function writeText(stream: WriteStream, text: string): Promise<void> {
  if (!stream.write(text)) await once(stream, "drain");
}

/**
 * Writes an export to `path` as its rows come: CSV and JSON as text, an
 * XLSX workbook through the writer that streams. No page is kept once
 * written.
 */
export function exportWriter(
  format: ExportFormat,
  path: string,
  tableName: string,
  columns: readonly EngineColumn[],
  people: ReadonlyMap<string, string>,
): ExportWriter {
  const valuesOf = (row: RowRecord) =>
    columns.map((column) => exportValue(column, row[column.name], people));
  if (format === "xlsx") {
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      filename: path,
      useStyles: true,
      useSharedStrings: false,
    });
    workbook.creator = "AnyGridDB";
    const sheet = workbook.addWorksheet(sheetName(tableName), {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    sheet.columns = columns.map((column) => ({
      header: excelEscaped(column.label),
      key: column.name,
      width: Math.min(60, Math.max(10, column.label.length + 2)),
      style: DATE_TYPES.has(column.fieldType)
        ? { numFmt: "yyyy-mm-dd" }
        : DATETIME_TYPES.has(column.fieldType)
          ? { numFmt: "yyyy-mm-dd hh:mm" }
          : {},
    }));
    sheet.getRow(1).font = { bold: true };
    return {
      add(rows) {
        for (const row of rows) {
          const cells = valuesOf(row);
          sheet
            .addRow(
              columns.map((column, at) =>
                excelValue(column, cells[at] ?? null),
              ),
            )
            .commit();
        }
        return Promise.resolve();
      },
      async finish() {
        sheet.commit();
        await workbook.commit();
        return (await stat(path)).size;
      },
      abandon() {
        // The workbook writes to its own stream; removing the folder ends it.
      },
    };
  }
  const stream = createWriteStream(path, { flags: "wx", mode: 0o600 });
  const headers = columns.map((column) => column.label);
  let written = 0;
  // The byte order mark lets spreadsheet programs read UTF-8.
  let opening: Promise<void> | undefined = writeText(
    stream,
    format === "csv" ? `\uFEFF${toCsv(headers, [])}` : "[",
  );
  return {
    async add(rows) {
      await opening;
      opening = undefined;
      if (rows.length === 0) return;
      const values = rows.map(valuesOf);
      if (format === "csv") {
        await writeText(
          stream,
          `\n${toCsvRows(
            headers,
            values.map((cells) =>
              Object.fromEntries(
                headers.map((header, at) => {
                  const cell = cells[at] ?? null;
                  return [header, Array.isArray(cell) ? listText(cell) : cell];
                }),
              ),
            ),
          )}`,
        );
      } else {
        const records = values.map((cells, index) => ({
          id: rows[index]?.id,
          ...Object.fromEntries(
            columns.map((column, at) => [column.label, cells[at] ?? null]),
          ),
        }));
        // As `JSON.stringify(all, null, 2)` would lay it out, one record
        // after another.
        await writeText(
          stream,
          records
            .map(
              (record, index) =>
                `${written + index === 0 ? "\n" : ",\n"}${JSON.stringify(
                  record,
                  null,
                  2,
                )
                  // Line by line: a pattern's `^` would also stop after
                  // U+2028 and U+2029, inside a value.
                  .split("\n")
                  .map((line) => `  ${line}`)
                  .join("\n")}`,
            )
            .join(""),
        );
      }
      written += rows.length;
    },
    async finish() {
      await opening;
      if (format === "json")
        await writeText(stream, written === 0 ? "]" : "\n]");
      stream.end();
      await once(stream, "close");
      return (await stat(path)).size;
    },
    abandon() {
      stream.destroy();
    },
  };
}

const exportParams = z.object({ tableId: z.uuid() });
const jobFileParams = z.object({ jobId: z.uuid() });

/** Table export or base snapshot file metadata on a finished job. */
const jobFileResultSchema = z.object({
  rows: z.int().min(0).nullable().optional(),
  format: z.enum([...EXPORT_FORMATS, "json", "zip"] as const),
  filename: z.string().min(1).max(255),
  size: z.int().min(0),
});
/**
 * The direct download's query: the page's own settings come as JSON, the
 * one value a link's address cannot spell flat.
 */
export const exportQuery = exportJobInputSchema.omit({ tableId: true }).extend({
  settings: z
    .string()
    .max(16_384)
    .transform((text, check) => {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        check.addIssue({ code: "custom", message: "settings" });
        return z.NEVER;
      }
    })
    .pipe(pageSettingsSchema)
    .optional(),
});

export const EXPORT_MIME = MIME;

/**
 * Writes a table, or one of its views, with the reader's rights, to a
 * local file, page by page as the rows are read. Shared by the direct
 * download and the export job, which reports its progress. A view with
 * more rows than `maxRows` is refused before anything is written.
 */
export async function exportTable(
  deps: { db: Database },
  actor: { userId: string; bindings: readonly Binding[] },
  table: TableRow,
  query: Omit<ExportJobInput, "tableId">,
  options: {
    path: string;
    maxRows: number;
    onProgress?: (done: number, total: number | null) => Promise<void>;
  },
): Promise<{ rows: number; size: number }> {
  const { engine } = await readerEngine(deps.db, table.id, {
    userId: actor.userId,
    bindings: takingOut(actor.bindings),
  });
  const { spec, columns } = await viewReading(
    deps.db,
    engine,
    actor.userId,
    query,
  );
  // Counted as it is read: a search looks in the fields the file holds.
  // Exactly, since the statistics of a table grown since its last analysis
  // say fewer rows than it holds; the read refuses past the ceiling still.
  const counted = await readPage(
    deps.db,
    engine,
    { ...spec, limit: 1, fields: columns.map((column) => column.name) },
    { total: true, exact: true },
  );
  const total = counted.total ?? 0;
  const ceiling = exportRowCeiling(query.format, options.maxRows);
  if (total > ceiling.max) throw new AppError(ceiling.over);
  await options.onProgress?.(0, total);
  const people = new Map(
    (await listCollaborators(deps.db, table.baseId)).map((person) => [
      person.id,
      person.displayName,
    ]),
  );
  const files = columns
    .filter((column) => column.fieldType === "attachment")
    .map((column) => column.name);
  const writer = exportWriter(
    query.format,
    options.path,
    table.name,
    columns,
    people,
  );
  let rows = 0;
  try {
    await readAll(
      deps.db,
      engine,
      columns.map((column) => column.name),
      async (page) => {
        await enrichAttachments(deps.db, engine.table.id, files, page);
        await writer.add(page);
        rows += page.length;
        await options.onProgress?.(rows, total);
      },
      spec,
      ceiling.max,
      ceiling.over,
    );
    return { rows, size: await writer.finish() };
  } catch (error) {
    writer.abandon();
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

const previewQuery = z.union([
  z.object({ tableId: z.uuid() }).strict(),
  z.object({ baseId: z.uuid() }).strict(),
]);

const linkBody = z.object({ url: z.string().min(1).max(2_000) }).strict();

/**
 * Whether the actor may import into what the query names: rows into a
 * table need the right to import there; a new table needs it on the base,
 * with the right to shape its tables.
 */
async function mayImportInto(
  db: Database,
  actor: Actor,
  query: z.infer<typeof previewQuery>,
): Promise<boolean> {
  if ("tableId" in query) {
    const table = await loadTable(db, query.tableId);
    return table !== null && allowed(actor.bindings, table, "data.import");
  }
  const role = roleFor(actor.bindings, "base", query.baseId);
  return granted(role, "schema.manage") && granted(role, "data.import");
}

/**
 * Reads a file received for an import once, in a worker, for its columns,
 * its count and a sample, stages it as it came, and answers the preview.
 */
async function answerPreview(
  deps: Deps,
  request: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  file: { path: string; filename: string; size: number },
) {
  // An empty file has no header row to read: unreadable, not too large.
  if (file.size === 0) return deny(reply, 400, "invalid_import");
  try {
    const format = detectImportFormat(file.filename);
    if (file.size > maxImportBytes(format)) return await deny(reply, 413);
    const scanned = await scanImportFileIsolated(
      format,
      file.path,
      await importCeiling(deps.db, deps.rowsFixed),
      (await madeNamesFor(deps.db, request.headers["accept-language"])).field,
    );
    const importId = await stageImport(deps.db, deps.files, {
      userId,
      filename: file.filename,
      path: file.path,
      size: file.size,
      shape: scanned.shape,
    });
    return await reply.send({
      importId,
      filename: file.filename,
      format,
      ...scanned.preview,
    });
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.code === "invalid_import" || error.code === "import_too_large")
    ) {
      return await deny(reply, 400, error.code);
    }
    if (error instanceof AppError && error.code === "imports_busy") {
      return await denyBusy(reply, "imports_busy");
    }
    request.log.error({ err: error }, "import preview failed");
    return await deny(reply, 500);
  }
}

/** Why the actor may not make a base, or nothing when they may. */
async function newBaseRefusal(
  db: Database,
  actor: Actor,
): Promise<ErrorCode | undefined> {
  if (keptFromNewBases(actor)) return "access_denied";
  if (
    (await readGateSettings(db)).baseCreation === "admins" &&
    !holds(actor.user, "bases.create")
  ) {
    return "base_creation_restricted";
  }
  return undefined;
}

/**
 * Reads a workbook received for a new base once, in a worker, for each of
 * its worksheets, stages it as it came, and answers its sheets.
 */
async function answerWorkbook(
  deps: Deps,
  request: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  file: { path: string; filename: string; size: number },
) {
  if (file.size === 0) return deny(reply, 400, "invalid_import");
  try {
    if (detectImportFormat(file.filename) !== "xlsx") {
      return await deny(reply, 400, "invalid_import");
    }
    const staged = await stageWorkbook(deps.db, deps.files, {
      userId,
      filename: file.filename,
      path: file.path,
      size: file.size,
      sheets: await scanWorkbookIsolated(
        file.path,
        await importCeiling(deps.db, deps.rowsFixed),
        (await madeNamesFor(deps.db, request.headers["accept-language"])).field,
      ),
    });
    return await reply.send({
      importId: staged.importId,
      filename: file.filename,
      sheets: staged.sheets.map((sheet) => ({
        sheet: sheet.sheet,
        name: sheet.name,
        hidden: sheet.hidden,
        rows: sheet.total,
        fields: sheet.headers.length,
        formulas: sheet.formulas,
        emptyFormulas: sheet.emptyFormulas,
      })),
    });
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.code === "invalid_import" || error.code === "import_too_large")
    ) {
      return await deny(reply, 400, error.code);
    }
    if (error instanceof AppError && error.code === "imports_busy") {
      return await denyBusy(reply, "imports_busy");
    }
    request.log.error({ err: error }, "workbook preview failed");
    return await deny(reply, 500);
  }
}

/**
 * Reads the file at an address a person gives into `link.path` (ADR
 * 0188), or the file a known service's share link shows (ADR 0192), and
 * names it. What it fails with is said by `denyLink`.
 */
async function readLink(
  deps: Deps,
  link: { url: string; want: LinkWant; path: string; maxBytes: number },
): Promise<{ filename: string; size: number }> {
  try {
    const read = await downloadOutbound({
      ...deps.linkReach,
      allowPrivate: false,
      url: shareFileAddress(link.url, link.want),
      path: link.path,
      maxBytes: link.maxBytes,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    });
    return { filename: cleanFilename(linkedFilename(read)), size: read.size };
  } catch (error) {
    // The service's word for a refused address names a relaxation an
    // administrator may grant: none is, for a link.
    if (error instanceof AppError && error.code === "invalid_outbound_target") {
      throw new AppError("download_address_refused", { cause: error });
    }
    throw error;
  }
}

/** Answers a link that gave no file: what a person may be told, else 500. */
function denyLink(
  request: FastifyRequest,
  reply: FastifyReply,
  error: unknown,
) {
  const code = error instanceof AppError ? error.code : undefined;
  const status = code ? LINK_REFUSALS[code] : undefined;
  if (code && status) {
    request.log.warn({ err: error }, "import link refused");
    return deny(reply, status, code);
  }
  request.log.error({ err: error }, "import link failed");
  return deny(reply, 500);
}

export function registerDataTransferRoutes(
  app: FastifyInstance,
  deps: Deps,
): void {
  /**
   * Keeps an uploaded file for `rows.importCommit` (ADR 0064): written to
   * disk as it arrives, read once in a worker for its columns, its count,
   * and a sample, then staged as it came. Adding rows needs the right to
   * import into the table; a new table needs it on the base, with the
   * right to shape its tables.
   */
  app.post(
    "/api/import/preview",
    declaredRoute({ asks: ["data.import"], also: ["schema.manage"] }),
    async (request, reply) => {
      const query = previewQuery.safeParse(request.query);
      if (!query.success) return deny(reply, 400);
      const actor = await actorOf(deps.db, request);
      if (!actor) return deny(reply, 401);
      if (!(await mayImportInto(deps.db, actor, query.data))) {
        return deny(reply, 403);
      }
      const release = deps.uploads.take(`user:${actor.user.id}`);
      if (!release) return denyBusy(reply);
      const received = cutIdleUpload(request.raw, reply.raw);
      const folder = await localFolder("import");
      try {
        const path = join(folder.path, "upload");
        let filename: string;
        let size: number;
        try {
          const file = await request.file({
            limits: {
              fileSize: IMPORT_LIMITS.maxTextBytes,
              files: 1,
              fields: 2,
            },
          });
          if (!file) return await deny(reply, 400);
          filename = cleanFilename(file.filename);
          await pipeline(
            file.file,
            createWriteStream(path, { flags: "wx", mode: 0o600 }),
          );
          size = (await stat(path)).size;
          if (file.file.truncated) return await deny(reply, 413);
        } catch (error) {
          request.log.warn({ err: error }, "import upload refused");
          return await deny(reply, uploadRefusal(error));
        } finally {
          received();
          release();
        }
        return await answerPreview(deps, request, reply, actor.user.id, {
          path,
          filename,
          size,
        });
      } finally {
        await folder.remove();
      }
    },
  );

  /**
   * Reads a file from an address a person gives (ADR 0188), then answers
   * as `POST /api/import/preview` does, under the same rights. The address
   * is checked as every call out is (ADR 0125), never relaxed to a private
   * network (ADR 0140), and is neither kept nor written to the logs: it
   * may carry a key.
   */
  app.post(
    "/api/import/link",
    declaredRoute({ asks: ["data.import"], also: ["schema.manage"] }),
    async (request, reply) => {
      const query = previewQuery.safeParse(request.query);
      const body = linkBody.safeParse(request.body);
      if (!query.success || !body.success) return deny(reply, 400);
      const actor = await actorOf(deps.db, request);
      if (!actor) return deny(reply, 401);
      if (!(await mayImportInto(deps.db, actor, query.data))) {
        return deny(reply, 403);
      }
      const release = deps.uploads.take(`user:${actor.user.id}`);
      if (!release) return denyBusy(reply);
      const folder = await localFolder("import");
      try {
        const path = join(folder.path, "upload");
        let file: { filename: string; size: number };
        try {
          file = await readLink(deps, {
            url: body.data.url,
            want: "sheet",
            path,
            maxBytes: IMPORT_LIMITS.maxTextBytes,
          });
        } catch (error) {
          return await denyLink(request, reply, error);
        } finally {
          release();
        }
        return await answerPreview(deps, request, reply, actor.user.id, {
          path,
          ...file,
        });
      } finally {
        await folder.remove();
      }
    },
  );

  /**
   * Keeps an uploaded workbook for `catalog.importWorkbook` (ADR 0078):
   * written to disk as it arrives, read once in a worker for each of its
   * worksheets, then staged as it came. Making a base needs the right to
   * make one, which the import asks again with its second factor.
   */
  app.post(
    "/api/import/workbook",
    declaredRoute({ asks: ["bases.create"] }),
    async (request, reply) => {
      const actor = await actorOf(deps.db, request);
      if (!actor) return deny(reply, 401);
      const refused = await newBaseRefusal(deps.db, actor);
      if (refused) return deny(reply, 403, refused);
      const release = deps.uploads.take(`user:${actor.user.id}`);
      if (!release) return denyBusy(reply);
      const received = cutIdleUpload(request.raw, reply.raw);
      const folder = await localFolder("import");
      try {
        const path = join(folder.path, "upload");
        let filename: string;
        let size: number;
        try {
          const file = await request.file({
            limits: {
              fileSize: IMPORT_LIMITS.maxXlsxBytes,
              files: 1,
              fields: 2,
            },
          });
          if (!file) return await deny(reply, 400);
          filename = cleanFilename(file.filename);
          await pipeline(
            file.file,
            createWriteStream(path, { flags: "wx", mode: 0o600 }),
          );
          size = (await stat(path)).size;
          if (file.file.truncated) return await deny(reply, 413);
        } catch (error) {
          request.log.warn({ err: error }, "workbook upload refused");
          return await deny(reply, uploadRefusal(error));
        } finally {
          received();
          release();
        }
        return await answerWorkbook(deps, request, reply, actor.user.id, {
          path,
          filename,
          size,
        });
      } finally {
        await folder.remove();
      }
    },
  );

  /**
   * Reads a workbook from an address a person gives (ADR 0188), a Google
   * Sheet's own read as the workbook it shows (ADR 0192), then answers as
   * `POST /api/import/workbook` does, under the same rights.
   */
  app.post(
    "/api/import/workbook/link",
    declaredRoute({ asks: ["bases.create"] }),
    async (request, reply) => {
      const body = linkBody.safeParse(request.body);
      if (!body.success) return deny(reply, 400);
      const actor = await actorOf(deps.db, request);
      if (!actor) return deny(reply, 401);
      const refused = await newBaseRefusal(deps.db, actor);
      if (refused) return deny(reply, 403, refused);
      const release = deps.uploads.take(`user:${actor.user.id}`);
      if (!release) return denyBusy(reply);
      const folder = await localFolder("import");
      try {
        const path = join(folder.path, "upload");
        let file: { filename: string; size: number };
        try {
          file = await readLink(deps, {
            url: body.data.url,
            want: "workbook",
            path,
            maxBytes: IMPORT_LIMITS.maxXlsxBytes,
          });
        } catch (error) {
          return await denyLink(request, reply, error);
        } finally {
          release();
        }
        return await answerWorkbook(deps, request, reply, actor.user.id, {
          path,
          ...file,
        });
      } finally {
        await folder.remove();
      }
    },
  );

  /**
   * A table or one of its views as CSV, JSON, or XLSX, up to 100,000 rows:
   * written to a local file as it is read, then sent from it. A larger
   * view goes through an export job.
   */
  app.get(
    "/api/export/:tableId",
    declaredRoute({ asks: ["rows.read", "data.export"] }),
    async (request, reply) => {
      const params = exportParams.safeParse(request.params);
      const query = exportQuery.safeParse(request.query);
      if (!params.success || !query.success) return deny(reply, 400);
      const actor = await actorOf(deps.db, request);
      if (!actor) return deny(reply, 401);
      const table = await loadTable(deps.db, params.data.tableId);
      if (!table || !allowed(actor.bindings, table, "rows.read"))
        return deny(reply, 404);
      if (!allowed(actor.bindings, table, "data.export"))
        return deny(reply, 403);
      const folder = await localFolder("export");
      const path = join(folder.path, "export");
      let size: number;
      try {
        const exported = await exportTable(
          deps,
          { userId: actor.user.id, bindings: actor.bindings },
          table,
          query.data,
          { path, maxRows: MAX_COPY_ROWS },
        );
        size = exported.size;
        await recordExport(deps.db, {
          userId: actor.user.id,
          tableId: table.id,
          source: actor.scope ? "api" : "web",
          export: {
            kind: "view",
            format: query.data.format,
            rows: exported.rows,
            ...(query.data.viewId ? { viewId: query.data.viewId } : {}),
          },
        });
        request.log.info(
          {
            tableId: table.id,
            format: query.data.format,
            rows: exported.rows,
            max: MAX_COPY_ROWS,
          },
          "table exported",
        );
      } catch (error) {
        await folder.remove();
        if (
          error instanceof AppError &&
          (error.code === "invalid_view" ||
            error.code === "export_too_large" ||
            error.code === "export_xlsx_rows" ||
            error.code === "export_no_columns")
        ) {
          return deny(reply, 400, error.code);
        }
        request.log.error({ err: error }, "export failed");
        return deny(reply, 500);
      }
      // The folder goes once the answer has left, or was cut short.
      reply.raw.once("close", () => {
        void folder.remove();
      });
      return reply
        .header("Content-Type", MIME[query.data.format])
        .header("Content-Length", size)
        .header(
          "Content-Disposition",
          contentDisposition(
            `${cleanFilename(table.name)}.${query.data.format}`,
            false,
          ),
        )
        .header("Cache-Control", "no-store")
        .send(createReadStream(path));
    },
  );

  /** The file of a finished export or snapshot job, for its author, 24 hours. */
  app.get(
    "/api/jobs/:jobId/file",
    declaredRoute({
      exception: "ownAccount",
      also: ["data.export", "base.manage"],
    }),
    async (request, reply) => {
      const params = jobFileParams.safeParse(request.params);
      if (!params.success) return deny(reply, 400);
      const actor = await actorOf(deps.db, request);
      if (!actor) return deny(reply, 401);
      let job: Awaited<ReturnType<typeof loadOwnJob>>;
      try {
        job = await loadOwnJob(
          deps.db,
          actor.user.id,
          params.data.jobId,
          actor.scope,
        );
      } catch (error) {
        request.log.warn({ err: error }, "job file denied");
        return deny(reply, 404);
      }
      const result = jobFileResultSchema.safeParse(job.result);
      if (
        (job.kind !== "export" &&
          job.kind !== "export_snapshot" &&
          job.kind !== "account_export") ||
        job.status !== "done" ||
        !job.fileKey ||
        !job.fileExpiresAt ||
        job.fileExpiresAt.getTime() <= Date.now() ||
        !result.success ||
        !(await jobFileReadableBy(deps.db, job, actor))
      ) {
        return deny(reply, 404);
      }
      const type =
        result.data.format === "json"
          ? "application/json; charset=utf-8"
          : result.data.format === "zip"
            ? "application/zip"
            : MIME[result.data.format];
      let file: { body: Readable; size: number } | undefined;
      try {
        file = await deps.files.open(job.fileKey);
      } catch (error) {
        request.log.error({ err: error }, "job file read failed");
        return error instanceof AppError
          ? deny(reply, error.status, error.code)
          : deny(reply, 500);
      }
      if (!file) return deny(reply, 404);
      reply
        .header("Content-Type", type)
        .header(
          "Content-Disposition",
          contentDisposition(result.data.filename, false),
        )
        .header("Cache-Control", "no-store");
      reply.header("Content-Length", file.size);
      return reply.send(file.body);
    },
  );

  /**
   * Stages a base snapshot for `catalog.importSnapshot`: a JSON file, or
   * an archive with its files, written to a local file as it arrives.
   */
  app.post(
    "/api/snapshot/upload",
    declaredRoute({ asks: ["bases.create"] }),
    async (request, reply) => {
      const actor = await actorOf(deps.db, request);
      if (!actor) return deny(reply, 401);
      if (keptFromNewBases(actor)) return deny(reply, 403, "access_denied");
      const release = deps.uploads.take(`user:${actor.user.id}`);
      if (!release) return denyBusy(reply);
      const received = cutIdleUpload(request.raw, reply.raw);
      const folder = await localFolder("snapshot");
      try {
        const upload = await request
          .file({
            limits: {
              fileSize: MAX_SNAPSHOT_ARCHIVE_BYTES,
              files: 1,
              fields: 2,
            },
          })
          .catch((error: unknown) => {
            request.log.warn({ err: error }, "snapshot upload refused");
            return uploadRefusal(error);
          });
        if (upload === 413) return await deny(reply, 413, "too_large_snapshot");
        if (upload === 415) return await deny(reply, 415);
        if (!upload) return await deny(reply, 400, "invalid_snapshot");
        const path = join(folder.path, "upload");
        try {
          await pipeline(
            upload.file,
            createWriteStream(path, { flags: "wx", mode: 0o600 }),
          );
        } catch (error) {
          request.log.warn({ err: error }, "snapshot upload failed");
          return await deny(reply, 413, "too_large_snapshot");
        }
        received();
        const { size } = await stat(path);
        if (upload.file.truncated)
          return await deny(reply, 413, "too_large_snapshot");
        if (size === 0) return await deny(reply, 400, "invalid_snapshot");
        let staged: Awaited<ReturnType<typeof stageSnapshotFile>>;
        try {
          staged = await stageSnapshotFile(deps.db, deps.files, {
            userId: actor.user.id,
            path,
            size,
            filename: cleanFilename(upload.filename || "base.anygriddb.json"),
          });
        } catch (error) {
          if (
            error instanceof AppError &&
            error.code === "too_large_snapshot"
          ) {
            return await deny(reply, 413, "too_large_snapshot");
          }
          if (
            (error instanceof AppError && error.code === "invalid_snapshot") ||
            (error instanceof Error && error.name === "ZodError")
          ) {
            return await deny(reply, 400, "invalid_snapshot");
          }
          request.log.error({ err: error }, "snapshot upload failed");
          return await deny(reply, 500);
        }
        return await reply.send({
          snapshotId: staged.snapshotId,
          ...snapshotSummary(staged.snapshot, actor.user.email),
        });
      } finally {
        received();
        await folder.remove();
        release();
      }
    },
  );
}
