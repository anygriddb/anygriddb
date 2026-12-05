/**
 * A PostgreSQL server of a few lines, for unit tests of how the pool takes
 * a connection that ends: it signs anyone in, and answers each statement
 * as the test says. Simple queries only, and the start of an extended one
 * (a cursor's), which it can only end.
 */
import { createServer, type Socket } from "node:net";

/** What the server does with a statement. */
export type StandInAnswer =
  | { done: true }
  | { error: string; severity?: "ERROR" | "FATAL" | "PANIC" }
  | { end: "closed" | "reset" };

const SSL_REQUEST = 80_877_103;

function int32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(value);
  return bytes;
}

function message(type: string, body: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(type, "latin1"),
    int32(body.length + 4),
    body,
  ]);
}

const text = (value: string) => Buffer.from(`${value}\0`, "utf8");

const SIGNED_IN = Buffer.concat([
  message("R", int32(0)),
  message("K", Buffer.concat([int32(4242), int32(7)])),
  message("Z", Buffer.from("I")),
]);

function errorResponse(severity: string, code: string): Buffer {
  return message(
    "E",
    Buffer.concat([
      Buffer.from("S"),
      text(severity),
      Buffer.from("V"),
      text(severity),
      Buffer.from("C"),
      text(code),
      Buffer.from("M"),
      text("stand-in"),
      Buffer.from([0]),
    ]),
  );
}

/** The command tag a statement that went through is answered with. */
function tag(statement: string): string {
  const word = statement.trim().split(/\s/, 1)[0]?.toUpperCase() ?? "";
  return ["BEGIN", "COMMIT", "ROLLBACK"].includes(word) ? word : "SELECT 0";
}

function answer(socket: Socket, statement: string, said: StandInAnswer): void {
  if ("end" in said) {
    if (said.end === "reset") socket.resetAndDestroy();
    else socket.end();
    return;
  }
  if ("error" in said) {
    const severity = said.severity ?? "ERROR";
    socket.write(errorResponse(severity, said.error));
    if (severity === "ERROR") socket.write(message("Z", Buffer.from("I")));
    else socket.end();
    return;
  }
  socket.write(
    Buffer.concat([
      message("C", text(tag(statement))),
      message("Z", Buffer.from("I")),
    ]),
  );
}

/**
 * Starts the server on the loopback. `script` says what each statement
 * meets; what it does not name goes through. `statements` lists what was
 * asked, in order.
 */
export async function postgresStandIn(
  script: (statement: string) => StandInAnswer | undefined,
) {
  const statements: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    let pending = Buffer.alloc(0);
    let started = false;
    socket.on("data", (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        if (!started) {
          if (pending.length < 8) return;
          const length = pending.readInt32BE(0);
          if (pending.length < length) return;
          const asked = pending.readInt32BE(4);
          pending = pending.subarray(length);
          if (asked === SSL_REQUEST) {
            socket.write("N");
            continue;
          }
          started = true;
          socket.write(SIGNED_IN);
          continue;
        }
        if (pending.length < 5) return;
        const type = String.fromCharCode(pending[0] ?? 0);
        const length = pending.readInt32BE(1);
        if (pending.length < length + 1) return;
        const body = pending.subarray(5, length + 1);
        pending = pending.subarray(length + 1);
        if (type === "X") {
          socket.end();
          return;
        }
        // A simple query is its text; a cursor's Parse names it second.
        if (type !== "Q" && type !== "P") continue;
        const parts = body.toString("utf8").split("\0");
        const statement = (type === "Q" ? parts[0] : parts[1]) ?? "";
        statements.push(statement);
        const said = script(statement) ?? { done: true };
        // A cursor's statement can only be ended here.
        if (type === "P" && !("end" in said)) {
          socket.destroy();
          return;
        }
        answer(socket, statement, said);
        if ("end" in said) return;
      }
    });
  });
  await new Promise<void>((listening) => {
    server.listen(0, "127.0.0.1", listening);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The stand-in has no port");
  }
  return {
    url: `postgres://stand:in@127.0.0.1:${String(address.port)}/stand_in`,
    statements,
    close: () =>
      new Promise<void>((closed) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          closed();
        });
      }),
  };
}
