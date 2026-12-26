// Fill on load (docs/fill-on-load.md): the page that may be filled with nobody asking, its one login, and
// how often.

import type { PageLogin } from "../accounts/registry.ts";
import { registrableSite } from "../same-site-frame.ts";
import { fillableUrl, isInsecure, isThisComputer, sameFillableOrigin } from "../url-policy.ts";

/**
 * The page to fill, if its content script may ask for that: the tab's own page, never a frame in it, over
 * https (or on this computer). A local http host the user allowed isn't: there, anyone on the network can
 * put a form in the page, so filling it takes a person.
 */
export function pageToFill(
  caller: { url: string; frameId: number },
  tabUrl: string | undefined,
  sendsTo: readonly string[],
): URL | undefined {
  const url = fillableUrl(caller.url);
  if (caller.frameId !== 0 || !url || isInsecure(url) || !sameFillableOrigin(tabUrl, caller.url)) return undefined;
  return sendsTo.every((origin) => staysHome(origin, url)) ? url : undefined;
}

/** Whether a form of `page` sent to `origin` stays with the page's own site, and encrypted. */
function staysHome(origin: string, page: URL): boolean {
  if (origin === page.origin) return true;
  if (!URL.canParse(origin)) return false;
  const { protocol, hostname } = new URL(origin);
  return protocol === "https:" && registrableSite(hostname) === registrableSite(page.hostname);
}

/** The one login saved for the page's own origin; with none, or several, there's nothing to fill unasked. */
export function loneLogin(logins: readonly PageLogin[], page: URL): PageLogin | undefined {
  const own = logins.filter(({ sites }) => sites.some((site) => isSavedForOrigin(site, page)));
  return own.length === 1 ? own[0] : undefined;
}

/**
 * Whether `site`, as an account saved it (a bare host or a URL), is the page's own origin: this very host,
 * no parent, subdomain or related domain, on this very port. A site saved without a port is on the usual
 * one, except on this computer, where every project has its own and accounts keep only "localhost". One
 * saved with http before the page moved to https is the same site.
 */
function isSavedForOrigin(site: string, page: URL): boolean {
  const written = site.trim();
  const address = written.includes("://") ? written : `https://${written}`;
  if (!written || !URL.canParse(address)) return false;
  const saved = new URL(address);
  if (saved.protocol !== "https:" && saved.protocol !== "http:") return false;
  if (saved.hostname.replace(/\.$/, "") !== page.hostname.replace(/\.$/, "")) return false;
  return saved.port === page.port || (saved.port === "" && isThisComputer(page.hostname));
}

/** However often a site loads in a tab, a password is read for it once in this long. */
export const READ_ONCE_MS = 5 * 60_000;

/** When a password was read for a page as it loaded: by tab, then by the page's origin. */
export type StoredLoadReads = Record<string, Record<string, number>>;

export interface LoadReadStore {
  load(): Promise<StoredLoadReads | undefined>;
  save(reads: StoredLoadReads): Promise<void>;
}

/**
 * Which tabs a password was read for as a page loaded. A page can load over and over by itself: each time
 * could ask for Touch ID, and give what's put into the page another try at the password. Kept in the
 * session's storage, as the background may stop in between.
 */
export class LoadReads {
  // one change at a time: each reads what the one before saved
  #queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: LoadReadStore,
    private readonly now: () => number = Date.now,
  ) {}

  #change<T>(change: (reads: StoredLoadReads) => T): Promise<T> {
    const next = this.#queue.then(async () => {
      const reads = { ...(await this.store.load()) };
      const result = change(reads);
      await this.store.save(reads);
      return result;
    });
    this.#queue = next.catch(() => {});
    return next;
  }

  /** Whether a password may be read for the tab's page at `origin`. A yes counts as the read. */
  mayRead(tabId: number, origin: string): Promise<boolean> {
    return this.#change((reads) => {
      const now = this.now();
      const recent = Object.entries(reads[tabId] ?? {}).filter(([, at]) => at <= now && now - at < READ_ONCE_MS);
      const may = !recent.some(([read]) => read === origin);
      reads[tabId] = Object.fromEntries(may ? [...recent, [origin, now]] : recent);
      return may;
    });
  }

  tabClosed(tabId: number): Promise<void> {
    return this.#change((reads) => {
      delete reads[tabId];
    });
  }
}
