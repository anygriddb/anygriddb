import { nestsPast } from "./input-depth.js";
import "@fastify/cookie";
import { AppError, holdsUnwritableText, type MadeNames } from "@anygriddb/core";
import { initTRPC, TRPCError } from "@trpc/server";
import { actingOf, assertNotInMaintenance } from "../auth/access.js";
import { findLoginChallenge, MFA_COOKIE } from "../auth/challenge.js";
import { inTurn } from "../auth/guess-turns.js";
import { findApiToken, namesApiToken } from "../auth/tokens.js";
import {
  SESSION_COOKIE,
  findSessionUser,
  renewSession,
  sessionCookieOptions,
} from "../auth/session.js";
import { runActing } from "../data/acting-context.js";
import { type Declaration, runDeclared } from "../access/declaration.js";
import type { SessionUser } from "../auth/session.js";
import type { Context } from "./context.js";
import { databaseUnreachable } from "../data/pg-error.js";
import { describeTRPCError, toTRPCError } from "./map-error.js";
import { measureProcedure } from "../observability.js";
import { madeNamesFor } from "../settings.js";
import { tokenMayCall } from "./token-rule.js";

export const t = initTRPC
  .context<Context>()
  .meta<Declaration>()
  .create({
    errorFormatter({ shape, error }) {
      const reason = describeTRPCError(error);
      return {
        ...shape,
        message:
          reason.code === "internal_error"
            ? "Internal error"
            : // What a schema said of the input stays in the server's log.
              reason.code === "invalid_input"
              ? "Invalid input"
              : shape.message,
        data: {
          ...shape.data,
          stack: undefined,
          // What the client translates (ADR 0013); the message is for logs.
          reason: { code: reason.code, detail: reason.detail },
        },
      };
    },
  });

/** What a page read and sends back to compare, as a client's database holds it. */
const READ_BACK: ReadonlySet<string> = new Set(["expected", "seen"]);

/**
 * A failure the client is told of by its code: a public error, or a
 * connection AnyGridDB's database did not give. Anything else is internal.
 */
function publicFailure(error: unknown): AppError | null {
  return error instanceof AppError ? error : databaseUnreachable(error);
}

/**
 * The base of every procedure: a public error thrown anywhere in a body
 * reaches the client with its status and code, never as an internal one.
 */
export const baseProcedure = t.procedure.use(
  async ({ ctx, next, path, type, getRawInput, meta }) => {
    try {
      const raw = await getRawInput();
      if (nestsPast(raw) || holdsUnwritableText(raw, READ_BACK)) {
        throw toTRPCError(new AppError("invalid_input"));
      }
      await assertTokenMayCall(ctx, type, path);
      // A token never acts as someone. A session does, for this call only.
      // A caller built without a request (a test of error mapping) is no one.
      const request = ctx.req as typeof ctx.req | undefined;
      const acting = request
        ? await actingOf(
            ctx.db,
            request.headers.authorization,
            request.cookies[SESSION_COOKIE],
          )
        : null;
      // Timed and traced per procedure, under its HTTP request (ADR 0018).
      const run = () =>
        measureProcedure(path, ctx.req, () =>
          runActing(acting, () =>
            runDeclared(
              path,
              meta ?? {},
              () => next(),
              (message) => {
                ctx.req.log.warn(message);
              },
            ),
          ),
        );
      const subject = request
        ? await guessSubject(ctx, path, meta, await getRawInput())
        : null;
      const result = await (subject === null ? run() : inTurn(subject, run));
      const failure =
        !result.ok && result.error.code === "INTERNAL_SERVER_ERROR"
          ? publicFailure(result.error.cause)
          : null;
      if (failure) throw toTRPCError(failure);
      return result;
    } catch (error) {
      const failure = publicFailure(error);
      throw failure ? toTRPCError(failure) : error;
    }
  },
);

/**
 * A procedure, with what it asks said where it is defined
 * (`access/declaration.ts`): `trpc/declared.integration.test.ts` refuses
 * one that does not.
 */
export function asking(declaration: Declaration) {
  return baseProcedure.meta(declaration);
}

/**
 * A token's scope, asked per call: the calls of one request may differ in
 * what they are. A token that no longer works is refused later, by
 * `requireUser`, and a public procedure does not ask for it.
 */
async function assertTokenMayCall(
  ctx: Context,
  type: "query" | "mutation" | "subscription",
  path: string,
): Promise<void> {
  const request = ctx.req as typeof ctx.req | undefined;
  if (!namesApiToken(request?.headers.authorization)) return;
  const bearer = await bearerOf(ctx);
  if (bearer && !tokenMayCall(bearer.scope, type, path)) {
    ctx.req.log.warn("access denied");
    throw toTRPCError(new AppError("access_denied"));
  }
}

function bearerOf(ctx: Context) {
  return sharedLookup(ctx, "bearer", () =>
    findApiToken(ctx.db, ctx.req.headers.authorization),
  );
}

/**
 * What a sign-in guesses at, so that such guesses take turns
 * (`auth/guess-turns`): the address it names, or the account its second
 * step is for, read from the sign-in under way and never from what the
 * call sends. The proofs of a signed-in person take their account's turn
 * where they are compared (`auth/proofs`); no other call guesses at an
 * account.
 */
async function guessSubject(
  ctx: Context,
  path: string,
  meta: Declaration | undefined,
  input: unknown,
): Promise<string | null> {
  if (path === "auth.login") {
    const email =
      typeof input === "object" && input !== null && "email" in input
        ? input.email
        : undefined;
    return typeof email === "string" ? `email:${email.toLowerCase()}` : null;
  }
  if (meta?.exception !== "secondFactor") return null;
  const challenge = await findLoginChallenge(
    ctx.db,
    ctx.req.cookies[MFA_COOKIE],
  );
  return challenge ? `account:${challenge.userId}` : null;
}

/**
 * The procedures of one request start together (a page sends its queries
 * as one batch), and each asks who is calling. While that lookup is in
 * flight they share it; once it has answered, the next one asks again, so
 * nothing is read from an answer older than the lookup itself.
 */
const inFlight = new WeakMap<Context, Map<string, Promise<unknown>>>();

export function sharedLookup<T>(
  ctx: Context,
  key: string,
  run: () => Promise<T>,
): Promise<T> {
  const lookups = inFlight.get(ctx) ?? new Map<string, Promise<unknown>>();
  inFlight.set(ctx, lookups);
  const pending = lookups.get(key);
  if (pending) return pending as Promise<T>;
  const lookup = run().finally(() => {
    lookups.delete(key);
  });
  lookups.set(key, lookup);
  return lookup;
}

export function requireUser(ctx: Context): Promise<SessionUser> {
  return sharedLookup(ctx, "user", () => findUser(ctx));
}

async function findUser(ctx: Context): Promise<SessionUser> {
  const bearer = await bearerOf(ctx);
  if (bearer) {
    await assertNotInMaintenance(ctx.db, bearer.user);
    ctx.tokenScope = bearer.scope;
    return bearer.user;
  }
  if (namesApiToken(ctx.req.headers.authorization)) {
    ctx.req.log.warn("access denied");
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  const token = ctx.req.cookies[SESSION_COOKIE];
  const user = await findSessionUser(ctx.db, token);
  if (!user) {
    ctx.req.log.warn("access denied");
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  await assertNotInMaintenance(ctx.db, user);
  await extendSessionCookie(ctx, token);
  return user;
}

/** Slides the idle timeout and re-sends the cookie with the new expiry. */
export async function extendSessionCookie(
  ctx: Context,
  token: string | undefined,
): Promise<void> {
  const next = await renewSession(ctx.db, token);
  if (next && token) {
    ctx.res.setCookie(SESSION_COOKIE, token, sessionCookieOptions(next));
  }
}

/** The names AnyGridDB makes up for this request, in the app's language. */
export function requestNames(ctx: Context): Promise<MadeNames> {
  return madeNamesFor(ctx.db, ctx.req.headers["accept-language"]);
}
