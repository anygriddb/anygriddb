import { describe, expect, it } from "vitest";
import { goesAlone, outlivingFetch } from "./trpc";
import { hasUnsentChanges } from "./unsent-changes";

describe("calls that leave the batch", () => {
  it("sends the reads that may take seconds on their own", () => {
    expect(goesAlone({ type: "query", path: "dashboards.widgetData" })).toBe(
      true,
    );
    expect(goesAlone({ type: "query", path: "rows.aggregate" })).toBe(true);
  });

  it("sends every change on its own, at once", () => {
    expect(goesAlone({ type: "mutation", path: "rows.updateMany" })).toBe(true);
    expect(goesAlone({ type: "mutation", path: "rows.aggregate" })).toBe(true);
  });

  it("keeps quick reads in the batch", () => {
    expect(goesAlone({ type: "query", path: "rows.read" })).toBe(false);
    expect(goesAlone({ type: "query", path: "catalog.list" })).toBe(false);
  });
});

describe("a change that outlives its page", () => {
  /** A fetch that answers when told, and notes what it was asked. */
  function held() {
    const asked: Array<RequestInit | undefined> = [];
    const answers: Array<() => void> = [];
    const send = (_url: RequestInfo | URL, init?: RequestInit) => {
      asked.push(init);
      return new Promise<Response>((resolve) => {
        answers.push(() => resolve(new Response("{}")));
      });
    };
    return { asked, answers, send };
  }

  it("asks the browser to finish a small change", async () => {
    const { asked, answers, send } = held();
    const sent = outlivingFetch(send)("/trpc/rows.updateMany", {
      method: "POST",
      body: JSON.stringify({ name: "Alpha" }),
    });
    expect(asked[0]?.keepalive).toBe(true);
    answers[0]?.();
    await sent;
  });

  it("sends what the browser would not keep as any request", async () => {
    const { asked, answers, send } = held();
    const fetchOut = outlivingFetch(send);
    const large = fetchOut("/trpc/rows.insertMany", {
      method: "POST",
      body: "x".repeat(48_001),
    });
    const read = fetchOut("/trpc/rows.read?input=%7B%7D", { method: "GET" });
    expect(asked.map((init) => init?.keepalive)).toEqual([
      undefined,
      undefined,
    ]);
    for (const answer of answers) answer();
    await Promise.all([large, read]);
  });

  it("asks before the page is left while a change it would cut is sent", async () => {
    const { answers, send } = held();
    const fetchOut = outlivingFetch(send);
    const small = fetchOut("/trpc/rows.updateMany", {
      method: "POST",
      body: JSON.stringify({ name: "Alpha" }),
    });
    const read = fetchOut("/trpc/rows.read?input=%7B%7D", { method: "GET" });
    expect(hasUnsentChanges()).toBe(false);
    const large = fetchOut("/trpc/rows.insertMany", {
      method: "POST",
      body: "x".repeat(48_001),
    });
    expect(hasUnsentChanges()).toBe(true);
    for (const answer of answers) answer();
    await Promise.all([small, read, large]);
    expect(hasUnsentChanges()).toBe(false);
  });

  it("keeps no more than the browser allows in flight, then frees it", async () => {
    const { asked, answers, send } = held();
    const fetchOut = outlivingFetch(send);
    const half = { method: "POST", body: "x".repeat(30_000) };
    const first = fetchOut("/trpc/a", half);
    const second = fetchOut("/trpc/b", half);
    expect(asked.map((init) => init?.keepalive)).toEqual([true, undefined]);
    answers[0]?.();
    await first;
    const third = fetchOut("/trpc/c", half);
    expect(asked[2]?.keepalive).toBe(true);
    answers[1]?.();
    answers[2]?.();
    await Promise.all([second, third]);
  });
});
