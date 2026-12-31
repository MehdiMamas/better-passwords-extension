// Agent sign-in's link to the local agent program: the client list it keeps (only a token's hash),
// the sites it accepts, and the native port it opens only while the switch is on. Tokens are made up.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Accounts } from "../../src/accounts/registry.ts";
import { AGENT_HOST, AgentBridge, exactOrigin, sha256 } from "../../src/background/agent-bridge.ts";

type Listener = (message: unknown) => void;

function fakeBrowser() {
  const store: Record<string, unknown> = {};
  const changeListeners: ((changes: Record<string, unknown>, area: string) => void)[] = [];
  const posted: unknown[] = [];
  const ports: { onMessage: Listener[]; onDisconnect: (() => void)[]; disconnected: boolean }[] = [];
  const connectNative = vi.fn((_name: string) => {
    const state = { onMessage: [] as Listener[], onDisconnect: [] as (() => void)[], disconnected: false };
    ports.push(state);
    return {
      postMessage: (m: unknown) => posted.push(m),
      disconnect: () => {
        state.disconnected = true;
      },
      onMessage: { addListener: (l: Listener) => state.onMessage.push(l) },
      onDisconnect: { addListener: (l: () => void) => state.onDisconnect.push(l) },
    };
  });
  const existing = (globalThis as { browser?: Record<string, unknown> }).browser;
  (globalThis as { browser?: unknown }).browser = {
    ...existing,
    runtime: { connectNative, lastError: undefined },
    storage: {
      local: {
        get: async (key: string) => ({ [key]: structuredClone(store[key]) }),
        set: async (items: Record<string, unknown>) => {
          Object.assign(store, structuredClone(items));
          for (const l of changeListeners) l(Object.fromEntries(Object.keys(items).map((k) => [k, {}])), "local");
        },
      },
      onChanged: { addListener: (l: (typeof changeListeners)[number]) => changeListeners.push(l) },
    },
  };
  return { store, posted, ports, connectNative };
}

const accounts = {
  anyUnlocked: true,
  logins: async () => [],
  credential: async () => ({ username: "", password: "" }),
};

const notify = vi.fn<(title: string, message: string) => void>();

function bridge(over: Partial<ConstructorParameters<typeof AgentBridge>[0]> = {}) {
  return new AgentBridge({
    tabUrl: async () => undefined,
    tabs: async () => [],
    pageAccount: async () => undefined,
    accounts: accounts as unknown as Pick<
      Accounts,
      "logins" | "credential" | "anyUnlocked" | "oneTimeCodes" | "oneTimeCode" | "passkeys"
    >,
    fill: async () => false,
    save: async () => "no_account",
    fillCode: async () => false,
    notify,
    ...over,
  });
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("agent bridge", () => {
  let b: ReturnType<typeof fakeBrowser>;
  beforeEach(() => {
    b = fakeBrowser();
    notify.mockClear();
  });

  it("stores the any-site switch per client, off until turned on", async () => {
    const agents = bridge();
    const { id } = await agents.addClient("Codex");
    expect((await agents.view()).clients[0]).toMatchObject({ allSites: false });
    await agents.setPermissions(id, { allSites: true });
    expect((await agents.view()).clients[0]).toMatchObject({ allSites: true });
    await agents.setPermissions(id, { allSites: false });
    expect((await agents.view()).clients[0]).toMatchObject({ allSites: false });
  });

  it("shows a notification for each agent fill, without a username or password, and none on failure", async () => {
    const login = { ref: "r1", username: "alice-synthetic", elsewhere: false };
    const agents = bridge({
      tabUrl: async () => "https://example.com/login",
      accounts: {
        anyUnlocked: true,
        logins: async () => [login],
        credential: async () => ({ username: "alice-synthetic", password: "pw-SECRET-synthetic" }),
      } as unknown as Accounts,
      fill: async () => true,
    });
    await agents.start();
    const { id, token } = await agents.addClient("Claude Code");
    await agents.setOrigins(id, ["https://example.com"]);
    await agents.setEnabled(true);
    await vi.waitFor(() => expect(b.ports).toHaveLength(1));
    const port = b.ports[0] as (typeof b.ports)[number];
    const ask = async (hid: number, request: Record<string, unknown>) => {
      for (const l of port.onMessage) l({ hid, request: { token, ...request } });
      await vi.waitFor(() => expect(b.posted.some((m) => (m as { hid?: number }).hid === hid)).toBe(true));
      return (b.posted.find((m) => (m as { hid?: number }).hid === hid) as { reply: { logins: { choice: string }[] } })
        .reply;
    };
    const listed = await ask(1, { op: "logins", tabId: 1, origin: "https://example.com" });
    expect(notify).not.toHaveBeenCalled();
    const choice = listed.logins[0]?.choice;
    expect(await ask(2, { op: "sign_in", tabId: 1, origin: "https://example.com", choice })).toMatchObject({
      ok: true,
    });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith("Agent signed in", "Claude Code on https://example.com");
    expect(JSON.stringify(notify.mock.calls)).not.toMatch(/alice-synthetic|pw-SECRET/);
    // a refused request (a stale choice) shows nothing
    expect(await ask(3, { op: "sign_in", tabId: 1, origin: "https://example.com", choice })).toMatchObject({
      ok: false,
    });
    await settle();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("arms a passkey and notifies on its use without the username or credential", async () => {
    const agents = bridge({
      tabUrl: async () => "https://example.com/login",
      accounts: {
        anyUnlocked: true,
        passkeys: async () => [{ ref: "r", username: "alice-synthetic", credentialId: "cred-SECRET" }],
      } as unknown as Accounts,
    });
    await agents.start();
    const { id, token } = await agents.addClient("Claude Code");
    await agents.setOrigins(id, ["https://example.com"]);
    await agents.setPermissions(id, { passkeys: true });
    await agents.setEnabled(true);
    await vi.waitFor(() => expect(b.ports).toHaveLength(1));
    const port = b.ports[0] as (typeof b.ports)[number];
    for (const l of port.onMessage) {
      l({ hid: 1, request: { token, op: "passkey", tabId: 1, origin: "https://example.com" } });
    }
    await vi.waitFor(() => expect(b.posted.some((m) => (m as { hid?: number }).hid === 1)).toBe(true));
    expect(b.posted.find((m) => (m as { hid?: number }).hid === 1)).toMatchObject({ reply: { ok: true, armed: true } });
    expect(notify).not.toHaveBeenCalled();
    const report = await agents.claimPasskey(1, "https://example.com", 1);
    expect(report).toBeTypeOf("function");
    // claimed but not signed yet: nothing to tell the user
    await settle();
    expect(notify).not.toHaveBeenCalled();
    if (report) report();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith("Agent used a passkey", "Claude Code on https://example.com");
    expect(JSON.stringify(notify.mock.calls)).not.toMatch(/alice-synthetic|cred-SECRET/);
    expect((await agents.view()).clients[0]).toMatchObject({ passkeys: true });
  });

  it("shows no passkey notification when signing failed after the claim", async () => {
    const agents = bridge({
      tabUrl: async () => "https://example.com/login",
      accounts: { anyUnlocked: true, passkeys: async () => [{ ref: "r" }] } as unknown as Accounts,
    });
    await agents.start();
    const { id, token } = await agents.addClient("Claude Code");
    await agents.setOrigins(id, ["https://example.com"]);
    await agents.setPermissions(id, { passkeys: true });
    await agents.setEnabled(true);
    await vi.waitFor(() => expect(b.ports).toHaveLength(1));
    for (const l of (b.ports[0] as (typeof b.ports)[number]).onMessage) {
      l({ hid: 1, request: { token, op: "passkey", tabId: 1, origin: "https://example.com" } });
    }
    await vi.waitFor(() => expect(b.posted.some((m) => (m as { hid?: number }).hid === 1)).toBe(true));
    const report = await agents.claimPasskey(1, "https://example.com", 1);
    if (report) report(new Error("signing failed"));
    await settle();
    expect(notify).not.toHaveBeenCalled();
    expect((await agents.view()).activity[0]).toMatchObject({ op: "passkey", outcome: "declined" });
  });

  it("keeps only a new client's token hash, and never shows either again", async () => {
    const agents = bridge();
    const { id, token } = await agents.addClient("Claude Code");
    expect(token.startsWith(`${id}.`)).toBe(true);
    expect(id).toMatch(/^claude-code-[0-9a-f]{6}$/);
    const stored = JSON.stringify(b.store);
    expect(stored).not.toContain(token);
    expect(stored).toContain(await sha256(token));
    const view = JSON.stringify(await agents.view());
    expect(view).not.toContain(token);
    expect(view).not.toContain(await sha256(token));
  });

  it("accepts exact https sites and refuses anything else", async () => {
    expect(exactOrigin("github.com")).toBe("https://github.com");
    expect(exactOrigin("https://github.com/login")).toBe("https://github.com");
    for (const bad of [
      "http://github.com",
      "https://*.github.com",
      "https://user:pw@github.com",
      "localhost",
      "nope",
    ]) {
      expect(exactOrigin(bad)).toBeUndefined();
    }
    const agents = bridge();
    const { id } = await agents.addClient("Codex");
    expect(await agents.setOrigins(id, ["github.com", "https://github.com"])).toEqual(["https://github.com"]);
    await expect(agents.setOrigins(id, ["http://github.com"])).rejects.toThrow(/https/);
  });

  it("opens the port only while on, says which profile it is, and answers through AgentSignIn", async () => {
    const agents = bridge();
    await agents.start();
    expect(b.connectNative).not.toHaveBeenCalled();

    const { token } = await agents.addClient("Claude Code");
    await agents.setEnabled(true);
    await vi.waitFor(() => expect(b.posted).toHaveLength(1));
    expect(b.connectNative).toHaveBeenCalledWith(AGENT_HOST);
    const profile = (await agents.view()).profile;
    expect(b.posted[0]).toEqual({ type: "hello", profile: profile.id, name: profile.name });

    const port = b.ports[0] as (typeof b.ports)[number];
    for (const l of port.onMessage) l({ hid: 7, request: { token, op: "status" } });
    for (const l of port.onMessage) l({ request: { token, op: "status" } });
    await vi.waitFor(() => expect(b.posted).toHaveLength(2));
    await settle();
    expect(b.posted.slice(1)).toEqual([{ hid: 7, reply: { ok: true, op: "status", locked: false } }]);

    await agents.setEnabled(false);
    await vi.waitFor(() => expect(port.disconnected).toBe(true));
  });

  it("refuses a revoked client's token at once", async () => {
    const agents = bridge();
    await agents.start();
    const { id, token } = await agents.addClient("Claude Code");
    await agents.setEnabled(true);
    await vi.waitFor(() => expect(b.ports).toHaveLength(1));
    await agents.removeClient(id);
    const port = b.ports[0] as (typeof b.ports)[number];
    for (const l of port.onMessage) l({ hid: 1, request: { token, op: "status" } });
    await vi.waitFor(() => expect(b.posted.some((m) => (m as { hid?: number }).hid === 1)).toBe(true));
    expect(b.posted.at(-1)).toEqual({ hid: 1, reply: { ok: false, error: "unauthorized" } });
  });

  it("keeps real events when a local process floods it with tokenless requests", async () => {
    const agents = bridge();
    await agents.start();
    const { token } = await agents.addClient("Claude Code");
    await agents.setEnabled(true);
    await vi.waitFor(() => expect(b.ports).toHaveLength(1));
    const port = b.ports[0] as (typeof b.ports)[number];
    // a real sign-in first, then the flood
    for (const l of port.onMessage) l({ hid: 999, request: { token, op: "status" } });
    await vi.waitFor(async () => expect((await agents.view()).activity.some((e) => e.outcome === "ok")).toBe(true));
    for (let hid = 1; hid <= 300; hid++)
      for (const l of port.onMessage) l({ hid, request: { token: "x.y", op: "status" } });
    await vi.waitFor(() => expect(b.posted.filter((m) => (m as { hid?: number }).hid === 300)).toHaveLength(1));
    await settle();
    const { activity } = await agents.view();
    expect(activity.some((e) => e.outcome === "ok")).toBe(true);
    expect(activity.filter((e) => e.outcome !== "ok").length).toBeLessThanOrEqual(20);
  });
});
