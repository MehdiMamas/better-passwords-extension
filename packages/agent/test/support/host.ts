// A fake browser around a Host: it reads the host's stdout as the extension would, and answers.

import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { NativeDecoder, nativeFrame } from "../../src/framing.ts";
import { Host, type HostOptions } from "../../src/host.ts";

type Obj = Record<string, unknown>;

/** A short path (unix sockets are limited to about 100 characters). */
export const tmpEndpoint = (): string =>
  process.platform === "win32"
    ? `\\\\.\\pipe\\bpa-${randomBytes(8).toString("hex")}`
    : join(mkdtempSync(join(tmpdir(), "bpa-")), "agent.sock");

export class FakeBrowser {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  /** The `{hid, request}` messages the extension received. */
  readonly received: { hid: number; request: Obj }[] = [];
  /** What the extension answers; undefined means it stays silent. */
  answer: (request: Obj) => Obj | undefined = (r) => ({ ok: true, op: r.op });
  exited = false;
  /** The host answered the hello. */
  ready = false;
  host: Host;

  constructor(
    readonly endpoint: string,
    readonly ext: { profile: string; name: string } | undefined,
    options: Partial<HostOptions> = {},
  ) {
    const dec = new NativeDecoder();
    this.stdout.on("data", (chunk: Buffer) => {
      for (const m of dec.push(chunk) as { hid: number; request: Obj; type?: string }[]) {
        if (m.type === "ready") {
          this.ready = true;
          continue;
        }
        this.received.push(m);
        const reply = this.answer(m.request);
        if (reply) this.send({ hid: m.hid, reply });
      }
    });
    this.host = new Host({
      input: this.stdin,
      output: this.stdout,
      endpoint,
      retryMs: 30,
      relayKey: "test-relay-key",
      onExit: () => {
        this.exited = true;
      },
      ...options,
    });
  }

  send(message: unknown): void {
    const frame = nativeFrame(message, 10 * 1024 * 1024);
    if (frame) this.stdin.write(frame);
  }

  async start(): Promise<this> {
    await this.host.start();
    if (this.ext) this.send({ type: "hello", ...this.ext });
    await tick();
    return this;
  }

  /** The browser quitting. */
  async quit(): Promise<void> {
    this.stdin.end();
    await until(() => this.exited);
  }
}

export const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

export async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await tick(10);
  }
}

/** A client connection: sends raw text and collects the lines that come back. */
export async function connect(endpoint: string) {
  const sock = net.connect(endpoint);
  await new Promise((r, e) => sock.once("connect", r).once("error", e));
  let buf = "";
  const lines: Obj[] = [];
  let closed = false;
  sock.on("data", (c) => {
    buf += c.toString();
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      lines.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
    }
  });
  sock.on("close", () => {
    closed = true;
  });
  sock.on("error", () => {});
  return {
    sock,
    lines,
    get closed() {
      return closed;
    },
    write: (text: string) => sock.write(text),
    async next(): Promise<Obj> {
      const seen = lines.length;
      await until(() => lines.length > seen || closed);
      return lines[seen] ?? {};
    },
    async ask(request: Obj): Promise<Obj> {
      const seen = lines.length;
      sock.write(`${JSON.stringify(request)}\n`);
      await until(() => lines.length > seen);
      return lines[seen] ?? {};
    },
  };
}

/** One request, one reply, on a fresh connection. */
export async function ask(endpoint: string, request: Obj): Promise<Obj> {
  const c = await connect(endpoint);
  try {
    return await c.ask(request);
  } finally {
    c.sock.destroy();
  }
}
