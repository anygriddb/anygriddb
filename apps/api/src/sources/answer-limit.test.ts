import { describe, expect, it, vi } from "vitest";
import { unanswered, Watched } from "./answer-limit.js";

/** What mysql2 raises when a statement's `timeout` passes. */
function mysqlTimeout(): Error {
  return Object.assign(new Error("Query inactivity timeout"), {
    code: "PROTOCOL_SEQUENCE_TIMEOUT",
  });
}

describe("a statement left unanswered", () => {
  it("is told by either driver's own error", () => {
    expect(unanswered(new Error("Query read timeout"))).toBe(true);
    expect(unanswered(mysqlTimeout())).toBe(true);
  });

  it("is not a server's own refusal, its time limit included", () => {
    const limit = Object.assign(new Error("canceling statement"), {
      code: "57014",
    });
    expect(unanswered(limit)).toBe(false);
    expect(unanswered(new Error("Connection terminated"))).toBe(false);
    expect(unanswered("Query read timeout")).toBe(false);
  });
});

describe("a watched connection", () => {
  it("is lost once a statement goes unanswered, and sends nothing more", async () => {
    const watched = new Watched();
    await expect(
      watched.send(() => Promise.reject(mysqlTimeout())),
    ).rejects.toThrow("Query inactivity timeout");
    expect(watched.lost).toBe(true);
    const rollback = vi.fn(() => Promise.resolve());
    await expect(watched.rollback(rollback)).rejects.toThrow();
    expect(rollback).not.toHaveBeenCalled();
  });

  it("stays usable after a server's refusal, rolled back", async () => {
    const watched = new Watched();
    const refusal = Object.assign(new Error("duplicate key"), {
      code: "23505",
    });
    await expect(watched.send(() => Promise.reject(refusal))).rejects.toBe(
      refusal,
    );
    await watched.rollback(() => Promise.resolve());
    expect(watched.lost).toBe(false);
    await expect(watched.send(() => Promise.resolve(1))).resolves.toBe(1);
  });

  it("is lost when its rollback fails", async () => {
    const watched = new Watched();
    await expect(
      watched.rollback(() => Promise.reject(new Error("Connection ended"))),
    ).rejects.toThrow("Connection ended");
    expect(watched.lost).toBe(true);
  });
});
