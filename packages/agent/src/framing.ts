// The two wire formats: native messaging (4-byte little-endian length + UTF-8 JSON) with the
// browser, and one JSON object per line with local clients. Both decoders throw on anything
// oversize; the caller then closes that connection.

export const MAX_FROM_EXTENSION = 1024 * 1024;
export const MAX_TO_EXTENSION = 64 * 1024;
export const MAX_CLIENT_LINE = 64 * 1024;

export class FramingError extends Error {}

/** Splits a byte stream into native-messaging messages, however the chunks fall. */
export class NativeDecoder {
  #buf = Buffer.alloc(0);

  constructor(private readonly max = MAX_FROM_EXTENSION) {}

  push(chunk: Uint8Array): unknown[] {
    this.#buf = Buffer.concat([this.#buf, chunk]);
    const out: unknown[] = [];
    while (this.#buf.length >= 4) {
      const len = this.#buf.readUInt32LE(0);
      if (len === 0 || len > this.max) throw new FramingError("bad length");
      if (this.#buf.length < 4 + len) break;
      const body = this.#buf.subarray(4, 4 + len).toString("utf8");
      this.#buf = this.#buf.subarray(4 + len);
      try {
        out.push(JSON.parse(body));
      } catch {
        throw new FramingError("bad json");
      }
    }
    return out;
  }
}

/** One frame for the browser, or undefined when it is larger than the browser may be sent. */
export function nativeFrame(message: unknown, max = MAX_TO_EXTENSION): Buffer | undefined {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  if (body.length > max) return undefined;
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

/** Splits a byte stream into lines; `limit` may be raised once a connection proves to be a peer. */
export class LineDecoder {
  #buf = Buffer.alloc(0);

  constructor(public limit = MAX_CLIENT_LINE) {}

  push(chunk: Uint8Array): string[] {
    this.#buf = Buffer.concat([this.#buf, chunk]);
    const out: string[] = [];
    for (;;) {
      const nl = this.#buf.indexOf(10);
      if (nl < 0) break;
      if (nl > this.limit) throw new FramingError("line too long");
      out.push(this.#buf.subarray(0, nl).toString("utf8"));
      this.#buf = this.#buf.subarray(nl + 1);
    }
    if (this.#buf.length > this.limit) throw new FramingError("line too long");
    return out;
  }
}

export const line = (message: unknown): string => `${JSON.stringify(message)}\n`;
