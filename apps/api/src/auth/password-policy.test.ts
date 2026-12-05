import { AppError } from "@anygriddb/core";
import { describe, expect, it } from "vitest";
import { COMMONLY_CHOSEN } from "./common-passwords.js";
import { assertPasswordPolicy } from "./password-policy.js";

const POLICY = { passwordMinLength: 12, instanceName: "Registre des essais" };
const EMAIL = "jane.doe.smith@example.org";

function refusal(
  password: string,
  policy: { passwordMinLength: number; instanceName: string | null } = POLICY,
): string | null {
  try {
    assertPasswordPolicy(password, policy, EMAIL);
    return null;
  } catch (error) {
    return error instanceof AppError ? error.code : "not an AppError";
  }
}

describe("assertPasswordPolicy", () => {
  it("takes a long password nobody chooses often", () => {
    expect(refusal("lantern quietly folds maps")).toBeNull();
    expect(
      refusal("Registre des essais", { ...POLICY, instanceName: null }),
    ).toBeNull();
  });

  it("refuses a password shorter than the policy, before anything else", () => {
    expect(refusal("lantern folds")).toBeNull();
    expect(refusal("lantern folds", { ...POLICY, passwordMinLength: 14 })).toBe(
      "password_too_short",
    );
    expect(refusal("qwerty", { ...POLICY, passwordMinLength: 12 })).toBe(
      "password_too_short",
    );
  });

  it("refuses the passwords people choose most, whatever their case", () => {
    for (const common of [
      "passwordpassword",
      "123456789012",
      "qwertyuiopasdfgh",
      "PasswordPassword",
      "QWERTYUIOPASDFGH",
    ]) {
      expect(refusal(common), common).toBe("password_too_common");
    }
  });

  it("refuses the account's own address, its name before the @, and the instance's name", () => {
    expect(refusal(EMAIL)).toBe("password_too_common");
    expect(refusal("Jane.Doe.Smith@Example.org")).toBe("password_too_common");
    expect(refusal("jane.doe.smith")).toBe("password_too_common");
    expect(refusal("registre des essais")).toBe("password_too_common");
    // What only holds them is a password of its own.
    expect(refusal("jane.doe.smith keeps notes")).toBeNull();
  });

  it("holds a list of at least 3,000 entries, as long as a policy asks, lowercased, each once", () => {
    const entries = COMMONLY_CHOSEN.trim().split("\n");
    expect(entries.length).toBeGreaterThanOrEqual(3000);
    expect(new Set(entries).size).toBe(entries.length);
    expect(
      entries.filter(
        (entry) =>
          entry.length < 12 ||
          entry.length > 128 ||
          entry !== entry.toLowerCase(),
      ),
    ).toEqual([]);
  });
});
