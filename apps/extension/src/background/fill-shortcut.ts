// The keyboard shortcut: fills the page's own logins one after the other, each press the next one.
// It only picks the login; the fill itself is the popup's (so Touch ID, origin checks and frame
// rules are the same).

import type { LoginRef } from "../accounts/registry.ts";

export interface FillShortcutDeps {
  /** The tab's fillable address (undefined: a page we don't fill). */
  tabUrl(tabId: number): Promise<URL | undefined>;
  /** The tab's logins, as the popup lists them. */
  logins(tabId: number): Promise<{ logins: LoginRef[] }>;
  /** The popup's fill; answers "filled" or why not. */
  fill(tabId: number, ref: string): Promise<string>;
  anyUnlocked(): boolean;
  /** Opens the popup, to unlock. Rejects where the browser can't. */
  openPopup(): Promise<void>;
  /** Where each tab's last fill is kept: storage.session, which outlives the sleeping MV3 worker. */
  session: SessionStore;
}

/** The part of `browser.storage.session` used here. */
export interface SessionStore {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

type Last = { host: string; ref: string };
const keyOf = (tabId: number) => `fillShortcut:${tabId}`;

export type ShortcutResult = "filled" | "locked" | "nothing";

export class FillShortcut {
  constructor(private readonly deps: FillShortcutDeps) {}

  /** The login the tab's last press filled, for the host it was on. */
  async #lastOf(tabId: number): Promise<Last | undefined> {
    const key = keyOf(tabId);
    const stored = (await this.deps.session.get(key).catch(() => undefined))?.[key] as Last | undefined;
    return typeof stored?.host === "string" && typeof stored.ref === "string" ? stored : undefined;
  }

  /** The tab's navigated: the next press starts again. */
  forget(tabId: number): Promise<void> {
    return this.deps.session.remove(keyOf(tabId)).catch(() => {});
  }

  /** The tab's own-site logins, or why there are none to use: a page we don't fill ("nothing") or nothing unlocked ("locked"). */
  async #own(tabId: number): Promise<{ host: string; logins: LoginRef[] } | "locked" | "nothing"> {
    const url = await this.deps.tabUrl(tabId).catch(() => undefined);
    if (!url) return "nothing";
    if (!this.deps.anyUnlocked()) return "locked";
    const { logins } = await this.deps.logins(tabId);
    return { host: url.hostname, logins: logins.filter((login) => !login.elsewhere) };
  }

  /** Fills the next login, or opens the popup to unlock where that's what's missing. */
  async run(tabId: number): Promise<ShortcutResult> {
    const own = await this.#own(tabId);
    if (own === "locked") {
      await this.deps.openPopup().catch(() => {});
      return "locked";
    }
    if (own === "nothing" || own.logins.length === 0) return "nothing";
    const last = await this.#lastOf(tabId);
    // stepped through in a fixed order: filling a first step moves that login to the top of the list
    const order = [...own.logins].sort((a, b) => a.ref.localeCompare(b.ref));
    const at = last?.host === own.host ? order.findIndex((login) => login.ref === last.ref) : -1;
    const login = (at < 0 ? own.logins[0] : order[(at + 1) % order.length]) as LoginRef;
    if ((await this.deps.fill(tabId, login.ref)) !== "filled") return "nothing";
    await this.deps.session.set({ [keyOf(tabId)]: { host: own.host, ref: login.ref } }).catch(() => {});
    return "filled";
  }
}
