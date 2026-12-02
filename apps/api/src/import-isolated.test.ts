import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SheetRow } from "./import-file.js";
import { onDisk } from "./import-file.test-helpers.js";
import {
  PARSE_LIMITS,
  purgeParseLeftovers,
  READ_PLACES,
  ReadPlaces,
  readImportFileIsolated,
  scanImportFileIsolated,
} from "./import-isolated.js";
import {
  assertZipFileWithinLimits,
  assertZipWithinLimits,
} from "./zip-limits.js";

async function workbook(rows: string[][]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Sheet");
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** Rewrites every declared size in a zip's central directory. */
function declareSize(zip: Buffer, size: number): Buffer {
  const copy = Buffer.from(zip);
  for (let offset = 0; offset + 46 <= copy.length; offset += 1) {
    if (copy.readUInt32LE(offset) === 0x02014b50) {
      copy.writeUInt32LE(size, offset + 24);
    }
  }
  return copy;
}

/**
 * From sources each worker loads tsx and compiles the parser first, which
 * a busy machine (turbo runs lint and typecheck beside) can make slower
 * than a parse's own limit. The bundle's worker is plain JavaScript.
 */
const FROM_SOURCE = { heapMb: 512, timeMs: 240_000 };

describe("a parser's temporary files", () => {
  let root = "";
  let before: string | undefined;
  const leftovers = async () =>
    (await readdir(root)).filter((name) => name.startsWith("anygriddb-parse-"));

  beforeEach(async () => {
    before = process.env.TMPDIR;
    root = await mkdtemp(join(tmpdir(), "parse-root-"));
    process.env.TMPDIR = root;
  });
  afterEach(async () => {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    await rm(root, { recursive: true, force: true });
  });

  it(
    "keeps a folder while it reads, and removes it when stopped part way",
    { timeout: 600_000 },
    async () => {
      const rows = Array.from({ length: 300 }, (_, i) => [`Firm ${i}`, "Lyon"]);
      await onDisk(
        await workbook([["name", "city"], ...rows]),
        async (path) => {
          const { shape } = await scanImportFileIsolated(
            "xlsx",
            path,
            1_000,
            "Column",
            FROM_SOURCE,
          );
          expect(await leftovers()).toEqual([]);
          const reading = readImportFileIsolated(
            shape,
            path,
            10,
            1_000,
            FROM_SOURCE,
          );
          expect((await reading.next()).done).toBe(false);
          expect(await leftovers()).toHaveLength(1);
          await reading.return(undefined);
          expect(await leftovers()).toEqual([]);
        },
      );
    },
  );

  it("purges what a dead process left, and not a recent folder", async () => {
    const old = join(root, "anygriddb-parse-old");
    const recent = join(root, "anygriddb-parse-recent");
    const other = join(root, "someone-else");
    for (const path of [old, recent, other]) await mkdir(path);
    await writeFile(join(old, "sheet"), "x");
    const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(old, longAgo, longAgo);
    await utimes(other, longAgo, longAgo);
    expect(await purgeParseLeftovers()).toBe(1);
    expect((await readdir(root)).sort()).toEqual([
      "anygriddb-parse-recent",
      "someone-else",
    ]);
  });
});

describe("isolated import reading", () => {
  it(
    "scans, then reads in batches, CSV and XLSX in a worker thread",
    { timeout: 600_000 },
    async () => {
      const lines = Array.from({ length: 5 }, (_, i) => `Firm ${i},Lyon`);
      const csv = await onDisk(
        `Name,City\n${lines.join("\n")}\n`,
        async (path) => {
          const scanned = await scanImportFileIsolated(
            "csv",
            path,
            100,
            "Field",
            FROM_SOURCE,
          );
          const batches: SheetRow[][] = [];
          for await (const batch of readImportFileIsolated(
            scanned.shape,
            path,
            2,
            100,
            FROM_SOURCE,
          )) {
            batches.push(batch);
          }
          return { scanned, batches };
        },
      );
      expect(csv.scanned.preview.headers).toEqual(["Name", "City"]);
      expect(csv.scanned.shape.total).toBe(5);
      expect(csv.batches.map((batch) => batch.length)).toEqual([2, 2, 1]);
      expect(csv.batches[2]).toEqual([{ line: 6, cells: ["Firm 4", "Lyon"] }]);
      const xlsx = await onDisk(
        await workbook([
          ["Name", "Amount"],
          ["Initech", "12"],
        ]),
        (path) =>
          scanImportFileIsolated("xlsx", path, 100, "Field", FROM_SOURCE),
      );
      expect(xlsx.preview.headers).toEqual(["Name", "Amount"]);
      expect(xlsx.preview.sample).toEqual([["Initech", "12"]]);
    },
  );

  it("refuses a spreadsheet that declares more than it may inflate", async () => {
    const bomb = declareSize(await workbook([["a"]]), 0x7fffffff);
    expect(() => assertZipWithinLimits(bomb, PARSE_LIMITS.zip)).toThrow(
      "Invalid import",
    );
    await onDisk(bomb, async (path) => {
      await expect(
        assertZipFileWithinLimits(path, PARSE_LIMITS.zip),
      ).rejects.toThrow("Invalid import");
      await expect(
        scanImportFileIsolated("xlsx", path, 100, "Field"),
      ).rejects.toThrow("Invalid import");
    });
    expect(() =>
      assertZipWithinLimits(Buffer.from("not a zip"), PARSE_LIMITS.zip),
    ).toThrow("Invalid import");
  });

  it(
    "stops a workbook whose headers say less than it inflates to, as it inflates",
    { timeout: 600_000 },
    async () => {
      // Each part declares a byte; the sheet inflates to some 60 KB.
      const rows = Array.from({ length: 2000 }, (_, i) => [
        `Firm ${i}`,
        "Lyon",
      ]);
      const understated = declareSize(await workbook(rows), 1);
      const small = {
        ...FROM_SOURCE,
        zip: { ...PARSE_LIMITS.zip, maxEntryBytes: 16_384 },
      };
      await onDisk(understated, async (path) => {
        // Its directory passes: only what it inflates to can stop it.
        await assertZipFileWithinLimits(path, small.zip);
        await expect(
          scanImportFileIsolated("xlsx", path, 10_000, "Field", small),
        ).rejects.toThrow("Invalid import");
        // Within what it may inflate to, the same file reads.
        const read = await scanImportFileIsolated(
          "xlsx",
          path,
          10_000,
          "Field",
          FROM_SOURCE,
        );
        expect(read.shape.total).toBe(1999);
      });
    },
  );

  it("stops a pass that runs out of time", async () => {
    const big = "a,b\n" + "x,y\n".repeat(400_000);
    await onDisk(big, async (path) => {
      await expect(
        scanImportFileIsolated("csv", path, 1_000_000, "Field", {
          heapMb: 512,
          timeMs: 1,
        }),
      ).rejects.toThrow("Invalid import");
    });
  });

  it(
    "keeps the row ceiling's message for the person who uploaded",
    { timeout: 600_000 },
    async () => {
      const records = JSON.stringify(
        Array.from({ length: 1_001 }, () => ({ a: 1 })),
      );
      await onDisk(records, async (path) => {
        await expect(
          scanImportFileIsolated("json", path, 1_000, "Field", FROM_SOURCE),
        ).rejects.toThrow("Too many rows to import");
      });
    },
  );
});

describe("files read at once", () => {
  it("gives a place back once, to whoever waited first", async () => {
    const places = new ReadPlaces(1);
    const first = places.tryTake();
    expect(first).toBeDefined();
    expect(places.tryTake()).toBeUndefined();
    const order: string[] = [];
    const second = places.take().then((give) => {
      order.push("second");
      return give;
    });
    const third = places.take().then((give) => {
      order.push("third");
      return give;
    });
    first?.();
    first?.();
    (await second)();
    (await third)();
    expect(order).toEqual(["second", "third"]);
    // Every place is back, and no more than the ceiling.
    expect(places.tryTake()).toBeDefined();
    expect(places.tryTake()).toBeUndefined();
  });

  it("keeps a place for a first pass while imports read", async () => {
    const places = new ReadPlaces(3);
    const imports = [await places.take(), await places.take()];
    let third: (() => void) | undefined;
    const waiting = places.take().then((give) => {
      third = give;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The third import waits; a person's first pass still reads.
    expect(third).toBeUndefined();
    const pass = places.tryTake();
    expect(pass).toBeDefined();
    expect(places.tryTake()).toBeUndefined();
    // A first pass done gives its place to nobody who waits.
    pass?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(third).toBeUndefined();
    // An import done lets the next in.
    imports[0]?.();
    await waiting;
    expect(third).toBeDefined();
    imports[1]?.();
    third?.();
    expect(places.tryTake()).toBeDefined();
  });

  it(
    "refuses a first pass past them, and lets an import's reading wait",
    { timeout: 600_000 },
    async () => {
      await onDisk("Name\nInitech\n", async (path) => {
        const { shape } = await scanImportFileIsolated(
          "csv",
          path,
          100,
          "Field",
          FROM_SOURCE,
        );
        const held: Array<() => void> = [];
        for (let place = READ_PLACES.tryTake(); place;) {
          held.push(place);
          place = READ_PLACES.tryTake();
        }
        try {
          await expect(
            scanImportFileIsolated("csv", path, 100, "Field", FROM_SOURCE),
          ).rejects.toThrow("Too many files read at once");
          let read: SheetRow[] | undefined;
          const reading = (async () => {
            const rows: SheetRow[] = [];
            for await (const batch of readImportFileIsolated(
              shape,
              path,
              10,
              100,
              FROM_SOURCE,
            )) {
              rows.push(...batch);
            }
            read = rows;
          })();
          // It waits in line, its worker not started.
          await vi.waitFor(() => {
            expect(READ_PLACES.waiters).toBe(1);
          });
          expect(read).toBeUndefined();
          held.pop()?.();
          await reading;
          expect(read).toEqual([{ line: 2, cells: ["Initech"] }]);
        } finally {
          for (const give of held) give();
        }
      });
    },
  );
});
