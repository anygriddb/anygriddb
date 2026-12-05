/**
 * What a person or a token reads stays out of every cache, the browser's
 * included: the server, as it starts, answers the procedures, the tables'
 * API, Administration's API, MCP and the files of rows with
 * `Cache-Control: no-store`. Only the application's own files, and a
 * document anyone may read, say how long they may be kept.
 */
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "@anygriddb/db";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdminToken } from "./auth/admin-tokens.js";
import { giveInstanceRole } from "./auth/instance-roles.test-helpers.js";
import { createSession, SESSION_COOKIE } from "./auth/session.js";
import { createApiToken } from "./auth/tokens.js";
import { withAudit } from "./data/audit-context.js";
import { insertBase, insertTable } from "./data/schema-ops.js";
import { readEnv } from "./env.js";
import { DiskStore } from "./files/index.js";
import { recordingBus } from "./realtime/recording-bus.test-helpers.js";
import { createApp } from "./server.js";
import { writeSettings } from "./settings.js";
import { createTestDatabase } from "./test-database.js";
import { browserFactory } from "./trpc/caller.test-helpers.js";

const suffix = randomBytes(6).toString("hex");
const ASSET = "app-0a1b2c3d.js";

describe("what a session or a token reads", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let app: FastifyInstance;
  let session = "";
  let token = "";
  let adminToken = "";
  let tableId = "";
  let fileKey = "";

  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ method: "GET", url, headers });

  beforeAll(async () => {
    const created = await createTestDatabase("no_store");
    db = created.db;
    close = created.close;
    const env = readEnv({
      DATABASE_URL: created.url,
      AUTH_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      PUBLIC_URL: "https://grid.example.org",
    });
    const [owner, admin] = (
      await db
        .insertInto("users")
        .values([
          { email: `owner-${suffix}@example.org`, displayName: "Owner" },
          { email: `admin-${suffix}@example.org`, displayName: "Admin" },
        ])
        .returning("id")
        .execute()
    ).map((row) => row.id) as [string, string];
    // A base's owner reads here without a second factor of their own.
    await writeSettings(db, owner, { mfaScope: "admins" });
    await giveInstanceRole(db, admin);
    const baseId = (await insertBase(db, owner, { name: "Kept" })).id;
    tableId = (
      await insertTable(db, owner, {
        baseId,
        name: "Contracts",
        columns: [
          { name: "title", label: "Title", fieldType: "text" },
          { name: "doc", label: "Doc", fieldType: "attachment" },
        ],
      })
    ).id;
    const files = new DiskStore(await mkdtemp(join(tmpdir(), "no-store-")));
    fileKey = `att${randomBytes(16).toString("hex")}`.slice(0, 30);
    await withAudit(db, { userId: owner, source: "web" }, (tx) =>
      tx
        .insertInto("attachments")
        .values({
          key: fileKey,
          tableId,
          filename: "contract.txt",
          mime: "text/plain",
          size: 8,
          createdBy: owner,
        })
        .execute(),
    );
    await files.put(fileKey, Buffer.from("contract"), "text/plain");
    session = (await createSession(db, owner)).token;
    const page = browserFactory({
      db: () => db,
      env,
      hub: { closeUser: () => 0, closeAllBut: () => 0, closeSession: () => 0 },
    })();
    page.jar[SESSION_COOKIE] = session;
    await page
      .call()
      .rows.insert({ tableId, values: { title: "Signed", doc: [fileKey] } });
    token = (await createApiToken(db, owner, "reads", { days: 1 })).token;
    adminToken = (
      await createAdminToken(db, admin, {
        name: "people",
        scopes: ["accounts"],
      })
    ).token;
    const web = await mkdtemp(join(tmpdir(), "no-store-web-"));
    await writeFile(join(web, "index.html"), "<html><head></head></html>");
    await mkdir(join(web, "assets"));
    await writeFile(join(web, "assets", ASSET), "export {};");
    app = await createApp({
      env,
      db,
      bus: recordingBus().bus,
      files,
      webRoot: web,
    });
    await app.ready();
  }, 120_000);

  afterAll(async () => {
    await app.close();
    await close?.();
  });

  /** Each answer's status and Cache-Control, by what it is. */
  const kept = (answers: Record<string, LightMyRequestResponse>) =>
    Object.fromEntries(
      Object.entries(answers).map(([kind, answer]) => [
        kind,
        [answer.statusCode, answer.headers["cache-control"]],
      ]),
    );

  it("is answered with no-store, whichever way it is read", async () => {
    const bearer = { authorization: `Bearer ${token}` };
    const answers = {
      procedure: await get(
        `/trpc/rows.read?input=${encodeURIComponent(JSON.stringify({ tableId }))}`,
        { cookie: `${SESSION_COOKIE}=${session}` },
      ),
      records: await get(`/api/v1/tables/${tableId}/records`, bearer),
      administration: await get("/api/v1/admin/accounts", {
        authorization: `Bearer ${adminToken}`,
      }),
      tools: await app.inject({
        method: "POST",
        url: "/mcp",
        headers: {
          ...bearer,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
        },
        payload: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      }),
      file: await get(`/api/attachments/${fileKey}`, bearer),
    };
    expect(answers.procedure.body).toContain("Signed");
    expect(answers.records.body).toContain("Signed");
    expect(answers.file.body).toBe("contract");
    expect(kept(answers)).toEqual({
      procedure: [200, "no-store"],
      records: [200, "no-store"],
      administration: [200, "no-store"],
      tools: [200, "no-store"],
      file: [200, "no-store"],
    });
  });

  it("is refused with no-store too", async () => {
    expect(
      kept({
        records: await get(`/api/v1/tables/${tableId}/records`),
        file: await get(`/api/attachments/${fileKey}`),
        unknown: await get("/api/v1/nothing-here"),
      }),
    ).toEqual({
      records: [401, "no-store"],
      file: [401, "no-store"],
      unknown: [404, "no-store"],
    });
  });

  it("leaves the application's own files and a public document their own", async () => {
    expect(
      kept({
        asset: await get(`/assets/${ASSET}`),
        page: await get("/"),
        metadata: await get("/.well-known/oauth-authorization-server"),
      }),
    ).toEqual({
      asset: [200, "public, max-age=31536000, immutable"],
      page: [200, "no-cache"],
      metadata: [200, "public, max-age=3600"],
    });
  });
});
