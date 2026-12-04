import { AppError, ceilingOf } from "@anygriddb/core";
import { Readable } from "node:stream";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  NoSuchBucket,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import {
  assertFileKey,
  exactBytes,
  FILE_KEY,
  type FileEntry,
  type FileStore,
  type StoredFile,
} from "./store.js";
import { Silence, touching, untilSilent } from "./silence.js";

export type S3Config = {
  endpoint: string;
  region: string;
  accessKey: string;
  secretKey: string;
  bucket: string;
  /**
   * Asks the service to encrypt each object it stores: with its own keys
   * (`AES256`), or with a key of its key service (`aws:kms`, the key
   * named or the bucket's default). Off unless the operator asks: not
   * every S3-compatible service accepts it.
   */
  serverSideEncryption?: "AES256" | "aws:kms";
  kmsKeyId?: string;
  /** Told of each call the store could not serve (`storeUnavailable`). */
  onUnavailable?: () => void;
};

/**
 * How long the store may keep a call waiting: for its answer, or, while a
 * file streams either way, for its next bytes. Never how long a transfer
 * takes (`silence.ts`).
 */
const SILENCE_MS = ceilingOf("timeout.object_store_ms");
/** What a call that got no answer at all fails with: the store is down, unreachable, or cut it. */
const NO_ANSWER = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "EPIPE",
]);

/**
 * Whether a call failed because the store could not serve it: no answer
 * came (the store is down, unreachable, or kept the call waiting past its
 * deadline), or it answered that it failed itself (a 5xx). The store's
 * refusal of the call (a key it does not hold, keys it does not take) is
 * not this, nor is a failure of what an upload reads from.
 */
export function storeUnavailable(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("name" in current && current.name === "TimeoutError") return true;
    if (
      "code" in current &&
      typeof current.code === "string" &&
      NO_ANSWER.has(current.code)
    ) {
      return true;
    }
    if ("$fault" in current && current.$fault === "server") return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

/** The pieces a buffer is sent in, each one a sign that the store keeps up. */
const SLICE_BYTES = 65_536;
/** Time to open a TCP/TLS socket to the endpoint. */
const CONNECT_TIMEOUT_MS = ceilingOf("timeout.object_store_connect_ms");

/**
 * Any S3-compatible service: AWS, Scaleway, OVH, Ceph, Garage, SeaweedFS,
 * RustFS. Path-style addressing, so a bucket name needs no DNS entry.
 * Checksums are sent only where S3 requires them: the SDK's default adds
 * trailing checksums to streamed uploads, which many compatible services
 * refuse. The length of every upload is still fixed in advance.
 */
export class S3Store implements FileStore {
  readonly driver = "s3" as const;
  private readonly client: S3Client;

  constructor(private readonly config: S3Config) {
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      maxAttempts: 3,
      requestHandler: new NodeHttpHandler({
        connectionTimeout: CONNECT_TIMEOUT_MS,
        requestTimeout: SILENCE_MS,
      }),
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
    });
  }

  /**
   * A failure of a call to the store, as a person is told it: a store
   * that could not serve it is `storage_unavailable`, the store's own
   * error kept as its cause for the log. Anything else stays what it was.
   */
  private failure(error: unknown): unknown {
    if (!storeUnavailable(error)) return error;
    this.config.onUnavailable?.();
    return new AppError("storage_unavailable", { cause: error });
  }

  /** What every upload asks of the service's encryption. */
  private get encryption() {
    const { serverSideEncryption, kmsKeyId } = this.config;
    if (!serverSideEncryption) return {};
    return {
      ServerSideEncryption: serverSideEncryption,
      ...(serverSideEncryption === "aws:kms" && kmsKeyId
        ? { SSEKMSKeyId: kmsKeyId }
        : {}),
    };
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.putFile(key, {
      body: Readable.from(slices(body)),
      size: body.length,
      contentType,
    });
  }

  async putFile(key: string, file: StoredFile): Promise<void> {
    assertFileKey(key);
    const silence = new Silence(SILENCE_MS);
    const body = Readable.from(
      touching(exactBytes(file.body, file.size), silence),
    );
    // The SDK pipes the body into the request without watching it: a
    // body that fails would leave the request waiting for its bytes.
    let fail: (error: Error) => void = () => undefined;
    const failed = new Promise<never>((_resolve, reject) => {
      fail = reject;
    });
    failed.catch(() => undefined);
    const onError = (error: Error) => {
      silence.abort(error);
      fail(error);
    };
    body.once("error", onError);
    try {
      await Promise.race([
        this.client
          .send(
            new PutObjectCommand({
              Bucket: this.config.bucket,
              Key: key,
              Body: body,
              ContentLength: file.size,
              ContentType: file.contentType,
              ...this.encryption,
            }),
            { abortSignal: silence.signal },
          )
          .catch((error: unknown) => {
            throw this.failure(error);
          }),
        failed,
      ]);
    } finally {
      silence.end();
      body.off("error", onError);
      body.destroy();
    }
  }

  /**
   * The file as it streams from the store: the wait for its answer and each
   * wait for its next bytes are bounded, the whole read is not.
   */
  async open(key: string) {
    assertFileKey(key);
    const silence = new Silence(SILENCE_MS);
    let response;
    try {
      response = await this.client.send(
        new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
        { abortSignal: silence.signal },
      );
    } catch (error) {
      if (error instanceof NoSuchKey) return undefined;
      throw this.failure(error);
    } finally {
      silence.end();
    }
    if (!(response.Body instanceof Readable)) return undefined;
    const body = untilSilent(response.Body, SILENCE_MS, (error) =>
      this.failure(error),
    );
    return {
      body: Readable.from(body, { objectMode: false }),
      contentType: response.ContentType ?? "application/octet-stream",
      size: response.ContentLength ?? 0,
    };
  }

  async delete(key: string): Promise<void> {
    assertFileKey(key);
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }),
        { abortSignal: AbortSignal.timeout(SILENCE_MS) },
      );
    } catch (error) {
      throw this.failure(error);
    }
  }

  async *list(): AsyncIterable<FileEntry> {
    let token: string | undefined;
    do {
      let page;
      try {
        page = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.config.bucket,
            ContinuationToken: token,
          }),
          { abortSignal: AbortSignal.timeout(SILENCE_MS) },
        );
      } catch (error) {
        // A bucket not created yet holds no files.
        if (error instanceof NoSuchBucket) return;
        throw this.failure(error);
      }
      for (const item of page.Contents ?? []) {
        if (!item.Key || !FILE_KEY.test(item.Key)) continue;
        yield {
          key: item.Key,
          size: item.Size ?? 0,
          modifiedAt: item.LastModified ?? new Date(),
        };
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  /** A failed upload stores no object: nothing is ever left behind. */
  tidy(_before: Date): Promise<number> {
    return Promise.resolve(0);
  }

  /**
   * Creates the bucket when the store answers that it is missing. Health
   * asks this while its page waits: the store has the time it takes to be
   * reached to answer, and one that cannot serve is said to be so, with no
   * bucket asked for.
   */
  async check(): Promise<void> {
    try {
      await this.client.send(
        new HeadBucketCommand({ Bucket: this.config.bucket }),
        { abortSignal: AbortSignal.timeout(CONNECT_TIMEOUT_MS) },
      );
    } catch (error) {
      if (storeUnavailable(error)) throw this.failure(error);
      try {
        await this.client.send(
          new CreateBucketCommand({ Bucket: this.config.bucket }),
          { abortSignal: AbortSignal.timeout(SILENCE_MS) },
        );
      } catch (created) {
        throw this.failure(created);
      }
    }
  }
}

/** A buffer as the pieces a request sends it in, without copying it. */
function* slices(bytes: Buffer): Generator<Buffer> {
  for (let at = 0; at < bytes.length; at += SLICE_BYTES) {
    yield bytes.subarray(at, at + SLICE_BYTES);
  }
}
