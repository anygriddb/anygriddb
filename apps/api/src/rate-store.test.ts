import { describe, expect, it } from "vitest";
import { rateBucketOf } from "./rate-store.js";

describe("rateBucketOf", () => {
  it("reads the bucket after the last colon of a count key", () => {
    expect(rateBucketOf("203.0.113.10:auth")).toBe("auth");
    expect(rateBucketOf("2001:db8::/64:signOn")).toBe("signOn");
    expect(rateBucketOf("none:oauth")).toBe("oauth");
  });
});
