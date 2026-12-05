/**
 * What the sign-in page and an account's settings ask, through the real
 * router on a migrated database: which single sign-on the instance offers,
 * the second step under way and the factors it takes, a passkey's sign-in
 * begun, and the passkeys an account lists and takes off.
 */
import { randomBytes } from "node:crypto";
import type { Database } from "@anygriddb/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MFA_ATTEMPT_LIMIT } from "../auth/challenge.js";
import { keyRing } from "../auth/key-ring.js";
import { createApiToken } from "../auth/tokens.js";
import type { Env } from "../env.js";
import { createTestDatabase } from "../test-database.js";
import {
  browserFactory,
  enrollTotp,
  errorCode,
  nextTotp,
  signUpProved,
  type TestBrowser,
} from "./caller.test-helpers.js";

const suffix = randomBytes(6).toString("hex");
const PASSWORD = "correct horse battery staple";

describe("signing in, and an account's passkeys", () => {
  let db: Database;
  let close: (() => Promise<void>) | undefined;
  const env = {
    AUTH_ENCRYPTION_KEY: keyRing(randomBytes(32)),
    PUBLIC_URL: "https://grid.example.org",
  } as unknown as Env;
  const hub = {
    closeUser: () => 0,
    closeAllBut: () => 0,
    closeSession: () => 0,
  };
  const browser = browserFactory({ db: () => db, env, hub });

  const account = (who: string) => ({
    email: `${who}-${suffix}@example.org`,
    displayName: who,
    password: PASSWORD,
  });

  /** A passkey as a registration stores it: its id, and its key's. */
  const passkey = (userId: string) =>
    db
      .insertInto("webauthnCredentials")
      .values({
        userId,
        credentialId: randomBytes(16).toString("base64url"),
        publicKey: randomBytes(32),
        counter: 0,
      })
      .returning(["id", "credentialId"])
      .executeTakeFirstOrThrow();

  /** Signed out, then at the second step of a password sign-in. */
  async function atSecondStep(page: TestBrowser, who: string) {
    await page.call().auth.logout();
    const begun = await page
      .call()
      .auth.login({ email: account(who).email, password: PASSWORD });
    expect(begun.status).toBe("mfa");
  }

  beforeAll(async () => {
    const created = await createTestDatabase("sign_in_router");
    db = created.db;
    close = created.close;
  }, 120_000);

  afterAll(async () => {
    await close?.();
  });

  it("says which single sign-on the instance offers, to someone not signed in, and nothing of it", async () => {
    expect(await browser().call().session.providers()).toEqual({
      oidc: false,
      saml: false,
    });
    const named = (extra: Record<string, string>) =>
      browserFactory({
        db: () => db,
        env: { ...env, ...extra },
        hub,
      })();
    const oidc = named({
      OIDC_ISSUER: "https://id.example.org",
      OIDC_CLIENT_ID: "grid",
      OIDC_CLIENT_SECRET: "a made-up client secret",
      OIDC_REDIRECT_URL: "https://grid.example.org/auth/oidc/callback",
    });
    // The two answers alone: never the provider's address nor its client.
    expect(await oidc.call().session.providers()).toEqual({
      oidc: true,
      saml: false,
    });
    const saml = named({
      SAML_ENTRY_POINT: "https://id.example.org/saml",
      SAML_ISSUER: "grid",
      SAML_CERT: "a made-up certificate",
      SAML_CALLBACK_URL: "https://grid.example.org/auth/saml/acs",
    });
    expect(await saml.call().session.providers()).toEqual({
      oidc: false,
      saml: true,
    });
  });

  it("names the factors a sign-in under way takes, and none before nor after it", async () => {
    const page = browser();
    const id = await signUpProved(page, db, account("cleo"));
    const secret = await enrollTotp(page);
    await passkey(id);
    // A session is no sign-in under way.
    expect(await page.call().auth.challenge()).toBeNull();
    await atSecondStep(page, "cleo");
    expect(await page.call().auth.challenge()).toEqual({
      methods: ["totp", "webauthn"],
    });
    // Another browser holds no part of it.
    expect(await browser().call().auth.challenge()).toBeNull();
    await page.call().auth.totp.verify({ code: nextTotp(secret) });
    expect(await page.call().auth.challenge()).toBeNull();
  });

  it("names nothing once the second step's tries are spent", async () => {
    const page = browser();
    await signUpProved(page, db, account("dora"));
    const secret = await enrollTotp(page);
    await atSecondStep(page, "dora");
    const right = Number(nextTotp(secret));
    const wrong = String((right + 1) % 1_000_000).padStart(6, "0");
    for (let attempt = 0; attempt < MFA_ATTEMPT_LIMIT; attempt += 1) {
      expect(
        await errorCode(page.call().auth.totp.verify({ code: wrong })),
      ).toBe("UNAUTHORIZED");
    }
    expect(await page.call().auth.challenge()).toBeNull();
  });

  it("begins a passkey's sign-in with the account's own passkeys and a challenge it keeps", async () => {
    const page = browser();
    const id = await signUpProved(page, db, account("eve"));
    const other = await signUpProved(browser(), db, account("finn"));
    const key = await passkey(id);
    await passkey(other);
    await atSecondStep(page, "eve");
    const options = await page.call().auth.webauthn.authenticateBegin();
    expect(options.rpId).toBe("grid.example.org");
    expect(options.userVerification).toBe("required");
    expect(options.allowCredentials?.map((item) => item.id)).toEqual([
      key.credentialId,
    ]);
    const kept = await db
      .selectFrom("webauthnChallenges")
      .select(["challenge", "kind"])
      .where("userId", "=", id)
      .execute();
    expect(kept).toEqual([
      { challenge: options.challenge, kind: "authenticate" },
    ]);
  });

  it("begins no passkey's sign-in outside a second step, nor for an account with no passkey", async () => {
    expect(
      await errorCode(browser().call().auth.webauthn.authenticateBegin()),
    ).toBe("UNAUTHORIZED");
    const page = browser();
    const id = await signUpProved(page, db, account("gail"));
    // A session is not a second step.
    expect(await errorCode(page.call().auth.webauthn.authenticateBegin())).toBe(
      "UNAUTHORIZED",
    );
    await enrollTotp(page);
    await atSecondStep(page, "gail");
    expect(await errorCode(page.call().auth.webauthn.authenticateBegin())).toBe(
      "webauthn_rejected",
    );
    const kept = await db
      .selectFrom("webauthnChallenges")
      .select("id")
      .where("userId", "=", id)
      .execute();
    expect(kept).toEqual([]);
  });

  it("lists an account's own passkeys and when each came, and never a key", async () => {
    const page = browser();
    const id = await signUpProved(page, db, account("hana"));
    const other = await signUpProved(browser(), db, account("ivo"));
    const first = await passkey(id);
    const second = await passkey(id);
    await passkey(other);
    const listed = await page.call().auth.webauthn.list();
    expect(listed.map((item) => item.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    for (const item of listed) {
      expect(Object.keys(item).sort()).toEqual(["createdAt", "id"]);
      expect(Number.isNaN(Date.parse(item.createdAt))).toBe(false);
    }
  });

  it("lists no passkey to someone not signed in, nor to a token", async () => {
    expect(await errorCode(browser().call().auth.webauthn.list())).toBe(
      "UNAUTHORIZED",
    );
    const page = browser();
    const id = await signUpProved(page, db, account("jade"));
    await passkey(id);
    const { token } = await createApiToken(db, id, "Scripts", { days: 1 });
    expect(
      await errorCode(
        page.call({ authorization: `Bearer ${token}` }).auth.webauthn.list(),
      ),
    ).toBe("access_denied");
  });

  it("takes a passkey off with the account's password, and the next sign-in asks for none", async () => {
    const page = browser();
    const id = await signUpProved(page, db, account("kit"));
    const key = await passkey(id);
    expect(
      await page
        .call()
        .auth.webauthn.remove({ id: key.id, password: PASSWORD }),
    ).toEqual({ ok: true });
    expect(await page.call().auth.webauthn.list()).toEqual([]);
    const trail = await db
      .selectFrom("authEvents")
      .select(["action", "actorId", "method", "detail"])
      .where("userId", "=", id)
      .orderBy("id", "desc")
      .executeTakeFirstOrThrow();
    expect(trail).toEqual({
      action: "factors_cleared",
      actorId: id,
      method: "webauthn",
      detail: "self_service",
    });
    await page.call().auth.logout();
    const signed = await page
      .call()
      .auth.login({ email: account("kit").email, password: PASSWORD });
    expect(signed.status).toBe("session");
  });

  it("takes off no one else's passkey, nor one without the right proof", async () => {
    const page = browser();
    const id = await signUpProved(page, db, account("lou"));
    const otherPage = browser();
    const other = await signUpProved(otherPage, db, account("mia"));
    const mine = await passkey(id);
    const theirs = await passkey(other);
    expect(
      await errorCode(
        page.call().auth.webauthn.remove({ id: theirs.id, password: PASSWORD }),
      ),
    ).toBe("not_found");
    expect(
      await errorCode(
        page
          .call()
          .auth.webauthn.remove({ id: mine.id, password: "not the password" }),
      ),
    ).toBe("invalid_credentials");
    expect(
      await errorCode(page.call().auth.webauthn.remove({ id: mine.id })),
    ).toBe("invalid_credentials");
    expect(
      (await page.call().auth.webauthn.list()).map((item) => item.id),
    ).toEqual([mine.id]);
    expect(
      (await otherPage.call().auth.webauthn.list()).map((item) => item.id),
    ).toEqual([theirs.id]);
  });
});
