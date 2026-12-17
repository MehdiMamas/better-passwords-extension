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
  AGENT_RATE_WINDOW_MS,
  type AgentEvent,
  type AgentReply,
  type AgentSettings,
  AgentSignIn,
} from "../../src/background/agent-sign-in.ts";
import { MemoryAccount, type MemoryPasskey } from "../support/memory-account.ts";

const DEFAULTS: AccountSettings = { lockOnScreenLock: false, touchId: true, lockAfterMinutes: 0, passkeys: true };
const ORIGIN = "https://example.com";
const TOKEN = "synthetic-client-token";
const CODEX_TOKEN = "synthetic-codex-token";
const OTHER = "https://other.example";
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
  /** Bitwarden passkeys the vault keeps. */
  passkeys?: MemoryPasskey[];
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
  vault.keepCodes([
    { id: "c1", hostname: "example.com", username: "alice", digits: "123456" },
    { id: "c2", hostname: "example.com", username: "ops", digits: "654321" },
  ]);
  if (options.passkeys) vault.keepPasskeys(options.passkeys);
  if (options.unlocked !== false) await vault.unlock.unlock("secret");
  if (options.credential) accounts.credential = options.credential;

  const tabs = new Map<number, string>([[1, `${ORIGIN}/login`]]);
  let shownAccount: string | undefined;
  const saves: { tabId: number; host: string; username: string; password: string }[] = [];
  const codeFills: { tabId: number; origin: string; code: string }[] = [];
  let saveResult: import("../../src/background/agent-sign-in.ts").SaveResult = "saved";
  const fills: { tabId: number; origin: string; credential: Credential }[] = [];
  const events: AgentEvent[] = [];
  const replies: AgentReply[] = [];
  let clock = 1_000_000;
  let next = 0;
  const settings: AgentSettings = options.settings ?? {
    enabled: true,
    clients: [
      { id: "claude-code", name: "Claude Code", tokenHash: sha(TOKEN), origins: [ORIGIN] },
      { id: "codex", name: "Codex", tokenHash: sha(CODEX_TOKEN), origins: [ORIGIN, OTHER] },
    ],
  };
  const agent = new AgentSignIn({
    settings: async () => settings,
    profile: "profile-1",
    tabUrl: async (id) => tabs.get(id),
    tabs: async () => [...tabs].map(([id, url]) => ({ id, url })),
    pageAccount: async () => shownAccount,
    save: async (tabId, page, login) => {
      saves.push({ tabId, host: page.hostname, ...login });
      return saveResult;
    },
    fillCode: async (tabId, origin, code) => {
      codeFills.push({ tabId, origin, code });
      return true;
    },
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
  const asCodex = (request: Record<string, unknown>) =>
    agent.handle({ client: "codex", token: CODEX_TOKEN, profile: "profile-1", ...request });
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
    asCodex,
    list,
    choiceFor,
    saves,
    codeFills,
    setSaveResult: (r: typeof saveResult) => {
      saveResult = r;
    },
    showAccount: (username: string | undefined) => {
      shownAccount = username;
    },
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

  it("doesn't tell a client which origin a tab is on unless it's allowed there", async () => {
    const t = await setup();
    // tab 1 is on example.com, tab 9 doesn't exist: both answer as any disallowed origin does
    expect(await t.ask({ op: "logins", tabId: 1, origin: "https://bank.example" })).toEqual({
      ok: false,
      error: "site_not_allowed",
    });
    expect(await t.ask({ op: "logins", tabId: 9, origin: "https://bank.example" })).toEqual({
      ok: false,
      error: "site_not_allowed",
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
      tabs: async () => [],
      pageAccount: async () => undefined,
      save: async () => "no_account",
      fillCode: async () => false,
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

  it("won't let one client sign in with a login another client listed", async () => {
    const t = await setup();
    const choice = await t.choiceFor("alice");
    expect(await t.asCodex({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({
      ok: false,
      error: "stale_choice",
    });
    // its own listing works
    const listed = await t.asCodex({ op: "logins", tabId: 1, origin: ORIGIN });
    const own = listed.ok && listed.op === "logins" ? listed.logins[0]?.choice : undefined;
    expect((await t.asCodex({ op: "sign_in", tabId: 1, origin: ORIGIN, choice: own })).ok).toBe(true);
  });

  it("won't use a login listed for one origin on another the client is also allowed on", async () => {
    const t = await setup();
    const listed = await t.asCodex({ op: "logins", tabId: 1, origin: ORIGIN });
    const choice = listed.ok && listed.op === "logins" ? listed.logins[0]?.choice : undefined;
    t.tabs.set(1, `${OTHER}/login`);
    expect(await t.asCodex({ op: "sign_in", tabId: 1, origin: OTHER, choice })).toEqual({
      ok: false,
      error: "stale_choice",
    });
    expect(t.fills).toEqual([]);
  });

  it("forgets listed logins when told to (lock, revoke, turned off)", async () => {
    const t = await setup();
    const choice = await t.choiceFor("alice");
    t.agent.forget();
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({
      ok: false,
      error: "stale_choice",
    });
  });

  it("stops a sign-in when the user revokes the client or turns this off during Touch ID", async () => {
    for (const change of ["revoke", "disable", "drop origin"] as const) {
      let settings: AgentSettings | undefined;
      const t = await setup({
        credential: async () => {
          if (!settings) throw new Error("not set up");
          if (change === "revoke") settings.clients = settings.clients.filter((c) => c.id !== "claude-code");
          if (change === "disable") settings.enabled = false;
          if (change === "drop origin") for (const c of settings.clients) c.origins = [];
          return { username: "alice", password: PASSWORDS[0] as string };
        },
      });
      settings = t.settings;
      const choice = await t.choiceFor("alice");
      const reply = await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice });
      expect(reply.ok, change).toBe(false);
      expect(t.fills, change).toEqual([]);
    }
  });

  it("only fills origins the extension would fill for a person, even if a client is allowed there", async () => {
    const plainHttp = "http://intranet.example";
    const t = await setup({
      settings: {
        enabled: true,
        clients: [{ id: "claude-code", name: "Claude Code", tokenHash: sha(TOKEN), origins: [plainHttp, ORIGIN] }],
      },
    });
    t.tabs.set(4, `${plainHttp}/login`);
    expect(await t.ask({ op: "logins", tabId: 4, origin: plainHttp })).toEqual({ ok: false, error: "tab_changed" });
    expect((await t.list()).ok).toBe(true);
  });

  it("says a login is gone if it was deleted after listing", async () => {
    const t = await setup({
      credential: () => Promise.reject(Object.assign(new Error("gone"), { code: "not-found" })),
    });
    const choice = await t.choiceFor("alice");
    expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({ ok: false, error: "no_login" });
  });

  it("reports a fill that didn't take, or threw", async () => {
    for (const fill of [async () => false, () => Promise.reject(new Error("no form"))]) {
      const t = await setup();
      const agent = new AgentSignIn({
        settings: async () => t.settings,
        profile: "profile-1",
        tabUrl: async (id) => t.tabs.get(id),
        tabs: async () => [],
        pageAccount: async () => undefined,
        save: async () => "no_account",
        fillCode: async () => false,
        accounts: t.accounts,
        fill,
        audit: () => {},
        hash: async (s) => sha(s),
        now: () => 0,
        newChoice: () => "only",
      });
      const base = { client: "claude-code", token: TOKEN, profile: "profile-1", tabId: 1, origin: ORIGIN };
      await agent.handle({ ...base, op: "logins" });
      expect(await agent.handle({ ...base, op: "sign_in", choice: "only" })).toEqual({
        ok: false,
        error: "fill_failed",
      });
    }
  });

  it("refuses, rather than half-acting, when something unexpected fails", async () => {
    const t = await setup();
    const agent = new AgentSignIn({
      settings: () => Promise.reject(new Error("storage gone")),
      profile: "profile-1",
      tabUrl: async (id) => t.tabs.get(id),
      tabs: async () => [],
      pageAccount: async () => undefined,
      save: async () => "no_account",
      fillCode: async () => false,
      accounts: t.accounts,
      fill: async () => true,
      audit: () => {
        throw new Error("log full");
      },
      hash: async (s) => sha(s),
      now: () => 0,
      newChoice: () => "x",
    });
    expect(await agent.handle({ op: "status" })).toEqual({ ok: false, error: "failed" });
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

  it("counts sign-ins per client, and lets them again once the window passes", async () => {
    const t = await setup();
    for (let i = 0; i < AGENT_RATE_MAX; i++) {
      const choice = await t.choiceFor("alice");
      await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice });
    }
    const listed = await t.asCodex({ op: "logins", tabId: 1, origin: ORIGIN });
    const codexChoice = listed.ok && listed.op === "logins" ? listed.logins[0]?.choice : undefined;
    expect((await t.asCodex({ op: "sign_in", tabId: 1, origin: ORIGIN, choice: codexChoice })).ok).toBe(true);

    t.tick(AGENT_RATE_WINDOW_MS);
    const choice = await t.choiceFor("alice");
    expect((await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).ok).toBe(true);
  });

  it("keeps a caller without a valid token from writing into the activity list", async () => {
    const t = await setup();
    await t.ask({ op: "<b>Signed in to your bank</b>", token: "guessed", origin: "https://spoof.example" });
    expect(t.events.map(({ client, op, origin, outcome }) => ({ client, op, origin, outcome }))).toEqual([
      { client: undefined, op: "?", origin: undefined, outcome: "unauthorized" },
    ]);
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

  describe("tabs", () => {
    it("lists only the tabs on the client's own origins", async () => {
      const t = await setup();
      t.tabs.set(2, `${OTHER}/sign-in`);
      t.tabs.set(3, "https://private.example/inbox");
      expect(await t.ask({ op: "tabs" })).toEqual({ ok: true, op: "tabs", tabs: [{ tabId: 1, origin: ORIGIN }] });
      expect(await t.asCodex({ op: "tabs" })).toEqual({
        ok: true,
        op: "tabs",
        tabs: [
          { tabId: 1, origin: ORIGIN },
          { tabId: 2, origin: OTHER },
        ],
      });
    });

    it("never lists a plain http tab, even on an allowed host", async () => {
      const t = await setup();
      t.tabs.set(1, "http://example.com/login");
      expect(await t.ask({ op: "tabs" })).toEqual({ ok: true, op: "tabs", tabs: [] });
    });
  });

  describe("a token that names its client", () => {
    it("signs in with only the token, and refuses a token for another client's id", async () => {
      const token = "claude-code.synthetic-secret";
      const t = await setup({
        settings: {
          enabled: true,
          clients: [{ id: "claude-code", name: "Claude Code", tokenHash: sha(token), origins: [ORIGIN] }],
        },
      });
      const listed = await t.agent.handle({ token, op: "logins", tabId: 1, origin: ORIGIN });
      expect(listed).toMatchObject({ ok: true, op: "logins" });
      expect(await t.agent.handle({ token: "codex.synthetic-secret", op: "status" })).toEqual({
        ok: false,
        error: "unauthorized",
      });
    });

    it("accepts a request with no profile, refuses one for another profile", async () => {
      const t = await setup();
      expect(await t.agent.handle({ client: "claude-code", token: TOKEN, op: "status" })).toMatchObject({ ok: true });
      expect(await t.ask({ op: "status", profile: "profile-2" })).toEqual({ ok: false, error: "wrong_profile" });
    });
  });

  describe("a page that shows a fixed account", () => {
    it("fills the login of the account the page shows", async () => {
      const t = await setup();
      t.showAccount("Alice");
      const choice = await t.choiceFor("alice");
      expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toMatchObject({ ok: true });
      expect(t.fills).toHaveLength(1);
    });

    it("refuses another account's login before reading its password", async () => {
      let reads = 0;
      const t = await setup();
      const read = t.accounts.credential.bind(t.accounts);
      t.accounts.credential = (...args) => {
        reads++;
        return read(...args);
      };
      t.showAccount("alice");
      const choice = await t.choiceFor("ops");
      expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({
        ok: false,
        error: "username_mismatch",
      });
      expect(reads).toBe(0);
      expect(t.fills).toHaveLength(0);
    });
  });

  describe("saving a new login", () => {
    const login = { op: "save", tabId: 1, origin: ORIGIN, username: "new-user", password: "pw-NEW-synthetic" };

    it("is refused until the user lets the client save, then adds the login", async () => {
      const t = await setup();
      expect(await t.ask(login)).toEqual({ ok: false, error: "not_permitted" });
      expect(t.saves).toHaveLength(0);
      (t.settings.clients[0] as { save?: boolean }).save = true;
      expect(await t.ask(login)).toEqual({ ok: true, op: "save", origin: ORIGIN, saved: true });
      expect(t.saves).toEqual([{ tabId: 1, host: "example.com", username: "new-user", password: "pw-NEW-synthetic" }]);
      expect(JSON.stringify([t.replies, t.events])).not.toContain("pw-NEW-synthetic");
    });

    it("says so when the login exists, and never saves on a site the client isn't allowed on", async () => {
      const t = await setup();
      (t.settings.clients[0] as { save?: boolean }).save = true;
      t.setSaveResult("exists");
      expect(await t.ask(login)).toEqual({ ok: false, error: "exists" });
      t.tabs.set(2, `${OTHER}/sign-up`);
      expect(await t.ask({ ...login, tabId: 2, origin: OTHER })).toEqual({ ok: false, error: "site_not_allowed" });
      expect(t.saves).toHaveLength(1);
    });

    it("needs a username and a password, and is rate limited on its own", async () => {
      const t = await setup();
      (t.settings.clients[0] as { save?: boolean }).save = true;
      expect(await t.ask({ ...login, password: "" })).toEqual({ ok: false, error: "bad_request" });
      expect(await t.ask({ ...login, username: undefined })).toEqual({ ok: false, error: "bad_request" });
      for (let i = 0; i < 5; i++) expect(await t.ask(login)).toMatchObject({ ok: true });
      expect(await t.ask(login)).toEqual({ ok: false, error: "rate_limited" });
      // sign-ins keep their own allowance
      const choice = await t.choiceFor("alice");
      expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toMatchObject({ ok: true });
    });
  });

  describe("entering a verification code", () => {
    const code = { op: "code", tabId: 1, origin: ORIGIN };

    it("is refused until the user allows it, then enters the code without ever replying with it", async () => {
      const t = await setup();
      expect(await t.ask({ ...code, username: "alice" })).toEqual({ ok: false, error: "not_permitted" });
      (t.settings.clients[0] as { codes?: boolean }).codes = true;
      expect(await t.ask({ ...code, username: "alice" })).toEqual({
        ok: true,
        op: "code",
        origin: ORIGIN,
        filled: true,
      });
      expect(t.codeFills).toEqual([{ tabId: 1, origin: ORIGIN, code: "123456" }]);
      expect(JSON.stringify([t.replies, t.events])).not.toMatch(/123456|654321/);
    });

    it("asks which account when several codes fit, and says when none does", async () => {
      const t = await setup();
      (t.settings.clients[0] as { codes?: boolean }).codes = true;
      expect(await t.ask(code)).toEqual({ ok: false, error: "several_codes", usernames: ["alice", "ops"] });
      expect(await t.ask({ ...code, username: "nobody" })).toEqual({ ok: false, error: "no_code" });
      expect(t.codeFills).toHaveLength(0);
    });

    it("enters nothing if the client was revoked while the code was read", async () => {
      const t = await setup();
      (t.settings.clients[0] as { codes?: boolean }).codes = true;
      const read = t.accounts.oneTimeCode.bind(t.accounts);
      t.accounts.oneTimeCode = async (...args) => {
        t.settings.clients.splice(0, 1);
        return read(...args);
      };
      expect(await t.ask({ ...code, username: "alice" })).toEqual({ ok: false, error: "unauthorized" });
      expect(t.codeFills).toHaveLength(0);
    });
  });
  describe("any site", () => {
    const withClient = (extra: Record<string, unknown>) => ({
      enabled: true,
      clients: [{ id: "claude-code", name: "Claude Code", tokenHash: sha(TOKEN), origins: [], ...extra }],
    });

    it("signs in on an origin that isn't listed when the client has any site", async () => {
      const t = await setup({ settings: withClient({ allSites: true }) });
      const choice = await t.choiceFor("alice");
      expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toMatchObject({ ok: true });
      expect(t.fills).toHaveLength(1);
      const off = await setup({ settings: withClient({}) });
      expect(await off.list()).toEqual({ ok: false, error: "site_not_allowed" });
    });

    it("lists every fillable tab for any site, and only the listed ones otherwise", async () => {
      const t = await setup({ settings: withClient({ allSites: true }) });
      t.tabs.set(2, `${OTHER}/`);
      t.tabs.set(3, "http://public.example/");
      expect(await t.ask({ op: "tabs" })).toEqual({
        ok: true,
        op: "tabs",
        tabs: [
          { tabId: 1, origin: ORIGIN },
          { tabId: 2, origin: OTHER },
        ],
      });
      const off = await setup({ settings: withClient({}) });
      expect(await off.ask({ op: "tabs" })).toEqual({ ok: true, op: "tabs", tabs: [] });
    });

    it("still refuses a page the extension wouldn't fill, and a related site's login", async () => {
      const t = await setup({ settings: withClient({ allSites: true }) });
      t.tabs.set(1, "http://public.example/login");
      expect(await t.ask({ op: "logins", tabId: 1, origin: "http://public.example" })).toEqual({
        ok: false,
        error: "tab_changed",
      });
      t.tabs.set(1, `${ORIGIN}/login`);
      const reply = await t.list();
      expect(reply.ok && reply.op === "logins" && reply.logins.map((l) => l.username)).toEqual(["alice", "ops"]);
    });

    it("refuses at the recheck when any site is turned off after listing", async () => {
      const t = await setup({ settings: withClient({ allSites: true }) });
      const choice = await t.choiceFor("alice");
      (t.settings.clients[0] as { allSites?: boolean }).allSites = false;
      expect(await t.ask({ op: "sign_in", tabId: 1, origin: ORIGIN, choice })).toEqual({
        ok: false,
        error: "site_not_allowed",
      });
      expect(t.fills).toEqual([]);
    });
  });
});

describe("Agent passkeys", () => {
  const key = (id: string, rpId = "example.com"): MemoryPasskey => ({
    id,
    rpId,
    credentialId: `cred-${id}`,
    username: `user-${id}`,
    userHandle: "dXNlcg",
    privateKey: new Uint8Array(1),
  });
  const allowed = (over: Partial<AgentSettings["clients"][number]> = {}): AgentSettings => ({
    enabled: true,
    clients: [
      { id: "claude-code", name: "Claude Code", tokenHash: sha(TOKEN), origins: [ORIGIN], passkeys: true, ...over },
    ],
  });
  const arm = (t: Awaited<ReturnType<typeof setup>>, tabId = 1, origin = ORIGIN) =>
    t.ask({ op: "passkey", tabId, origin });
  const armed = { ok: true, op: "passkey", origin: ORIGIN, armed: true };

  it("arms an allowed tab, answers its next passkey sign-in once, and records it without a username", async () => {
    const t = await setup({ settings: allowed(), passkeys: [key("1")] });
    expect(await arm(t)).toEqual(armed);
    const report = await t.agent.claimPasskey(1, ORIGIN, 1);
    expect(report).toBeTypeOf("function");
    // nothing is recorded as used until the credential came back
    expect(t.events.some((e) => e.op === "passkey")).toBe(false);
    if (report) report();
    expect(t.events.at(-1)).toMatchObject({ client: "claude-code", op: "passkey", origin: ORIGIN, outcome: "ok" });
    expect(JSON.stringify([t.events, t.replies])).not.toMatch(/user-1|cred-1/);
    // single use
    expect(await t.agent.claimPasskey(1, ORIGIN, 1)).toBe(false);
  });

  it("needs the Passkeys switch, the origin on the list, a passkey for the site and an unlocked vault", async () => {
    expect(await arm(await setup({ settings: allowed({ passkeys: false }), passkeys: [key("1")] }))).toEqual({
      ok: false,
      error: "not_permitted",
    });
    const t = await setup({ settings: allowed(), passkeys: [key("1")] });
    expect(await arm(t, 1, OTHER)).toEqual({ ok: false, error: "site_not_allowed" });
    expect(await arm(await setup({ settings: allowed(), passkeys: [key("1", "other.example")] }))).toEqual({
      ok: false,
      error: "no_login",
    });
    expect(await arm(await setup({ settings: allowed(), passkeys: [key("1")], unlocked: false }))).toEqual({
      ok: false,
      error: "locked",
    });
  });

  it("arms any site for a client with Any site, still only on the tab's own origin", async () => {
    const t = await setup({ settings: allowed({ allSites: true, origins: [] }), passkeys: [key("1")] });
    expect(await arm(t)).toEqual(armed);
    t.tabs.set(2, "https://elsewhere.example/login");
    expect(await arm(t, 2, "https://elsewhere.example")).toEqual({ ok: false, error: "no_login" });
    expect(await arm(t, 2, ORIGIN)).toEqual({ ok: false, error: "tab_changed" });
  });

  it("is used up by expiry, another tab, or a navigation to another origin", async () => {
    const t = await setup({ settings: allowed(), passkeys: [key("1")] });
    await arm(t);
    t.tick(AGENT_CHOICE_MS + 1);
    expect(await t.agent.claimPasskey(1, ORIGIN, 1)).toBe(false);
    await arm(t);
    expect(await t.agent.claimPasskey(2, ORIGIN, 1)).toBe(false);
    expect(await t.agent.claimPasskey(1, ORIGIN, 1)).toBeTypeOf("function");
    await arm(t);
    expect(await t.agent.claimPasskey(1, OTHER, 1)).toBe(false);
    expect(await t.agent.claimPasskey(1, ORIGIN, 1)).toBe(false);
    // three arms; the claims here were refused or never reported, which leaves no event
    expect(t.events).toHaveLength(3);
  });

  it("leaves several matching passkeys to the normal prompt and says so", async () => {
    const t = await setup({ settings: allowed(), passkeys: [key("1"), key("2")] });
    await arm(t);
    expect(await t.agent.claimPasskey(1, ORIGIN, 2)).toBe(false);
    expect(t.events.at(-1)).toMatchObject({ op: "passkey", outcome: "choose_login" });
  });

  it("stops at once when the client is revoked, the switch is turned off or the site is dropped after arming", async () => {
    for (const change of [
      (s: AgentSettings) => (s.clients = []),
      (s: AgentSettings) => (s.enabled = false),
      (s: AgentSettings) => (s.clients[0] = { ...(s.clients[0] as AgentSettings["clients"][0]), origins: [] }),
      (s: AgentSettings) => (s.clients[0] = { ...(s.clients[0] as AgentSettings["clients"][0]), passkeys: false }),
    ]) {
      const t = await setup({ settings: allowed(), passkeys: [key("1")] });
      await arm(t);
      change(t.settings);
      expect(await t.agent.claimPasskey(1, ORIGIN, 1)).toBe(false);
    }
  });

  it("records a failure, not a use, when signing fails after the claim", async () => {
    const t = await setup({ settings: allowed(), passkeys: [key("1")] });
    await arm(t);
    const report = await t.agent.claimPasskey(1, ORIGIN, 1);
    if (report) report(Object.assign(new Error("gone"), { code: "locked" }));
    expect(t.events.filter((e) => e.op === "passkey")).toEqual([expect.objectContaining({ outcome: "locked" })]);
    await arm(t);
    const other = await t.agent.claimPasskey(1, ORIGIN, 1);
    if (other) other(new Error("signing failed"));
    expect(t.events.at(-1)).toMatchObject({ op: "passkey", outcome: "declined" });
  });

  it("counts passkey uses with the sign-in allowance", async () => {
    const t = await setup({ settings: allowed(), passkeys: [key("1")] });
    for (let i = 0; i < AGENT_RATE_MAX; i++) {
      await arm(t);
      expect(await t.agent.claimPasskey(1, ORIGIN, 1)).toBeTypeOf("function");
    }
    await arm(t);
    expect(await t.agent.claimPasskey(1, ORIGIN, 1)).toBe(false);
    expect(t.events.at(-1)).toMatchObject({ op: "passkey", outcome: "rate_limited" });
  });
});
