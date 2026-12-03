/**
 * What a signature asks of its signer (ADRs 0130, 0171): their password,
 * or for a step signed `step_up` their password or a code of their
 * authenticator (or a backup code). An account with no password, one its
 * identity provider signs in or one that signs in with a passkey, has
 * nothing to type: its own sign-in stands instead, when it is recent.
 */
import { ceilingOf } from "@anygriddb/core";
import type { Database } from "@anygriddb/db";
import { factorMethods } from "./access.js";
import { verifyPassword } from "./argon2.js";
import { consumeBackupCode } from "./backup-store.js";
import type { KeyRing } from "./key-ring.js";
import type { ProofFound } from "./proofs.js";
import { consumeTotpCode } from "./totp.js";

/** How old a sign-in may be to sign for an account with no password. */
export const FRESH_SIGNATURE_SIGN_IN_MS = ceilingOf(
  "protocol.signature_sign_in_ms",
);

export async function proveSignature(
  db: Database,
  key: KeyRing,
  input: {
    userId: string;
    signature: "password" | "step_up";
    /** When the session that signs began: its sign-in. */
    startedAt: Date | null;
    proof: { password?: string | undefined; factorCode?: string | undefined };
    now?: Date;
  },
): Promise<ProofFound> {
  const { userId, proof } = input;
  const stored = await db
    .selectFrom("passwordHashes")
    .select("hash")
    .where("userId", "=", userId)
    .executeTakeFirst();
  const offeredPassword = proof.password !== undefined;
  // Only a step signed `step_up` looks at a code.
  const byCode = input.signature === "step_up";
  const offeredCode = byCode && proof.factorCode !== undefined;
  if (stored && offeredPassword) {
    return (await verifyPassword(stored.hash, proof.password ?? ""))
      ? "ok"
      : "wrong";
  }
  const code = byCode && (await factorMethods(db, userId)).includes("totp");
  if (code && offeredCode) {
    const given = proof.factorCode ?? "";
    const accepted =
      (await consumeTotpCode(db, userId, given, key)) ||
      (await consumeBackupCode(db, userId, given, key));
    return accepted ? "ok" : "wrong";
  }
  if (stored || code) {
    return offeredPassword || offeredCode ? "wrong" : "missing";
  }
  // Nothing to type: the sign-in itself, which the provider or the
  // passkey asked, when it is recent. What was typed is not looked at.
  const age =
    input.startedAt === null
      ? Number.POSITIVE_INFINITY
      : (input.now ?? new Date()).getTime() - input.startedAt.getTime();
  return age > FRESH_SIGNATURE_SIGN_IN_MS ? "stale" : "ok";
}
