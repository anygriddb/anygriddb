/**
 * Whether an address an OIDC provider says nothing of is taken as
 * verified: only when an administrator said the provider verifies them
 * (ADR 0164), from Administration or the environment.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keyRing } from "../auth/key-ring.js";
import { createTestDatabase } from "../test-database.js";
import { clearOidcCache, resolveOidc, saveOidc } from "./oidc.js";

const PUBLIC_URL = "https://grid.example.org";
const ISSUER = "https://idp.example.org";

describe("an OIDC provider's addresses", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  let admin = "";
  const key = keyRing(randomBytes(32));
  const discovery = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
        }),
    });
  const save = async (change: {
    clientSecret?: string;
    trustsAddresses?: boolean;
  }) => {
    const saved = await saveOidc(
      db,
      key,
      admin,
      { issuer: ISSUER, clientId: "client", ...change },
      PUBLIC_URL,
      { fetch: discovery },
    );
    clearOidcCache(db);
    return saved.trustsAddresses;
  };
  const trusted = async (env: object = {}) =>
    (await resolveOidc(db, { AUTH_ENCRYPTION_KEY: key, PUBLIC_URL, ...env }))
      .config?.OIDC_TRUST_ADDRESSES;

  beforeAll(async () => {
    const created = await createTestDatabase("oidc_addresses");
    db = created.db;
    close = created.close;
    admin = (
      await db
        .insertInto("users")
        .values({ email: "admin@example.org", displayName: "Admin" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("is off for a new provider, and a save that omits it keeps it", async () => {
    expect(await save({ clientSecret: "secret" })).toBe(false);
    expect(await trusted()).toBe(false);
    expect(await save({ trustsAddresses: true })).toBe(true);
    expect(await save({})).toBe(true);
    expect(await trusted()).toBe(true);
    expect(await save({ trustsAddresses: false })).toBe(false);
    expect(await trusted()).toBe(false);
  });

  it("is the environment's when it names the provider, off unless it says so", async () => {
    const env = {
      OIDC_ISSUER: ISSUER,
      OIDC_CLIENT_ID: "client",
      OIDC_CLIENT_SECRET: "secret",
      OIDC_REDIRECT_URL: `${PUBLIC_URL}/auth/oidc/callback`,
    };
    await save({ trustsAddresses: true });
    expect(await trusted(env)).toBe(false);
    expect(await trusted({ ...env, OIDC_TRUST_ADDRESSES: true })).toBe(true);
  });
});
