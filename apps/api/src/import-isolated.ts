import { mkdtempSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { AppError, type ImportFormat, ceilingOf } from "@anygriddb/core";
import type {
  ImportPreview,
  Inflation,
  SheetRow,
  SheetShape,
  WorkbookSheet,
} from "./import-file.js";
import { assertZipFileWithinLimits, type ZipLimits } from "./zip-limits.js";

/**
 * What reading an import file may use before it is stopped (ADR 0025,
 * ADR 0064): a heap of its own, a time for the first pass over the whole
 * file, and a time for each batch of the second, the writes between
 * batches apart.
 */
export const PARSE_LIMITS = {
  heapMb: ceilingOf("import.parse_heap_mb"),
  scanMs: ceilingOf("import.scan_ms"),
  batchMs: ceilingOf("import.batch_ms"),
  zip: {
    maxEntries: ceilingOf("import.zip_entries"),
    maxEntryBytes: ceilingOf("import.zip_entry_bytes"),
    maxTotalBytes: ceilingOf("import.zip_total_bytes"),
  },
} as const;

type ParseLimits = { heapMb: number; timeMs: number; zip?: ZipLimits };

/**
 * Files read at once by this process, each by a worker with a heap of its
 * own. A first pass, which a person waits for, takes any free place or is
 * refused at once, as an upload is (`imports_busy`). An import's reading
 * waits its turn, and those that wait hold one place less than there are:
 * an import of a large file holds its place for minutes, and imports
 * alone would otherwise refuse every first pass while they read.
 */
export class ReadPlaces {
  private taken = 0;
  private takenByWaiters = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly ceiling: number) {}

  /** Those who wait for a place now. */
  get waiters(): number {
    return this.waiting.length;
  }

  /** A place, or undefined when every one is taken. */
  tryTake(): (() => void) | undefined {
    if (this.taken >= this.ceiling) return undefined;
    this.taken += 1;
    return this.giveBack(false);
  }

  /** A place, once there is one for those who wait: in the order asked. */
  async take(): Promise<() => void> {
    if (this.waiting.length === 0 && this.roomForWaiters()) {
      this.taken += 1;
      this.takenByWaiters += 1;
    } else {
      // Counted for it by `wake`, before it is woken.
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
      });
    }
    return this.giveBack(true);
  }

  private roomForWaiters(): boolean {
    return (
      this.taken < this.ceiling &&
      this.takenByWaiters < Math.max(1, this.ceiling - 1)
    );
  }

  /** Gives the place back once, and lets in who waits, if there is room. */
  private giveBack(waited: boolean): () => void {
    let given = false;
    return () => {
      if (given) return;
      given = true;
      this.taken -= 1;
      if (waited) this.takenByWaiters -= 1;
      this.wake();
    };
  }

  private wake(): void {
    while (this.waiting.length > 0 && this.roomForWaiters()) {
      this.taken += 1;
      this.takenByWaiters += 1;
      this.waiting.shift()?.();
    }
  }
}

export const READ_PLACES = new ReadPlaces(ceilingOf("import.reads_at_once"));

/** A place for a first pass, which a person waits for: now, or refused. */
function placeNow(): () => void {
  const place = READ_PLACES.tryTake();
  if (!place) throw new AppError("imports_busy");
  return place;
}

/** What the worker may let an archive inflate to: what it may declare. */
function inflationOf(zip: ZipLimits): Inflation {
  return { entryBytes: zip.maxEntryBytes, totalBytes: zip.maxTotalBytes };
}

/** What the worker is asked to do. */
export type WorkerTask =
  | {
      mode: "scan";
      format: ImportFormat;
      path: string;
      maxRows: number;
      blank: string;
      inflated: Inflation;
    }
  | {
      mode: "workbook";
      path: string;
      maxRows: number;
      blank: string;
      inflated: Inflation;
    }
  | {
      mode: "read";
      shape: SheetShape;
      path: string;
      size: number;
      maxRows: number;
      inflated: Inflation;
    };

/** What it answers. Only the refusals a person can act on cross over. */
export type WorkerReply =
  | { kind: "scan"; shape: SheetShape; preview: ImportPreview }
  | { kind: "workbook"; sheets: WorkbookSheet[] }
  | { kind: "batch"; rows: SheetRow[] }
  | { kind: "done" }
  | { kind: "error"; code: "invalid_import" | "import_too_large" };

/** From sources (tsx, Vitest) the worker is TypeScript; in the bundle, not. */
function workerEntry(): { url: URL; execArgv: string[] } {
  const fromSource = import.meta.url.endsWith(".ts");
  return fromSource
    ? {
        url: new URL("./import-worker.ts", import.meta.url),
        execArgv: ["--import", "tsx"],
      }
    : { url: new URL("./import-worker.js", import.meta.url), execArgv: [] };
}

/** The folders parsers write their temporary files in. */
const PARSE_FOLDER = "anygriddb-parse-";

/** Past this age, a parser's folder was left by a process that died. */
const PARSE_FOLDER_MAX_AGE_MS = ceilingOf("retention.parse_folder_ms");

/**
 * Removes what parsers of a process that died left behind. The folders of
 * a parser still running, which another process may hold, are recent.
 */
export async function purgeParseLeftovers(
  now: number = Date.now(),
): Promise<number> {
  const root = tmpdir();
  let removed = 0;
  for (const name of await readdir(root)) {
    if (!name.startsWith(PARSE_FOLDER)) continue;
    const path = join(root, name);
    const { mtimeMs } = await stat(path);
    if (now - mtimeMs < PARSE_FOLDER_MAX_AGE_MS) continue;
    await rm(path, { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}

/**
 * A worker thread for one task, with a capped heap, and its replies in
 * the order they come. A reply waited for longer than `timeMs`, a crash,
 * or an exit ends it with `invalid_import`.
 */
class ParseWorker {
  private readonly worker: Worker;
  private readonly replies: WorkerReply[] = [];
  private failure: unknown;
  private waiting: (() => void) | undefined;
  private timer: NodeJS.Timeout | undefined;
  /** Where its parser spills a sheet: terminating a thread cleans nothing. */
  private readonly folder: string;

  constructor(task: WorkerTask, heapMb: number) {
    const entry = workerEntry();
    this.folder = mkdtempSync(join(tmpdir(), PARSE_FOLDER));
    this.worker = new Worker(entry.url, {
      workerData: task,
      execArgv: entry.execArgv,
      env: {
        ...process.env,
        TMPDIR: this.folder,
        TMP: this.folder,
        TEMP: this.folder,
      },
      resourceLimits: {
        maxOldGenerationSizeMb: heapMb,
        maxYoungGenerationSizeMb: 64,
      },
      stdout: false,
      stderr: false,
    });
    this.worker.on("message", (reply: WorkerReply) => {
      this.replies.push(reply);
      this.wake();
    });
    // Out of memory, or a crash inside the parser.
    this.worker.once("error", (error) => {
      this.fail(new AppError("invalid_import", { cause: error }));
    });
    this.worker.once("exit", () => {
      this.fail(new AppError("invalid_import"));
    });
  }

  /** The next reply, within `timeMs` of asking for it. */
  async next(timeMs: number): Promise<WorkerReply> {
    if (this.replies.length === 0 && this.failure === undefined) {
      this.timer = setTimeout(() => {
        this.fail(new AppError("invalid_import"));
      }, timeMs);
      await new Promise<void>((resolve) => {
        this.waiting = resolve;
      });
    }
    const reply = this.replies.shift();
    if (reply) return reply;
    throw this.failure;
  }

  /** Lets the worker read its next batch. */
  more(): void {
    this.worker.postMessage("next");
  }

  async stop(): Promise<void> {
    clearTimeout(this.timer);
    this.worker.removeAllListeners();
    try {
      await this.worker.terminate();
    } finally {
      await rm(this.folder, { recursive: true, force: true });
    }
  }

  private fail(error: unknown): void {
    this.failure ??= error;
    this.wake();
  }

  private wake(): void {
    clearTimeout(this.timer);
    const resolve = this.waiting;
    this.waiting = undefined;
    resolve?.();
  }
}

function refused(reply: WorkerReply): never {
  throw new AppError(reply.kind === "error" ? reply.code : "invalid_import");
}

/**
 * The first pass over an uploaded file, in a worker thread: its columns,
 * how many rows it holds, and a sample. A spreadsheet's zip directory is
 * checked first, before anything is inflated.
 */
export async function scanImportFileIsolated(
  format: ImportFormat,
  path: string,
  maxRows: number,
  blank: string,
  limits?: ParseLimits,
): Promise<{ shape: SheetShape; preview: ImportPreview }> {
  const { heapMb, timeMs } = limits ?? {
    heapMb: PARSE_LIMITS.heapMb,
    timeMs: PARSE_LIMITS.scanMs,
  };
  const zip = limits?.zip ?? PARSE_LIMITS.zip;
  const place = placeNow();
  try {
    if (format === "xlsx") await assertZipFileWithinLimits(path, zip);
    const worker = new ParseWorker(
      {
        mode: "scan",
        format,
        path,
        maxRows,
        blank,
        inflated: inflationOf(zip),
      },
      heapMb,
    );
    try {
      const reply = await worker.next(timeMs);
      if (reply.kind !== "scan") refused(reply);
      return { shape: reply.shape, preview: reply.preview };
    } finally {
      await worker.stop();
    }
  } finally {
    place();
  }
}

/**
 * The first pass over an uploaded workbook, in a worker thread: each of
 * its worksheets that holds a header (ADR 0078). Its zip directory is
 * checked first, before anything is inflated.
 */
export async function scanWorkbookIsolated(
  path: string,
  maxRows: number,
  blank: string,
  limits?: ParseLimits,
): Promise<WorkbookSheet[]> {
  const { heapMb, timeMs } = limits ?? {
    heapMb: PARSE_LIMITS.heapMb,
    timeMs: PARSE_LIMITS.scanMs,
  };
  const zip = limits?.zip ?? PARSE_LIMITS.zip;
  const place = placeNow();
  try {
    await assertZipFileWithinLimits(path, zip);
    const worker = new ParseWorker(
      { mode: "workbook", path, maxRows, blank, inflated: inflationOf(zip) },
      heapMb,
    );
    try {
      const reply = await worker.next(timeMs);
      if (reply.kind !== "workbook") refused(reply);
      return reply.sheets;
    } finally {
      await worker.stop();
    }
  } finally {
    place();
  }
}

/**
 * The file's rows, `size` at a time, read in a worker thread as the first
 * pass found them. The worker reads the next batch while the caller
 * writes this one, and never more.
 */
export async function* readImportFileIsolated(
  shape: SheetShape,
  path: string,
  size: number,
  maxRows: number,
  limits?: ParseLimits,
): AsyncGenerator<SheetRow[]> {
  const { heapMb, timeMs } = limits ?? {
    heapMb: PARSE_LIMITS.heapMb,
    timeMs: PARSE_LIMITS.batchMs,
  };
  const zip = limits?.zip ?? PARSE_LIMITS.zip;
  const place = await READ_PLACES.take();
  try {
    if (shape.format === "xlsx") await assertZipFileWithinLimits(path, zip);
    const worker = new ParseWorker(
      { mode: "read", shape, path, size, maxRows, inflated: inflationOf(zip) },
      heapMb,
    );
    try {
      for (;;) {
        const reply = await worker.next(timeMs);
        if (reply.kind === "done") return;
        if (reply.kind !== "batch") refused(reply);
        worker.more();
        yield reply.rows;
      }
    } finally {
      await worker.stop();
    }
  } finally {
    place();
  }
}
