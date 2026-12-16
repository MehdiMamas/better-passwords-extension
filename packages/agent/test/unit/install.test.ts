import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHROMIUM_ID, FIREFOX_ID, HOST_NAME, install, plan, uninstall } from "../../src/install.ts";
import { relayKey, socketPath, tokenPath } from "../../src/paths.ts";

/** A made-up home with Chrome, Brave (reads Chrome's folder) and Firefox. */
function home() {
  const dir = mkdtempSync(join(tmpdir(), "bpa-"));
  const support = join(dir, "Library", "Application Support");
  for (const d of ["Google/Chrome", "BraveSoftware/Brave-Browser", "Firefox"]) {
    mkdirSync(join(support, d), { recursive: true });
    writeFileSync(join(support, d, "Local State"), "{}");
  }
  const from = join(dir, "bp-agent-build");
  writeFileSync(from, "#!/bin/sh\n");
  return { dir, support, from, env: { BP_AGENT_HOME: dir } };
}

describe("install on macOS", () => {
  it("--dry-run says what it would do and changes nothing", () => {
    const h = home();
    const lines = install(plan({ platform: "darwin", env: h.env, from: h.from }), true);
    const bin = join(h.support, "Better Passwords", "bin", "bp-agent");
    expect(lines).toEqual([
      `would copy to ${bin}`,
      `would write ${join(h.support, "Google/Chrome", "NativeMessagingHosts", `${HOST_NAME}.json`)}`,
      `would write ${join(h.support, "Mozilla", "NativeMessagingHosts", `${HOST_NAME}.json`)}`,
    ]);
    expect(existsSync(bin)).toBe(false);
    expect(existsSync(join(h.support, "Mozilla"))).toBe(false);
  });

  it("copies the binary and writes each browser's manifest, then uninstall removes exactly those", () => {
    const h = home();
    const steps = plan({ platform: "darwin", env: h.env, from: h.from });
    install(steps, false);
    const bin = join(h.support, "Better Passwords", "bin", "bp-agent");
    expect(readFileSync(bin, "utf8")).toBe("#!/bin/sh\n");
    const chrome = JSON.parse(
      readFileSync(join(h.support, "Google/Chrome/NativeMessagingHosts", `${HOST_NAME}.json`), "utf8"),
    );
    expect(chrome).toMatchObject({
      name: HOST_NAME,
      path: bin,
      type: "stdio",
      allowed_origins: [`chrome-extension://${CHROMIUM_ID}/`],
    });
    const firefox = JSON.parse(
      readFileSync(join(h.support, "Mozilla/NativeMessagingHosts", `${HOST_NAME}.json`), "utf8"),
    );
    expect(firefox).toMatchObject({ path: bin, allowed_extensions: [FIREFOX_ID] });
    expect(firefox.allowed_origins).toBeUndefined();

    expect(uninstall(steps, true)).toHaveLength(3);
    expect(uninstall(steps, false)).toHaveLength(3);
    expect(existsSync(bin)).toBe(false);
    expect(existsSync(join(h.support, "Google/Chrome/NativeMessagingHosts", `${HOST_NAME}.json`))).toBe(false);
    expect(uninstall(steps, false)).toEqual([]);
  });

  it("skips browsers that aren't installed", () => {
    const dir = mkdtempSync(join(tmpdir(), "bpa-"));
    expect(plan({ platform: "darwin", env: { BP_AGENT_HOME: dir }, from: "x" })).toHaveLength(1);
  });
});

describe("install on Windows", () => {
  it("writes both manifests beside the binary and registers each browser's key", () => {
    const env = { LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local", BP_AGENT_HOME: "C:\\Users\\me" };
    const steps = plan({ platform: "win32", env, from: "bp-agent.exe" });
    const keys = steps.flatMap((s) => (s.do === "regset" ? [s.key] : []));
    expect(keys).toContain(`HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`);
    expect(keys).toContain(`HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${HOST_NAME}`);
    const calls: string[][] = [];
    const lines = install(steps, true, (...a) => void calls.push(a.map(String)));
    expect(lines.length).toBe(steps.length);
    expect(calls).toEqual([]);
  });
});

describe("paths", () => {
  it("puts the socket and token where the brief says, per system", () => {
    const env = { BP_AGENT_HOME: "/h", USERNAME: "me", XDG_RUNTIME_DIR: "/run/user/1" };
    expect(socketPath("darwin", env)).toBe(
      join("/", "h", "Library", "Application Support", "Better Passwords", "agent.sock"),
    );
    expect(tokenPath("darwin", env)).toBe(
      join("/", "h", "Library", "Application Support", "Better Passwords", "agent-token"),
    );
    expect(socketPath("linux", env)).toBe(join("/", "run", "user", "1", "better-passwords", "agent.sock"));
    expect(socketPath("linux", { BP_AGENT_HOME: "/h" })).toBe(
      join("/", "h", ".config", "better-passwords", "agent.sock"),
    );
    expect(tokenPath("linux", env)).toBe(join("/", "h", ".config", "better-passwords", "agent-token"));
    // the pipe is named after the user's private relay key, not their (guessable) name
    const home = mkdtempSync(join(tmpdir(), "bp-paths-"));
    const pipe = socketPath("win32", { BP_AGENT_HOME: home, APPDATA: home, USERNAME: "me" });
    expect(pipe).toMatch(/^\\\\\.\\pipe\\better-passwords-agent-[0-9a-f]{32}$/);
    expect(socketPath("win32", { BP_AGENT_HOME: home, APPDATA: home })).toBe(pipe);
    expect(relayKey("win32", { APPDATA: home })).toMatch(/^[0-9a-f]{64}$/);
    // an empty key file (a crash in an older version) is replaced, never used as the key
    const broken = mkdtempSync(join(tmpdir(), "bp-paths-"));
    mkdirSync(join(broken, "Better Passwords"));
    writeFileSync(join(broken, "Better Passwords", "relay-key"), "");
    const fixed = relayKey("win32", { APPDATA: broken });
    expect(fixed).toMatch(/^[0-9a-f]{64}$/);
    expect(relayKey("win32", { APPDATA: broken })).toBe(fixed);
    if (process.platform !== "win32")
      expect(statSync(join(home, "Better Passwords", "relay-key")).mode & 0o077).toBe(0);
    expect(tokenPath("win32", { APPDATA: "C:\\A" })).toContain("Better Passwords");
  });
});
