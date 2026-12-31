// The real program: a host started the way a browser does, and the CLI talking to it.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NativeDecoder, nativeFrame } from "../../src/framing.ts";

const main = join(import.meta.dirname, "../../src/main.ts");
/** The CLI, run async: the fake extension lives in this process, so it must not block. */
const cli = (env: NodeJS.ProcessEnv, args: string[], input = "") =>
  new Promise<{ status: number | null; stdout: string }>((resolve) => {
    const p = spawn("bun", [main, ...args], { env });
    let stdout = "";
    p.stdout.on("data", (c) => {
      stdout += c;
    });
    p.stdin.end(input);
    p.on("close", (status) => resolve({ status, stdout }));
  });
const kids: ChildProcess[] = [];
afterEach(() => {
  for (const k of kids.splice(0)) k.kill();
});

describe("bp-agent as a process", () => {
  it("relays `bp-agent status` to a fake extension on the host's stdio", async () => {
    const home = mkdtempSync(join(tmpdir(), "bpa-"));
    const env = { ...process.env, BP_AGENT_HOME: home, BP_AGENT_SOCKET: join(home, "s.sock") };
    const host = spawn("bun", [main, "chrome-extension://ocongmkplhijgajnipnhhggfcjfdilgj/"], { env });
    kids.push(host);
    const seen: { hid: number; request: Record<string, unknown> }[] = [];
    const dec = new NativeDecoder();
    host.stdout.on("data", (c: Buffer) => {
      for (const m of dec.push(c) as typeof seen) {
        seen.push(m);
        host.stdin.write(nativeFrame({ hid: m.hid, reply: { ok: true, op: "status", locked: false } }, 1e6) as Buffer);
      }
    });
    host.stdin.on("error", () => {});
    host.stdin.write(nativeFrame({ type: "hello", profile: "p", name: "Chrome" }, 1e6) as Buffer);

    await cli(env, ["token", "set"], "tok-123\n");
    // the host needs a moment to start and read the hello
    let r = await cli(env, ["status"]);
    for (let i = 0; i < 40 && r.status !== 0; i++) r = await cli(env, ["status"]);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, op: "status", locked: false });
    // the token travels to the extension in the request, never in argv
    expect(seen.at(-1)?.request).toEqual({ op: "status", token: "tok-123" });
    expect((await cli(env, ["token", "clear"])).status).toBe(0);
    expect(JSON.parse((await cli(env, ["status"])).stdout)).toEqual({ ok: false, error: "no_token" });
  });

  it("says not_running and exits 1 when no host is listening", async () => {
    const home = mkdtempSync(join(tmpdir(), "bpa-"));
    const env = { ...process.env, BP_AGENT_HOME: home, BP_AGENT_SOCKET: join(home, "none.sock") };
    await cli(env, ["token", "set"], "t\n");
    const r = await cli(env, ["status"]);
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout)).toEqual({ ok: false, error: "not_running" });
  });
});
