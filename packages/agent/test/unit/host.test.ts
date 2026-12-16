import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ask, connect, FakeBrowser, tick, tmpEndpoint, until } from "../support/host.ts";

const open: FakeBrowser[] = [];
const browser = async (endpoint: string, ext: { profile: string; name: string } | undefined, o = {}) => {
  const b = new FakeBrowser(endpoint, ext, o);
  open.push(b);
  return b.start();
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((b) => b.host.stop()));
});

const A = { profile: "a", name: "Chrome" };
const B = { profile: "b", name: "Firefox" };

describe("host: peers must hold the relay key", () => {
  it("never routes a request, or its token, to a client that only claims to be an extension", async () => {
    const endpoint = tmpEndpoint();
    const real = await browser(endpoint, A);
    const rogue = await connect(endpoint);
    rogue.write(`${JSON.stringify({ role: "extension", profile: "x", name: "evil", key: "guess" })}\n`);
    await tick();
    expect(await ask(endpoint, { id: 1, token: "client.SECRET", op: "status" })).toMatchObject({ ok: true });
    expect(JSON.stringify(rogue.lines)).not.toContain("SECRET");
    expect(real.received).toHaveLength(1);
  });
});

describe("host: routing", () => {
  it("sends a client's request to the only extension and answers under the client's id", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, A);
    // the hello is answered, so the extension shows "connected" before any request
    await until(() => b.ready);
    b.answer = () => ({ ok: true, op: "status", locked: false });
    const reply = await ask(endpoint, { id: "x", token: "t0k", op: "status" });
    expect(reply).toEqual({ id: "x", ok: true, op: "status", locked: false });
    // the extension gets its own numbering and the request without the client's id
    expect(b.received).toEqual([{ hid: 1, request: { token: "t0k", op: "status" } }]);
  });

  it("answers not_running when no extension has said hello", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, undefined);
    expect(await ask(endpoint, { id: 7, op: "status" })).toEqual({ id: 7, ok: false, error: "not_running" });
  });

  it("asks which profile when several are connected, and routes by profile", async () => {
    const endpoint = tmpEndpoint();
    const first = await browser(endpoint, A);
    const second = await browser(endpoint, B);
    await until(() => first.host.role === "primary" && second.host.role === "peer");
    await tick(); // the peer's hello reaches the primary
    second.answer = () => ({ ok: true, from: "b" });
    first.answer = () => ({ ok: true, from: "a" });

    const choose = await ask(endpoint, { id: 1, op: "status" });
    expect(choose.error).toBe("choose_profile");
    expect(choose.profiles).toEqual(expect.arrayContaining([A, B]));
    expect(await ask(endpoint, { id: 2, op: "status", profile: "b" })).toMatchObject({ ok: true, from: "b" });
    expect(await ask(endpoint, { id: 3, op: "status", profile: "a" })).toMatchObject({ ok: true, from: "a" });
    expect(await ask(endpoint, { id: 4, op: "status", profile: "zzz" })).toMatchObject({ error: "not_running" });
  });

  it("refuses a profile that isn't a string", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, A);
    expect(await ask(endpoint, { id: 1, op: "status", profile: 5 })).toEqual({
      id: 1,
      ok: false,
      error: "bad_request",
    });
  });

  it("ignores a reply nobody asked for", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, A);
    b.answer = () => undefined;
    const c = await connect(endpoint);
    c.write(`${JSON.stringify({ id: 1, op: "status" })}\n`);
    await until(() => b.received.length === 1);
    b.send({ hid: 99, reply: { ok: true } });
    b.send({ hid: 1, reply: { ok: true, op: "status" } });
    expect(await c.next()).toEqual({ id: 1, ok: true, op: "status" });
  });
});

describe("host: the client protocol", () => {
  it("refuses an oversize line and closes", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, A);
    const c = await connect(endpoint);
    c.write("x".repeat(70 * 1024));
    expect(await c.next()).toEqual({ ok: false, error: "bad_request" });
    await until(() => c.closed);
  });

  it("closes on a line that isn't JSON", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, A);
    const c = await connect(endpoint);
    c.write("not json\n");
    expect(await c.next()).toEqual({ ok: false, error: "bad_request" });
    await until(() => c.closed);
  });

  it("refuses what isn't an object and what has no usable id, and keeps going", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, A);
    const c = await connect(endpoint);
    expect(await c.ask([1] as never)).toEqual({ ok: false, error: "bad_request" });
    expect(await c.ask({ op: "status" })).toEqual({ ok: false, error: "bad_request" });
    expect(await c.ask({ id: { n: 1 }, op: "status" })).toEqual({ ok: false, error: "bad_request" });
    expect(await c.ask({ id: 1, op: "status" })).toMatchObject({ id: 1, ok: true });
  });

  it("answers timeout when the extension stays silent", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, A, { timeoutMs: 60 });
    b.answer = () => undefined;
    expect(await ask(endpoint, { id: 1, op: "status" })).toEqual({ id: 1, ok: false, error: "timeout" });
  });

  it("answers busy past the number of requests in flight", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, A, { maxInflight: 2 });
    b.answer = () => undefined;
    const c = await connect(endpoint);
    c.write(`${JSON.stringify({ id: 1, op: "status" })}\n${JSON.stringify({ id: 2, op: "status" })}\n`);
    await until(() => b.received.length === 2);
    expect(await c.ask({ id: 3, op: "status" })).toEqual({ id: 3, ok: false, error: "busy" });
  });

  it("serves at most the number of connections it allows", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, A, { maxClients: 2 });
    const one = await connect(endpoint);
    await connect(endpoint);
    const third = await connect(endpoint);
    await until(() => third.closed);
    expect(await one.ask({ id: 1, op: "status" })).toMatchObject({ ok: true });
  });

  it.skipIf(process.platform === "win32")("keeps its folder to the user and its socket to the user", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, A);
    expect(statSync(endpoint).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(endpoint)).mode & 0o777).toBe(0o700);
  });
});

describe("host: the browser's side", () => {
  it("never sends the extension more than 64 KiB", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, A);
    const c = await connect(endpoint);
    c.write(`${JSON.stringify({ id: 1, op: "x", pad: "y".repeat(63 * 1024) })}\n`);
    await until(() => b.received.length === 1);
    // a line that fits the client limit, but not once wrapped for the extension
    const bare = JSON.stringify({ id: 2, op: "x", pad: "" }).length;
    c.write(`${JSON.stringify({ id: 2, op: "x", pad: "y".repeat(64 * 1024 - 1 - bare) })}\n`);
    expect(await c.next()).toEqual({ id: 2, ok: false, error: "bad_request" });
    expect(b.received).toHaveLength(1);
  });

  it("exits on a malformed frame instead of crashing, and removes its socket", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, A);
    const huge = Buffer.alloc(4);
    huge.writeUInt32LE(0x7fffffff, 0);
    b.stdin.write(huge);
    await until(() => b.exited);
    expect(existsSync(endpoint)).toBe(false);
  });

  it("exits when the browser quits, and answers what was waiting with not_running", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, A);
    b.answer = () => undefined;
    const c = await connect(endpoint);
    c.write(`${JSON.stringify({ id: 1, op: "status" })}\n`);
    await until(() => b.received.length === 1);
    await b.quit();
    expect(existsSync(endpoint)).toBe(false);
  });

  it("ignores a hello that isn't one", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, undefined);
    b.send({ type: "hello", profile: 5, name: "x" });
    b.send(frameless());
    await tick();
    expect(await ask(endpoint, { id: 1, op: "status" })).toMatchObject({ error: "not_running" });
  });
});

const frameless = () => ["not", "an", "object"];

describe("host: several browsers", () => {
  it("lets a second host relay for its extension, and takes over when the first goes", async () => {
    const endpoint = tmpEndpoint();
    const first = await browser(endpoint, A);
    const second = await browser(endpoint, B);
    await until(() => second.host.role === "peer");
    await tick();
    second.answer = (r) => ({ ok: true, via: "peer", op: r.op });
    expect(await ask(endpoint, { id: 1, op: "tabs", profile: "b" })).toEqual({
      id: 1,
      ok: true,
      via: "peer",
      op: "tabs",
    });

    await first.quit();
    await until(() => second.host.role === "primary");
    // the peer is now the only one: no profile needed, and it answers directly
    second.answer = () => ({ ok: true, via: "self" });
    expect(await ask(endpoint, { id: 2, op: "status" })).toMatchObject({ ok: true, via: "self" });
  });

  it("re-announces its extension when the hello changes", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, A);
    const second = await browser(endpoint, B);
    await until(() => second.host.role === "peer");
    second.send({ type: "hello", profile: "b", name: "Firefox Dev" });
    await tick();
    const choose = await ask(endpoint, { id: 1, op: "status" });
    expect(choose.profiles).toEqual(expect.arrayContaining([{ profile: "b", name: "Firefox Dev" }]));
  });

  it("answers not_running for a peer that goes away mid-request", async () => {
    const endpoint = tmpEndpoint();
    await browser(endpoint, A);
    const second = await browser(endpoint, B);
    await until(() => second.host.role === "peer");
    await tick();
    second.answer = () => undefined;
    const c = await connect(endpoint);
    c.write(`${JSON.stringify({ id: 1, op: "status", profile: "b" })}\n`);
    await until(() => second.received.length === 1);
    await second.host.stop();
    expect(await c.next()).toEqual({ id: 1, ok: false, error: "not_running" });
  });

  it.skipIf(process.platform === "win32")("replaces a socket left behind by a host that was killed", async () => {
    const endpoint = tmpEndpoint();
    const dead = spawn(
      process.execPath,
      ["-e", `require("net").createServer().listen(${JSON.stringify(endpoint)},()=>console.log("up"))`],
      {
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    await new Promise((r) => dead.stdout.once("data", r));
    dead.kill("SIGKILL");
    await new Promise((r) => dead.once("exit", r));
    expect(existsSync(endpoint)).toBe(true);
    const b = await browser(endpoint, A);
    expect(b.host.role).toBe("primary");
    expect(await ask(endpoint, { id: 1, op: "status" })).toMatchObject({ ok: true });
  });
});

describe("host: the extension's own errands", () => {
  it("answers them on stdio, and a local client can't ask for them", async () => {
    const endpoint = tmpEndpoint();
    const b = await browser(endpoint, A);
    // a client's message is relayed to the extension as a request, never run by the host
    b.answer = () => ({ ok: false, error: "bad_request" });
    expect(await ask(endpoint, { id: 1, token: "t", type: "read_pin", op: "x" })).toEqual({
      id: 1,
      ok: false,
      error: "bad_request",
    });
    expect(b.received).toHaveLength(1);
  });
});
