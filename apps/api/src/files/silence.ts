/**
 * How a transfer with the object store is bounded: by how long the store
 * keeps it waiting, never by how long it takes. A file of any size streams
 * for as long as the store keeps up, and as slowly as the person on the
 * other side reads; a store that stops answering ends it.
 */
import type { Readable } from "node:stream";

/** Why a call was ended: the store kept it waiting `ms`. */
export function storeSilent(ms: number): DOMException {
  return new DOMException(
    `The object store kept a call waiting ${String(ms)} ms`,
    "TimeoutError",
  );
}

/**
 * A deadline that starts again each time the store moves (`touch`), and
 * stops while the call waits on something else (`hold`): the bytes of an
 * upload that its own source is slow to give. Its signal aborts the call
 * once the store kept it waiting `ms`; `end` once the call is settled.
 */
export class Silence {
  private readonly controller = new AbortController();
  private timer: NodeJS.Timeout | undefined;
  private ended = false;

  constructor(private readonly ms: number) {
    this.touch();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  touch(): void {
    clearTimeout(this.timer);
    if (this.ended) return;
    this.timer = setTimeout(() => {
      this.controller.abort(storeSilent(this.ms));
    }, this.ms);
  }

  hold(): void {
    clearTimeout(this.timer);
  }

  /** Ends the call now, for a reason of the caller's own. */
  abort(reason: unknown): void {
    this.end();
    this.controller.abort(reason);
  }

  end(): void {
    this.ended = true;
    clearTimeout(this.timer);
  }
}

/**
 * The chunks of an upload's body for a request that asks for the next as
 * the store takes the last: the store is waited on from a chunk given to
 * the next one asked for, and once the last is given, for its answer. The
 * time the source takes to give a chunk is not the store's.
 */
export async function* touching<T>(
  source: AsyncIterable<T>,
  silence: Silence,
): AsyncGenerator<T> {
  const chunks = source[Symbol.asyncIterator]();
  try {
    for (;;) {
      silence.hold();
      const next = await chunks.next();
      silence.touch();
      if (next.done) return;
      yield next.value;
    }
  } finally {
    await chunks.return?.();
  }
}

/**
 * The bytes of a download, each wait for the store's next bytes bounded by
 * `ms`. While the reader takes its time between two reads the store is not
 * waited on, and nothing is counted. A failure is what `failure` makes of
 * it. The body is let go however the reading ends.
 */
export async function* untilSilent(
  body: Readable,
  ms: number,
  failure: (error: unknown) => unknown,
): AsyncGenerator<Buffer> {
  const chunks = body[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  try {
    for (;;) {
      let next: IteratorResult<Buffer>;
      try {
        next = await within(chunks.next(), ms);
      } catch (error) {
        throw failure(error);
      }
      if (next.done) return;
      yield next.value;
    }
  } finally {
    body.destroy();
  }
}

async function within<T>(waited: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(storeSilent(ms));
    }, ms);
  });
  try {
    return await Promise.race([waited, late]);
  } finally {
    clearTimeout(timer);
  }
}
