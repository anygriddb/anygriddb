/**
 * What the verification scripts say to a running instance: its procedures
 * as a browser calls them (a session's cookies, a second factor), its
 * public and administration APIs with a token, and its metrics.
 *
 * TLS is verified: run them with NODE_EXTRA_CA_CERTS naming the instance's
 * authority (scripts/verify/stack.sh copies it out of the app).
 *
 *   node scripts/verify/client.mjs server-errors
 *     The requests the instance (VERIFY_URL, VERIFY_METRICS_TOKEN) counted
 *     as answered with a server error; exits 1 when there is one.
 */
import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_MS = 30_000;

function decodeBase32(secret) {
  let end = secret.length;
  while (end > 0 && secret[end - 1] === "=") end -= 1;
  let value = 0;
  let bits = 0;
  const bytes = [];
  for (const char of secret.slice(0, end).toUpperCase()) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error("invalid base32");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** The six digits an authenticator shows for a secret at a time (RFC 6238). */
export function totpCode(secretBase32, atMs = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / STEP_MS)));
  const hmac = createHmac("sha1", decodeBase32(secretBase32))
    .update(counter)
    .digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0xf;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(binary % 1_000_000).padStart(6, "0");
}

/** A failed call, by its procedure and status: never the body it carried. */
export class CallError extends Error {
  constructor(what, status, code) {
    super(`${what} failed (${String(status)}${code ? ` ${code}` : ""})`);
    this.status = status;
    this.code = code;
  }
}

async function parsed(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** One person's cookies, and the procedures they call with them. */
export class Session {
  constructor(base) {
    this.base = base;
    this.jar = new Map();
  }

  headers(extra = {}) {
    const cookies = [...this.jar].map(([name, value]) => `${name}=${value}`);
    return cookies.length > 0
      ? { ...extra, cookie: cookies.join("; ") }
      : extra;
  }

  keep(response) {
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";", 1)[0];
      const eq = pair.indexOf("=");
      if (eq > 0) this.jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  }

  async send(path, init) {
    const response = await fetch(new URL(path, this.base), init);
    this.keep(response);
    const json = await parsed(response);
    if (!response.ok || json?.error) {
      throw new CallError(
        path,
        response.status,
        json?.error?.data?.appCode ?? json?.error?.message,
      );
    }
    return json?.result?.data;
  }

  /** A mutation. */
  call(procedure, input = {}) {
    return this.send(`/trpc/${procedure}`, {
      method: "POST",
      headers: this.headers({ "content-type": "application/json" }),
      body: JSON.stringify(input),
    });
  }

  /** A query. */
  query(procedure, input) {
    const search =
      input === undefined
        ? ""
        : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    return this.send(`/trpc/${procedure}${search}`, {
      headers: this.headers(),
    });
  }
}

/**
 * The instance's first account, made with the token it gave its operator
 * (`anygriddb install-token`), its second factor enrolled: an
 * administrator, signed in.
 */
export async function signUpFirst(base, { email, password, installToken }) {
  const session = new Session(base);
  await session.call("auth.signup", {
    email,
    displayName: "Verification",
    password,
    ...(installToken ? { installToken } : {}),
  });
  const begun = await session.call("auth.totp.begin");
  await session.call("auth.totp.confirm", {
    secret: begun.secret,
    code: totpCode(begun.secret),
  });
  return { session, totpSecret: begun.secret };
}

/**
 * A session for an account with a password and an authenticator. A code
 * is taken once: one an earlier sign-in took in this step is refused, and
 * the next step's is asked for.
 */
export async function signIn(base, { email, password, totpSecret }) {
  for (let attempt = 0; ; attempt += 1) {
    const session = new Session(base);
    const login = await session.call("auth.login", { email, password });
    if (login.status !== "mfa") return session;
    try {
      await session.call("auth.totp.verify", { code: totpCode(totpSecret) });
      return session;
    } catch (error) {
      if (attempt > 0 || !(error instanceof CallError) || error.status !== 401)
        throw error;
      const next = STEP_MS - (Date.now() % STEP_MS) + 1_000;
      await new Promise((resolve) => setTimeout(resolve, next));
    }
  }
}

/** A call of an API with a bearer token: its status, headers and JSON. */
export async function api(base, token, path, { method = "GET", body } = {}) {
  const headers = { authorization: `Bearer ${token}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(new URL(path, base), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await parsed(response) };
}

/** The same, refused unless it succeeds. */
export async function apiOk(base, token, path, options) {
  const reply = await api(base, token, path, options);
  if (reply.status >= 400) {
    throw new CallError(
      `${options?.method ?? "GET"} ${path}`,
      reply.status,
      reply.json?.code,
    );
  }
  return reply.json;
}

/**
 * The requests the instance answered with a server error, by its own
 * count (`anygriddb_http_requests_total`, status class 5xx).
 */
export function serverErrors(metricsText) {
  let total = 0;
  for (const line of metricsText.split("\n")) {
    if (!line.startsWith("anygriddb_http_requests_total{")) continue;
    if (!line.includes('status="5xx"')) continue;
    total += Number(line.slice(line.lastIndexOf(" ") + 1));
  }
  return total;
}

/** The instance's metrics, read with its token. */
export async function metrics(base, token) {
  const response = await fetch(new URL("/metrics", base), {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new CallError("/metrics", response.status);
  return response.text();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] !== "server-errors") {
    console.error("usage: client.mjs server-errors");
    process.exit(2);
  }
  const count = serverErrors(
    await metrics(process.env.VERIFY_URL, process.env.VERIFY_METRICS_TOKEN),
  );
  console.log(`Server errors the instance counted: ${String(count)}`);
  if (count > 0) process.exitCode = 1;
}
