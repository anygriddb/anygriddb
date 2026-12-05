/**
 * What a new password must be (ADR 0043): as long as the policy says, and
 * none a guess would try first. That is one of the passwords people choose
 * most, or what anyone knows of the account and the instance: its address,
 * the name before the @, the instance's name. Compared whatever their case,
 * when a password is set: one set before keeps working.
 */
import { AppError, type InstanceSettings } from "@anygriddb/core";
import { COMMONLY_CHOSEN } from "./common-passwords.js";

let commonlyChosen: ReadonlySet<string> | undefined;

/** Whether `lowered` is among the passwords people choose most. */
function isCommon(lowered: string): boolean {
  commonlyChosen ??= new Set(COMMONLY_CHOSEN.trim().split("\n"));
  return commonlyChosen.has(lowered);
}

/** The schemas already hold 12 to 128 characters. */
export function assertPasswordPolicy(
  password: string,
  policy: Pick<InstanceSettings, "passwordMinLength" | "instanceName">,
  email: string,
): void {
  if (password.length < policy.passwordMinLength) {
    throw new AppError("password_too_short", String(policy.passwordMinLength));
  }
  const lowered = password.toLowerCase();
  const address = email.toLowerCase();
  const known = [
    address,
    address.slice(0, address.lastIndexOf("@")),
    policy.instanceName?.toLowerCase(),
  ];
  if (known.includes(lowered) || isCommon(lowered)) {
    throw new AppError("password_too_common");
  }
}
