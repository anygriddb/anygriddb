import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  databaseOwnerIsSuperuser,
  databaseRoleIsSuperuser,
  databaseRoleOwnsTables,
} from "./admin.js";
import { createTestDatabase } from "./test-database.js";

describe("the role the instance signs in as", () => {
  let db: Database;
  let ownerDb: Database;
  let close: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    const created = await createTestDatabase("role");
    db = created.db;
    ownerDb = created.owner.db;
    close = created.close;
  });

  afterAll(async () => {
    await close?.();
  });

  it("says when it is a superuser", async () => {
    expect(await databaseRoleIsSuperuser(ownerDb)).toBe(true);
  });

  it("says when it is not", async () => {
    expect(await databaseRoleIsSuperuser(db)).toBe(false);
  });

  it("says whether it owns the tables", async () => {
    expect(await databaseRoleOwnsTables(ownerDb)).toBe(true);
    expect(await databaseRoleOwnsTables(db)).toBe(false);
  });
});

describe("the role that owns the instance's tables", () => {
  let db: Database;
  let ownerPool: pg.Pool;
  let close: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    const created = await createTestDatabase("owner_role");
    db = created.db;
    ownerPool = created.owner.pool;
    close = created.close;
  });

  afterAll(async () => {
    await close?.();
  });

  it("says when it is a superuser, to a role that is not", async () => {
    // The tests' tables belong to the server's superuser, as an earlier
    // volume's belong to its POSTGRES_USER.
    expect(await databaseRoleIsSuperuser(db)).toBe(false);
    expect(await databaseOwnerIsSuperuser(db)).toBe(true);
  });

  it("says nothing once a limited role owns them", async () => {
    const limited = `store_owner_${randomBytes(4).toString("hex")}`;
    const { rows } = await ownerPool.query<{ owner: string }>(
      "select pg_get_userbyid(relowner) as owner from pg_class where oid = 'public.audit_events'::regclass",
    );
    const before = rows[0]?.owner;
    if (!before) throw new Error("audit_events has no owner");
    await ownerPool.query(`create role "${limited}" nologin nosuperuser`);
    try {
      await ownerPool.query(`alter table audit_events owner to "${limited}"`);
      expect(await databaseOwnerIsSuperuser(db)).toBe(false);
    } finally {
      await ownerPool.query(`alter table audit_events owner to "${before}"`);
      await ownerPool.query(`drop role "${limited}"`);
    }
  });
});
