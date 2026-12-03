/**
 * Every proof a signed-in person gives is held as a sign-in is (ADR 0162):
 * a wrong one counts toward the account's lock and is on the sign-in
 * trail, a locked account's is not compared, and those about one account
 * take turns whatever cookies they come with.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test-database.js";
import {
  enrollTotp,
  errorCode,
  joinBase,
  nextTotp,
  plainBrowsers,
  type TestBrowser,
} from "../trpc/caller.test-helpers.js";
import { MFA_COOKIE } from "./challenge.js";
import { MAX_WAITING_GUESSES } from "./guess-turns.js";
import { createSession, SESSION_COOKIE } from "./session.js";
import { FRESH_SIGNATURE_SIGN_IN_MS } from "./signature-proof.js";

const PASSWORD = "correct horse battery staple";
const WRONG = "not the password at all";
/** The policy a fresh instance has. */
const THRESHOLD = 10;

describe("proofs of a signed-in person", () => {
  let db: Database;
  let ownerDb: Database;
  let close: (() => Promise<void>) | undefined;
  let person: TestBrowser;
  let secret: string;
  let userId: string;
  let tableId: string;
  const browser = plainBrowsers(() => db);

  beforeAll(async () => {
    const created = await createTestDatabase("proofs");
    db = created.db;
    ownerDb = created.owner.db;
    close = created.close;
    person = browser();
    await person.signUpFirst({
      email: "signer@example.org",
      displayName: "Signer",
      password: PASSWORD,
    });
    ({ id: userId } = await db
      .selectFrom("users")
      .select("id")
      .where("email", "=", "signer@example.org")
      .executeTakeFirstOrThrow());
    secret = await enrollTotp(person);
    const base = await person.call().catalog.createBase({ name: "Batches" });
    ({ id: tableId } = await person.call().catalog.createTable({
      baseId: base.id,
      name: "Records",
      columns: [{ name: "ref", label: "Ref", fieldType: "text" }],
    }));
  }, 120_000);

  beforeEach(async () => {
    await db
      .updateTable("users")
      .set({ failedSignIns: 0, lockedAt: null })
      .where("id", "=", userId)
      .execute();
  });

  afterAll(async () => {
    await close?.();
  });

  const asks = (signature: "none" | "password" | "step_up") =>
    ownerDb
      .updateTable("statusTransitions")
      .set({ signature })
      .where("key", "=", "sign")
      .where("circuitId", "in", (eb) =>
        eb
          .selectFrom("statusCircuits")
          .select("id")
          .where("tableId", "=", tableId),
      )
      .execute();
  const lockedRow = async () => {
    const { id } = await person
      .call()
      .rows.insert({ tableId, values: { ref: "A" } });
    for (const transitionKey of ["submit", "lock"]) {
      await person
        .call()
        .rows.transition({ tableId, rowId: id, transitionKey });
    }
    return id;
  };
  const failures = async () =>
    (
      await db
        .selectFrom("users")
        .select("failedSignIns")
        .where("id", "=", userId)
        .executeTakeFirstOrThrow()
    ).failedSignIns;
  const refused = async () =>
    (
      await db
        .selectFrom("authEvents")
        .select(["method", "detail"])
        .where("userId", "=", userId)
        .where("action", "=", "proof_failed")
        .orderBy("id")
        .execute()
    ).map((event) => [event.method, event.detail]);
  const giveUp = async (guess: () => Promise<unknown>) => {
    for (let count = 0; count < THRESHOLD; count += 1) {
      expect(await errorCode(guess())).toBe("invalid_credentials");
    }
  };

  it.each(["password", "step_up"] as const)(
    "locks the account after wrong proofs of a step signed by %s",
    async (signature) => {
      await asks(signature);
      const rowId = await lockedRow();
      const sign = (password: string) =>
        person.call().rows.transition({
          tableId,
          rowId,
          transitionKey: "sign",
          meaning: "Approved",
          password,
        });
      const before = (await refused()).length;
      await giveUp(() => sign(WRONG));
      expect(await errorCode(sign(PASSWORD))).toBe("account_locked");
      expect((await refused()).slice(before)).toEqual(
        Array.from({ length: THRESHOLD }, () => ["password", "signature"]),
      );
    },
  );

  it("locks the account after wrong passwords of a row's signature", async () => {
    await asks("password");
    const rowId = await lockedRow();
    const sign = (password: string) =>
      person
        .call()
        .rows.sign({ tableId, rowId, password, meaning: "Approved" });
    await giveUp(() => sign(WRONG));
    expect(await errorCode(sign(PASSWORD))).toBe("account_locked");
  });

  it("refuses the right proof of a locked account, and leaves steps no one signs", async () => {
    await asks("password");
    const { id: rowId } = await person
      .call()
      .rows.insert({ tableId, values: { ref: "B" } });
    await db
      .updateTable("users")
      .set({ lockedAt: new Date() })
      .where("id", "=", userId)
      .execute();
    const call = person.call();
    expect(
      await errorCode(
        call.auth.changePassword({
          current: PASSWORD,
          password: `${PASSWORD} again`,
        }),
      ),
    ).toBe("account_locked");
    expect(await errorCode(call.admin.stepUp({ password: PASSWORD }))).toBe(
      "account_locked",
    );
    expect(
      await errorCode(call.auth.webauthn.registerBegin({ password: PASSWORD })),
    ).toBe("account_locked");
    expect(
      await errorCode(
        call.rows.transition({ tableId, rowId, transitionKey: "submit" }),
      ),
    ).toBe("ok");
  });

  it("lets an account with no password sign with its recent sign-in, and nobody acting as it", async () => {
    // An account with a passkey and no password: nothing to type.
    const { id: erinId } = await db
      .insertInto("users")
      .values({
        email: `erin-${randomBytes(4).toString("hex")}@example.org`,
        displayName: "Erin",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const { baseId } = await db
      .selectFrom("dataTables")
      .select("baseId")
      .where("id", "=", tableId)
      .executeTakeFirstOrThrow();
    await db
      .insertInto("webauthnCredentials")
      .values({
        userId: erinId,
        credentialId: randomBytes(16).toString("base64url"),
        publicKey: randomBytes(32),
      })
      .execute();
    await joinBase(db, { baseId, userId: erinId, role: "owner" });
    const erin = browser();
    erin.jar[SESSION_COOKIE] = (await createSession(db, erinId)).token;
    const signedInAgo = (ms: number) =>
      db
        .updateTable("sessions")
        .set({ createdAt: new Date(Date.now() - ms) })
        .where("userId", "=", erinId)
        .execute();
    const sign = (who: TestBrowser, rowId: string, password?: string) =>
      errorCode(
        who.call().rows.transition({
          tableId,
          rowId,
          transitionKey: "sign",
          meaning: "Approved",
          ...(password ? { password } : {}),
        }),
      );
    const answers: Record<string, string> = {};
    for (const signature of ["password", "step_up"] as const) {
      await asks(signature);
      const rowId = await lockedRow();
      await signedInAgo(FRESH_SIGNATURE_SIGN_IN_MS + 60_000);
      answers[`${signature}, signed in long ago`] = await sign(erin, rowId);
      await signedInAgo(0);
      answers[`${signature}, signed in now`] = await sign(erin, rowId);
    }
    // An administrator acting as them signs nothing, not even with their
    // own password: the step is the person's, by the person's roles.
    const rowId = await lockedRow();
    await person.call().admin.stepUp({ password: PASSWORD });
    await person
      .call()
      .admin.startActing({ userId: erinId, reason: "Support" });
    answers["acting as them"] = await sign(person, rowId, PASSWORD);
    await person.call().admin.stopActing();
    const signed = await db
      .selectFrom("rowSignatures")
      .select("meaning")
      .where("userId", "=", erinId)
      .execute();
    expect({ answers, signed: signed.length }).toEqual({
      answers: {
        "password, signed in long ago": "fresh_sign_in_required",
        "password, signed in now": "ok",
        "step_up, signed in long ago": "fresh_sign_in_required",
        "step_up, signed in now": "ok",
        "acting as them": "acting_signs_nothing",
      },
      signed: 2,
    });
  });

  it("counts nothing for a proof left out", async () => {
    await asks("password");
    const rowId = await lockedRow();
    expect(
      await errorCode(
        person.call().rows.transition({
          tableId,
          rowId,
          transitionKey: "sign",
          meaning: "Approved",
        }),
      ),
    ).toBe("invalid_credentials");
    expect(await failures()).toBe(0);
  });

  it("compares in turn proofs sent together, whatever cookies they carry", async () => {
    const sent = THRESHOLD * 2;
    const results = await Promise.all(
      Array.from({ length: sent }, () => {
        const tab = browser();
        Object.assign(tab.jar, person.jar, {
          [MFA_COOKIE]: randomBytes(32).toString("base64url"),
        });
        return errorCode(tab.call().admin.stepUp({ password: WRONG }));
      }),
    );
    // One compared, the few that may wait behind it, and no other.
    const compared = MAX_WAITING_GUESSES + 1;
    expect(await failures()).toBe(compared);
    expect(results.filter((code) => code === "too_many_attempts")).toHaveLength(
      sent - compared,
    );
  });

  it("takes many unsigned steps sent together", async () => {
    const rows = await Promise.all(
      Array.from({ length: 12 }, () =>
        person.call().rows.insert({ tableId, values: { ref: "C" } }),
      ),
    );
    const results = await Promise.all(
      rows.map(({ id: rowId }) =>
        errorCode(
          person
            .call()
            .rows.transition({ tableId, rowId, transitionKey: "submit" }),
        ),
      ),
    );
    expect(results).toEqual(rows.map(() => "ok"));
  });

  it("names the factor and the purpose of a wrong proof", async () => {
    const before = (await refused()).length;
    await asks("step_up");
    const rowId = await lockedRow();
    const sign = (factorCode: string) =>
      person.call().rows.transition({
        tableId,
        rowId,
        transitionKey: "sign",
        meaning: "Approved",
        factorCode,
      });
    expect(await errorCode(sign("000000"))).toBe("invalid_credentials");
    expect(
      await errorCode(person.call().admin.stepUp({ factorCode: "000000" })),
    ).toBe("invalid_credentials");
    expect(
      await errorCode(
        person.call().auth.webauthn.registerBegin({ factorCode: "000000" }),
      ),
    ).toBe("invalid_credentials");
    expect(
      await errorCode(
        person
          .call()
          .auth.changePassword({ current: WRONG, password: `${PASSWORD} 2` }),
      ),
    ).toBe("invalid_credentials");
    expect((await refused()).slice(before)).toEqual([
      ["totp", "signature"],
      ["totp", "administration"],
      ["totp", "second_factor"],
      ["password", "own_password"],
    ]);
    expect(await errorCode(sign(nextTotp(secret)))).toBe("ok");
  });
});
