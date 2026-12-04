import { createPrivateKey, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { get as httpGet } from "node:http";
import { createServer, get as httpsGet } from "node:https";
import type { AddressInfo } from "node:net";
import { type ConnectionOptions, connect } from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueAuthority, issueServer } from "./certificate.js";
import {
  listeningText,
  plainResponse,
  redirectPlainHttp,
  serveCertificate,
  serverTls,
} from "./listener.js";

describe("plainResponse", () => {
  it("redirects to the same host and path over HTTPS", () => {
    expect(
      plainResponse("GET /bases/1?view=2 HTTP/1.1\r\nHost: grid.lan:3000"),
    ).toContain("Location: https://grid.lan:3000/bases/1?view=2\r\n");
    expect(plainResponse("GET / HTTP/1.1\r\nhost: [::1]:3000")).toContain(
      "Location: https://[::1]:3000/\r\n",
    );
  });

  it("refuses a request that names no valid host or target", () => {
    for (const head of [
      "GET / HTTP/1.1",
      "GET / HTTP/1.1\r\nHost: evil.example/x",
      "GET / HTTP/1.1\r\nHost: a b",
      "GET http://other/ HTTP/1.1\r\nHost: grid.lan",
    ]) {
      expect(plainResponse(head), head).toMatch(/^HTTP\/1\.1 400 /);
    }
  });
});

describe("listeningText", () => {
  it("says the port speaks HTTPS, which the framework does not know", () => {
    expect(listeningText("http://127.0.0.1:4000")).toBe(
      "Server listening at https://127.0.0.1:4000",
    );
    expect(listeningText("http://[::1]:4000")).toBe(
      "Server listening at https://[::1]:4000",
    );
  });

  it("leaves an address that says https as it is", () => {
    expect(listeningText("https://10.0.0.5:4000")).toBe(
      "Server listening at https://10.0.0.5:4000",
    );
  });
});

describe("one port, HTTPS only", () => {
  const authority = issueAuthority({
    commonName: "AnyGridDB test",
    names: ["localhost", "127.0.0.1"],
  });
  const ca = new X509Certificate(authority.cert);
  const issued = issueServer({
    names: ["localhost", "127.0.0.1"],
    authority: {
      cert: authority.cert,
      key: createPrivateKey(authority.key),
      publicKey: ca.publicKey,
      commonName: "AnyGridDB test",
    },
  });
  const chain = { key: issued.key, cert: issued.cert + authority.cert };
  const server = createServer(serverTls(chain), (_request, response) => {
    response.end("secure");
  });
  let port = 0;

  beforeAll(async () => {
    redirectPlainHttp(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.close();
  });

  it("answers plain HTTP with a redirect and nothing else", async () => {
    const response = await new Promise<{
      status?: number;
      location?: string;
      body: string;
    }>((resolve, reject) => {
      httpGet(`http://127.0.0.1:${String(port)}/login?next=%2F`, (answer) => {
        let body = "";
        answer.on("data", (chunk: Buffer) => (body += chunk.toString()));
        answer.on("end", () => {
          resolve({
            status: answer.statusCode,
            location: answer.headers.location,
            body,
          });
        });
      }).on("error", reject);
    });
    expect(response).toEqual({
      status: 308,
      location: `https://127.0.0.1:${String(port)}/login?next=%2F`,
      body: "",
    });
  });

  it("serves HTTPS on the same port, trusted through the authority", async () => {
    const body = await new Promise<string>((resolve, reject) => {
      httpsGet(
        {
          host: "127.0.0.1",
          port,
          path: "/",
          ca: authority.cert,
          servername: "localhost",
        },
        (answer) => {
          let text = "";
          answer.on("data", (chunk: Buffer) => (text += chunk.toString()));
          answer.on("end", () => resolve(text));
        },
      ).on("error", reject);
    });
    expect(body).toBe("secure");
  });

  /** The suite a TLS 1.2 handshake settles on, or why it failed. */
  const settled = (options: ConnectionOptions) =>
    new Promise<string>((resolve) => {
      const socket = connect(
        {
          host: "127.0.0.1",
          port,
          ca: authority.cert,
          servername: "localhost",
          maxVersion: "TLSv1.2",
          ...options,
        },
        () => {
          resolve(socket.getCipher().name);
          socket.end();
        },
      );
      socket.on("error", (error: NodeJS.ErrnoException) => {
        resolve(`refused: ${error.code ?? ""}`);
      });
    });
  const CBC = "ECDHE-ECDSA-AES128-SHA256:ECDHE-ECDSA-AES256-SHA";

  it("offers over TLS 1.2 only suites that authenticate what they encrypt", async () => {
    expect(await settled({ ciphers: CBC })).toMatch(/^refused: /);
    expect(await settled({ ciphers: "ECDHE-ECDSA-AES128-GCM-SHA256" })).toBe(
      "ECDHE-ECDSA-AES128-GCM-SHA256",
    );
  });

  it("keeps them with a new certificate", async () => {
    serveCertificate(server, chain);
    expect(await settled({ ciphers: CBC })).toMatch(/^refused: /);
    expect(await settled({ ciphers: "ECDHE-ECDSA-CHACHA20-POLY1305" })).toBe(
      "ECDHE-ECDSA-CHACHA20-POLY1305",
    );
  });
});
