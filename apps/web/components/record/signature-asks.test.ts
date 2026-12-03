import { describe, expect, it } from "vitest";
import { signatureAsks } from "./signature-asks";

describe("what a signature asks", () => {
  it("asks the password of an account that has one, and a code as well for a step signed step_up", () => {
    const withCode = { hasPassword: true, mfaMethods: ["totp"] };
    expect(signatureAsks(withCode, "password")).toBe("password");
    expect(signatureAsks(withCode, "step_up")).toBe("password_or_code");
    expect(
      signatureAsks({ hasPassword: true, mfaMethods: ["webauthn"] }, "step_up"),
    ).toBe("password");
  });

  it("asks an account with no password its code, or else its own sign-in", () => {
    expect(
      signatureAsks({ hasPassword: false, mfaMethods: ["totp"] }, "step_up"),
    ).toBe("code");
    expect(
      signatureAsks({ hasPassword: false, mfaMethods: ["totp"] }, "password"),
    ).toBe("sign_in");
    expect(
      signatureAsks(
        { hasPassword: false, mfaMethods: ["webauthn"] },
        "step_up",
      ),
    ).toBe("sign_in");
    expect(
      signatureAsks({ hasPassword: false, mfaMethods: [] }, "password"),
    ).toBe("sign_in");
  });
});
