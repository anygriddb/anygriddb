import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { databaseAddress, databasePasswordHint } from "./env.js";
import { createTestDatabase } from "./test-database.js";

describe("a password given apart from the database's address", () => {
  const role = `apart_${randomBytes(4).toString("hex")}`;
  // Every character an address would have to encode, and a "%" and two
  // hexadecimal digits it would decode.
  const password = `p/w?x#y%41z@a$b c:d'e-${randomBytes(3).toString("hex")}`;
  let created: Awaited<ReturnType<typeof createTestDatabase>>;
  let bare: string;

  beforeAll(async () => {
    created = await createTestDatabase("apart");
    await created.owner.pool.query(
      `create role "${role}" login password ${pg.escapeLiteral(password)}`,
    );
    const url = new URL(created.owner.url);
    url.username = role;
    url.password = "";
    bare = url.toString();
  });

  afterAll(async () => {
    await created.owner.pool.query(`drop role if exists "${role}"`);
    await created.close();
  });

  async function signIn(address: string): Promise<unknown> {
    const client = new pg.Client({ connectionString: address });
    try {
      await client.connect();
      const { rows } = await client.query<{ who: string }>(
        "select current_user as who",
      );
      return rows[0]?.who;
    } catch (error) {
      return error;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  it("signs in whatever the password holds", async () => {
    const address = databaseAddress({
      DATABASE_URL: bare,
      DATABASE_PASSWORD: password,
    });
    expect(await signIn(address ?? "")).toBe(role);
  });

  it("names what is missing when the server asks for one and none was given", async () => {
    const failure = await signIn(bare);
    expect(failure).toBeInstanceOf(Error);
    expect(databasePasswordHint({ DATABASE_URL: bare }, failure)).toMatch(
      /asked for a password, and none was given/,
    );
  });
});
