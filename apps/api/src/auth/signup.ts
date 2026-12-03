import { labelSchema } from "@anygriddb/core";
import { z } from "zod";

export const signupInputSchema = z.object({
  email: z.email().max(254),
  displayName: labelSchema,
  password: z.string().min(12).max(128),
  /**
   * The invitation the person came from: its link reached this address,
   * which is then proved, and the account is made at once (ADR 0058).
   */
  invitation: z.string().max(100).optional(),
  /**
   * The token the instance's first account is made with, which its
   * operator asks for from the command line (ADR 0080). Read for that
   * account alone.
   */
  installToken: z.string().max(200).optional(),
});

/**
 * Opening a sign-up's link: the password chosen at sign-up, again, or a
 * password and a name the mailbox's holder chooses there, whoever signed
 * up (ADR 0176).
 */
export const confirmSignupSchema = z.union([
  z.strictObject({
    token: z.string().max(100),
    password: z.string().min(1).max(128),
  }),
  z.strictObject({
    token: z.string().max(100),
    newPassword: z.string().min(12).max(128),
    displayName: labelSchema,
  }),
]);

/** Proves the person before a second factor is replaced or a passkey added. */
export const factorProofSchema = z.object({
  password: z.string().min(1).max(128).optional(),
  factorCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});

export const totpConfirmSchema = factorProofSchema.extend({
  secret: z
    .string()
    .regex(/^[A-Z2-7]+$/)
    .min(16)
    .max(128),
  code: z.string().regex(/^\d{6}$/),
});

export const totpCodeSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

export const emailOtpCodeSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

export const backupCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(8)
    .max(32)
    .regex(/^[A-Za-z0-9-]+$/),
});
