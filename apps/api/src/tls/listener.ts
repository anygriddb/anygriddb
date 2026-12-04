/**
 * One port, HTTPS only (ADR 0029). A browser that asks for `http://` on
 * it gets a redirect to `https://` and nothing else: no page, no cookie
 * (they are all `Secure`), no data. The first byte of a connection tells
 * them apart: a TLS handshake starts with 0x16, an HTTP request with a
 * letter.
 */
import { ceilingOf } from "@anygriddb/core";
import type { Socket } from "node:net";
import type { SecureVersion, Server } from "node:tls";

/**
 * The suites offered: TLS 1.3's, and over TLS 1.2 only those that
 * authenticate what they encrypt, each with a key of its own exchange
 * (AES-GCM, ChaCha20-Poly1305; the ANSSI's guide to TLS). Node's own list
 * adds AES-CBC, some with SHA-1, which no browser of the last ten years
 * needs. ECDSA and RSA both: an operator's certificate may be either.
 */
const CIPHERS = [
  "TLS_AES_256_GCM_SHA384",
  "TLS_CHACHA20_POLY1305_SHA256",
  "TLS_AES_128_GCM_SHA256",
  "ECDHE-ECDSA-AES256-GCM-SHA384",
  "ECDHE-RSA-AES256-GCM-SHA384",
  "ECDHE-ECDSA-CHACHA20-POLY1305",
  "ECDHE-RSA-CHACHA20-POLY1305",
  "ECDHE-ECDSA-AES128-GCM-SHA256",
  "ECDHE-RSA-AES128-GCM-SHA256",
].join(":");

/** What the HTTPS server is given at its start (`serveCertificate` after). */
export function serverTls(certificate: { key: string; cert: string }): {
  key: string;
  cert: string;
  minVersion: SecureVersion;
  ciphers: string;
} {
  return {
    key: certificate.key,
    cert: certificate.cert,
    minVersion: "TLSv1.2",
    ciphers: CIPHERS,
  };
}

/**
 * Serves `certificate` from now on, with the same versions and suites: a
 * context set again with a key and a certificate alone goes back to
 * Node's own suites.
 */
export function serveCertificate(
  server: Server,
  certificate: { key: string; cert: string },
): void {
  server.setSecureContext(serverTls(certificate));
}

/** At most this much of a plain request is read to find its host. */
const HEAD_LIMIT = 8 * 1024;
/** A connection that says nothing for this long is closed. */
const SNIFF_TIMEOUT_MS = ceilingOf("timeout.first_bytes_ms");

const HOST = /^[a-z0-9.-]+(?::\d{1,5})?$|^\[[0-9a-f:.]+\](?::\d{1,5})?$/i;
const TARGET = /^\/[\x21-\x7e]*$/;

/**
 * What the server logs once it listens. The framework writes the scheme
 * from its own options, which know nothing of the HTTPS server it was
 * handed: it said `http://` of a port that answers plain HTTP with a
 * redirect and nothing else.
 */
export function listeningText(address: string): string {
  return `Server listening at ${address.replace(/^http:/, "https:")}`;
}

/**
 * The response to a plain HTTP request: a permanent redirect to the same
 * host and path over HTTPS, or 400 when the request names no valid host.
 */
export function plainResponse(head: string): string {
  const [line = "", ...headers] = head.split("\r\n");
  const [, target = "/"] = line.split(" ");
  const host = headers
    .find((header) => /^host:/i.test(header))
    ?.slice(5)
    .trim();
  if (!host || !HOST.test(host) || !TARGET.test(target)) {
    return "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
  }
  return `HTTP/1.1 308 Permanent Redirect\r\nLocation: https://${host}${target}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`;
}

function answerPlain(socket: Socket): void {
  let head = "";
  const onData = (chunk: Buffer) => {
    head += chunk.toString("latin1");
    const end = head.indexOf("\r\n\r\n");
    if (end === -1 && head.length < HEAD_LIMIT) return;
    socket.off("data", onData);
    socket.end(
      plainResponse(
        end === -1 ? head.slice(0, HEAD_LIMIT) : head.slice(0, end),
      ),
    );
  };
  socket.on("data", onData);
  socket.resume();
}

/**
 * Makes `server` answer plain HTTP on its own port with a redirect. Its
 * TLS handling stays as it was: the first byte is put back, and Node's TLS
 * socket reads it from there.
 */
export function redirectPlainHttp(server: Server): void {
  const handlers = server.listeners("connection") as Array<
    (socket: Socket) => void
  >;
  server.removeAllListeners("connection");
  server.on("connection", (socket: Socket) => {
    const ignore = () => undefined;
    socket.on("error", ignore);
    socket.setTimeout(SNIFF_TIMEOUT_MS, () => socket.destroy());
    const sniff = () => {
      const first = socket.read(1) as Buffer | null;
      if (first === null) {
        socket.once("readable", sniff);
        return;
      }
      socket.setTimeout(0);
      socket.unshift(first);
      if (first[0] === 0x16) {
        socket.off("error", ignore);
        for (const handler of handlers) handler.call(server, socket);
        return;
      }
      answerPlain(socket);
    };
    sniff();
  });
}
