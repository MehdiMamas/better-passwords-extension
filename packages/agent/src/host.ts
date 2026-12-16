// The native-messaging host. It relays requests from local clients (the CLI, the MCP server) to the
// extension and replies back, and decides nothing: tokens, sites and filling are the extension's.
// With several browsers or profiles, each launches its own host: the first binds the endpoint
// (primary); the others connect to it as peers and relay for their own extension. Request and
// reply bodies hold tokens and usernames, so nothing here logs them.

import { createHash, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, unlinkSync } from "node:fs";
import net from "node:net";
import { dirname } from "node:path";
import type { Readable, Writable } from "node:stream";
import {
  FramingError,
  LineDecoder,
  line,
  MAX_CLIENT_LINE,
  MAX_FROM_EXTENSION,
  NativeDecoder,
  nativeFrame,
} from "./framing.ts";
import { runOp } from "./ops.ts";

export interface HostOptions {
  input: Readable;
  output: Writable;
  /** A Unix socket path or a Windows pipe name. */
  endpoint: string;
  timeoutMs?: number;
  retryMs?: number;
  maxInflight?: number;
  maxClients?: number;
  /** The per-user relay key (paths.ts relayKey): a peer host proves with it that it is one. */
  relayKey: string;
  /** Called once, when the browser closed our stdin or sent something malformed. */
  onExit?: () => void;
}

interface Info {
  profile: string;
  name: string;
}

interface Conn {
  sock: net.Socket;
  dec: LineDecoder;
  peer?: Info;
}

type Target = "local" | Conn;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const label = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 128;
const info = (m: Obj): Info | undefined =>
  label(m.profile) && label(m.name) ? { profile: m.profile, name: m.name } : undefined;

const digest = (s: unknown) => createHash("sha256").update(String(s)).digest();
const sameKey = (a: unknown, b: string) => typeof a === "string" && timingSafeEqual(digest(a), digest(b));

const connectOnce = (endpoint: string) =>
  new Promise<net.Socket | undefined>((resolve) => {
    const sock = net.connect(endpoint);
    sock.once("connect", () => resolve(sock));
    sock.once("error", () => resolve(undefined));
  });

export class Host {
  readonly #o: Required<Omit<HostOptions, "onExit">> & Pick<HostOptions, "onExit">;
  readonly #native = new NativeDecoder();
  readonly #conns = new Set<Conn>();
  readonly #pending = new Map<number, { target: Target; done: (r: Obj) => void; timer: NodeJS.Timeout }>();
  #local: Info | undefined;
  #server: net.Server | undefined;
  #upstream: net.Socket | undefined;
  #retry: NodeJS.Timeout | undefined;
  #hid = 0;
  #stopped = false;

  constructor(options: HostOptions) {
    this.#o = { timeoutMs: 90_000, retryMs: 2_000, maxInflight: 16, maxClients: 32, ...options };
  }

  get role(): "primary" | "peer" | "none" {
    return this.#server?.listening ? "primary" : this.#upstream ? "peer" : "none";
  }

  async start(): Promise<void> {
    const { input } = this.#o;
    input.on("data", (chunk: Buffer) => {
      try {
        for (const m of this.#native.push(chunk)) this.#fromExtension(m);
      } catch (e) {
        if (!(e instanceof FramingError)) throw e;
        void this.stop();
      }
    });
    input.on("end", () => void this.stop());
    input.on("close", () => void this.stop());
    input.on("error", () => void this.stop());
    this.#o.output.on("error", () => void this.stop());
    await this.#bind();
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    clearTimeout(this.#retry);
    const owned = this.#server?.listening;
    for (const p of this.#pending.values()) clearTimeout(p.timer);
    for (const c of this.#conns) c.sock.destroy();
    this.#upstream?.destroy();
    if (this.#server) await new Promise<void>((r) => this.#server?.close(() => r()));
    if (owned && !this.#o.endpoint.startsWith("\\\\")) {
      try {
        unlinkSync(this.#o.endpoint);
      } catch {}
    }
    this.#o.onExit?.();
  }

  // --- binding: primary or peer ---

  async #bind(): Promise<void> {
    if (this.#stopped) return;
    const { endpoint } = this.#o;
    const pipe = endpoint.startsWith("\\\\");
    try {
      if (!pipe) {
        const dir = dirname(endpoint);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        chmodSync(dir, 0o700);
      }
    } catch {
      return this.#later();
    }
    const server = net.createServer((sock) => this.#accept(sock));
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(endpoint, () => resolve());
      });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") return this.#later();
      const up = await connectOnce(endpoint);
      if (up) return this.#asPeer(up);
      // nobody answers: the socket file is left over from a host that died
      try {
        if (!pipe) unlinkSync(endpoint);
      } catch {
        return this.#later();
      }
      return this.#bind();
    }
    if (!pipe) chmodSync(endpoint, 0o600);
    server.on("error", () => {});
    this.#server = server;
    if (this.#stopped) void this.stop();
  }

  #later(): void {
    // jitter, so peers that all lost the primary at once don't race for the socket in step
    this.#retry = setTimeout(() => void this.#bind(), this.#o.retryMs + Math.random() * this.#o.retryMs * 0.25);
  }

  #asPeer(sock: net.Socket): void {
    const dec = new LineDecoder(MAX_FROM_EXTENSION);
    this.#upstream = sock;
    this.#sendRole();
    sock.on("data", (chunk: Buffer) => {
      try {
        for (const l of dec.push(chunk)) {
          let m: unknown;
          try {
            m = JSON.parse(l);
          } catch {
            throw new FramingError("bad json");
          }
          // a request relayed from the primary: straight to our extension, which answers by hid
          if (isObj(m) && typeof m.hid === "number" && isObj(m.request))
            this.#toExtension({ hid: m.hid, request: m.request });
        }
      } catch {
        sock.destroy();
      }
    });
    sock.on("error", () => {});
    sock.on("close", () => {
      if (this.#upstream === sock) this.#upstream = undefined;
      if (!this.#stopped) this.#later();
    });
  }

  #sendRole(): void {
    if (this.#upstream && this.#local)
      this.#upstream.write(line({ role: "extension", key: this.#o.relayKey, ...this.#local }));
  }

  // --- the extension on our stdio ---

  #fromExtension(m: unknown): void {
    if (!isObj(m)) return;
    if (m.type === "hello") {
      const i = info(m);
      if (!i) return;
      this.#local = i;
      this.#sendRole();
      // so the extension can show "connected" before any request comes
      this.#toExtension({ type: "ready" });
    } else if (typeof m.hid === "number" && isObj(m.reply)) {
      if (this.#upstream) this.#upstream.write(line({ hid: m.hid, reply: m.reply }));
      else this.#settle(m.hid, "local", m.reply);
    } else if (typeof m.type === "string") {
      // the extension's own errands (updates, the pairing code): answered on stdio only, never
      // reachable by a local client
      void runOp(m).then(
        (reply) => reply && this.#toExtension(reply),
        () => this.#toExtension({ ok: false, error: "failed" }),
      );
    }
  }

  #toExtension(message: unknown): boolean {
    const frame = nativeFrame(message);
    if (!frame || !this.#o.output.writable) return false;
    this.#o.output.write(frame);
    return true;
  }

  // --- local clients (and peers, once they say so) ---

  #accept(sock: net.Socket): void {
    if (this.#conns.size >= this.#o.maxClients) return void sock.destroy();
    const conn: Conn = { sock, dec: new LineDecoder(MAX_CLIENT_LINE) };
    this.#conns.add(conn);
    sock.setTimeout(120_000, () => sock.destroy());
    sock.on("error", () => {});
    sock.on("close", () => {
      this.#conns.delete(conn);
      for (const [hid, p] of this.#pending)
        if (p.target === conn) this.#settle(hid, conn, { ok: false, error: "not_running" });
    });
    sock.on("data", (chunk: Buffer) => {
      try {
        for (const l of conn.dec.push(chunk)) {
          if (sock.destroyed) return;
          this.#line(conn, l);
        }
      } catch {
        sock.end(line({ ok: false, error: "bad_request" }));
      }
    });
  }

  #line(conn: Conn, text: string): void {
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch {
      throw new FramingError("bad json");
    }
    if (!isObj(m)) return void conn.sock.write(line({ ok: false, error: "bad_request" }));
    if (conn.peer || m.role === "extension") return void this.#fromPeer(conn, m);
    const { id, ...request } = m;
    if (typeof id !== "string" && typeof id !== "number")
      return void conn.sock.write(line({ ok: false, error: "bad_request" }));
    const answer = (r: Obj) => {
      if (!conn.sock.destroyed) conn.sock.write(line({ ...r, id }));
    };
    if (request.profile !== undefined && typeof request.profile !== "string")
      return void answer({ ok: false, error: "bad_request" });
    if (this.#pending.size >= this.#o.maxInflight) return void answer({ ok: false, error: "busy" });

    const exts: { info: Info; target: Target }[] = [];
    if (this.#local) exts.push({ info: this.#local, target: "local" });
    for (const c of this.#conns) if (c.peer) exts.push({ info: c.peer, target: c });
    const chosen =
      request.profile !== undefined
        ? exts.find((e) => e.info.profile === request.profile)
        : exts.length === 1
          ? exts[0]
          : undefined;
    if (!chosen) {
      if (request.profile === undefined && exts.length > 1)
        return void answer({ ok: false, error: "choose_profile", profiles: exts.map((e) => e.info) });
      return void answer({ ok: false, error: "not_running" });
    }

    const hid = ++this.#hid;
    const target = chosen.target;
    const timer = setTimeout(() => this.#settle(hid, target, { ok: false, error: "timeout" }), this.#o.timeoutMs);
    // registered before sending: the answer may come back at once
    this.#pending.set(hid, { target, done: answer, timer });
    const message = { hid, request };
    if (target === "local") {
      if (!this.#toExtension(message))
        this.#settle(hid, target, { ok: false, error: this.#o.output.writable ? "bad_request" : "not_running" });
    } else if (target.sock.destroyed) {
      this.#settle(hid, target, { ok: false, error: "not_running" });
    } else {
      target.sock.write(line(message));
    }
  }

  #fromPeer(conn: Conn, m: Obj): void {
    if (m.role === "extension") {
      const i = info(m);
      // anyone who can open the socket could claim the role and be sent other clients' tokens
      if (!i || !sameKey(m.key, this.#o.relayKey)) throw new FramingError("bad role");
      conn.peer = i;
      conn.dec.limit = MAX_FROM_EXTENSION;
      conn.sock.setTimeout(0);
    } else if (typeof m.hid === "number" && isObj(m.reply)) {
      this.#settle(m.hid, conn, m.reply);
    }
  }

  /** Answers a pending request, but only from the one it was sent to. */
  #settle(hid: number, from: Target, reply: Obj): void {
    const p = this.#pending.get(hid);
    if (!p || p.target !== from) return;
    clearTimeout(p.timer);
    this.#pending.delete(hid);
    p.done(reply);
  }
}
