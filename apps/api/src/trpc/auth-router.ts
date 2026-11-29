import { giveOwnInstanceRole, isAdminOf } from "../auth/instance-roles.js";
import { z } from "zod";
import {
  AppError,
  createApiTokenInputSchema,
  labelSchema,
  revokeApiTokenInputSchema,
} from "@anygriddb/core";
import { previewOauthClient } from "../oauth/clients.js";
import { issueAuthorizationCode } from "../oauth/flow.js";
import { isCodeChallenge } from "../oauth/pkce.js";
import { TRPCError } from "@trpc/server";
import { factorMethods, mfaGate, loadBindings } from "../auth/access.js";
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword,
} from "../auth/argon2.js";
import { generateBackupCode, hashBackupCode } from "../auth/backup-code.js";
import {
  consumeBackupCode,
  hasBackupCodes,
  replaceBackupCodes,
} from "../auth/backup-store.js";
import {
  clearEmailFactor,
  confirmEmailFactor,
  consumeEmailOtp,
  hasEmailFactor,
  issueEmailOtp,
} from "../auth/email-otp.js";
import {
  authenticationResponseSchema,
  registrationResponseSchema,
} from "../auth/ceremony.js";
import { passkeysEligible } from "../auth/relying-party.js";
import {
  MFA_ATTEMPT_LIMIT,
  MFA_COOKIE,
  createLoginChallenge,
  deleteLoginChallenge,
  failLoginChallenge,
  findLoginChallenge,
} from "../auth/challenge.js";
import {
  recordAuthEvent,
  type AuthDetail,
  type AuthMethod,
} from "../auth/auth-events.js";
import { proveOwnErasure, sessionStartedAt } from "../auth/erase-proof.js";
import { alertLock } from "../auth/lock-alerts.js";
import {
  clearFailures,
  countFailure,
  countUnknownAddressFailure,
  currentLock,
  lockOf,
  type LockedAccount,
  unknownAddressLocked,
} from "../auth/lockout.js";
import { loginInputSchema } from "../auth/login.js";
import { profileManaged, renameOwnAccount } from "../auth/profile.js";
import {
  SELF_RESET_TTL_MS,
  assertPasswordPolicy,
  changePassword,
  createResetLink,
  findResetLink,
  hasPassword,
  passwordState,
  resetPassword,
} from "../auth/password-reset.js";
import {
  sendEmailOtpMail,
  sendResetLink,
  sendSecurityNotice,
  sendSignupMail,
  type SecurityMailDeps,
} from "../auth/security-mail.js";
import {
  createSignupRequest,
  findSignupRequest,
} from "../auth/signup-requests.js";
import {
  SESSION_COOKIE,
  SSO_AGAIN_COOKIE,
  createSession,
  findSessionUser,
  hashSessionToken,
  isSessionToken,
  revokeSession,
  sessionCookieOptions,
  ssoAgainOptions,
  withActingRights,
  type SignOn,
} from "../auth/session.js";
import {
  backupCodeSchema,
  confirmSignupSchema,
  emailOtpCodeSchema,
  signupInputSchema,
  factorProofSchema,
  totpCodeSchema,
  totpConfirmSchema,
} from "../auth/signup.js";
import { assertMayChangeFactor } from "../auth/factor-step-up.js";
import { assertSignInAddressAllowed } from "../auth/sign-in-allowlist.js";
import { assertPasswordSignupAllowed } from "../auth/sso-only.js";
import { bindAfterProof } from "../auth/sso.js";
import {
  createApiToken,
  listApiTokens,
  revokeApiToken,
  tokenDays,
} from "../auth/tokens.js";
import { saveTotpSecret, readTotpRow } from "../auth/totp.js";
import { decryptSecret } from "../auth/crypto.js";
import {
  acceptedTotpStep,
  generateTotpSecret,
  totpUri,
} from "../auth/totp-code.js";
import {
  beginAuthentication,
  beginRegistration,
  finishAuthentication,
  finishRegistration,
  listPasskeys,
  removePasskey,
} from "../auth/webauthn.js";
import { hasAccounts, signupDecision } from "../admin.js";
import { readLogoVersion } from "../instance-logo.js";
import { resolveSmtp } from "../integrations/smtp.js";
import { smtpReady } from "../mail.js";
import { resolveLocale } from "../mail-i18n.js";
import { resolveOidc } from "../integrations/oidc.js";
import { resolveSaml } from "../integrations/saml.js";
import { readGateSettings, readSettings } from "../settings.js";
import { eraseAccount, eraseAccountInputSchema } from "../data/erasure.js";
import { isUniqueViolation } from "../data/schema-ops.js";
import { useInstallToken } from "../auth/installation-token.js";
import type { Context } from "./context.js";
import {
  acceptInvitation,
  answerInvitation,
  invitationPreview,
  listInvitationsFor,
} from "../data/sharing.js";
import { extendSessionCookie, asking, requireUser, t } from "./init.js";
import { mapProcedureError } from "./map-error.js";

function clearCookie(ctx: Context, name: string): void {
  ctx.res.setCookie(name, "", sessionCookieOptions(new Date(0)));
}

/**
 * Why the instance would refuse, now, to make the account a sign-up's link
 * asks for: what `confirmSignup` checks, said before it is tried.
 */
async function signupRefusal(
  ctx: Context,
  email: string,
): Promise<
  | "password_sign_in_disabled"
  | "signup_closed"
  | "signup_domain_not_allowed"
  | null
> {
  const settings = await readSettings(ctx.db);
  if (settings.ssoOnly) return "password_sign_in_disabled";
  const decision = await signupDecision(ctx.db, email, ctx.env.ADMIN_EMAILS);
  return decision.allowed ? null : (decision.refusal ?? "signup_closed");
}

/** A token acts for its owner. It does not change the account itself. */
function refuseApiToken(ctx: Context): void {
  if (ctx.tokenScope) throw new AppError("access_denied");
}

/**
 * Replacing an authenticator or registering a passkey. A wrong password
 * or code counts toward the lock, as one at sign-in does; a proof left
 * out is refused without counting, since nothing was guessed.
 */
async function proveFactorChange(
  ctx: Context,
  userId: string,
  kind: "totp" | "passkey" | "email",
  proof: { password?: string; factorCode?: string },
): Promise<void> {
  refuseApiToken(ctx);
  try {
    await assertMayChangeFactor(
      ctx.db,
      ctx.env.AUTH_ENCRYPTION_KEY,
      userId,
      kind,
      proof,
    );
  } catch (error) {
    const guessed =
      proof.password !== undefined || proof.factorCode !== undefined;
    if (
      guessed &&
      error instanceof AppError &&
      error.code === "invalid_credentials"
    ) {
      await failedAttempt(ctx, userId);
    }
    throw error;
  }
}

/** A refused sign-in: logged, and kept in the sign-in trail (ADR 0042). */
async function signInFailed(
  ctx: Context,
  method: AuthMethod,
  userId: string | null,
  detail: AuthDetail,
): Promise<void> {
  ctx.req.log.warn("authentication failed");
  await recordAuthEvent(ctx.db, {
    action: "login_failure",
    userId,
    method,
    detail,
    ip: ctx.req.ip,
  });
}

/**
 * Mails the account a code for its second factor, and says until when it
 * works. Refused where mail is not set up, and when the mailbox was sent
 * a code in the last minute or five in the last hour.
 */
async function sendFactorCode(
  ctx: Context,
  userId: string,
  purpose: "enroll" | "login",
): Promise<{ expiresAt: string }> {
  if (!smtpReady((await resolveSmtp(ctx.db, ctx.env)).config)) {
    throw new AppError("smtp_not_configured");
  }
  const issued = await issueEmailOtp(
    ctx.db,
    userId,
    purpose,
    ctx.env.AUTH_ENCRYPTION_KEY,
  );
  let sent = false;
  try {
    sent = await sendEmailOtpMail(mailDeps(ctx), userId, {
      ...issued,
      purpose,
    });
  } catch (error) {
    ctx.req.log.warn({ err: error }, "second factor code not sent");
  }
  if (!sent) throw new AppError("email_otp_not_sent");
  return { expiresAt: issued.expiresAt.toISOString() };
}

function mailDeps(ctx: Context): SecurityMailDeps {
  return { db: ctx.db, env: ctx.env, log: ctx.req.log };
}

/**
 * A second factor added to one's own account (ADR 0157): on the sign-in
 * trail, and told by mail, since a borrowed session could add one.
 */
async function factorAdded(
  ctx: Context,
  userId: string,
  method: "totp" | "webauthn" | "email",
): Promise<void> {
  await recordAuthEvent(ctx.db, {
    action: "factor_added",
    userId,
    actorId: userId,
    method,
    detail: "self_service",
    ip: ctx.req.ip,
  });
  void sendSecurityNotice(mailDeps(ctx), userId, {
    kind: "factor_added",
    method,
  });
}

/**
 * A wrong password or code for a known account: one more toward its lock
 * (ADR 0043). The lock that this one sets is mailed to the person.
 */
async function failedAttempt(ctx: Context, userId: string): Promise<void> {
  const policy = await readGateSettings(ctx.db);
  if (await countFailure(ctx.db, userId, policy, ctx.req.ip)) {
    const lock = await lockOf(ctx.db, userId, policy);
    const until = lock.locked ? lock.until : null;
    void sendSecurityNotice(mailDeps(ctx), userId, {
      kind: "locked",
      failures: policy.lockoutThreshold,
      until,
    });
    // Administrators hear of it too (ADR 0044), unless turned off.
    await alertLock(
      { db: ctx.db, bus: ctx.bus, env: ctx.env, log: ctx.req.log },
      { userId, failures: policy.lockoutThreshold, until },
    ).catch((error: unknown) => {
      ctx.req.log.error({ err: error }, "lock alert failed");
    });
  }
}

/**
 * A locked account is refused before its password or code is looked at,
 * so a lock tells nothing of whether the guess was right.
 */
async function refuseLocked(
  ctx: Context,
  account: LockedAccount,
  method: AuthMethod,
): Promise<void> {
  const lock = await currentLock(
    ctx.db,
    account,
    await readGateSettings(ctx.db),
  );
  if (lock.locked) {
    await signInFailed(ctx, method, account.id, "account_locked");
    throw new AppError("account_locked");
  }
}

/**
 * The session of a sign-in. A first binding that waited for this proof is
 * written with it, in one transaction: neither exists without the other.
 */
async function openSession(
  ctx: Context,
  userId: string,
  signOn?: SignOn | null,
): Promise<Awaited<ReturnType<typeof createSession>>> {
  const binding = signOn?.binding;
  if (!signOn || !binding) return createSession(ctx.db, userId, signOn);
  const other =
    signOn.provider === "oidc"
      ? await resolveSaml(ctx.db, ctx.env)
      : await resolveOidc(ctx.db, ctx.env);
  const session = await ctx.db.transaction().execute(async (tx) => {
    await bindAfterProof(
      tx,
      signOn.provider,
      binding,
      userId,
      other.config !== null,
    );
    return createSession(tx, userId, signOn);
  });
  void sendSecurityNotice(mailDeps(ctx), userId, { kind: "sso_linked" });
  return session;
}

async function issueSession(
  ctx: Context,
  userId: string,
  method: AuthMethod,
  /** The provider a second step finishes the sign-in of; none for a password. */
  signOn?: SignOn | null,
): Promise<void> {
  let session: Awaited<ReturnType<typeof createSession>>;
  try {
    session = await openSession(ctx, userId, signOn);
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.code === "account_disabled" ||
        error.code === "instance_maintenance")
    ) {
      await signInFailed(ctx, method, userId, error.code);
    }
    if (
      error instanceof AppError &&
      (error.code === "password_sign_in_disabled" ||
        error.code === "invalid_credentials")
    ) {
      clearCookie(ctx, MFA_COOKIE);
      await signInFailed(ctx, method, userId, "invalid_credentials");
    }
    throw error;
  }
  clearCookie(ctx, MFA_COOKIE);
  ctx.res.setCookie(
    SESSION_COOKIE,
    session.token,
    sessionCookieOptions(session.expiresAt),
  );
  await clearFailures(ctx.db, userId);
  await recordAuthEvent(ctx.db, {
    action: "login_success",
    userId,
    method,
    ip: ctx.req.ip,
  });
}

async function requireChallenge(ctx: Context) {
  const challenge = await findLoginChallenge(
    ctx.db,
    ctx.req.cookies[MFA_COOKIE],
  );
  if (!challenge || challenge.attempts >= MFA_ATTEMPT_LIMIT) {
    if (challenge) {
      await deleteLoginChallenge(ctx.db, challenge.id);
    }
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  const lock = await lockOf(
    ctx.db,
    challenge.userId,
    await readGateSettings(ctx.db),
  );
  if (lock.locked) {
    await deleteLoginChallenge(ctx.db, challenge.id);
    clearCookie(ctx, MFA_COOKIE);
    await signInFailed(ctx, "password", challenge.userId, "account_locked");
    throw new AppError("account_locked");
  }
  return challenge;
}

/** The address an invitation's link was sent to, while it is live. */
async function invitedAddress(
  ctx: Context,
  token: string,
): Promise<string | null> {
  try {
    return (await invitationPreview(ctx.db, token)).email;
  } catch (error) {
    if (error instanceof AppError && error.code === "invalid_invitation") {
      return null;
    }
    throw error;
  }
}

/** The page's language, when it is one mail is written in. */
function mailLocaleOf(
  header: string | string[] | undefined,
): "en" | "fr" | null {
  const first = (Array.isArray(header) ? header[0] : header)
    ?.split(",")[0]
    ?.trim()
    .slice(0, 2)
    .toLowerCase();
  return first === "en" || first === "fr" ? first : null;
}

/**
 * Makes an account whose address is proved, with its password, and lets
 * go of every sign-up still waiting for that address.
 */
async function createAccount(
  ctx: Context,
  input: {
    email: string;
    displayName: string;
    passwordHash: string;
    isAdmin: boolean;
  },
): Promise<string> {
  try {
    return await ctx.db.transaction().execute(async (tx) => {
      const inserted = await tx
        .insertInto("users")
        .values({ email: input.email, displayName: input.displayName })
        .returning("id")
        .executeTakeFirst();
      const id = inserted?.id;
      if (!id) {
        throw new AppError("no_row");
      }
      if (input.isAdmin) {
        await giveOwnInstanceRole(tx, {
          userId: id,
          role: "administrator",
          source: "signup",
        });
      }
      await tx
        .insertInto("passwordHashes")
        .values({ userId: id, hash: input.passwordHash })
        .execute();
      await tx
        .deleteFrom("signupRequests")
        .where("email", "=", input.email)
        .execute();
      return id;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError("account_already_exists");
    }
    throw error;
  }
}

export const authRouter = t.router({
  /**
   * Public: how sign-up works here, the default language, and what the
   * sign-in page and the app tell everyone (maintenance, the banner).
   */
  instance: asking({ exception: "signIn" }).query(async ({ ctx }) => {
    const settings = await readSettings(ctx.db);
    const mailReady = smtpReady((await resolveSmtp(ctx.db, ctx.env)).config);
    const accounts = await hasAccounts(ctx.db);
    return {
      // What a sign-up meets: the first account sets the instance up,
      // whatever the policy says (`signupAllowed`).
      signup: accounts ? settings.signup : ("open" as const),
      // No account yet: the form asks for the operator's token (ADR 0080).
      firstAccount: !accounts,
      defaultLocale: settings.defaultLocale,
      maintenance: settings.maintenance,
      banner: settings.banner,
      // How the instance presents itself (ADR 0072): its name and logo
      // wherever the product's would be, its note on the sign-in pages.
      instanceName: settings.instanceName,
      signInMessage: settings.signInMessage,
      logo: await readLogoVersion(ctx.db),
      // What the forms need to say (ADR 0043); never the lock's limits.
      passwordMinLength: settings.passwordMinLength,
      ssoOnly: settings.ssoOnly,
      selfReset:
        !settings.ssoOnly && settings.passwordReset === "self" && mailReady,
      // Past the first account, a sign-up proves its address by a link
      // mailed to it, or comes from an invitation's link (ADR 0058): with
      // no email, a sign-up of one's own is refused, and the page says so
      // before anything is typed.
      signupNeedsMail: !mailReady && accounts,
      /** Whether mail is set up: a code by email can be chosen (ADR 0085). */
      mailReady,
      publicLinks: settings.publicLinks,
      // Whether an automation may run a script here (ADR 0099).
      automationScripts: settings.automationScripts,
      tokenMaxDays: settings.tokenMaxDays,
      // What delete dialogs tell: how long the trash keeps things.
      trashDays: settings.trashDays,
      // The basemap of map views, and the credit it asks for (ADR 0068).
      mapTileUrl: settings.mapTileUrl,
      mapTileCredit: settings.mapTileCredit,
      // WebAuthn RP ID needs a hostname in PUBLIC_URL (ADR 0029).
      passkeysEligible: passkeysEligible(ctx.env.PUBLIC_URL),
    };
  }),
  /**
   * A password sign-up (ADR 0058). The first account, and one that comes
   * from an invitation to this very address, are made at once. Any other
   * waits for its address to be proved: a link is mailed to it, and the
   * answer is the same whether or not the address already has an account.
   */
  signup: asking({ exception: "signIn" })
    .input(signupInputSchema)
    .mutation(async ({ ctx, input }) => {
      const settings = await readSettings(ctx.db);
      assertSignInAddressAllowed(settings.signInAllowlist, ctx.req.ip);
      assertPasswordSignupAllowed(settings);
      const email = input.email.toLowerCase();
      const decision = await signupDecision(
        ctx.db,
        email,
        ctx.env.ADMIN_EMAILS,
      );
      if (!decision.allowed) {
        ctx.req.log.warn("signup refused by policy");
        throw new AppError(decision.refusal ?? "signup_closed");
      }
      assertPasswordPolicy(input.password, settings);
      const passwordHash = await hashPassword(input.password);
      // The first account administers the instance: it takes the token
      // only its operator can ask for (ADR 0080), once everything else
      // about the sign-up holds, so that a mistyped password costs none.
      if (decision.firstAccount) {
        await useInstallToken(ctx.db, input.installToken);
      }
      if (
        decision.firstAccount ||
        (input.invitation !== undefined &&
          (await invitedAddress(ctx, input.invitation)) === email)
      ) {
        const userId = await createAccount(ctx, {
          email,
          displayName: input.displayName,
          passwordHash,
          isAdmin: decision.isAdmin,
        });
        await issueSession(ctx, userId, "signup");
        return { status: "session" as const };
      }
      if (!smtpReady((await resolveSmtp(ctx.db, ctx.env)).config)) {
        throw new AppError("signup_needs_mail");
      }
      const locale = resolveLocale(
        mailLocaleOf(ctx.req.headers["accept-language"]),
        settings.defaultLocale,
      );
      const existing = await ctx.db
        .selectFrom("users")
        .select("id")
        .where("email", "=", email)
        .executeTakeFirst();
      const link = existing
        ? null
        : await createSignupRequest(ctx.db, {
            email,
            displayName: input.displayName,
            passwordHash,
          });
      // Not awaited: how long the mail takes tells nothing of the address.
      if (existing || link) {
        void sendSignupMail(
          mailDeps(ctx),
          link
            ? { to: email, locale, kind: "link", ...link }
            : { to: email, locale, kind: "exists" },
        ).catch((error: unknown) => {
          ctx.req.log.error({ err: error }, "sign-up mail failed");
        });
      }
      return { status: "verify" as const };
    }),
  /**
   * Public: whether a sign-up's link still works, and for which address.
   * The policy holds when the account is made: a link whose sign-up the
   * instance would now refuse (sign-up closed since, the address's domain
   * no longer taken, password sign-in off) says why before a password is
   * asked for nothing. Only the mailbox that got the link reads it.
   */
  signupLink: asking({ exception: "signIn" })
    .input(z.object({ token: z.string().max(100) }))
    .query(async ({ ctx, input }) => {
      const request = await findSignupRequest(ctx.db, input.token);
      if (!request) return { valid: false as const };
      return {
        valid: true as const,
        email: request.email,
        refusal: await signupRefusal(ctx, request.email),
      };
    }),
  /**
   * Public: opens a sign-up's link. The password chosen at sign-up proves
   * the person who opens it made the sign-up; the account is made, every
   * other request for the address goes, and the person is signed in.
   */
  confirmSignup: asking({ exception: "signIn" })
    .input(confirmSignupSchema)
    .mutation(async ({ ctx, input }) => {
      const settings = await readSettings(ctx.db);
      assertSignInAddressAllowed(settings.signInAllowlist, ctx.req.ip);
      assertPasswordSignupAllowed(settings);
      const request = await findSignupRequest(ctx.db, input.token);
      if (!request) throw new AppError("invalid_signup_link");
      if (!(await verifyPassword(request.passwordHash, input.password))) {
        throw new AppError("invalid_credentials");
      }
      // The policy may have changed since: it holds when the account is made.
      const decision = await signupDecision(
        ctx.db,
        request.email,
        ctx.env.ADMIN_EMAILS,
      );
      if (!decision.allowed) {
        throw new AppError(decision.refusal ?? "signup_closed");
      }
      const userId = await createAccount(ctx, {
        email: request.email,
        displayName: request.displayName,
        passwordHash: request.passwordHash,
        isAdmin: decision.isAdmin,
      });
      await issueSession(ctx, userId, "signup");
      return { status: "session" as const };
    }),
  login: asking({ exception: "signIn" })
    .input(loginInputSchema)
    .mutation(async ({ ctx, input }) => {
      const settings = await readGateSettings(ctx.db);
      assertSignInAddressAllowed(settings.signInAllowlist, ctx.req.ip);
      const user = await ctx.db
        .selectFrom("users as u")
        .innerJoin("passwordHashes as p", "p.userId", "u.id")
        .select([
          "u.id",
          "p.hash",
          "u.disabledAt",
          isAdminOf("u.id").as("isAdmin"),
          "u.lockedAt",
        ])
        .where("u.email", "=", input.email.toLowerCase())
        .executeTakeFirst();
      const passwordOk = await verifyPassword(
        user?.hash ?? DUMMY_PASSWORD_HASH,
        input.password,
      );
      // Under single sign-on only, a password opens nothing for a person: the
      // same answer whether it is right, wrong, or the account does not exist,
      // and nothing to count toward a lock.
      if (settings.ssoOnly && !user?.isAdmin) {
        await signInFailed(
          ctx,
          "password",
          user?.id ?? null,
          "invalid_credentials",
        );
        throw new AppError("password_sign_in_disabled");
      }
      if (user) await refuseLocked(ctx, user, "password");
      // An address with no account locks as an account does, so that the
      // lock tells nothing of whether it has one. The trail keeps what
      // happened: a sign-in that failed on an address nobody has.
      if (
        !user &&
        (await unknownAddressLocked(
          ctx.db,
          ctx.env.AUTH_ENCRYPTION_KEY,
          input.email,
          settings,
        ))
      ) {
        await signInFailed(ctx, "password", null, "invalid_credentials");
        throw new AppError("account_locked");
      }
      if (!user || !passwordOk) {
        await signInFailed(
          ctx,
          "password",
          user?.id ?? null,
          "invalid_credentials",
        );
        if (user) await failedAttempt(ctx, user.id);
        else {
          await countUnknownAddressFailure(
            ctx.db,
            ctx.env.AUTH_ENCRYPTION_KEY,
            input.email,
            settings,
          );
        }
        // An administrator's mistyped password answers as anyone's does here:
        // another answer would tell which addresses administer the instance.
        throw new AppError(
          settings.ssoOnly
            ? "password_sign_in_disabled"
            : "invalid_credentials",
        );
      }
      if (user.disabledAt) {
        await signInFailed(ctx, "password", user.id, "account_disabled");
        throw new AppError("account_disabled");
      }
      await revokeSession(ctx.db, ctx.req.cookies[SESSION_COOKIE]);
      const methods = await factorMethods(ctx.db, user.id);
      if (methods.length > 0) {
        const challenge = await createLoginChallenge(ctx.db, user.id);
        clearCookie(ctx, SESSION_COOKIE);
        ctx.res.setCookie(
          MFA_COOKIE,
          challenge.token,
          sessionCookieOptions(challenge.expiresAt),
        );
        return { status: "mfa" as const, methods };
      }
      await issueSession(ctx, user.id, "password");
      return { status: "session" as const, methods };
    }),
  logout: asking({ exception: "signIn" }).mutation(async ({ ctx }) => {
    const token = ctx.req.cookies[SESSION_COOKIE];
    const ended = await revokeSession(ctx.db, token);
    if (ended) {
      await recordAuthEvent(ctx.db, {
        action: "logout",
        userId: ended.userId,
        ip: ctx.req.ip,
      });
      if (isSessionToken(token)) {
        ctx.hub.closeSession(hashSessionToken(token));
      }
      // The provider's own session stays open: the next sign-on from this
      // browser asks it to authenticate the person again.
      if (ended.signOn) {
        ctx.res.setCookie(SSO_AGAIN_COOKIE, "1", ssoAgainOptions());
      }
    }
    clearCookie(ctx, SESSION_COOKIE);
    clearCookie(ctx, MFA_COOKIE);
    return { ok: true as const };
  }),
  totp: t.router({
    begin: asking({ exception: "ownAccount" }).mutation(async ({ ctx }) => {
      const user = await requireUser(ctx);
      refuseApiToken(ctx);
      const secret = generateTotpSecret();
      return { secret, otpauthUrl: totpUri(secret, user.displayName) };
    }),
    confirm: asking({ exception: "ownAccount" })
      .input(totpConfirmSchema)
      .mutation(async ({ ctx, input }) => {
        const user = await requireUser(ctx);
        await proveFactorChange(ctx, user.id, "totp", input);
        const step = acceptedTotpStep(input.secret, input.code);
        if (step === null) {
          ctx.req.log.warn("authentication failed");
          throw new TRPCError({ code: "UNAUTHORIZED" });
        }
        await saveTotpSecret(
          ctx.db,
          user.id,
          input.secret,
          ctx.env.AUTH_ENCRYPTION_KEY,
          step,
        );
        await factorAdded(ctx, user.id, "totp");
        const backupCodes = Array.from({ length: 8 }, () =>
          generateBackupCode(),
        );
        await replaceBackupCodes(
          ctx.db,
          user.id,
          backupCodes.map((code) =>
            hashBackupCode(code, ctx.env.AUTH_ENCRYPTION_KEY),
          ),
        );
        return { backupCodes };
      }),
    verify: asking({ exception: "secondFactor" })
      .input(totpCodeSchema)
      .mutation(async ({ ctx, input }) => {
        const challenge = await requireChallenge(ctx);
        const row = await readTotpRow(ctx.db, challenge.userId);
        const secret =
          row?.confirmedAt === null || row?.confirmedAt === undefined
            ? null
            : decryptSecret(
                row.ciphertext,
                row.nonce,
                ctx.env.AUTH_ENCRYPTION_KEY,
                "totp",
              );
        const step =
          secret === null
            ? null
            : acceptedTotpStep(
                secret,
                input.code,
                Date.now(),
                row?.lastStep ?? null,
              );
        // The step is recorded only if newer, in one statement, so a code
        // replayed in parallel cannot open two sessions.
        const recorded =
          step === null || !row
            ? undefined
            : await ctx.db
                .updateTable("totpSecrets")
                .set({ lastStep: step })
                .where("userId", "=", challenge.userId)
                .where((eb) =>
                  eb.or([
                    eb("lastStep", "is", null),
                    eb("lastStep", "<", step),
                  ]),
                )
                .returning("userId")
                .executeTakeFirst();
        if (!recorded) {
          await failLoginChallenge(ctx.db, challenge.id);
          await signInFailed(ctx, "totp", challenge.userId, "mfa_failed");
          await failedAttempt(ctx, challenge.userId);
          throw new TRPCError({ code: "UNAUTHORIZED" });
        }
        await deleteLoginChallenge(ctx.db, challenge.id);
        await issueSession(ctx, challenge.userId, "totp", challenge.signOn);
        return { status: "session" as const };
      }),
  }),
  backup: t.router({
    verify: asking({ exception: "secondFactor" })
      .input(backupCodeSchema)
      .mutation(async ({ ctx, input }) => {
        const challenge = await requireChallenge(ctx);
        const ok = await consumeBackupCode(
          ctx.db,
          challenge.userId,
          input.code,
          ctx.env.AUTH_ENCRYPTION_KEY,
        );
        if (!ok) {
          await failLoginChallenge(ctx.db, challenge.id);
          await signInFailed(ctx, "backup", challenge.userId, "mfa_failed");
          await failedAttempt(ctx, challenge.userId);
          throw new TRPCError({ code: "UNAUTHORIZED" });
        }
        await deleteLoginChallenge(ctx.db, challenge.id);
        await issueSession(ctx, challenge.userId, "backup", challenge.signOn);
        return { status: "session" as const };
      }),
  }),
  /**
   * A code by email as a second factor (ADR 0085): chosen from the
   * account's settings, then sent and taken at sign-in. Never an
   * administrator's: `factorMethods` leaves it out for one.
   */
  email: t.router({
    // The proof a change of factor asks is given here, where the code
    // leaves: only an enrolment begun with it has a code to confirm.
    begin: asking({ exception: "ownAccount" })
      .input(factorProofSchema.optional())
      .mutation(async ({ ctx, input }) => {
        const user = await requireUser(ctx);
        refuseApiToken(ctx);
        if (user.isAdmin) throw new AppError("email_factor_administrator");
        await proveFactorChange(ctx, user.id, "email", input ?? {});
        return sendFactorCode(ctx, user.id, "enroll");
      }),
    confirm: asking({ exception: "ownAccount" })
      .input(emailOtpCodeSchema)
      .mutation(async ({ ctx, input }) => {
        const user = await requireUser(ctx);
        refuseApiToken(ctx);
        if (user.isAdmin) throw new AppError("email_factor_administrator");
        if (
          !(await consumeEmailOtp(
            ctx.db,
            user.id,
            "enroll",
            input.code,
            ctx.env.AUTH_ENCRYPTION_KEY,
          ))
        ) {
          throw new AppError("email_otp_invalid");
        }
        await confirmEmailFactor(ctx.db, user.id);
        await factorAdded(ctx, user.id, "email");
        // The codes an account already saved stay good: new ones only
        // for an account that has none, as with a first passkey.
        if (await hasBackupCodes(ctx.db, user.id)) {
          return { backupCodes: [] as string[] };
        }
        const backupCodes = Array.from({ length: 8 }, () =>
          generateBackupCode(),
        );
        await replaceBackupCodes(
          ctx.db,
          user.id,
          backupCodes.map((code) =>
            hashBackupCode(code, ctx.env.AUTH_ENCRYPTION_KEY),
          ),
        );
        return { backupCodes };
      }),
    disable: asking({ exception: "ownAccount" })
      .input(factorProofSchema)
      .mutation(async ({ ctx, input }) => {
        const user = await requireUser(ctx);
        refuseApiToken(ctx);
        if (!(await hasEmailFactor(ctx.db, user.id))) {
          return { ok: true as const };
        }
        await proveFactorChange(ctx, user.id, "email", input);
        await clearEmailFactor(ctx.db, user.id);
        // As a passkey removed by its account is.
        await recordAuthEvent(ctx.db, {
          action: "factors_cleared",
          userId: user.id,
          actorId: user.id,
          method: "email",
          detail: "self_service",
          ip: ctx.req.ip,
        });
        return { ok: true as const };
      }),
    send: asking({ exception: "secondFactor" }).mutation(async ({ ctx }) => {
      const challenge = await requireChallenge(ctx);
      const methods = await factorMethods(ctx.db, challenge.userId);
      if (!methods.includes("email")) {
        throw new TRPCError({ code: "UNAUTHORIZED" });
      }
      return sendFactorCode(ctx, challenge.userId, "login");
    }),
    verify: asking({ exception: "secondFactor" })
      .input(emailOtpCodeSchema)
      .mutation(async ({ ctx, input }) => {
        const challenge = await requireChallenge(ctx);
        const methods = await factorMethods(ctx.db, challenge.userId);
        const ok =
          methods.includes("email") &&
          (await consumeEmailOtp(
            ctx.db,
            challenge.userId,
            "login",
            input.code,
            ctx.env.AUTH_ENCRYPTION_KEY,
          ));
        if (!ok) {
          await failLoginChallenge(ctx.db, challenge.id);
          await signInFailed(ctx, "email", challenge.userId, "mfa_failed");
          await failedAttempt(ctx, challenge.userId);
          throw new TRPCError({ code: "UNAUTHORIZED" });
        }
        await deleteLoginChallenge(ctx.db, challenge.id);
        await issueSession(ctx, challenge.userId, "email", challenge.signOn);
        return { status: "session" as const };
      }),
  }),
  webauthn: t.router({
    registerBegin: asking({ exception: "ownAccount" })
      .input(factorProofSchema.optional())
      .mutation(async ({ ctx, input }) => {
        const user = await requireUser(ctx);
        try {
          await proveFactorChange(ctx, user.id, "passkey", input ?? {});
          return await beginRegistration(ctx.db, ctx.env, user);
        } catch (error) {
          mapProcedureError(error, ctx.req.log);
        }
      }),
    registerFinish: asking({ exception: "ownAccount" })
      .input(registrationResponseSchema)
      .mutation(async ({ ctx, input }) => {
        const user = await requireUser(ctx);
        try {
          // The proof was given to begin: only a ceremony begun with it
          // left a challenge to finish, and that challenge is taken once.
          refuseApiToken(ctx);
          await finishRegistration(ctx.db, ctx.env, user.id, input);
          await factorAdded(ctx, user.id, "webauthn");
          if (await hasBackupCodes(ctx.db, user.id)) {
            return { backupCodes: [] as string[] };
          }
          const backupCodes = Array.from({ length: 8 }, () =>
            generateBackupCode(),
          );
          await replaceBackupCodes(
            ctx.db,
            user.id,
            backupCodes.map((code) =>
              hashBackupCode(code, ctx.env.AUTH_ENCRYPTION_KEY),
            ),
          );
          return { backupCodes };
        } catch (error) {
          mapProcedureError(error, ctx.req.log);
        }
      }),
    list: asking({ exception: "ownAccount" }).query(async ({ ctx }) => {
      const user = await requireUser(ctx);
      refuseApiToken(ctx);
      return listPasskeys(ctx.db, user.id);
    }),
    remove: asking({ exception: "ownAccount" })
      .input(factorProofSchema.extend({ id: z.uuid() }))
      .mutation(async ({ ctx, input }) => {
        const user = await requireUser(ctx);
        const { id, ...proof } = input;
        await proveFactorChange(ctx, user.id, "passkey", proof);
        await removePasskey(ctx.db, user.id, id, ctx.req.ip);
        return { ok: true as const };
      }),
    authenticateBegin: asking({ exception: "secondFactor" }).mutation(
      async ({ ctx }) => {
        const challenge = await requireChallenge(ctx);
        try {
          return await beginAuthentication(ctx.db, ctx.env, challenge.userId);
        } catch (error) {
          mapProcedureError(error, ctx.req.log);
        }
      },
    ),
    authenticateFinish: asking({ exception: "secondFactor" })
      .input(authenticationResponseSchema)
      .mutation(async ({ ctx, input }) => {
        const challenge = await requireChallenge(ctx);
        try {
          await finishAuthentication(ctx.db, ctx.env, challenge.userId, input);
        } catch (error) {
          await failLoginChallenge(ctx.db, challenge.id);
          await signInFailed(ctx, "webauthn", challenge.userId, "mfa_failed");
          await failedAttempt(ctx, challenge.userId);
          mapProcedureError(error, ctx.req.log);
        }
        await deleteLoginChallenge(ctx.db, challenge.id);
        try {
          await issueSession(
            ctx,
            challenge.userId,
            "webauthn",
            challenge.signOn,
          );
          return { status: "session" as const };
        } catch (error) {
          mapProcedureError(error, ctx.req.log);
        }
      }),
  }),
  /**
   * The second step under way, for a sign-in that started elsewhere (single
   * sign-on): the factors it may use, or null.
   */
  challenge: asking({ exception: "signIn" }).query(async ({ ctx }) => {
    const challenge = await findLoginChallenge(
      ctx.db,
      ctx.req.cookies[MFA_COOKIE],
    );
    if (!challenge || challenge.attempts >= MFA_ATTEMPT_LIMIT) return null;
    return { methods: await factorMethods(ctx.db, challenge.userId) };
  }),
  /** The person changes their own password; their other sessions end. */
  changePassword: asking({ exception: "ownAccount" })
    .input(
      z.object({
        current: z.string().min(1).max(128),
        password: z.string().min(12).max(128),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const user = await requireUser(ctx);
      try {
        // A token acts for its owner, never as them: no password change.
        if (ctx.tokenScope) throw new AppError("access_denied");
        const stored = await ctx.db
          .selectFrom("passwordHashes")
          .select("hash")
          .where("userId", "=", user.id)
          .executeTakeFirst();
        if (!stored) throw new AppError("sso_account");
        if (!(await verifyPassword(stored.hash, input.current))) {
          await failedAttempt(ctx, user.id);
          throw new AppError("invalid_credentials");
        }
        assertPasswordPolicy(input.password, await readSettings(ctx.db));
        const token = ctx.req.cookies[SESSION_COOKIE];
        const keepSessionHash = isSessionToken(token)
          ? hashSessionToken(token)
          : undefined;
        await changePassword(ctx.db, {
          userId: user.id,
          password: input.password,
          keepSessionHash,
        });
        // Other devices lost their sessions: cut their sockets. This tab
        // keeps its cookie, so its socket reconnects and is authorized again.
        ctx.hub.closeUser(user.id);
        await recordAuthEvent(ctx.db, {
          action: "password_changed",
          userId: user.id,
          method: "password",
          ip: ctx.req.ip,
        });
        void sendSecurityNotice(mailDeps(ctx), user.id, {
          kind: "password_changed",
        });
        return { ok: true as const };
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  /**
   * The name the signed-in person goes by. Their address stays with an
   * administrator; an identity provider that provisions the account keeps
   * both.
   */
  rename: asking({ exception: "ownAccount" })
    .input(z.object({ displayName: labelSchema }).strict())
    .mutation(async ({ ctx, input }) => {
      const user = await requireUser(ctx);
      try {
        refuseApiToken(ctx);
        const changed = await renameOwnAccount(ctx.db, {
          userId: user.id,
          displayName: input.displayName,
          ip: ctx.req.ip,
        });
        if (changed) ctx.req.log.info({ actor: user.id }, "account renamed");
        return { ok: true as const };
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  /**
   * Public: mails a reset link when the instance lets people ask for one.
   * The answer is the same whether the address has an account or not.
   */
  requestPasswordReset: asking({ exception: "signIn" })
    .input(z.object({ email: z.email().max(254) }))
    .mutation(async ({ ctx, input }) => {
      const settings = await readSettings(ctx.db);
      if (
        settings.ssoOnly ||
        settings.passwordReset !== "self" ||
        !smtpReady((await resolveSmtp(ctx.db, ctx.env)).config)
      ) {
        throw new AppError("password_reset_disabled");
      }
      const found = await ctx.db
        .selectFrom("users as u")
        .select("u.id")
        .where("u.email", "=", input.email.toLowerCase())
        .where("u.disabledAt", "is", null)
        .executeTakeFirst();
      // A password to reset, or a first one to set: an account that signs
      // in through its provider has neither.
      const account =
        found && (await passwordState(ctx.db, found.id)) !== "provider"
          ? found
          : undefined;
      if (account) {
        const link = await createResetLink(ctx.db, {
          userId: account.id,
          createdBy: null,
          ttlMs: SELF_RESET_TTL_MS,
        });
        await recordAuthEvent(ctx.db, {
          action: "password_reset_requested",
          userId: account.id,
          method: "password",
          detail: "self_service",
          ip: ctx.req.ip,
        });
        // Not awaited: how long the mail takes tells nothing of the account.
        void sendResetLink(mailDeps(ctx), account.id, {
          ...link,
          byAdmin: false,
        }).catch((error: unknown) => {
          ctx.req.log.error({ err: error }, "reset mail failed");
        });
      }
      return { ok: true as const };
    }),
  /** Public: whether a reset link still works, and the length to choose. */
  resetLink: asking({ exception: "signIn" })
    .input(z.object({ token: z.string().max(100) }))
    .query(async ({ ctx, input }) => {
      const [link, settings] = await Promise.all([
        findResetLink(ctx.db, input.token),
        readSettings(ctx.db),
      ]);
      return {
        valid: link !== null,
        passwordMinLength: settings.passwordMinLength,
      };
    }),
  /** Public: sets the new password a link allows, once. */
  resetPassword: asking({ exception: "signIn" })
    .input(
      z.object({
        token: z.string().max(100),
        password: z.string().min(12).max(128),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const done = await resetPassword(
          ctx.db,
          input.token,
          input.password,
          await readSettings(ctx.db),
        );
        ctx.hub.closeUser(done.userId);
        await recordAuthEvent(ctx.db, {
          action: "password_reset",
          userId: done.userId,
          method: "password",
          detail: done.byAdmin ? "admin_reset" : "self_service",
          ip: ctx.req.ip,
        });
        void sendSecurityNotice(mailDeps(ctx), done.userId, {
          kind: "password_changed",
        });
        clearCookie(ctx, SESSION_COOKIE);
        clearCookie(ctx, MFA_COOKIE);
        return { ok: true as const };
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  erase: asking({ exception: "ownAccount" })
    .input(eraseAccountInputSchema)
    .mutation(async ({ ctx, input }) => {
      const user = await requireUser(ctx);
      try {
        // A token acts for its holder on rows, never on the account.
        refuseApiToken(ctx);
        // Guesses made here count as guesses at sign-in do, and a locked
        // account takes no more of them.
        const policy = await readGateSettings(ctx.db);
        if ((await lockOf(ctx.db, user.id, policy)).locked) {
          throw new AppError("account_locked");
        }
        const proved = await proveOwnErasure(
          ctx.db,
          ctx.env.AUTH_ENCRYPTION_KEY,
          {
            userId: user.id,
            startedAt: await sessionStartedAt(
              ctx.db,
              ctx.req.cookies[SESSION_COOKIE],
            ),
            proof: input,
          },
        );
        if (proved === "stale") throw new AppError("fresh_sign_in_required");
        if (proved === "wrong") await failedAttempt(ctx, user.id);
        if (proved !== "ok") throw new AppError("invalid_credentials");
        await eraseAccount(ctx.db, user.id);
        ctx.hub.closeUser(user.id);
        clearCookie(ctx, SESSION_COOKIE);
        clearCookie(ctx, MFA_COOKIE);
        return { ok: true as const };
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  tokens: asking({ exception: "ownAccount" }).query(async ({ ctx }) => {
    const user = await requireUser(ctx);
    return { tokens: await listApiTokens(ctx.db, user.id) };
  }),
  createToken: asking({ exception: "ownAccount" })
    .input(createApiTokenInputSchema)
    .mutation(async ({ ctx, input }) => {
      const user = await requireUser(ctx);
      try {
        refuseApiToken(ctx);
        const policy = await readGateSettings(ctx.db);
        if (policy.apiTokens === "admins" && !user.isAdmin) {
          throw new AppError("api_tokens_restricted");
        }
        return await createApiToken(ctx.db, user.id, input.name, {
          baseIds: input.baseIds,
          readOnly: input.readOnly,
          allowDelete: input.allowDelete,
          days: tokenDays(input.days, policy),
        });
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  revokeToken: asking({ exception: "ownAccount" })
    .input(revokeApiTokenInputSchema)
    .mutation(async ({ ctx, input }) => {
      const user = await requireUser(ctx);
      try {
        refuseApiToken(ctx);
        await revokeApiToken(ctx.db, user.id, input.tokenId);
        return { ok: true as const };
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  /** A live client's name and redirect URIs for the consent page. */
  oauthClient: asking({ exception: "ownAccount" })
    .input(z.object({ clientId: z.string().trim().min(1).max(200) }).strict())
    .query(async ({ ctx, input }) => {
      await requireUser(ctx);
      return previewOauthClient(ctx.db, input.clientId);
    }),
  /**
   * Consent for an OAuth client (ADR 0094): issues a one-time code the
   * application exchanges at /oauth/token. Session only; never a bearer.
   */
  oauthConsent: asking({
    exception: "ownAccount",
    also: ["rows.read", "api.access"],
  })
    .input(
      z
        .object({
          clientId: z.string().trim().min(1).max(200),
          redirectUri: z.string().trim().min(1).max(2_000),
          codeChallenge: z.string().trim().min(43).max(128),
          baseIds: z.array(z.uuid()).min(1).max(100),
          readOnly: z.boolean().optional(),
          allowDelete: z.boolean().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const user = await requireUser(ctx);
      try {
        refuseApiToken(ctx);
        if (!isCodeChallenge(input.codeChallenge)) {
          throw new AppError("invalid_input");
        }
        const policy = await readGateSettings(ctx.db);
        if (policy.apiTokens === "admins" && !user.isAdmin) {
          throw new AppError("api_tokens_restricted");
        }
        return await issueAuthorizationCode(ctx.db, user.id, input);
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  invitation: asking({ exception: "invitation" })
    .input(z.object({ token: z.string().max(100) }))
    .query(async ({ ctx, input }) => {
      try {
        return await invitationPreview(ctx.db, input.token);
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  /** The invitations waiting for the signed-in account's address. */
  pendingInvitations: asking({ exception: "ownAccount" }).query(
    async ({ ctx }) => {
      const user = await requireUser(ctx);
      try {
        const rows = await listInvitationsFor(ctx.db, user.email);
        return {
          invitations: rows.map((row) => ({
            id: row.id,
            role: row.role,
            baseName: row.baseName,
            invitedBy: row.invitedBy,
            expiresAt: row.expiresAt.toISOString(),
          })),
        };
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    },
  ),
  /** Accepts or declines one of them: no link is needed for one's own. */
  answerInvitation: asking({ exception: "ownAccount" })
    .input(z.object({ invitationId: z.uuid(), accept: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const user = await requireUser(ctx);
      try {
        const joined = await answerInvitation(
          ctx.db,
          user,
          input.invitationId,
          input.accept,
        );
        return { baseId: joined?.baseId ?? null };
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
  acceptInvitation: asking({ exception: "ownAccount" })
    .input(z.object({ token: z.string().max(100) }))
    .mutation(async ({ ctx, input }) => {
      const user = await requireUser(ctx);
      try {
        return await acceptInvitation(ctx.db, user, input.token);
      } catch (error) {
        mapProcedureError(error, ctx.req.log);
      }
    }),
});

export const sessionRouter = t.router({
  providers: asking({ exception: "signIn" }).query(async ({ ctx }) => {
    const [oidc, saml] = await Promise.all([
      resolveOidc(ctx.db, ctx.env),
      resolveSaml(ctx.db, ctx.env),
    ]);
    return {
      oidc: oidc.config !== null,
      saml: saml.config !== null,
    };
  }),
  current: asking({ exception: "signIn" }).query(async ({ ctx }) => {
    const token = ctx.req.cookies[SESSION_COOKIE];
    const user = await findSessionUser(ctx.db, token);
    if (!user) {
      return null;
    }
    await extendSessionCookie(ctx, token);
    const methods = await factorMethods(ctx.db, user.id);
    const bindings = await loadBindings(ctx.db, user.id);
    const policy = await readGateSettings(ctx.db);
    const provisioning = await ctx.db
      .selectFrom("users")
      .select(["scimUserName", "deprovisionedAt"])
      .where("id", "=", user.id)
      .executeTakeFirstOrThrow();
    return {
      ...user,
      /** An identity provider keeps the account's name: not renamed here. */
      nameManaged: profileManaged(provisioning),
      mfaEnrolled: methods.length > 0,
      /** Which second factors this account has confirmed. */
      mfaMethods: methods,
      // What the policy asks of this account (ADR 0043): a factor before
      // working at all, and one before creating a base.
      mfaRequired: (await mfaGate(ctx.db, user, bindings)) === "enroll",
      mfaForBases: (await mfaGate(ctx.db, user, [], true)) === "enroll",
      hasPassword: await hasPassword(ctx.db, user.id),
      // What the policy lets this account create (ADR 0044).
      canCreateBases:
        withActingRights(user).isAdmin || policy.baseCreation === "everyone",
      canCreateTokens:
        withActingRights(user).isAdmin || policy.apiTokens === "everyone",
    };
  }),
});
