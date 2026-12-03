/**
 * What a signature asks of the account on this page, as the server does
 * (ADRs 0130, 0171): its password, a code of its authenticator as well
 * for a step signed `step_up`, the code alone when it has no password,
 * and its own recent sign-in when it has neither to give.
 */
export type SignatureAsks =
  "password" | "password_or_code" | "code" | "sign_in";

export function signatureAsks(
  account: { hasPassword: boolean; mfaMethods: readonly string[] },
  signature: "password" | "step_up",
): SignatureAsks {
  const code = signature === "step_up" && account.mfaMethods.includes("totp");
  if (account.hasPassword) return code ? "password_or_code" : "password";
  return code ? "code" : "sign_in";
}
