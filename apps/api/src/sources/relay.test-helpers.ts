import { connect, createServer, type Socket } from "node:net";
import type { AddressInfo } from "node:net";

type Relay = {
  port: number;
  /** Passes nothing on any more, its connections left open. */
  freeze: () => void;
  thaw: () => void;
  close: () => Promise<void>;
};

/**
 * A relay between AnyGridDB and a client's database that can stop passing
 * anything on while its connections stay open: a server, or the network to
 * it, that stops answering without closing anything.
 */
export async function startRelay(target: {
  host: string;
  port: number;
}): Promise<Relay> {
  const sockets = new Set<Socket>();
  let frozen = false;
  const server = createServer((near) => {
    const far = connect(target.port, target.host);
    const pass = (from: Socket, to: Socket) => {
      sockets.add(from);
      from.on("data", (chunk) => {
        if (!frozen) to.write(chunk);
      });
      from.on("error", () => to.destroy());
      from.on("close", () => {
        sockets.delete(from);
        to.destroy();
      });
    };
    pass(near, far);
    pass(far, near);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    freeze: () => {
      frozen = true;
    },
    thaw: () => {
      frozen = false;
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** What a promise came to within `ms`, or "hung". */
export function settledWithin(
  promise: Promise<unknown>,
  ms: number,
): Promise<unknown> {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve("hung"), ms).unref()),
  ]);
}
