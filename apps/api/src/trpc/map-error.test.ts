import { AppError, filterInputSchema } from "@anygriddb/core";
import { createDb, DatabaseUnreachable } from "@anygriddb/db";
import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { describe, expect, it, vi } from "vitest";
import type { Context } from "./context.js";
import { SESSION_COOKIE } from "../auth/session.js";
import { loggedError } from "../logged-error.js";
import { baseProcedure as procedure, t } from "./init.js";
import {
  describeTRPCError,
  mapProcedureError,
  procedureStatus,
} from "./map-error.js";

const router = t.router({
  locked: procedure.query(() => {
    throw new AppError("row_locked");
  }),
  full: procedure.mutation(() => {
    throw new AppError("database_full");
  }),
  fine: procedure.mutation(() => "kept"),
  filtered: procedure.input(filterInputSchema).query(() => "read"),
  held: procedure.mutation(() => {
    throw new AppError("row_locked");
  }),
  faulty: procedure.mutation(() => {
    throw new Error("relation t_x does not exist");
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

/** A call sent as a page sends it, through the status the server sets. */
async function sent(paths: string, batch = false) {
  const response = await fetchRequestHandler({
    endpoint: "/trpc",
    router,
    createContext: () => ({}) as Context,
    responseMeta: procedureStatus,
    req: new Request(
      `https://grid.example.org/trpc/${paths}${batch ? "?batch=1" : ""}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: batch
          ? JSON.stringify(
              Object.fromEntries(paths.split(",").map((_, i) => [i, {}])),
            )
          : "{}",
      },
    ),
  });
  return { status: response.status, body: await response.text() };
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

  it("goes out with its own status when tRPC names none for it", async () => {
    const full = await sent("full");
    expect(full.status).toBe(507);
    expect(full.body).toContain('"code":"database_full"');
    expect((await sent("full,full", true)).status).toBe(507);
    // A status tRPC names stays its own, as does a batch where a call went
    // through or failed otherwise.
    expect((await sent("held")).status).toBe(409);
    expect((await sent("full,fine", true)).status).toBe(207);
    expect((await sent("full,faulty", true)).status).toBe(207);
    expect((await sent("full,held", true)).status).toBe(207);
    expect((await sent("fine")).status).toBe(200);
  });

  it("says the error a schema's refusal names, and invalid input otherwise", async () => {
    const range = (value: unknown) =>
      failure(() =>
        caller.filtered({
          conjunction: "and",
          conditions: [{ column: "amount", op: "is_between", value }],
        }),
      );
    expect(describeTRPCError(await range("10")).code).toBe("invalid_filter");
    expect(
      describeTRPCError(
        await failure(() => caller.filtered({ conjunction: "xor" })),
      ),
    ).toMatchObject({ code: "invalid_input", detail: "conjunction" });
    await expect(
      caller.filtered({
        conjunction: "and",
        conditions: [{ column: "amount", op: "is_between", value: ["1", ""] }],
      }),
    ).resolves.toBe("read");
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
