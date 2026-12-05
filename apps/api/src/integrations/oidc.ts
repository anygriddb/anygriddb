/**
 * Operator OIDC stored in the database (ADR 0050). The client secret is
 * sealed; the redirect URL is derived from PUBLIC_URL.
 */
import { outboundFetch } from "../outbound/index.js";
import type { KeyRing } from "../auth/key-ring.js";
import { AppError, trimEndRun, ceilingOf } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { z } from "zod";
import { decryptSecret, encryptSecret } from "../auth/crypto.js";
import { recordAuthEvent } from "../auth/auth-events.js";
import {
  assertProviderRemains,
  type ProviderEnvironment,
} from "../auth/sso-only.js";
import { relaxationAllows } from "../relaxations.js";

const CACHE_TTL_MS = 5_000;

const oidcCache = new WeakMap<
  Database,
  { at: number; value: Promise<OidcRow | null> }
>();

type OidcRow = {
  issuer: string;
  clientId: string;
  clientSecretCiphertext: Buffer;
  clientSecretNonce: Buffer;
  trustsAddresses: boolean;
  updatedAt: Date;
  updatedBy: string | null;
};

type PublicOidc = {
  configured: boolean;
  issuer: string | null;
  clientId: string | null;
  hasClientSecret: boolean;
  redirectUrl: string | null;
  /** Where the provider posts a sign-out. */
  logoutUrl: string | null;
  /** Whether an address it says nothing of is taken as verified. */
  trustsAddresses: boolean;
  updatedAt: string | null;
};

export type OidcConfig = {
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  OIDC_REDIRECT_URL: string;
  /** Whether an address the provider says nothing of is verified. */
  OIDC_TRUST_ADDRESSES: boolean;
};

type OidcSource = "database" | "env" | "none";

export const oidcUpdateSchema = z
  .object({
    issuer: z.url().max(2048),
    clientId: z.string().trim().min(1).max(512),
    /** Omitted keeps the stored secret. Required on first save. */
    clientSecret: z.string().min(1).max(2048).optional(),
    /** Omitted keeps the choice, off for a new provider. */
    trustsAddresses: z.boolean().optional(),
  })
  .strict();

type OidcUpdate = z.infer<typeof oidcUpdateSchema>;

export function clearOidcCache(db: Database): void {
  oidcCache.delete(db);
}

export function loadOidcRow(db: Database): Promise<OidcRow | null> {
  const now = Date.now();
  const cached = oidcCache.get(db);
  if (cached && now - cached.at <= CACHE_TTL_MS) return cached.value;
  const value = db
    .selectFrom("instanceOidc")
    .selectAll()
    .where("id", "=", true)
    .executeTakeFirst()
    .then((row) => row ?? null);
  oidcCache.set(db, { at: now, value });
  value.catch(() => {
    if (oidcCache.get(db)?.value === value) oidcCache.delete(db);
  });
  return value;
}

export function oidcRedirectUrl(publicUrl: string): string {
  return `${trimEndRun(publicUrl, "/")}/auth/oidc/callback`;
}

/** Where the provider posts a sign-out (OIDC Back-Channel Logout). */
function oidcLogoutUrl(publicUrl: string): string {
  return `${trimEndRun(publicUrl, "/")}/auth/oidc/backchannel-logout`;
}

export function publicOidc(row: OidcRow | null, publicUrl: string): PublicOidc {
  if (!row) {
    return {
      configured: false,
      issuer: null,
      clientId: null,
      hasClientSecret: false,
      redirectUrl: null,
      logoutUrl: null,
      trustsAddresses: false,
      updatedAt: null,
    };
  }
  return {
    configured: true,
    issuer: row.issuer,
    clientId: row.clientId,
    hasClientSecret: true,
    redirectUrl: oidcRedirectUrl(publicUrl),
    logoutUrl: oidcLogoutUrl(publicUrl),
    trustsAddresses: row.trustsAddresses,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function envOidc(env: {
  OIDC_ISSUER?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
  OIDC_REDIRECT_URL?: string;
  OIDC_TRUST_ADDRESSES?: boolean;
}): OidcConfig | null {
  if (
    !env.OIDC_ISSUER ||
    !env.OIDC_CLIENT_ID ||
    !env.OIDC_CLIENT_SECRET ||
    !env.OIDC_REDIRECT_URL
  ) {
    return null;
  }
  return {
    OIDC_ISSUER: env.OIDC_ISSUER,
    OIDC_CLIENT_ID: env.OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET: env.OIDC_CLIENT_SECRET,
    OIDC_REDIRECT_URL: env.OIDC_REDIRECT_URL,
    OIDC_TRUST_ADDRESSES: env.OIDC_TRUST_ADDRESSES === true,
  };
}

export async function resolveOidc(
  db: Database,
  env: {
    AUTH_ENCRYPTION_KEY: KeyRing;
    PUBLIC_URL: string;
    OIDC_ISSUER?: string;
    OIDC_CLIENT_ID?: string;
    OIDC_CLIENT_SECRET?: string;
    OIDC_REDIRECT_URL?: string;
    OIDC_TRUST_ADDRESSES?: boolean;
  },
): Promise<{ config: OidcConfig | null; source: OidcSource }> {
  // The environment first: its operator set it (ADR 0083).
  const fromEnvironment = envOidc(env);
  if (fromEnvironment) return { config: fromEnvironment, source: "env" };
  const row = await loadOidcRow(db);
  if (row) {
    return {
      config: {
        OIDC_ISSUER: row.issuer,
        OIDC_CLIENT_ID: row.clientId,
        OIDC_CLIENT_SECRET: decryptSecret(
          row.clientSecretCiphertext,
          row.clientSecretNonce,
          env.AUTH_ENCRYPTION_KEY,
          "oidc",
        ),
        OIDC_REDIRECT_URL: oidcRedirectUrl(env.PUBLIC_URL),
        OIDC_TRUST_ADDRESSES: row.trustsAddresses,
      },
      source: "database",
    };
  }
  return { config: null, source: "none" };
}

/**
 * What Administration shows of the provider the environment names, never
 * its secret. `configured` still says whether a row was saved, which the
 * environment now keeps unused.
 */
export function environmentOidc(
  config: OidcConfig,
  row: OidcRow | null,
): PublicOidc {
  return {
    configured: row !== null,
    issuer: config.OIDC_ISSUER,
    clientId: config.OIDC_CLIENT_ID,
    hasClientSecret: true,
    redirectUrl: config.OIDC_REDIRECT_URL,
    logoutUrl: oidcLogoutUrl(new URL(config.OIDC_REDIRECT_URL).origin),
    trustsAddresses: config.OIDC_TRUST_ADDRESSES,
    updatedAt: null,
  };
}

const DISCOVERY_TIMEOUT_MS = ceilingOf("timeout.provider_ms");

/**
 * How the identity provider is reached: through the outbound service, its
 * answers capped and its addresses checked again at the socket. A private
 * address needs the instance's `oidc.private_networks` relaxation
 * (ADR 0190); a reserved one (the cloud's metadata) never is.
 */
export function oidcOutboundFetch(allowPrivate: boolean): typeof fetch {
  return outboundFetch({
    allowPrivate,
    maxBytes: 1024 * 1024,
    timeoutMs: DISCOVERY_TIMEOUT_MS,
  });
}

/** The fetch for this instance's OpenID calls, reading its relaxation. */
export async function oidcFetchFor(db: Database): Promise<typeof fetch> {
  return oidcOutboundFetch(await relaxationAllows(db, "oidc.private_networks"));
}

/**
 * Fetches the issuer's OpenID discovery document over HTTPS and checks it
 * names authorization and token endpoints, and itself by the address
 * asked (ADR 0053): a sign-in refuses a document that names another
 * issuer, as a provider's shared address does, and the save says so
 * first. Inject `fetch` in tests; production uses the instance's
 * relaxation when `db` is given, otherwise public addresses only.
 */
export async function proveOidcIssuer(
  issuer: string,
  options: {
    fetch?: (
      input: string,
      init?: { signal?: AbortSignal },
    ) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
    signal?: AbortSignal;
    db?: Database;
  } = {},
): Promise<void> {
  if (!issuer.startsWith("https://")) {
    throw new AppError("invalid_oidc");
  }
  let base: URL;
  try {
    base = new URL(issuer);
  } catch (error) {
    throw new AppError("invalid_oidc", { cause: error });
  }
  if (base.protocol !== "https:" || base.username || base.password) {
    throw new AppError("invalid_oidc");
  }
  const discovery = new URL(
    ".well-known/openid-configuration",
    base.href.endsWith("/") ? base.href : `${base.href}/`,
  ).href;
  const fetchFn =
    options.fetch ??
    (options.db ? await oidcFetchFor(options.db) : oidcOutboundFetch(false));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS);
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else
      options.signal.addEventListener("abort", () => controller.abort(), {
        once: true,
      });
  }
  let body: unknown;
  try {
    const response = await fetchFn(discovery, { signal: controller.signal });
    if (!response.ok) throw new AppError("invalid_oidc");
    body = await response.json();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("invalid_oidc", { cause: error });
  } finally {
    clearTimeout(timer);
  }
  if (
    !body ||
    typeof body !== "object" ||
    typeof (body as { authorization_endpoint?: unknown })
      .authorization_endpoint !== "string" ||
    typeof (body as { token_endpoint?: unknown }).token_endpoint !== "string" ||
    !namesIssuer(body, base)
  ) {
    throw new AppError("invalid_oidc");
  }
}

/** Whether a discovery document names `issuer` as its own, as sign-in checks. */
function namesIssuer(document: object, issuer: URL): boolean {
  const named = (document as { issuer?: unknown }).issuer;
  if (typeof named !== "string") return false;
  try {
    return new URL(named).href === issuer.href;
  } catch {
    return false;
  }
}

export async function saveOidc(
  db: Database,
  key: KeyRing,
  userId: string,
  input: OidcUpdate,
  publicUrl: string,
  options: {
    ip?: string;
    /** Test seam for OpenID discovery (ADR 0053). */
    fetch?: (
      input: string,
      init?: { signal?: AbortSignal },
    ) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  } = {},
): Promise<PublicOidc> {
  const existing = await db
    .selectFrom("instanceOidc")
    .selectAll()
    .where("id", "=", true)
    .executeTakeFirst();

  // openid-client reaches a provider over HTTPS only: say so at the save.
  if (!input.issuer.startsWith("https://")) {
    throw new AppError("invalid_oidc");
  }
  await proveOidcIssuer(input.issuer, { fetch: options.fetch, db });

  let ciphertext = existing?.clientSecretCiphertext;
  let nonce = existing?.clientSecretNonce;
  if (input.clientSecret !== undefined) {
    const sealed = encryptSecret(input.clientSecret, key, "oidc");
    ciphertext = sealed.ciphertext;
    nonce = sealed.nonce;
  }
  if (!ciphertext || !nonce) {
    throw new AppError("invalid_oidc");
  }

  const row = {
    id: true as const,
    issuer: input.issuer,
    clientId: input.clientId,
    clientSecretCiphertext: ciphertext,
    clientSecretNonce: nonce,
    trustsAddresses:
      input.trustsAddresses ?? existing?.trustsAddresses ?? false,
    updatedBy: userId,
    updatedAt: new Date(),
  };

  const saved = await db
    .insertInto("instanceOidc")
    .values(row)
    .onConflict((conflict) =>
      conflict.column("id").doUpdateSet({
        issuer: row.issuer,
        clientId: row.clientId,
        clientSecretCiphertext: row.clientSecretCiphertext,
        clientSecretNonce: row.clientSecretNonce,
        trustsAddresses: row.trustsAddresses,
        updatedBy: row.updatedBy,
        updatedAt: row.updatedAt,
      }),
    )
    .returningAll()
    .executeTakeFirstOrThrow();

  clearOidcCache(db);
  await recordAuthEvent(db, {
    action: "settings_changed",
    actorId: userId,
    method: "admin",
    detail: "oidc",
    ip: options.ip,
  });
  return publicOidc(saved, publicUrl);
}

export async function clearOidc(
  db: Database,
  env: ProviderEnvironment,
  userId: string,
  ip?: string,
): Promise<void> {
  await db.transaction().execute(async (tx) => {
    await assertProviderRemains(tx, env, "instanceSaml");
    await tx.deleteFrom("instanceOidc").where("id", "=", true).execute();
  });
  clearOidcCache(db);
  await recordAuthEvent(db, {
    action: "settings_changed",
    actorId: userId,
    method: "admin",
    detail: "oidc",
    ip,
  });
}
