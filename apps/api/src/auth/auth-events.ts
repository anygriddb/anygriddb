/**
 * The sign-in trail (ADRs 0042, 0043): who signed in, failed, or signed
 * out, what an administrator did to an account, and who changed which
 * setting. It never holds an email, a password, or a token: an account id
 * when one is known, a short method, a stable detail code, and the client
 * address, kept six months to a year as the instance says.
 */
import { isIP } from "node:net";
import type { InstanceSettings } from "@anygriddb/core";
import type { AuthAction, Database } from "@anygriddb/db";
import { sql } from "kysely";
import { loggedError } from "../logged-error.js";

export type AuthMethod =
  | "password"
  | "totp"
  | "backup"
  | "webauthn"
  | "email"
  | "oidc"
  | "saml"
  | "signup"
  | "admin"
  /** With a token of the administration API (ADR 0086). */
  | "admin_token"
  | "scim"
  /** What the operator ran on the instance's own command line. */
  | "command"
  /** What the instance's environment sets, read when it starts. */
  | "environment";

/** What a signed-in person gave a proof again for (`proof_failed`). */
export type ProofPurpose =
  | "signature"
  | "administration"
  | "second_factor"
  | "own_password"
  | "own_account";

export type AuthDetail =
  | ProofPurpose
  | "invalid_credentials"
  | "account_disabled"
  | "instance_maintenance"
  | "mfa_failed"
  | "admin_disable"
  | "admin_erase"
  /** What an administrator corrected on an account (`account_updated`). */
  | "display_name"
  | "email"
  /** A role of Administration given or taken away (`account_updated`). */
  | "admin_granted"
  | "admin_revoked"
  /** A disabled account enabled again from the command line (ADR 0082). */
  | "enabled"
  /** What a leaving person owned and made, handed to another (ROADMAP #21). */
  | "handed_over"
  | "support_granted"
  | "support_revoked"
  | "auditor_granted"
  | "auditor_revoked"
  | "account_manager_granted"
  | "account_manager_revoked"
  | "source_manager_granted"
  | "source_manager_revoked"
  /**
   * A role of Administration given until a day, with no end again, or
   * removed by its end (ADR 0147).
   */
  | `${"support" | "auditor" | "account_manager" | "source_manager"}_${"until" | "no_end" | "ended"}`
  | "admin_revoke_session"
  | "admin_revoke_user"
  | "admin_revoke_all"
  /** Every API token of the instance, revoked in an emergency. */
  | "every_token"
  | "maintenance"
  | "account_locked"
  | "admin_unlock"
  | "self_service"
  /** One API token created or revoked by its owner. */
  | "self_service_token"
  /** Sessions or tokens ended because the identity provider changed the account. */
  | "scim"
  /** Sessions the identity provider said had ended there. */
  | "provider_logout"
  /** Password sessions and tokens ended as sign-in moved to the provider. */
  | "sso_only"
  | "admin_reset"
  | "reset_link"
  /** Disabled after the instance's delay without activity (ADR 0044). */
  | "inactive"
  /** A setting that changed (`settings_changed`): its key. */
  | keyof InstanceSettings
  /** The instance's logo, set or removed (ADR 0072). */
  | "logo"
  /** An integration saved or cleared from Administration (ADR 0050). */
  | "smtp"
  | "oidc"
  | "saml"
  | "siem"
  /** A notification channel saved, changed, or removed (ADR 0092). */
  | "notify"
  /** The instance's default channels of a person's notices (ADR 0123). */
  | "notification_defaults"
  /** Operator mail recipients (ADR 0052): all active, or a chosen list. */
  | "all_active"
  | "selected"
  /** An account created as an instance administrator (`account_created`). */
  | "as_admin";

/** Only an address is kept: anything else a proxy sent is dropped. */
function clientAddress(raw: string | null | undefined): string | null {
  return raw && isIP(raw) !== 0 ? raw : null;
}

type AuthEvent = {
  action: AuthAction;
  /** The account concerned, when known. */
  userId?: string | null;
  /** The administrator who acted on it. */
  actorId?: string | null;
  method?: AuthMethod | null;
  /** A stable code, or the reason an administrator typed while acting as someone. */
  detail?: string | null;
  ip?: string | null;
};

/** An account's event the channels will not hear of: said, never thrown. */
function unqueued(error: unknown, message: string): void {
  console.error(message, loggedError(error));
}

export async function recordAuthEvent(
  db: Database,
  event: AuthEvent,
): Promise<void> {
  const ip = clientAddress(event.ip);
  await db
    .insertInto("authEvents")
    .values({
      action: event.action,
      userId: event.userId ?? null,
      actorId: event.actorId ?? null,
      method: event.method ?? null,
      detail: event.detail ?? null,
      ip,
    })
    .execute();
  if (
    (event.action === "account_created" || event.action === "account_erased") &&
    event.userId
  ) {
    const { emitInstanceEvent } = await import("../notify/dispatch.js");
    await emitInstanceEvent(db, unqueued, {
      type:
        event.action === "account_created" ? "user.created" : "user.deleted",
      subject: event.userId,
      fields: {},
    });
  }
  await askCollectors(db, event.action);
}

/**
 * Asks the collectors' run for an event they watch (ADR 0175), so that it
 * leaves within seconds: the run reads it from the trail, and the run every
 * minute takes over when this one is lost. Said, never thrown: the event is
 * already on the trail.
 */
async function askCollectors(db: Database, action: AuthAction): Promise<void> {
  try {
    const { COLLECTED_ACTIONS } = await import("../integrations/siem.js");
    if (!COLLECTED_ACTIONS.includes(action)) return;
    const { addJob, TASKS, SIGN_IN_FEED_QUEUE } =
      await import("../queue/jobs.js");
    await addJob(
      db,
      TASKS.signInFeed,
      {},
      {
        jobKey: TASKS.signInFeed,
        maxAttempts: 1,
        queueName: SIGN_IN_FEED_QUEUE,
      },
    );
  } catch (error) {
    unqueued(error, "sign-in feed not asked");
  }
}

/**
 * Deletes events older than the instance keeps them, and says so on the
 * trail when some went (ADR 0154): the store's owner deletes and writes
 * the purge under who chose the retention, so the application cannot
 * delete from the trail itself, nor take more than the instance keeps.
 * The purge is sent to the collectors as any event of the trail is.
 */
export async function purgeAuthEvents(
  db: Database,
  retentionDays: InstanceSettings["authRetentionDays"],
): Promise<number> {
  const { rows } = await sql<{ gone: number }>`
    select gone from ag_purge_auth_events(${retentionDays}::int, now())
  `.execute(db);
  const gone = rows[0]?.gone ?? 0;
  // The purge wrote its own event on the trail, for the collectors too.
  if (gone > 0) await askCollectors(db, "trail_purged");
  return gone;
}
