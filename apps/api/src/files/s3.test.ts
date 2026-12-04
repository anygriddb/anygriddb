import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { AppError } from "@anygriddb/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { S3Store, storeUnavailable, type S3Config } from "./s3.js";

/** The store's deadlines in these tests, for `timeout.object_store_ms` and `_connect_ms`. */
const { SILENCE, REACH } = vi.hoisted(() => ({ SILENCE: 1000, REACH: 300 }));

vi.mock("@anygriddb/core", async (actual) => {
  const core = await actual<typeof import("@anygriddb/core")>();
  return {
    ...core,
    ceilingOf: (key: Parameters<typeof core.ceilingOf>[0]) =>
      key === "timeout.object_store_ms"
        ? SILENCE
        : key === "timeout.object_store_connect_ms"
          ? REACH
          : core.ceilingOf(key),
  };
});

const config: S3Config = {
  endpoint: "https://s3.example.com",
  region: "eu-west-3",
  accessKey: "a",
  secretKey: "b",
  bucket: "files",
};
const KEY = `att${"a".repeat(32)}`;

/** The inputs of the uploads a store sends, without a network. */
function uploads(): () => Array<Record<string, unknown>> {
  const send = vi
    .spyOn(S3Client.prototype, "send")
    .mockResolvedValue({} as never);
  return () =>
    send.mock.calls.flatMap(([command]) =>
      command instanceof PutObjectCommand ? [{ ...command.input }] : [],
    );
}

describe("S3Store uploads", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("asks nothing of the service's encryption by default", async () => {
    const sent = uploads();
    await new S3Store(config).put(KEY, Buffer.from("x"), "text/plain");
    expect(sent()[0]).not.toHaveProperty("ServerSideEncryption");
    expect(sent()[0]).not.toHaveProperty("SSEKMSKeyId");
  });

  it("asks the service to encrypt each object when the operator says so", async () => {
    const sent = uploads();
    await new S3Store({ ...config, serverSideEncryption: "AES256" }).put(
      KEY,
      Buffer.from("x"),
      "text/plain",
    );
    await new S3Store({
      ...config,
      serverSideEncryption: "aws:kms",
      kmsKeyId: "alias/anygriddb",
    }).putFile(KEY, {
      body: Readable.from([Buffer.from("x")]),
      size: 1,
      contentType: "text/plain",
    });
    const [plain, kms] = sent();
    expect(plain).toMatchObject({ ServerSideEncryption: "AES256" });
    expect(plain).not.toHaveProperty("SSEKMSKeyId");
    expect(kms).toMatchObject({
      ServerSideEncryption: "aws:kms",
      SSEKMSKeyId: "alias/anygriddb",
    });
  });
});

/** A service on this machine that answers each request as `answer` says. */
async function serviceAt(
  answer: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<{ store: S3Store; endpoint: string; close: () => Promise<void> }> {
  const server = createServer(answer);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const endpoint = `http://127.0.0.1:${String(port)}`;
  return {
    store: new S3Store({ ...config, endpoint }),
    endpoint,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** `count` pieces of 32 KiB, one every `everyMs`, then the end. */
function trickle(response: ServerResponse, count: number, everyMs: number) {
  response.writeHead(200, {
    "content-type": "application/octet-stream",
    "content-length": String(count * 32_768),
  });
  let sent = 0;
  const timer = setInterval(() => {
    response.write(Buffer.alloc(32_768, sent));
    sent += 1;
    if (sent === count) {
      clearInterval(timer);
      response.end();
    }
  }, everyMs);
  response.on("close", () => {
    clearInterval(timer);
  });
}

/** The public code of a failure, or its kind when it has none. */
function codeOf(error: unknown): string {
  return error instanceof AppError ? error.code : (error as Error).name;
}

async function bodyOf(store: S3Store): Promise<Readable> {
  const file = await store.open(KEY);
  if (!file) throw new Error("the store answered no file");
  return file.body;
}

async function bytesOf(
  body: Readable,
  pauseMs = 0,
): Promise<{ bytes: number } | { failed: string; bytes: number }> {
  let bytes = 0;
  try {
    for await (const chunk of body) {
      bytes += (chunk as Buffer).length;
      if (pauseMs) await delay(pauseMs);
    }
    return { bytes };
  } catch (error) {
    return { failed: codeOf(error), bytes };
  }
}

// The store may keep a call waiting SILENCE ms: a transfer that takes
// longer is fine while the store keeps up.
describe("S3Store transfers", () => {
  it("reads a file the store takes longer than the deadline to send, while it keeps sending", async () => {
    const service = await serviceAt((_request, response) => {
      trickle(response, 30, 50);
    });
    try {
      const started = Date.now();
      expect(await bytesOf(await bodyOf(service.store))).toEqual({
        bytes: 30 * 32_768,
      });
      expect(Date.now() - started).toBeGreaterThan(SILENCE);
    } finally {
      await service.close();
    }
  });

  it("lets a reader take longer than the deadline: the store is not waited on then", async () => {
    const service = await serviceAt((_request, response) => {
      // More than the sockets on both sides hold, sent at once.
      trickle(response, 512, 0);
    });
    try {
      const started = Date.now();
      expect(await bytesOf(await bodyOf(service.store), 8)).toEqual({
        bytes: 512 * 32_768,
      });
      expect(Date.now() - started).toBeGreaterThan(SILENCE);
    } finally {
      await service.close();
    }
  });

  it("ends a read when the store stops sending, past the deadline", async () => {
    const service = await serviceAt((_request, response) => {
      response.writeHead(200, { "content-length": String(10 * 32_768) });
      response.write(Buffer.alloc(32_768));
    });
    try {
      const body = await bodyOf(service.store);
      const started = Date.now();
      const read = await bytesOf(body);
      expect(read).toEqual({ failed: "storage_unavailable", bytes: 32_768 });
      expect(Date.now() - started).toBeLessThan(SILENCE + 1500);
    } finally {
      await service.close();
    }
  });

  it("ends a read the store never answers, past the deadline", async () => {
    const service = await serviceAt(() => undefined);
    try {
      const started = Date.now();
      await expect(service.store.open(KEY)).rejects.toMatchObject({
        code: "storage_unavailable",
      });
      expect(Date.now() - started).toBeLessThan(SILENCE + 1500);
    } finally {
      await service.close();
    }
  });

  it("sends a file the store takes longer than the deadline to take, while it keeps taking it", async () => {
    let received = 0;
    const service = await serviceAt((request, response) => {
      request.on("data", (chunk: Buffer) => {
        received += chunk.length;
        request.pause();
        setTimeout(() => request.resume(), 3);
      });
      request.on("end", () => {
        response.writeHead(200).end();
      });
    });
    try {
      // More than the sockets on both sides hold: the request keeps
      // asking for bytes as the store takes them.
      const size = 24 * 1024 * 1024;
      const started = Date.now();
      await service.store.put(KEY, Buffer.alloc(size), "text/plain");
      expect(Date.now() - started).toBeGreaterThan(SILENCE);
      expect(received).toBe(size);
    } finally {
      await service.close();
    }
  });

  it("waits on its own source without counting it against the store", async () => {
    let received = 0;
    const service = await serviceAt((request, response) => {
      request.on("data", (chunk: Buffer) => {
        received += chunk.length;
      });
      request.on("end", () => {
        response.writeHead(200).end();
      });
    });
    async function* slowSource() {
      yield Buffer.alloc(1024);
      await delay(SILENCE + 500);
      yield Buffer.alloc(1024);
    }
    try {
      await service.store.putFile(KEY, {
        body: Readable.from(slowSource()),
        size: 2048,
        contentType: "text/plain",
      });
      expect(received).toBe(2048);
    } finally {
      await service.close();
    }
  });

  it("ends a send when the store stops taking bytes, past the deadline", async () => {
    const service = await serviceAt((request) => {
      request.pause();
    });
    try {
      const started = Date.now();
      await expect(
        service.store.putFile(KEY, {
          body: Readable.from(
            Array.from({ length: 1024 }, () => Buffer.alloc(65_536)),
          ),
          size: 1024 * 65_536,
          contentType: "text/plain",
        }),
      ).rejects.toMatchObject({ code: "storage_unavailable" });
      expect(Date.now() - started).toBeLessThan(SILENCE + 2000);
    } finally {
      await service.close();
    }
  });
});

/** An S3 error answer, as a service writes one. */
function refuse(response: ServerResponse, status: number, code: string) {
  response.writeHead(status, { "content-type": "application/xml" });
  response.end(`<Error><Code>${code}</Code></Error>`);
}

describe("S3Store, a store that cannot serve", () => {
  it("says so for a store that refuses connections, and counts it", async () => {
    const service = await serviceAt(() => undefined);
    await service.close();
    let counted = 0;
    const store = new S3Store({
      ...config,
      endpoint: service.endpoint,
      onUnavailable: () => {
        counted += 1;
      },
    });
    await expect(
      store.put(KEY, Buffer.from("x"), "text/plain"),
    ).rejects.toMatchObject({ code: "storage_unavailable" });
    await expect(store.open(KEY)).rejects.toMatchObject({
      code: "storage_unavailable",
    });
    expect(counted).toBe(2);
  });

  it("says so for a store that answers it failed", async () => {
    const service = await serviceAt((_request, response) => {
      refuse(response, 503, "ServiceUnavailable");
    });
    try {
      await expect(service.store.open(KEY)).rejects.toMatchObject({
        code: "storage_unavailable",
      });
      await expect(service.store.delete(KEY)).rejects.toMatchObject({
        code: "storage_unavailable",
      });
    } finally {
      await service.close();
    }
  });

  it("leaves a refusal of the call as the store said it, and a missing file missing", async () => {
    const service = await serviceAt((request, response) => {
      if (request.method === "GET") refuse(response, 404, "NoSuchKey");
      else refuse(response, 403, "AccessDenied");
    });
    try {
      expect(await service.store.open(KEY)).toBeUndefined();
      const refused = await service.store
        .put(KEY, Buffer.from("x"), "text/plain")
        .then(
          () => "stored",
          (error: unknown) => codeOf(error),
        );
      expect(refused).not.toBe("stored");
      expect(refused).not.toBe("storage_unavailable");
    } finally {
      await service.close();
    }
  });

  it("checks a store that never answers within the time to reach it, asking for no bucket", async () => {
    const asked: string[] = [];
    const service = await serviceAt((request) => {
      asked.push(request.method ?? "");
    });
    try {
      const started = Date.now();
      await expect(service.store.check()).rejects.toMatchObject({
        code: "storage_unavailable",
      });
      expect(Date.now() - started).toBeLessThan(SILENCE);
      expect(asked).not.toContain("PUT");
    } finally {
      await service.close();
    }
  });

  it("creates the bucket a store says it does not hold", async () => {
    const asked: string[] = [];
    const service = await serviceAt((request, response) => {
      asked.push(request.method ?? "");
      if (request.method === "HEAD") response.writeHead(404).end();
      else response.writeHead(200).end();
    });
    try {
      await service.store.check();
      expect(asked).toEqual(["HEAD", "PUT"]);
    } finally {
      await service.close();
    }
  });
});

describe("storeUnavailable", () => {
  it("tells a call that got no answer, or a failure of the store's own", () => {
    expect(
      storeUnavailable(Object.assign(new Error(), { code: "ENOTFOUND" })),
    ).toBe(true);
    expect(
      storeUnavailable(
        new Error("aborted", {
          cause: new DOMException("late", "TimeoutError"),
        }),
      ),
    ).toBe(true);
    expect(storeUnavailable({ $fault: "server" })).toBe(true);
  });

  it("leaves the store's refusal, and what an upload read from, as they are", () => {
    expect(storeUnavailable({ $fault: "client", name: "AccessDenied" })).toBe(
      false,
    );
    expect(storeUnavailable(new AppError("invalid_file"))).toBe(false);
    expect(
      storeUnavailable(
        new Error("aborted", { cause: new Error("short body") }),
      ),
    ).toBe(false);
  });
});
