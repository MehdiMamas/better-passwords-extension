// The right-click menu on editable fields (the setting contextMenu): Fill login, and copy the
// page's username, password or verification code. It picks nothing itself: a fill goes through the
// shortcut (and so the popup's fill), a copy through the clipboard helper the popup uses, which is
// cleared after the usual delay.

import type { LoginRef } from "../accounts/registry.ts";

export const MENU_ITEMS = {
  fill: "fill-login",
  username: "copy-username",
  password: "copy-password",
  code: "copy-code",
} as const;
export type MenuItem = (typeof MENU_ITEMS)[keyof typeof MENU_ITEMS];

/** The part of the browser's menus API used here. */
export interface Menus {
  removeAll(): Promise<void>;
  /** Resolves once made; a duplicate id is the caller's to ignore. */
  create(item: { id: string; title: string; contexts: string[] }): Promise<void>;
  update(id: string, change: { visible: boolean }): Promise<void>;
}

export interface ContextMenuDeps {
  menus: Menus;
  /** The item's words. */
  title(item: MenuItem): string;
  /** Whether the tab is a page we act on (fillable, and not one the user wants left alone). */
  allowed(tabId: number): Promise<boolean>;
  /** What the shortcut does (see FillShortcut.run). */
  fill(tabId: number): Promise<unknown>;
  /** The login the shortcut is on (see FillShortcut.current). */
  login(tabId: number): Promise<LoginRef | undefined>;
  /** The login's username and password (macOS may ask for Touch ID). */
  credential(tabId: number, ref: string): Promise<{ username: string; password: string }>;
  /** The verification code of the login `username` on the tab, if it has one. */
  code(tabId: number, username: string): Promise<string | undefined>;
  /** Whether that login has a verification code, without reading it. */
  hasCode(tabId: number, username: string): Promise<boolean>;
  /** Puts it on the clipboard and has it cleared later; false when it can't be cleared there. */
  copy(text: string): Promise<boolean>;
  /** The tab in front, once the accounts are known (undefined: none). */
  activeTab(): Promise<number | undefined>;
  /** The contexts the browser has for editable fields. */
  contexts: string[];
}

export class ContextMenu {
  constructor(private readonly deps: ContextMenuDeps) {}

  #chain: Promise<void> = Promise.resolve();

  /** Makes the menu (replacing what was there), or takes it away. One change at a time. */
  sync(on: boolean): Promise<void> {
    this.#chain = this.#chain.then(() => this.#sync(on)).catch(() => {});
    return this.#chain;
  }

  async #sync(on: boolean): Promise<void> {
    const { menus, title, contexts } = this.deps;
    await menus.removeAll();
    if (!on) return;
    for (const id of Object.values(MENU_ITEMS)) {
      // a duplicate id (a browser that kept the item) is no reason to lose the rest
      await menus.create({ id, title: title(id), contexts }).catch(() => {});
    }
    // the code's item shows once the page's login is known to have one (see showCode)
    await menus.update(MENU_ITEMS.code, { visible: false }).catch(() => {});
    // a worker that woke up (or a menu made again) gets no tab event: look at the tab in front now
    const tab = await this.deps.activeTab().catch(() => undefined);
    if (tab !== undefined) await this.showCode(tab);
  }

  /** Shows "Copy verification code" only where the page's login has a code. */
  async showCode(tabId: number): Promise<void> {
    const visible = await this.deps
      .allowed(tabId)
      .then(async (ok) => {
        const login = ok && (await this.deps.login(tabId));
        return login ? this.deps.hasCode(tabId, login.username) : false;
      })
      .catch(() => false);
    await this.deps.menus.update(MENU_ITEMS.code, { visible }).catch(() => {});
  }

  /** The user chose an item on the tab. `mayCopy`: the clipboard clears what's copied there. */
  async choose(id: string, tabId: number, mayCopy: Promise<boolean>): Promise<void> {
    if (!(await this.deps.allowed(tabId))) return;
    if (id === MENU_ITEMS.fill) return void (await this.deps.fill(tabId));
    if (!(await mayCopy)) return;
    const login = await this.deps.login(tabId);
    if (!login) return;
    if (id === MENU_ITEMS.code) {
      const code = await this.deps.code(tabId, login.username);
      if (code) await this.deps.copy(code);
      return;
    }
    if (id !== MENU_ITEMS.username && id !== MENU_ITEMS.password) return;
    const { username, password } = await this.deps.credential(tabId, login.ref);
    await this.deps.copy(id === MENU_ITEMS.username ? username : password);
  }
}
