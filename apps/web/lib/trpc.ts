import { i18n } from "@lingui/core";
import {
  createTRPCClient,
  httpBatchLink,
  httpLink,
  splitLink,
} from "@trpc/client";
import { createTRPCContext } from "@trpc/tanstack-react-query";
import type { AppRouter } from "@anygriddb/api/router";
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import { proofLink } from "./proof";
import { whileUnsent } from "./unsent-changes";

/**
 * The API serves this app on its own origin (ADR 0011): every call is a
 * relative URL, and the session cookie goes with it. Each call says the
 * language the app shows, so what the API names for the person (a new
 * table's grid, a copy) is in that language.
 */
const headers = () => (i18n.locale ? { "accept-language": i18n.locale } : {});

/**
 * Reads the database may take seconds to compute. A batch answers when its
 * slowest call has: sent with the others, each of these would hold back a
 * whole page, and a dashboard would show none of its widgets before its
 * heaviest one. They go out one request each.
 */
const SLOW_READS: ReadonlySet<string> = new Set([
  "dashboards.widgetData",
  "rows.aggregate",
]);

/**
 * A change goes out at once, on its own. In the batch it waited for the
 * page's next task, behind the drawing of what it changed, and a page left
 * in between (an address typed, a tab closed) never sent it.
 */
export function goesAlone(call: { type: string; path: string }): boolean {
  return (
    call.type === "mutation" ||
    (call.type === "query" && SLOW_READS.has(call.path))
  );
}

/**
 * What the browser lets requests carry, together, and still send them
 * once their page is gone: 64 KiB in flight, less room for a report of
 * the page's failure, which goes the same way (`report-failure.ts`, some
 * 7 KB at most). Past it the browser refuses the request outright.
 */
const OUTLIVES_PAGE_BYTES = 48_000;

/**
 * A fetch that asks the browser to finish a change even when its page is
 * left before the answer: the person saw it saved. A change too large to
 * be kept so (a paste of many rows) goes as any request, and the page
 * asks before it is left until it is answered.
 */
export function outlivingFetch(
  send: typeof fetch,
): (url: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
  const flight = { bytes: 0 };
  const encoder = new TextEncoder();
  return async (url, init) => {
    const body = init?.body;
    const size =
      init?.method === "POST" && typeof body === "string"
        ? encoder.encode(body).length
        : Number.POSITIVE_INFINITY;
    if (flight.bytes + size > OUTLIVES_PAGE_BYTES) {
      return init?.method === "POST"
        ? whileUnsent(() => send(url, init))
        : send(url, init);
    }
    flight.bytes += size;
    try {
      return await send(url, { ...init, keepalive: true });
    } finally {
      flight.bytes -= size;
    }
  };
}

export function createClient() {
  return createTRPCClient<AppRouter>({
    links: [
      proofLink(),
      splitLink({
        condition: goesAlone,
        true: httpLink({
          url: "/trpc",
          headers,
          fetch: outlivingFetch((url, init) => window.fetch(url, init)),
        }),
        // The API takes 100 calls a request at most (`maxBatchSize`).
        false: httpBatchLink({
          url: "/trpc",
          maxURLLength: 6_000,
          maxItems: 50,
          headers,
        }),
      }),
    ],
  });
}

/** The realtime socket, on the page's own host. */
export function socketUrl(): string {
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}/ws`;
}

/** Imperative client, for event handlers that do not need React Query. */
export const trpc = createClient();

export const { TRPCProvider, useTRPC } = createTRPCContext<AppRouter>();

export type RouterOutputs = inferRouterOutputs<AppRouter>;
export type RouterInputs = inferRouterInputs<AppRouter>;
