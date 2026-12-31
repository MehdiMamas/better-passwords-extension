import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.ts";
import { type Call, readToken } from "../../src/client.ts";

type Obj = Record<string, unknown>;

/** A fake host: answers by op, and remembers what it was asked. */
function fake(answers: { tabs?: Obj[]; logins?: Obj[] }) {
  const calls: Obj[] = [];
  const call: Call = async (r) => {
    calls.push(r);
    if (r.op === "tabs") return { ok: true, op: "tabs", tabs: answers.tabs ?? [] };
    if (r.op === "logins") return { ok: true, op: "logins", logins: answers.logins ?? [] };
    return { ok: true, op: r.op as string, origin: r.origin };
  };
  return { calls, call };
}

async function run(args: string[], answers: Parameters<typeof fake>[0] = {}, stdin = "") {
  const f = fake(answers);
  const dir = mkdtempSync(join(tmpdir(), "bpa-"));
  const tokenFile = join(dir, "sub", "agent-token");
  let out = "";
  const code = await runCli(args, { call: f.call, tokenFile, readStdin: async () => stdin, out: (t) => (out += t) });
  return { code, out: out.trim() ? JSON.parse(out) : undefined, calls: f.calls, tokenFile };
}

const gh = "https://github.com";
const tab = (tabId: number, origin = gh) => ({ tabId, origin });

describe("cli: passkey arms the only tab on the origin", () => {
  it("asks the extension to arm that tab", async () => {
    const r = await run(["passkey", "--origin", gh], { tabs: [tab(4)] });
    expect(r.calls.at(-1)).toEqual({ op: "passkey", origin: gh, tabId: 4 });
    expect((await run(["passkey"])).code).toBe(1);
  });
});

describe("cli: sign-in finds the tab and the login", () => {
  it("uses the only tab on the origin and the only login", async () => {
    const r = await run(["sign-in", "--origin", gh], {
      tabs: [tab(1, "https://other.example"), tab(2)],
      logins: [{ choice: "c1", username: "me" }],
    });
    expect(r.code).toBe(0);
    expect(r.calls.at(-1)).toEqual({ op: "sign_in", origin: gh, tabId: 2, choice: "c1" });
  });

  it("lists the tabs and fails when several are on the origin", async () => {
    const r = await run(["sign-in", "--origin", gh], { tabs: [tab(1), tab(2)] });
    expect(r.code).toBe(1);
    expect(r.out).toMatchObject({ ok: false, error: "choose_tab", tabs: [tab(1), tab(2)] });
    expect(r.calls.map((c) => c.op)).toEqual(["tabs"]);
  });

  it("fails when no tab is on the origin", async () => {
    expect((await run(["sign-in", "--origin", gh], { tabs: [tab(1, "https://x.example")] })).out).toMatchObject({
      error: "no_tab",
    });
  });

  it("picks the login by username, and asks when there are several and no username", async () => {
    const logins = [
      { choice: "c1", username: "me" },
      { choice: "c2", username: "work" },
    ];
    const picked = await run(["sign-in", "--origin", gh, "--tab", "5", "--username", "work"], { logins });
    expect(picked.calls.at(-1)).toEqual({ op: "sign_in", origin: gh, tabId: 5, choice: "c2" });
    const ambiguous = await run(["sign-in", "--origin", gh, "--tab", "5"], { logins });
    expect(ambiguous.code).toBe(1);
    expect(ambiguous.out).toEqual({ ok: false, error: "choose_login", usernames: ["me", "work"] });
    expect(ambiguous.calls.map((c) => c.op)).toEqual(["logins"]);
    expect(
      (await run(["sign-in", "--origin", gh, "--tab", "5", "--username", "nobody"], { logins })).out,
    ).toMatchObject({ error: "no_login" });
  });

  it("takes a given tab and choice without looking anything up, and passes the profile on", async () => {
    const r = await run(["sign-in", "--origin", gh, "--tab", "9", "--choice", "cc", "--profile", "p"]);
    expect(r.calls).toEqual([{ op: "sign_in", origin: gh, tabId: 9, choice: "cc", profile: "p" }]);
  });

  it("exits 1 when the extension refuses", async () => {
    const call: Call = async () => ({ ok: false, error: "locked" });
    let out = "";
    const code = await runCli(["status"], { call, tokenFile: "", readStdin: async () => "", out: (t) => (out += t) });
    expect(code).toBe(1);
    expect(JSON.parse(out)).toEqual({ ok: false, error: "locked" });
  });

  it("needs an origin and a numeric tab", async () => {
    expect((await run(["logins"])).out).toMatchObject({ error: "bad_request" });
    expect((await run(["logins", "--origin", gh, "--tab", "x"])).out).toMatchObject({ error: "bad_request" });
  });
});

describe("cli: the token", () => {
  it("is read from stdin and stored for the user alone", async () => {
    const r = await run(["token", "set"], {}, "s3cret-token\n");
    expect(r.code).toBe(0);
    expect(readFileSync(r.tokenFile, "utf8").trim()).toBe("s3cret-token");
    expect(readToken(r.tokenFile)).toBe("s3cret-token");
    expect(JSON.stringify(r.out)).not.toContain("s3cret");
    if (process.platform !== "win32") expect(statSync(r.tokenFile).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === "win32")("is tightened on a file that already existed", async () => {
    const f = await run(["token", "set"], {}, "one");
    const { chmodSync } = await import("node:fs");
    chmodSync(f.tokenFile, 0o644);
    const { writeToken } = await import("../../src/client.ts");
    writeToken(f.tokenFile, "two");
    expect(statSync(f.tokenFile).mode & 0o777).toBe(0o600);
  });

  it("refuses an empty one, and clear removes it", async () => {
    expect((await run(["token", "set"], {}, "  \n")).code).toBe(1);
    const dir = mkdtempSync(join(tmpdir(), "bpa-"));
    const tokenFile = join(dir, "agent-token");
    const deps = { call: fake({}).call, tokenFile, readStdin: async () => "t", out: () => {} };
    await runCli(["token", "set"], deps);
    expect(readToken(tokenFile)).toBe("t");
    await runCli(["token", "clear"], deps);
    expect(readToken(tokenFile)).toBeUndefined();
  });
});
