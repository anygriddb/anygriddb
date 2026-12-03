/**
 * An instance whose copy had sent its whole trail before ADR 0174: the
 * signatures and clients' trails it kept until then leave once it is
 * upgraded, as early events, and the copy goes on in its chain.
 */
import { randomBytes } from "node:crypto";
import { migrateDb } from "@anygriddb/db";
import { sql } from "kysely";
import { describe, expect, it } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import {
  catalogBefore,
  MIGRATIONS,
} from "../data/catalog-before.test-helpers.js";
import { shipTrail, type TrailBatch } from "./trail-shipping.js";
import { verifyTrail } from "./trail-verify.js";

describe("the copy of an instance upgraded to every trail", () => {
  it("sends the signatures it kept before, after what it had sent", async () => {
    const { db, pool, close } = await catalogBefore("0177");
    const ring = keyRing(randomBytes(32), "test");
    const sent: TrailBatch[] = [];
    try {
      const { rows: people } = await sql<{ id: string }>`
        insert into users (email, display_name)
        values ('signer@example.org', 'Signer') returning id`.execute(db);
      const signer = people[0]?.id ?? "";
      const { rows: signed } = await sql<{ id: string }>`
        insert into row_signatures (user_id, table_id, record_id, display_name, meaning)
        values (${signer}, gen_random_uuid(), gen_random_uuid(), 'Signer', 'Approved')
        returning id::text as id`.execute(db);
      const signature = signed[0]?.id ?? "";
      // The copy had sent the whole change trail, its early events done.
      await sql`insert into instance_settings (key, value, updated_by)
        values ('trailToCollector', 'true', ${signer})`.execute(db);
      await sql`insert into trail_shipping (shipped_order, batch, digest, early_done)
        values (0, 7, ${"d".repeat(64)}, true)`.execute(db);

      await migrateDb(pool, MIGRATIONS);

      const send = async (batch: TrailBatch) => {
        sent.push(batch);
      };
      for (let tries = 0; tries < 50; tries += 1) {
        await shipTrail({
          db,
          key: ring,
          syslog: undefined,
          send,
          runMs: 5_000,
        });
        const ids = sent.flatMap((batch) => batch.events.map((e) => e.id));
        if (ids.includes(signature)) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const [first] = sent;
      expect(first).toMatchObject({ batch: 8, previous: "d".repeat(64) });
      expect(first?.events).toContainEqual(
        expect.objectContaining({
          trail: "signature",
          id: signature,
          order: null,
          userId: signer,
        }),
      );
      const report = await verifyTrail(
        db,
        ring,
        sent.map((batch) => JSON.stringify(batch)).join("\n"),
      );
      // The chain starts past what this test did not keep.
      expect(
        report.findings.filter((finding) => finding.kind !== "batch_missing"),
      ).toEqual([]);
      expect(report.matched).toBe(
        sent.reduce((count, batch) => count + batch.events.length, 0),
      );
    } finally {
      await close();
    }
  }, 120_000);
});
