// Agent sign-in's link to the local agent program (packages/agent): while the user has it on, the
// background keeps a native-messaging port to `app.betterpasswords.agent`, which relays requests
// from local clients (a CLI, an MCP server). Every request goes through AgentSignIn; this file only
// keeps the settings, the client list, the activity list and the port. See docs/agent-sign-in.md.

import {
  AGENT_DEFAULTS,
  type AgentClient,
  type AgentDeps,
  type AgentEvent,
  type AgentSettings,
  AgentSignIn,
} from "./agent-sign-in.ts";

export const AGENT_HOST = "app.betterpasswords.agent";
const ACTIVITY_MAX = 200;
const FAILURES_PER_MINUTE = 20;
/** Failures anyone who can open the socket can cause without a valid token. */
const TOKENLESS = new Set(["unauthorized", "disabled", "bad_request"]);
const RETRY_MS = 30_000;

/** What the settings page shows: never a token or its hash. */
export interface AgentView {
  enabled: boolean;
  profile: { id: string; name: string };
  clients: {
    id: string;
    name: string;
    origins: string[];
    save: boolean;
    codes: boolean;
    passkeys: boolean;
    allSites: boolean;
  }[];
  activity: AgentEvent[];
  host: "off" | "connecting" | "connected" | { error: string };
}

type BridgeDeps = Omit<AgentDeps, "settings" | "profile" | "audit" | "hash" | "now" | "newChoice"> & {
  /** A system notification; the text never holds a username, password or code. */
  notify(title: string, message: string): void;
};
/** Outcomes that fill or write something: each one shows a notification, always. */
const NOTIFIED: Record<string, string> = {
  sign_in: "signed in",
  save: "saved a login",
  code: "entered a code",
  passkey: "used a passkey",
};

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

/** An exact https origin ("https://github.com"), or undefined for anything else. */
export function exactOrigin(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim().includes("://") ? raw.trim() : `https://${raw.trim()}`);
    // a plain host name only: no wildcard, no credentials, no port games beyond what URL allows
    const plain = /^[a-z0-9.-]+$/.test(url.hostname) && url.hostname.includes(".");
    return url.protocol === "https:" && plain && !url.username && !url.password ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

export class AgentBridge {
  readonly #agent: AgentSignIn;
  #profile: { id: string; name: string } | undefined;
  #activity: AgentEvent[] | undefined;
  #port: Browser.runtime.Port | undefined;
  #host: AgentView["host"] = "off";
  #retry: ReturnType<typeof setTimeout> | undefined;
  #saving: Promise<void> = Promise.resolve();
  #writes: Promise<unknown> = Promise.resolve();
  #failures: number[] = [];

  readonly #notify: BridgeDeps["notify"];

  constructor({ notify, ...deps }: BridgeDeps) {
    const self = this;
    this.#notify = notify;
    this.#agent = new AgentSignIn({
      ...deps,
      settings: () => this.#settings(),
      // set before the port opens (see #connect), so before any request arrives
      get profile() {
        return self.#profile?.id ?? "";
      },
      audit: (event) => this.#audit(event),
      hash: sha256,
      now: () => Date.now(),
      newChoice: () => base64url(random(18)),
    });
  }

  /** See AgentSignIn.claimPasskey. */
  claimPasskey(tabId: number, origin: string, matches: number): Promise<boolean> {
    return this.#agent.claimPasskey(tabId, origin, matches);
  }

  /** At start, and whenever the switch changes: opens or closes the port to match. */
  async start(): Promise<void> {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && "agent" in changes) void this.#sync();
    });
    await this.#sync();
  }

  async view(): Promise<AgentView> {
    const settings = await this.#settings();
    return {
      enabled: settings.enabled,
      profile: await this.#ensureProfile(),
      clients: settings.clients.map(({ id, name, origins, save, codes, passkeys, allSites }) => ({
        id,
        name,
        origins,
        save: save === true,
        codes: codes === true,
        passkeys: passkeys === true,
        allSites: allSites === true,
      })),
      activity: [...(await this.#loadActivity())].reverse(),
      host: this.#host,
    };
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await this.#update((s) => ({ ...s, enabled }));
  }

  /** A new client: its token is returned this once and never kept (only its SHA-256). */
  async addClient(rawName: string): Promise<{ id: string; token: string }> {
    const name = rawName.trim().slice(0, 60) || "Agent";
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 24) || "agent";
    const id = `${slug}-${hex(random(3).buffer)}`;
    const token = `${id}.${base64url(random(32))}`;
    const client: AgentClient = { id, name, tokenHash: await sha256(token), origins: [] };
    await this.#update((s) => ({ ...s, clients: [...s.clients, client] }));
    return { id, token };
  }

  async removeClient(id: string): Promise<void> {
    await this.#update((s) => ({ ...s, clients: s.clients.filter((c) => c.id !== id) }));
  }

  /** Replaces a client's sites with these exact https origins; anything else is refused. */
  async setOrigins(id: string, raw: string[]): Promise<string[]> {
    const origins = raw.map(exactOrigin);
    if (origins.some((o) => o === undefined)) throw new Error("Only exact https sites, such as https://github.com");
    const unique = [...new Set(origins as string[])];
    await this.#update((s) => ({
      ...s,
      clients: s.clients.map((c) => (c.id === id ? { ...c, origins: unique } : c)),
    }));
    return unique;
  }

  /** What a client may do beyond signing in: add new logins, have codes entered. */
  async setPermissions(
    id: string,
    permissions: Partial<Record<"save" | "codes" | "passkeys" | "allSites", boolean | undefined>>,
  ): Promise<void> {
    const changes = Object.fromEntries(
      (["save", "codes", "passkeys", "allSites"] as const).flatMap((key) =>
        permissions[key] === undefined ? [] : [[key, permissions[key] === true]],
      ),
    );
    await this.#update((s) => ({
      ...s,
      clients: s.clients.map((c) => (c.id === id ? { ...c, ...changes } : c)),
    }));
  }

  async setProfileName(name: string): Promise<void> {
    const profile = await this.#ensureProfile();
    this.#profile = { ...profile, name: name.trim().slice(0, 60) || profile.name };
    await browser.storage.local.set({ agentProfile: this.#profile });
    this.#hello();
  }

  async clearActivity(): Promise<void> {
    this.#writes = this.#writes.then(async () => {
      this.#activity = [];
      await browser.storage.local.set({ agentActivity: [] });
    });
    const run = this.#writes;
    this.#writes = run.catch(() => {});
    await run;
  }

  async #settings(): Promise<AgentSettings> {
    const { agent } = await browser.storage.local.get("agent");
    const stored = agent as Partial<AgentSettings> | undefined;
    return {
      enabled: stored?.enabled === true,
      clients: Array.isArray(stored?.clients) ? stored.clients : AGENT_DEFAULTS.clients,
    };
  }

  async #update(change: (s: AgentSettings) => AgentSettings): Promise<void> {
    // one change at a time: two quick edits can't drop each other
    const run = this.#saving.then(async () => {
      await browser.storage.local.set({ agent: change(await this.#settings()) });
    });
    this.#saving = run.catch(() => {});
    await run;
    // a pending listing from before the change must not outlive it (a revoked client, a dropped site)
    this.#agent.forget();
  }

  async #ensureProfile(): Promise<{ id: string; name: string }> {
    if (this.#profile) return this.#profile;
    const { agentProfile } = await browser.storage.local.get("agentProfile");
    const stored = agentProfile as { id?: unknown; name?: unknown } | undefined;
    this.#profile =
      typeof stored?.id === "string" && typeof stored.name === "string"
        ? { id: stored.id, name: stored.name }
        : { id: hex(random(8).buffer), name: "This browser" };
    if (stored?.id !== this.#profile.id) await browser.storage.local.set({ agentProfile: this.#profile });
    return this.#profile;
  }

  async #loadActivity(): Promise<AgentEvent[]> {
    if (!this.#activity) {
      const { agentActivity } = await browser.storage.local.get("agentActivity");
      this.#activity = Array.isArray(agentActivity) ? (agentActivity as AgentEvent[]) : [];
    }
    return this.#activity;
  }

  #audit(event: AgentEvent): void {
    const what = NOTIFIED[event.op];
    if (event.outcome === "ok" && what) {
      void this.#settings()
        .then((s) => {
          const name = s.clients.find((c) => c.id === event.client)?.name ?? "An agent";
          this.#notify(`Agent ${what}`, `${name} on ${event.origin ?? "a site"}`);
        })
        .catch(() => {});
    }
    // a local process can send failing requests without any token: keep at most a few a minute, so
    // they can't push the real events out of the list
    if (TOKENLESS.has(event.outcome)) {
      const now = Date.now();
      this.#failures = this.#failures.filter((at) => now - at < 60_000);
      if (this.#failures.length >= FAILURES_PER_MINUTE) return;
      this.#failures.push(now);
    }
    // one write at a time, so two events close together don't overwrite each other
    this.#writes = this.#writes
      .then(() => this.#loadActivity())
      .then((list) => {
        list.push(event);
        if (list.length > ACTIVITY_MAX) list.splice(0, list.length - ACTIVITY_MAX);
        return browser.storage.local.set({ agentActivity: list });
      })
      .catch(() => {});
  }

  async #sync(): Promise<void> {
    const { enabled } = await this.#settings();
    if (!enabled) {
      clearTimeout(this.#retry);
      this.#port?.disconnect();
      this.#port = undefined;
      this.#host = "off";
      this.#agent.forget();
      return;
    }
    if (!this.#port && !this.#connecting) {
      this.#connecting = true;
      await this.#connect().finally(() => {
        this.#connecting = false;
      });
    }
  }

  /** Set while #connect awaits the profile, so two quick syncs don't open two ports. */
  #connecting = false;

  async #connect(): Promise<void> {
    await this.#ensureProfile();
    this.#host = "connecting";
    let port: Browser.runtime.Port;
    try {
      port = browser.runtime.connectNative(AGENT_HOST);
    } catch (error) {
      this.#disconnected(error instanceof Error ? error.message : String(error));
      return;
    }
    this.#port = port;
    port.onMessage.addListener((message: unknown) => {
      if (this.#host !== "connected") this.#host = "connected";
      void this.#onMessage(port, message);
    });
    port.onDisconnect.addListener((p) => {
      if (this.#port !== port) return;
      this.#port = undefined;
      // Firefox puts the reason on the port, Chromium in lastError
      const reason = (p as { error?: { message?: string } }).error?.message ?? browser.runtime.lastError?.message;
      this.#disconnected(reason ?? "The agent program stopped");
    });
    this.#hello();
  }

  #hello(): void {
    if (this.#port && this.#profile) {
      this.#port.postMessage({ type: "hello", profile: this.#profile.id, name: this.#profile.name });
    }
  }

  #disconnected(reason: string): void {
    this.#host = { error: reason };
    this.#agent.forget();
    clearTimeout(this.#retry);
    // the program may be installed later; a retry costs nothing while it's off (see #sync)
    this.#retry = setTimeout(() => void this.#sync(), RETRY_MS);
  }

  async #onMessage(port: Browser.runtime.Port, message: unknown): Promise<void> {
    const m = message as { hid?: unknown; request?: unknown } | null;
    if (!m || typeof m !== "object" || typeof m.hid !== "number" || !Number.isSafeInteger(m.hid)) return;
    const reply = await this.#agent.handle(m.request);
    if (this.#port === port) port.postMessage({ hid: m.hid, reply });
  }
}
