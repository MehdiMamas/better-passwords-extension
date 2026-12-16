// Agent sign-in, proof of concept (issue #70): what the background decides when a local program
// the user authorized asks to sign in on a tab. Off by default; nothing calls this yet. The
// transport (a local socket or pipe behind a native host) is a separate decision, see
// docs/agent-sign-in.md. Every reply is built from the fields below only: a password, code or key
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
}

export interface AgentSettings {
  enabled: boolean;
  clients: AgentClient[];
}

export const AGENT_DEFAULTS: AgentSettings = { enabled: false, clients: [] };

/** sign_in requests per client per window. */
export const AGENT_RATE_MAX = 10;
export const AGENT_RATE_WINDOW_MS = 10 * 60 * 1000;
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
  | "stale_choice"
  | "declined"
  | "fill_failed";

export type AgentReply =
  | { ok: true; op: "status"; locked: boolean }
  | { ok: true; op: "logins"; origin: string; logins: { choice: string; username: string }[] }
  | { ok: true; op: "sign_in"; origin: string; filled: true }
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
  accounts: Pick<Accounts, "logins" | "credential" | "anyUnlocked">;
  /** Fills through the same path as a human's fill, which checks the origin again in the page. */
  fill(tabId: number, origin: string, credential: Credential): Promise<boolean>;
  audit(event: AgentEvent): void;
  hash(token: string): Promise<string>;
  now(): number;
  newChoice(): string;
}

interface Choice {
  client: string;
  tabId: number;
  origin: string;
  ref: string;
  expires: number;
}

const fail = (error: AgentError): AgentReply => ({ ok: false, error });
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 512;

export class AgentSignIn {
  // shortcut: choices and rate limits live in memory, so a restarted worker forgets them (choices
  // go stale, which is safe; the limit resets). Persist to storage.session if that proves abusable.
  readonly #choices = new Map<string, Choice>();
  readonly #hits = new Map<string, number[]>();

  constructor(private readonly deps: AgentDeps) {}

  async handle(request: unknown): Promise<AgentReply> {
    const r = (request && typeof request === "object" ? request : {}) as Record<string, unknown>;
    const op = typeof r.op === "string" ? r.op.slice(0, 32) : "?";
    let client: string | undefined;
    let origin: string | undefined;
    const done = (reply: AgentReply): AgentReply => {
      this.deps.audit({
        at: this.deps.now(),
        op,
        outcome: reply.ok ? "ok" : reply.error,
        ...(client ? { client } : {}),
        ...(origin ? { origin } : {}),
      });
      return reply;
    };

    const settings = await this.deps.settings();
    if (!settings.enabled) return done(fail("disabled"));
    if (!str(r.client) || !str(r.token) || !str(r.profile)) return done(fail("bad_request"));
    const known = settings.clients.find((c) => c.id === r.client);
    if (!known || known.tokenHash !== (await this.deps.hash(r.token))) return done(fail("unauthorized"));
    client = known.id;
    if (r.profile !== this.deps.profile) return done(fail("wrong_profile"));

    if (op === "status") return done({ ok: true, op: "status", locked: !this.deps.accounts.anyUnlocked });
    if (op !== "logins" && op !== "sign_in") return done(fail("bad_request"));
    if (typeof r.tabId !== "number" || !Number.isInteger(r.tabId) || !str(r.origin)) return done(fail("bad_request"));
    const tabId = r.tabId;
    origin = r.origin;

    // the tab must be on exactly the origin the client named, and that origin authorized for it
    const page = await this.#pageAt(tabId, origin);
    if (page === "no_tab" || page === "tab_changed") return done(fail(page));
    if (!known.origins.includes(origin)) return done(fail("site_not_allowed"));

    if (op === "logins") {
      let logins: Awaited<ReturnType<Accounts["logins"]>>;
      try {
        logins = await this.deps.accounts.logins(page, { tabId });
      } catch {
        return done(fail("locked"));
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
            expires: now + AGENT_CHOICE_MS,
          });
          return { choice, username: login.username };
        });
      return done({ ok: true, op: "logins", origin, logins: listed });
    }

    // sign_in: a choice this client listed for this tab and origin, not yet used or expired
    if (!str(r.choice)) return done(fail("bad_request"));
    this.#forgetExpired();
    const choice = this.#choices.get(r.choice);
    if (!choice || choice.client !== known.id || choice.tabId !== tabId || choice.origin !== origin) {
      return done(fail("stale_choice"));
    }
    this.#choices.delete(r.choice);
    if (!this.#take(known.id)) return done(fail("rate_limited"));

    let credential: Credential;
    try {
      // the provider may ask the user first (Touch ID) and may say no
      credential = await this.deps.accounts.credential(page, choice.ref, { tabId });
    } catch (error) {
      return done(fail((error as { code?: string }).code === "locked" ? "locked" : "declined"));
    }
    // the read can take as long as a Touch ID prompt: check the tab again right before filling
    const now = await this.#pageAt(tabId, origin);
    if (now === "no_tab" || now === "tab_changed") return done(fail(now));
    const filled = await this.deps.fill(tabId, origin, credential).catch(() => false);
    return done(filled ? { ok: true, op: "sign_in", origin, filled: true } : fail("fill_failed"));
  }

  /** Forgets every listed login: on lock, on revoking a client, on turning agent sign-in off. */
  forget(): void {
    this.#choices.clear();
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

  #take(client: string): boolean {
    const now = this.deps.now();
    const hits = (this.#hits.get(client) ?? []).filter((t) => now - t < AGENT_RATE_WINDOW_MS);
    if (hits.length >= AGENT_RATE_MAX) return false;
    this.#hits.set(client, [...hits, now]);
    return true;
  }
}
