import type pg from "pg";
import { describe, expect, it } from "vitest";
import {
  assertSessionConnection,
  NoDatabaseConnection,
} from "./database-start.js";
import { databasePasswordHint } from "./env.js";

/** A pool whose first connection fails as `failure` says. */
const refusing = (failure: Error) => ({
  connect: () => Promise.reject(failure),
});

/** What the start's check threw, or null. */
async function thrownBy(pool: { connect(): Promise<pg.PoolClient> }) {
  return assertSessionConnection(pool, 50).then(
    () => null,
    (error: unknown) => error,
  );
}

describe("the start's first connection to its database", () => {
  it("is said apart when refused, by its code and never its words", async () => {
    const refused = Object.assign(
      new Error('password authentication failed for user "grid_owner"'),
      { code: "28P01" },
    );
    const failure = await thrownBy(refusing(refused));
    expect(failure).toBeInstanceOf(NoDatabaseConnection);
    const said = (failure as Error).message;
    expect(said).toContain("(28P01)");
    expect(said).toContain("DATABASE_URL");
    expect(said).not.toContain("grid_owner");
    expect((failure as Error).cause).toBe(refused);
  });

  it("leads to the hint when the server asked for a password none gave", async () => {
    const asked = new Error(
      "SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string",
    );
    const failure = await thrownBy(refusing(asked));
    expect(failure).toBeInstanceOf(NoDatabaseConnection);
    expect((failure as Error).message).not.toContain("SASL");
    const hint = databasePasswordHint(
      { DATABASE_URL: "postgres://grid@db.example.org/grid" },
      (failure as Error).cause,
    );
    expect(hint).toContain(
      "PostgreSQL asked for a password, and none was given",
    );
  });

  it("is not what a connection made, then refused a statement, meets", async () => {
    const denied = Object.assign(new Error("permission denied"), {
      code: "42501",
    });
    const client = {
      on: () => client,
      off: () => client,
      query: () => Promise.reject(denied),
      release: () => undefined,
    } as unknown as pg.PoolClient;
    const failure = await thrownBy({ connect: () => Promise.resolve(client) });
    expect(failure).toBe(denied);
  });
});
