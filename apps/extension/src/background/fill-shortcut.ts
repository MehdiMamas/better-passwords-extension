// The keyboard shortcut (and the right-click menu's Fill login): fills the page's own logins one
// after the other, each press the next one. It only picks the login; the fill itself is the
// popup's (so Touch ID, origin checks and frame rules are the same).

import type { LoginRef } from "../accounts/registry.ts";
import type { Settings } from "../messages.ts";
import { neverOffersOn } from "../never-offer.ts";

export interface FillShortcutDeps {
  /** The tab's fillable address (undefined: a page we don't fill). */
  tabUrl(tabId: number): Promise<URL | undefined>;
  /** The tab's own address, whatever frame was last signed in to: a site left alone covers its frames. */
  topUrl(tabId: number): Promise<URL | undefined>;
  settings(): Promise<Settings>;
  /** The tab's logins, as the popup lists them. */
  logins(tabId: number): Promise<{ logins: LoginRef[] }>;
  /** The popup's fill; answers "filled" or why not. */
  fill(tabId: number, ref: string): Promise<string>;
  anyUnlocked(): boolean;
  /** Opens the popup, to unlock. Rejects where the browser can't. */
  openPopup(): Promise<void>;
}

export type ShortcutResult = "filled" | "locked" | "nothing";

export class FillShortcut {
  /** The login each tab's last press filled, for the host it was on. */
  readonly #last = new Map<number, { host: string; ref: string }>();

  constructor(private readonly deps: FillShortcutDeps) {}

  /** The tab's navigated: the next press starts again. */
  forget(tabId: number) {
    this.#last.delete(tabId);
  }

  /**
   * The tab's own-site logins, or why there are none to use: a page we don't fill or a site the
   * user wants left alone ("nothing"), or nothing unlocked ("locked").
   */
  async #own(tabId: number): Promise<{ host: string; logins: LoginRef[] } | "locked" | "nothing"> {
    const url = await this.deps.tabUrl(tabId).catch(() => undefined);
    if (!url) return "nothing";
    const never = (await this.deps.settings()).neverOfferOn;
    const top = await this.deps.topUrl(tabId).catch(() => undefined);
    if (neverOffersOn(never, url.hostname) || (top && neverOffersOn(never, top.hostname))) return "nothing";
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
    const last = this.#last.get(tabId);
    // stepped through in a fixed order: filling a first step moves that login to the top of the list
    const order = [...own.logins].sort((a, b) => a.ref.localeCompare(b.ref));
    const at = last?.host === own.host ? order.findIndex((login) => login.ref === last.ref) : -1;
    const login = (at < 0 ? own.logins[0] : order[(at + 1) % order.length]) as LoginRef;
    if ((await this.deps.fill(tabId, login.ref)) !== "filled") return "nothing";
    this.#last.set(tabId, { host: own.host, ref: login.ref });
    return "filled";
  }

  /** The login the last press filled (else the first), for what acts on "the page's login". */
  async current(tabId: number): Promise<LoginRef | undefined> {
    const own = await this.#own(tabId);
    if (typeof own === "string") return undefined;
    const last = this.#last.get(tabId);
    return own.logins.find((login) => last?.host === own.host && login.ref === last.ref) ?? own.logins[0];
  }
}
