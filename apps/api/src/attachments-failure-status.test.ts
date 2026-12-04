import { AppError } from "@anygriddb/core";
import { describe, expect, it } from "vitest";
import { fileFailureStatus } from "./attachments.js";

describe("fileFailureStatus", () => {
  it("answers a refused type with the rule's own status", () => {
    const failure = fileFailureStatus(new AppError("attachment_type_refused"));
    expect(failure.status).toBe(400);
    expect(failure.code).toBe("attachment_type_refused");
  });

  it("answers a store that could not serve with its own status and code", () => {
    expect(fileFailureStatus(new AppError("storage_unavailable"))).toEqual({
      status: 503,
      code: "storage_unavailable",
    });
  });

  it("answers a broken store with 500 and no code", () => {
    expect(fileFailureStatus(new Error("disk"))).toEqual({
      status: 500,
    });
  });
});
