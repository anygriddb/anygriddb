import { AppError } from "@anygriddb/core";
import { createDb, DatabaseUnreachable } from "@anygriddb/db";
import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { describe, expect, it, vi } from "vitest";
import type { Context } from "./context.js";
import { SESSION_COOKIE } from "../auth/session.js";
import { loggedError } from "../logged-error.js";
import { baseProcedure as procedure, t } from "./init.js";
import { describeTRPCError, mapProcedureError } from "./map-error.js";

const router = t.router({
  locked: procedure.query(() => {
    throw new AppError("row_locked");
  }),
  left: procedure.query(() => {
    throw new AppError("request_closed");
  }),
  broken: procedure.query(() => {
    throw new Error("relation t_x does not exist");
  }),
  unreachable: procedure.query(() => {
    throw new DatabaseUnreachable(
      Object.assign(new Error("connect ECONNREFUSED"), {
        code: "ECONNREFUSED",
      }),
    );
  }),
});

async function failure(call: () => Promise<unknown>): Promise<TRPCError> {
  try {
    await call();
  } catch (error) {
    if (error instanceof TRPCError) return error;
  }
  throw new Error("expected a tRPC error");
}

describe("tRPC errors", () => {
  const caller = t.createCallerFactory(router)({} as Context);

  it("sends a public error thrown anywhere with its status and code", async () => {
    const error = await failure(() => caller.locked());
    expect(error.code).toBe("CONFLICT");
    expect(describeTRPCError(error)).toEqual({
      code: "row_locked",
      message: "Row locked",
    });
  });

  it("says a read its client left is closed, not that the server is busy", async () => {
    const error = await failure(() => caller.left());
    expect(error.code).toBe("CLIENT_CLOSED_REQUEST");
    expect(describeTRPCError(error).code).toBe("request_closed");
  });

  it("tells nothing of an internal error", async () => {
    const error = await failure(() => caller.broken());
    expect(error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(describeTRPCError(error)).toEqual({
      code: "internal_error",
      message: "Internal error",
    });
  });

  it("says a database that gave no connection, and nothing of why", async () => {
    const error = await failure(() => caller.unreachable());
    expect(error.code).toBe("SERVICE_UNAVAILABLE");
    expect(describeTRPCError(error)).toEqual({
      code: "database_unreachable",
      message: "Database unreachable",
    });
    // What the driver said rides along, for the log alone.
    expect(error.cause?.cause).toBeInstanceOf(DatabaseUnreachable);
    expect(JSON.stringify(loggedError(error))).toContain('"ECONNREFUSED"');
  });

  it("says so too when the session cannot be read, before the body runs", async () => {
    // Port 9 takes no connection here: refused at once.
    const { db, close } = createDb("postgres://nobody:none@127.0.0.1:9/none");
    try {
      const signedIn = t.createCallerFactory(router)({
        db,
        req: {
          headers: {},
          cookies: { [SESSION_COOKIE]: randomBytes(32).toString("base64url") },
          log: { warn: () => undefined, error: () => undefined },
        },
      } as unknown as Context);
      const error = await failure(() => signedIn.locked());
      expect(error.code).toBe("SERVICE_UNAVAILABLE");
      expect(describeTRPCError(error).code).toBe("database_unreachable");
    } finally {
      await close();
    }
  });

  it("logs refusals as warnings and failures as errors", () => {
    const log = { warn: vi.fn(), error: vi.fn() };
    expect(() => mapProcedureError(new AppError("access_denied"), log)).toThrow(
      "Access denied",
    );
    expect(log.warn).toHaveBeenCalledWith("access denied");
    expect(() => mapProcedureError(new Error("boom"), log)).toThrow(
      "Internal error",
    );
    expect(log.error).toHaveBeenCalledOnce();
    const unique = Object.assign(new Error("duplicate key value"), {
      code: "23505",
      constraint: "users_email_unique",
      detail: "Key (email)=(ada@example.com) already exists.",
    });
    expect(() => mapProcedureError(unique, log)).toThrow(/Duplicate values/);
    expect(log.error).toHaveBeenCalledOnce();
    // Told by the failure's own log line, as a public error is.
    expect(() =>
      mapProcedureError(
        new Error("query failed", {
          cause: new DatabaseUnreachable(new Error("timeout")),
        }),
        log,
      ),
    ).toThrow("Database unreachable");
    expect(log.error).toHaveBeenCalledOnce();
    expect(
      describeTRPCError(new TRPCError({ code: "UNAUTHORIZED" })).code,
    ).toBe("unauthenticated");
  });
});
