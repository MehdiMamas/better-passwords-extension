import { describe, expect, it } from "vitest";
import { FramingError, LineDecoder, MAX_FROM_EXTENSION, NativeDecoder, nativeFrame } from "../../src/framing.ts";

const frame = (m: unknown) => nativeFrame(m, 10 * 1024 * 1024) as Buffer;

describe("native messaging frames", () => {
  it("reads messages however the chunks fall, split or joined", () => {
    const a = frame({ n: 1 });
    const b = frame({ n: "é" });
    const all = Buffer.concat([a, b]);
    const dec = new NativeDecoder();
    const got: unknown[] = [];
    for (const byte of all) got.push(...dec.push(Buffer.from([byte])));
    expect(got).toEqual([{ n: 1 }, { n: "é" }]);
    expect(new NativeDecoder().push(all)).toEqual([{ n: 1 }, { n: "é" }]);
  });

  it("refuses a frame larger than the browser may send, before reading its body", () => {
    const head = Buffer.alloc(4);
    head.writeUInt32LE(MAX_FROM_EXTENSION + 1, 0);
    expect(() => new NativeDecoder().push(head)).toThrow(FramingError);
  });

  it("refuses an empty frame and a body that isn't JSON", () => {
    expect(() => new NativeDecoder().push(Buffer.alloc(4))).toThrow(FramingError);
    const body = Buffer.from("nope");
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length, 0);
    expect(() => new NativeDecoder().push(Buffer.concat([head, body]))).toThrow(FramingError);
  });

  it("won't build a frame over the limit for the extension", () => {
    expect(nativeFrame({ s: "x".repeat(100) }, 50)).toBeUndefined();
    expect(nativeFrame({ s: "x" })?.readUInt32LE(0)).toBe(9);
  });
});

describe("client lines", () => {
  it("splits lines across chunks and keeps the rest for later", () => {
    const dec = new LineDecoder(100);
    expect(dec.push(Buffer.from('{"a":1}\n{"b"'))).toEqual(['{"a":1}']);
    expect(dec.push(Buffer.from(":2}\n"))).toEqual(['{"b":2}']);
  });

  it("refuses a line over the limit, finished or not", () => {
    expect(() => new LineDecoder(10).push(Buffer.alloc(11, 97))).toThrow(FramingError);
    expect(() => new LineDecoder(10).push(Buffer.from(`${"a".repeat(11)}\n`))).toThrow(FramingError);
    expect(new LineDecoder(10).push(Buffer.from(`${"a".repeat(10)}\n`))).toHaveLength(1);
  });
});
