// Agent sign-in (issue #70): what the background decides when a local program the user authorized
// asks to sign in on a tab. Off by default. The transport is a native host (packages/agent) that
// relays requests from a local socket or pipe, see docs/agent-sign-in.md. Every reply is built from the fields below only: a password, code or key
// never enters one, whatever the provider returns.

import type { Accounts } from "../accounts/registry.ts";
import type { Credential } from "../accounts/types.ts";
import { fillableUrl } from "../url-policy.ts";

/** A local program the user authorized in our own settings page, and the exact origins it may sign in on. */
export interface AgentClient {
  id: string;
  name: string;
  /** SHA-256 (hex) of the token shown once when the user authorized it; the token itself isn't kept. */
  tokenHash: string;
  /** Exact origins, such as "https://github.com": no wildcards, no subdomains. */
  origins: string[];
  /** May add a new login on its origins (add-only, after a sign-up). Off unless the user turns it on. */
  save?: boolean;
  /** May have a verification code entered on its origins (never sees the digits). Off unless turned on. */
  codes?: boolean;
  /** May use a Bitwarden passkey on its origins, with no one at the prompt (personal build). Off unless turned on. */
  passkeys?: boolean;
  /** May list, sign in, save and code on any origin the extension would fill for a person, not just `origins`. Off unless turned on. */
  allSites?: boolean;
}

export interface AgentSettings {
  enabled: boolean;
  clients: AgentClient[];
}

export const AGENT_DEFAULTS: AgentSettings = { enabled: false, clients: [] };

/** sign_in requests per client per window. */
export const AGENT_RATE_MAX = 10;
export const AGENT_RATE_WINDOW_MS = 10 * 60 * 1000;
/** save and code requests per client per window, each counted on its own. */
export const AGENT_SAVE_MAX = 5;
export const AGENT_CODE_MAX = 5;
/** How long a login listed by `logins` may be signed in with. */
export const AGENT_CHOICE_MS = 2 * 60 * 1000;

export type AgentError =
  | "disabled"
  | "bad_request"
  | "unauthorized"
  | "wrong_profile"
  | "no_tab"
  | "tab_changed"
  | "site_not_allowed"
  | "locked"
  | "rate_limited"
  | "no_login"
  | "username_mismatch"
  | "not_permitted"
  | "exists"
  | "no_account"
  | "no_code"
  | "several_codes"
  | "stale_choice"
  | "choose_login"
  | "declined"
  | "fill_failed"
  | "failed";

export type AgentReply =
  | { ok: true; op: "status"; locked: boolean }
  | { ok: true; op: "tabs"; tabs: { tabId: number; origin: string }[] }
  | { ok: true; op: "logins"; origin: string; logins: { choice: string; username: string }[] }
  | { ok: true; op: "sign_in"; origin: string; filled: true }
  | { ok: true; op: "save"; origin: string; saved: true }
  | { ok: true; op: "code"; origin: string; filled: true }
  | { ok: true; op: "passkey"; origin: string; armed: true }
  | { ok: false; error: "several_codes"; usernames: string[] }
  | { ok: false; error: AgentError };

/** What the user sees in the activity list: never a username, password, code or token. */
export interface AgentEvent {
  at: number;
  client?: string;
  op: string;
  origin?: string;
  outcome: "ok" | AgentError;
}

export interface AgentDeps {
  settings(): Promise<AgentSettings>;
  /** This browser profile's id, shown to the user when they authorize a client. */
  profile: string;
  /** The tab's URL as the browser reports it now, or undefined if there's no such tab. */
  tabUrl(tabId: number): Promise<string | undefined>;
  /** Every open tab of this profile with its URL. */
  tabs(): Promise<{ id: number; url: string }[]>;
  /**
   * The account the page shows as fixed (a read-only or hidden username, an account chip), if any:
   * a password-only step that would refuse another account's password.
   */
  pageAccount(tabId: number, origin: string): Promise<string | undefined>;
  accounts: Pick<Accounts, "logins" | "credential" | "anyUnlocked" | "oneTimeCodes" | "oneTimeCode" | "passkeys">;
  /**
   * Fills the tab's sign-in form on `origin`: the top frame and its own-origin frames, each checking
   * its own origin before writing (the popup's fill path, see docs/agent-sign-in.md).
   */
  fill(tabId: number, origin: string, credential: Credential): Promise<boolean>;
  /**
   * Adds a new login for the page's site to the account new logins go to, never changing a saved
   * one. The provider may ask the user first (macOS shows its own sheet).
   */
  save(tabId: number, page: URL, login: { username: string; password: string }): Promise<SaveResult>;
  /** Enters a verification code in the tab's code field on `origin`. */
  fillCode(tabId: number, origin: string, code: string): Promise<boolean>;
  audit(event: AgentEvent): void;
  hash(token: string): Promise<string>;
  now(): number;
  newChoice(): string;
}

export type SaveResult = "saved" | "exists" | "locked" | "declined" | "no_account";

interface Choice {
  client: string;
  tabId: number;
  origin: string;
  ref: string;
  username: string;
  expires: number;
}

/** A tab and origin an agent may use a passkey on, once, until `expires` (see `passkey`). */
interface Arm {
  client: string;
  tokenHash: string;
  origin: string;
  expires: number;
}

/** Tells the activity list how a claimed passkey sign-in ended: no argument for success, else the error. */
export type PasskeyReport = (error?: unknown) => void;

const fail = (error: AgentError): AgentReply => ({ ok: false, error });
/** A provider's refusal as the client sees it: locked, gone, or (anything else) not given. */
const errorOf = (error: unknown): AgentError => {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "locked" ? "locked" : code === "not-found" ? "no_login" : "declined";
};
/** Whether the client may act on this origin: listed, or any when the user gave it every site. */
const allows = (client: AgentClient, origin: string) => client.allSites === true || client.origins.includes(origin);
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 512;

export class AgentSignIn {
  // shortcut: choices and rate limits live in memory, so a restarted worker forgets them (choices
  // go stale, which is safe; the limit resets). Persist to storage.session if that proves abusable.
  readonly #choices = new Map<string, Choice>();
  readonly #hits = new Map<string, number[]>();
  readonly #arms = new Map<number, Arm>();

  constructor(private readonly deps: AgentDeps) {}

  async handle(request: unknown): Promise<AgentReply> {
    const r = (request && typeof request === "object" ? request : {}) as Record<string, unknown>;
    const event: Omit<AgentEvent, "at" | "outcome"> = { op: "?" };
    let reply: AgentReply;
    try {
      reply = await this.#handle(r, event);
    } catch {
      // anything unexpected (settings, hashing, the tab lookup) refuses rather than half-acts
      reply = fail("failed");
    }
    try {
      this.deps.audit({ ...event, at: this.deps.now(), outcome: reply.ok ? "ok" : reply.error });
    } catch {}
    return reply;
  }

  async #handle(r: Record<string, unknown>, event: Omit<AgentEvent, "at" | "outcome">): Promise<AgentReply> {
    const known = await this.#authorized(r);
    if (typeof known === "string") return fail(known);
    // only an authenticated client's words reach the activity list, and only known op names
    const op = r.op;
    event.client = known.id;
    if (
      op !== "status" &&
      op !== "tabs" &&
      op !== "logins" &&
      op !== "sign_in" &&
      op !== "save" &&
      op !== "code" &&
      op !== "passkey"
    ) {
      return fail("bad_request");
    }
    // arming is not a use: only the passkey answered later is recorded (and notified) as "passkey"
    event.op = op === "passkey" ? "passkey_arm" : op;

    if (op === "status") return { ok: true, op: "status", locked: !this.deps.accounts.anyUnlocked };
    if (op === "tabs") {
      // only tabs on this client's own origins: it learns nothing about the others
      const tabs = (await this.deps.tabs()).flatMap(({ id, url }) => {
        const origin = fillableUrl(url)?.origin;
        return origin && allows(known, origin) ? [{ tabId: id, origin }] : [];
      });
      return { ok: true, op: "tabs", tabs };
    }
    if (typeof r.tabId !== "number" || !Number.isInteger(r.tabId) || !str(r.origin)) return fail("bad_request");
    const tabId = r.tabId;
    const origin = r.origin;
    // an authorized client's refused origins are worth showing the user too
    event.origin = origin;
    // the allowlist first, so a client can't probe which origins other tabs are on
    if (!allows(known, origin)) return fail("site_not_allowed");
    const page = await this.#pageAt(tabId, origin);
    if (page === "no_tab" || page === "tab_changed") return fail(page);

    if (op === "save") return this.#save(r, known, tabId, origin, page);
    if (op === "code") return this.#code(r, known, tabId, origin, page);
    if (op === "passkey") return this.#passkey(known, tabId, origin, page);

    if (op === "logins") {
      let logins: Awaited<ReturnType<Accounts["logins"]>>;
      try {
        logins = await this.deps.accounts.logins(page, { tabId });
      } catch (error) {
        return fail(errorOf(error));
      }
      this.#forgetExpired();
      const now = this.deps.now();
      // only the page's own logins: never ones offered from a sibling or related site
      const listed = logins
        .filter((login) => !login.elsewhere)
        .map((login) => {
          const choice = this.deps.newChoice();
          this.#choices.set(choice, {
            client: known.id,
            tabId,
            origin,
            ref: login.ref,
            username: login.username,
            expires: now + AGENT_CHOICE_MS,
          });
          return { choice, username: login.username };
        });
      return { ok: true, op: "logins", origin, logins: listed };
    }

    // sign_in: a choice this client listed for this tab and origin, not yet used or expired
    if (!str(r.choice)) return fail("bad_request");
    this.#forgetExpired();
    const choice = this.#choices.get(r.choice);
    if (!choice || choice.client !== known.id || choice.tabId !== tabId || choice.origin !== origin) {
      return fail("stale_choice");
    }
    if (!this.#take(known.id)) return fail("rate_limited");
    this.#choices.delete(r.choice);
    // a page that shows which account it signs in (a password-only step) refuses any other's password
    const shown = await this.deps.pageAccount(tabId, origin).catch(() => undefined);
    if (shown && shown.trim().toLowerCase() !== choice.username.trim().toLowerCase()) return fail("username_mismatch");

    let credential: Credential;
    try {
      // the provider may ask the user first (Touch ID) and may say no
      credential = await this.deps.accounts.credential(page, choice.ref, { tabId });
    } catch (error) {
      return fail(errorOf(error));
    }
    // the read can take as long as a Touch ID prompt: while it was up the user may have turned
    // this off, revoked the client or its origin, or the tab may have moved. Check it all again.
    const still = await this.#authorized(r);
    if (typeof still === "string") return fail(still);
    if (!allows(still, origin)) return fail("site_not_allowed");
    const now = await this.#pageAt(tabId, origin);
    if (now === "no_tab" || now === "tab_changed") return fail(now);
    const filled = await this.deps.fill(tabId, origin, credential).catch(() => false);
    return filled ? { ok: true, op: "sign_in", origin, filled: true } : fail("fill_failed");
  }

  /** Adds a login the client just signed up with: never one that exists, never another site's. */
  async #save(r: Record<string, unknown>, known: AgentClient, tabId: number, origin: string, page: URL) {
    if (!known.save) return fail("not_permitted");
    if (!str(r.username) || typeof r.password !== "string" || !r.password || r.password.length > 1024) {
      return fail("bad_request");
    }
    if (!this.#take(`${known.id} save`, AGENT_SAVE_MAX)) return fail("rate_limited");
    const result = await this.deps.save(tabId, page, { username: r.username, password: r.password });
    return result === "saved" ? ({ ok: true, op: "save", origin, saved: true } as const) : fail(result);
  }

  /** Enters a code Better Passwords keeps for this site: never its digits in a reply. */
  async #code(r: Record<string, unknown>, known: AgentClient, tabId: number, origin: string, page: URL) {
    if (!known.codes) return fail("not_permitted");
    if (r.username !== undefined && !str(r.username)) return fail("bad_request");
    let codes: Awaited<ReturnType<Accounts["oneTimeCodes"]>>;
    try {
      codes = await this.deps.accounts.oneTimeCodes(page, { tabId });
    } catch (error) {
      return fail(errorOf(error));
    }
    // only a code saved for this site (or a parent of it): never one another site's login holds
    const host = page.hostname;
    const forSite = codes.filter(({ domain }) => host === domain || host.endsWith(`.${domain}`));
    const wanted = typeof r.username === "string" ? r.username.trim().toLowerCase() : undefined;
    const picked = wanted ? forSite.filter((c) => c.username.trim().toLowerCase() === wanted) : forSite;
    if (picked.length === 0) return fail("no_code");
    if (picked.length > 1) {
      return { ok: false, error: "several_codes", usernames: [...new Set(picked.map((c) => c.username))] } as const;
    }
    if (!this.#take(`${known.id} code`, AGENT_CODE_MAX)) return fail("rate_limited");
    let code: string | undefined;
    try {
      code = await this.deps.accounts.oneTimeCode(page, (picked[0] as (typeof picked)[number]).ref, { tabId });
    } catch (error) {
      return fail(errorOf(error));
    }
    if (!code) return fail("no_code");
    // as before a sign-in: the switch, the client, its site and the tab, all again
    const still = await this.#authorized(r);
    if (typeof still === "string") return fail(still);
    if (!allows(still, origin) || !still.codes) return fail("site_not_allowed");
    const now = await this.#pageAt(tabId, origin);
    if (now === "no_tab" || now === "tab_changed") return fail(now);
    const filled = await this.deps.fillCode(tabId, origin, code).catch(() => false);
    return filled ? ({ ok: true, op: "code", origin, filled: true } as const) : fail("fill_failed");
  }

  /**
   * Lets the site's next passkey sign-in in this tab be answered without a prompt: once, within
   * AGENT_CHOICE_MS, on this origin. The agent then clicks the site's own passkey button.
   */
  async #passkey(known: AgentClient, tabId: number, origin: string, page: URL): Promise<AgentReply> {
    if (!known.passkeys) return fail("not_permitted");
    if (!this.deps.accounts.anyUnlocked) return fail("locked");
    // a site may name its own host or a parent of it as the passkey's rpId
    const labels = page.hostname.split(".");
    let saved = false;
    for (let i = 0; i < labels.length - 1 && !saved; i++) {
      saved = (await this.deps.accounts.passkeys(labels.slice(i).join("."))).length > 0;
    }
    if (!saved) return fail("no_login");
    this.#arms.set(tabId, {
      client: known.id,
      tokenHash: known.tokenHash,
      origin,
      expires: this.deps.now() + AGENT_CHOICE_MS,
    });
    return { ok: true, op: "passkey", origin, armed: true };
  }

  /**
   * A passkey sign-in reached `tabId` on `origin`, with `matches` Bitwarden passkeys for it: true
   * when an armed agent may have it answered without a prompt (exactly one, arm used up). Several
   * go to the normal prompt. Nothing armed or expired: false, and nothing recorded. On true the
   * caller signs, then calls the returned function: with no argument when it worked (recorded, and
   * notified, as ok), with the error when it threw (recorded as a failure, no notification).
   */
  async claimPasskey(tabId: number, origin: string, matches: number): Promise<false | PasskeyReport> {
    const arm = this.#arms.get(tabId);
    if (!arm) return false;
    this.#arms.delete(tabId);
    if (arm.expires <= this.deps.now() || arm.origin !== origin) return false;
    const refuse = (outcome: AgentEvent["outcome"]) => {
      try {
        this.deps.audit({ at: this.deps.now(), client: arm.client, op: "passkey", origin, outcome });
      } catch {}
      return false as const;
    };
    // the user may have turned this off or revoked the client since it was armed
    const settings = await this.deps.settings().catch(() => undefined);
    const known = settings?.clients.find((c) => c.id === arm.client);
    if (!settings?.enabled || !known || known.tokenHash !== arm.tokenHash) return refuse("unauthorized");
    if (!allows(known, origin)) return refuse("site_not_allowed");
    if (!known.passkeys) return refuse("not_permitted");
    if (matches !== 1) return refuse("choose_login");
    if (!this.#take(known.id)) return refuse("rate_limited");
    return (error) => {
      try {
        const outcome = error === undefined ? "ok" : errorOf(error);
        this.deps.audit({ at: this.deps.now(), client: arm.client, op: "passkey", origin, outcome });
      } catch {}
    };
  }

  /** The client, if agent sign-in is on, it's authorized with this token, and the request is for this profile. */
  async #authorized(r: Record<string, unknown>): Promise<AgentClient | AgentError> {
    const settings = await this.deps.settings();
    if (!settings.enabled) return "disabled";
    if (!str(r.token)) return "bad_request";
    // a token names its client: "<client id>.<secret>"; older callers may name it on its own
    const client = str(r.client) ? r.client : r.token.split(".")[0];
    if (r.profile !== undefined && !str(r.profile)) return "bad_request";
    const known = settings.clients.find((c) => c.id === client);
    if (!known || known.tokenHash !== (await this.deps.hash(r.token))) return "unauthorized";
    // a guard against a request routed to the wrong browser profile, not against an attacker; the
    // native host already routes by profile, so a request may leave it out
    if (r.profile !== undefined && r.profile !== this.deps.profile) return "wrong_profile";
    return known;
  }

  /** Forgets every listed login: on lock, on revoking a client, on turning agent sign-in off. */
  forget(): void {
    this.#choices.clear();
    this.#arms.clear();
  }

  async #pageAt(tabId: number, origin: string): Promise<URL | "no_tab" | "tab_changed"> {
    const raw = await this.deps.tabUrl(tabId).catch(() => undefined);
    if (!raw) return "no_tab";
    const page = fillableUrl(raw);
    return page && page.origin === origin ? page : "tab_changed";
  }

  #forgetExpired(): void {
    const now = this.deps.now();
    for (const [id, choice] of this.#choices) if (choice.expires <= now) this.#choices.delete(id);
  }

  /** One request off `key`'s allowance (a client's sign-ins, saves or codes, each counted alone). */
  #take(key: string, max = AGENT_RATE_MAX): boolean {
    const now = this.deps.now();
    const hits = (this.#hits.get(key) ?? []).filter((t) => now - t < AGENT_RATE_WINDOW_MS);
    if (hits.length >= max) return false;
    this.#hits.set(key, [...hits, now]);
    return true;
  }
}
