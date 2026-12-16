// Agent sign-in (issue #70): a local program the user authorized asks to sign in on a tab. Each
// refusal is paired with the same steps succeeding when nothing is wrong. Credentials are made up.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Accounts, type AccountsStore } from "../../src/accounts/registry.ts";
import type { AccountSettings, Credential } from "../../src/accounts/types.ts";
import {
  AGENT_CHOICE_MS,
  AGENT_DEFAULTS,
  AGENT_RATE_MAX,
  type AgentEvent,
  type AgentReply,
  type AgentSettings,
  AgentSignIn,
} from "../../src/background/agent-sign-in.ts";
import { MemoryAccount } from "../support/memory-account.ts";

const DEFAULTS: AccountSettings = { lockOnScreenLock: false, touchId: true, lockAfterMinutes: 0, passkeys: true };
const ORIGIN = "https://example.com";
const TOKEN = "synthetic-client-token";
const PASSWORDS = ["pw-ALICE-synthetic", "pw-OPS-synthetic", "pw-SIBLING-synthetic"];
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function memoryStore(): AccountsStore {
  let saved: Parameters<AccountsStore["save"]>[0] | undefined;
  return {
    load: async () => saved,
    save: async (accounts) => {
      saved = accounts;
    },
    legacy: async () => ({}),
  };
}

interface Options {
  settings?: AgentSettings;
  unlocked?: boolean;
  /** What the provider does when the password is read (Touch ID refused, say). */
  credential?: () => Promise<Credential>;
}

async function setup(options: Options = {}) {
  const vault = new MemoryAccount("personal", "Personal", [
    { id: "a", hostname: "example.com", username: "alice", password: PASSWORDS[0] as string },
    { id: "o", hostname: "example.com", username: "ops", password: PASSWORDS[1] as string },
    // a related domain's, which the menu offers on example.com after its own; agents never get it
    {
      id: "s",
      hostname: "example-sso.net",
      username: "sib",
      password: PASSWORDS[2] as string,
      alsoOfferedOn: ["example.com"],
    },
  ]);
  const accounts = new Accounts([{ account: vault, defaults: async () => DEFAULTS }], memoryStore());
  if (options.unlocked !== false) await vault.unlock.unlock("secret");
  if (options.credential) accounts.credential = options.credential;

  const tabs = new Map<number, string>([[1, `${ORIGIN}/login`]]);
  const fills: { tabId: number; origin: string; credential: Credential }[] = [];
  const events: AgentEvent[] = [];
  const replies: AgentReply[] = [];
  let clock = 1_000_000;
  let next = 0;
  const settings: AgentSettings = options.settings ?? {
    enabled: true,
    clients: [{ id: "claude-code", name: "Claude Code", tokenHash: sha(TOKEN), origins: [ORIGIN] }],
  };
  const agent = new AgentSignIn({
    settings: async () => settings,
    profile: "profile-1",
    tabUrl: async (id) => tabs.get(id),
    accounts,
    fill: async (tabId, origin, credential) => {
      fills.push({ tabId, origin, credential });
      return true;
    },
    audit: (e) => events.push(e),
    hash: async (t) => sha(t),
    now: () => clock,
    newChoice: () => `choice-${next++}`,
  });
  const ask = async (request: Record<string, unknown>) => {
    const reply = await agent.handle({ client: "claude-code", token: TOKEN, profile: "profile-1", ...request });
    replies.push(reply);
    return reply;
  };
  const list = () => ask({ op: "logins", tabId: 1, origin: ORIGIN });
  const choiceFor = async (username: string) => {
    const reply = await list();
    if (!reply.ok || reply.op !== "logins") throw new Error(`listing failed: ${JSON.stringify(reply)}`);
    return reply.logins.find((l) => l.username === username)?.choice as string;
  };
  return {
    agent,
    accounts,
    vault,
    tabs,
    fills,
    events,
    replies,
    settings,
    ask,
    list,
    choiceFor,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

describe("Agent sign-in", () => {
  it("is off until the user turns it on", async () => {
    expect(AGENT_DEFAULTS).toEqual({ enabled: false, clients: [] });
    const t = await setup({ settings: AGENT_DEFAULTS });
    expect(await t.ask({ op: "status" })).toEqual({ ok: false, error: "disabled" });
    expect(await t.list()).toEqual({ ok: false, error: "disabled" });
  });

  it("signs an authorized client in on an allowed origin, filling the chosen login", async () => {
    const t = await setup();
    expect(await t.ask({ op: "status" })).toEqual({ ok: true, op: "status", locked: false });
    const choice = await t.choiceFor("ops");
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({
      ok: true,
      op: "sign_in",
      origin: ORIGIN,
      filled: true,
    });
    expect(t.fills).toEqual([{ tabId: 1, origin: ORIGIN, credential: { username: "ops", password: PASSWORDS[1] } }]);
  });

  it("lists every saved login of the page so the client can choose, but none of a related site's", async () => {
    const t = await setup();
    const reply = await t.list();
    expect(reply.ok && reply.op === "logins" && reply.logins.map((l) => l.username)).toEqual(["alice", "ops"]);
  });

  it("never puts a password in a reply or an activity event, whatever is asked", async () => {
    const t = await setup();
    const choice = await t.choiceFor("alice");
    await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice });
    // asking for secrets outright: not an op
    for (const op of ["password", "credential", "export", "dump", "otp", "get"]) {
      expect(await t.ask({ op, tabId: 1, origin: ORIGIN, ref: "a" })).toEqual({ ok: false, error: "bad_request" });
    }
    const seen = JSON.stringify([t.replies, t.events]);
    for (const secret of [...PASSWORDS, TOKEN, sha(TOKEN)]) expect(seen).not.toContain(secret);
    expect(JSON.stringify(t.events)).not.toContain("alice");
  });

  it("refuses a client the user didn't authorize, or a wrong token", async () => {
    const t = await setup();
    expect(await t.agent.handle({ client: "stranger", token: TOKEN, profile: "profile-1", op: "status" })).toEqual({
      ok: false,
      error: "unauthorized",
    });
    expect(await t.ask({ op: "status", token: "guessed" })).toEqual({ ok: false, error: "unauthorized" });
    expect(await t.agent.handle({ op: "status" })).toEqual({ ok: false, error: "bad_request" });
  });

  it("stops a revoked client at once, even with a login it listed before", async () => {
    const t = await setup();
    const choice = await t.choiceFor("alice");
    t.settings.clients = [];
    t.agent.forget();
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({
      ok: false,
      error: "unauthorized",
    });
    expect(t.fills).toEqual([]);
  });

  it("refuses a request meant for another browser profile", async () => {
    const t = await setup();
    expect(await t.ask({ op: "logins", tabId: 1, origin: ORIGIN, profile: "profile-2" })).toEqual({
      ok: false,
      error: "wrong_profile",
    });
  });

  it("refuses an origin the client isn't allowed on, as a page's instructions might ask", async () => {
    const t = await setup();
    t.tabs.set(2, "https://attacker.example/login");
    expect(await t.ask({ op: "logins", tabId: 2, origin: "https://attacker.example" })).toEqual({
      ok: false,
      error: "site_not_allowed",
    });
    // a subdomain of an allowed origin isn't that origin
    t.tabs.set(3, "https://evil.example.com/login");
    expect(await t.ask({ op: "logins", tabId: 3, origin: "https://evil.example.com" })).toEqual({
      ok: false,
      error: "site_not_allowed",
    });
  });

  it("refuses when the tab isn't on the origin the client named", async () => {
    const t = await setup();
    t.tabs.set(1, "https://attacker.example/login");
    expect(await t.list()).toEqual({ ok: false, error: "tab_changed" });
    t.tabs.set(1, "http://example.com/login");
    expect(await t.list()).toEqual({ ok: false, error: "tab_changed" });
    expect(await t.ask({ op: "logins", tabId: 9, origin: ORIGIN })).toEqual({ ok: false, error: "no_tab" });
  });

  it("won't fill a tab that navigated away while the password was read", async () => {
    let tabs: Map<number, string> | undefined;
    const t = await setup({
      credential: async () => {
        tabs?.set(1, "https://attacker.example/login");
        return { username: "alice", password: PASSWORDS[0] as string };
      },
    });
    tabs = t.tabs;
    const choice = await t.choiceFor("alice");
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({
      ok: false,
      error: "tab_changed",
    });
    expect(t.fills).toEqual([]);
  });

  it("refuses a listed login on another tab, after it expired, or used twice", async () => {
    const t = await setup();
    t.tabs.set(2, `${ORIGIN}/other`);
    const choice = await t.choiceFor("alice");
    expect(await t.ask({ op: "sign_in", tabId: 2, origin: ORIGIN, choice })).toEqual({
      ok: false,
      error: "stale_choice",
    });

    const late = await t.choiceFor("alice");
    t.tick(AGENT_CHOICE_MS);
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice: late })).toEqual({
      ok: false,
      error: "stale_choice",
    });

    const once = await t.choiceFor("alice");
    expect((await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice: once })).ok).toBe(true);
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice: once })).toEqual({
      ok: false,
      error: "stale_choice",
    });
  });

  it("asks the client to list again after the background restarted mid-sign-in", async () => {
    const t = await setup();
    const choice = await t.choiceFor("alice");
    const restarted = new AgentSignIn({
      settings: async () => t.settings,
      profile: "profile-1",
      tabUrl: async (id) => t.tabs.get(id),
      accounts: t.accounts,
      fill: async () => true,
      audit: () => {},
      hash: async (s) => sha(s),
      now: () => 0,
      newChoice: () => "x",
    });
    expect(
      await restarted.handle({
        client: "claude-code",
        token: TOKEN,
        profile: "profile-1",
        op: "sign_in",
        tabId: 1,
        origin: ORIGIN,
        choice,
      }),
    ).toEqual({ ok: false, error: "stale_choice" });
  });

  it("says when the vault is locked, and never unlocks it", async () => {
    const t = await setup({ unlocked: false });
    expect(await t.ask({ op: "status" })).toEqual({ ok: true, op: "status", locked: true });
    expect(await t.list()).toEqual({ ok: false, error: "locked" });
    expect(t.vault.isUnlocked).toBe(false);
  });

  it("fails closed when the vault locks between listing and signing in", async () => {
    const t = await setup();
    const choice = await t.choiceFor("alice");
    t.vault.lock();
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({ ok: false, error: "locked" });
    expect(t.fills).toEqual([]);
  });

  it("respects the provider saying no (Touch ID refused)", async () => {
    const t = await setup({ credential: () => Promise.reject(new Error("user cancelled")) });
    const choice = await t.choiceFor("alice");
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({ ok: false, error: "declined" });
    expect(t.fills).toEqual([]);
  });

  it("limits how often a client signs in", async () => {
    const t = await setup();
    for (let i = 0; i < AGENT_RATE_MAX; i++) {
      const choice = await t.choiceFor("alice");
      expect((await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).ok).toBe(true);
    }
    const choice = await t.choiceFor("alice");
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({
      ok: false,
      error: "rate_limited",
    });
  });

  it("logs each request with its client, origin and outcome", async () => {
    const t = await setup();
    await t.list();
    t.tabs.set(2, "https://attacker.example/");
    await t.ask({ op: "logins", tabId: 2, origin: "https://attacker.example" });
    expect(t.events.map(({ client, op, origin, outcome }) => ({ client, op, origin, outcome }))).toEqual([
      { client: "claude-code", op: "logins", origin: ORIGIN, outcome: "ok" },
      { client: "claude-code", op: "logins", origin: "https://attacker.example", outcome: "site_not_allowed" },
    ]);
  });
});
