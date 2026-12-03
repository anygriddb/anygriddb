import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatTrailLine } from "./syslog.js";
import {
  BATCH_EVENTS,
  batchDigest,
  buildBatch,
  fingerprint,
  nextHorizon,
  type TrailRow,
} from "./trail-shipping.js";

const KEY = { id: "0", key: randomBytes(32) };

function row(order: number, content = `["event",${String(order)}]`): TrailRow {
  return {
    id: `00000000-0000-4000-8000-${String(order).padStart(12, "0")}`,
    order: String(order),
    at: "2026-11-24T10:00:00.123456Z",
    action: "insert",
    userId: "11111111-1111-4111-8111-111111111111",
    actedAs: null,
    trail: null,
    signer: null,
    content,
  };
}

describe("buildBatch", () => {
  it("sends what each event is and a fingerprint, never its content", () => {
    const batch = buildBatch([row(1, '["secret value"]')], KEY, 1, null);
    expect(batch).toMatchObject({
      source: "anygriddb",
      action: "trail_batch",
      batch: 1,
      previous: null,
      key: "0",
    });
    expect(JSON.stringify(batch)).not.toContain("secret value");
    expect(batch.events[0]?.fingerprint).toBe(
      fingerprint(KEY.key, '["secret value"]'),
    );
    expect(batch.digest).toBe(batchDigest(batch));
  });

  it("gives another digest when any event, or the batch before, differs", () => {
    const batch = buildBatch([row(1), row(2)], KEY, 2, "a".repeat(64));
    expect(
      buildBatch([row(1), row(3)], KEY, 2, "a".repeat(64)).digest,
    ).not.toBe(batch.digest);
    expect(
      buildBatch([row(1), row(2)], KEY, 2, "b".repeat(64)).digest,
    ).not.toBe(batch.digest);
    expect(
      buildBatch(
        [row(1), row(2)],
        { ...KEY, key: randomBytes(32) },
        2,
        "a".repeat(64),
      ).digest,
    ).not.toBe(batch.digest);
  });

  it("stays a syslog line under 8 KiB when it is full", () => {
    const rows = Array.from({ length: BATCH_EVENTS }, (_, index) => ({
      ...row(9_000_000_000_000 + index),
      actedAs: "22222222-2222-4222-8222-222222222222",
      action: "catalog",
    }));
    const batch = buildBatch(
      rows,
      { ...KEY, id: "x".repeat(64) },
      9_000_000_000,
      "a".repeat(64),
    );
    const line = formatTrailLine(
      JSON.stringify(batch),
      "2026-11-24T10:00:00.000Z",
      "h".repeat(255),
    );
    expect(Buffer.byteLength(line)).toBeLessThan(8_192);
  });

  it("stays under 8 KiB full of signatures, their trail and signer's name", () => {
    const rows = Array.from({ length: BATCH_EVENTS }, (_, index) => ({
      ...row(9_000_000_000_000 + index),
      action: "sign",
      trail: "signature" as const,
      signer: "n".repeat(200),
    }));
    const batch = buildBatch(
      rows,
      { ...KEY, id: "x".repeat(64) },
      9_000_000_000,
      "a".repeat(64),
    );
    const line = formatTrailLine(
      JSON.stringify(batch),
      "2026-11-24T10:00:00.000Z",
      "h".repeat(255),
    );
    expect(Buffer.byteLength(line)).toBeLessThan(8_192);
  });
});

describe("an entry of another trail", () => {
  it("says its trail, and a signer's name only as a fingerprint", () => {
    const signed = {
      ...row(1),
      action: "sign",
      trail: "signature" as const,
      signer: "Ada Lovelace",
    };
    const [entry] = buildBatch([signed], KEY, 1, null).events;
    expect(entry).toMatchObject({
      trail: "signature",
      name: fingerprint(KEY.key, "Ada Lovelace"),
    });
    expect(JSON.stringify(entry)).not.toContain("Ada");
  });

  it("leaves an event of the change trail, and its batch's digest, as before", () => {
    const batch = buildBatch([row(1)], KEY, 1, null);
    const [entry] = batch.events;
    expect(entry && Object.keys(entry)).toEqual([
      "id",
      "order",
      "at",
      "action",
      "userId",
      "actedAs",
      "fingerprint",
    ]);
    // The digest of 0120, over the seven fields of each event.
    const before = createHash("sha256")
      .update(
        JSON.stringify([
          1,
          null,
          KEY.id,
          batch.events.map((event) => [
            event.id,
            event.order,
            event.at,
            event.action,
            event.userId,
            event.actedAs,
            event.fingerprint,
          ]),
        ]),
      )
      .digest("hex");
    expect(batch.digest).toBe(before);
    const other = buildBatch(
      [{ ...row(1), trail: "client_write" }],
      KEY,
      1,
      null,
    );
    expect(other.digest).not.toBe(before);
  });
});

describe("nextHorizon", () => {
  const at = { sent: "10", horizonOrder: "20", horizonXact: "500" };

  it("reaches the order noted once every transaction open then has ended", () => {
    expect(nextHorizon(at, { xmin: "500", xmax: "520", top: "30" })).toEqual({
      safe: "20",
      noted: { order: "30", xact: "520" },
    });
  });

  it("stays where it is while a transaction open then may still write below", () => {
    expect(nextHorizon(at, { xmin: "499", xmax: "520", top: "30" })).toEqual({
      safe: "10",
      noted: null,
    });
  });

  it("notes one when it has none, and again after a restore elsewhere", () => {
    const none = { sent: "10", horizonOrder: null, horizonXact: null };
    expect(nextHorizon(none, { xmin: "5", xmax: "9", top: null })).toEqual({
      safe: "10",
      noted: { order: "10", xact: "9" },
    });
    // Noted past the cluster's own: it is noted again, nothing reached.
    expect(nextHorizon(at, { xmin: "100", xmax: "120", top: "12" })).toEqual({
      safe: "10",
      noted: { order: "12", xact: "120" },
    });
  });
});
