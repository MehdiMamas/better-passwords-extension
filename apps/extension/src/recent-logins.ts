// Which login was used last on each site, so it comes first in the menu and the popup. Only
// hashes are kept (of the site and of the username, each with a random salt of this install), never
// the names themselves. Cleared from the popup's settings.

/** What storage.local keeps under `recentLogins`: site hash → username hash → when it was used. */
export interface RecentData {
  salt: string;
  sites: Record<string, Record<string, number>>;
}

export interface RecentStore {
  load(): Promise<RecentData | undefined>;
  save(data: RecentData | undefined): Promise<void>;
}

/** Past these, the least recently used sites and usernames are forgotten. */
export const MAX_SITES = 200;
export const MAX_USERNAMES = 20;

async function hash(salt: string, value: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${salt}\0${value.trim().toLowerCase()}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const newest = (users: Record<string, number>) => Math.max(0, ...Object.values(users));

export class RecentLogins {
  /** One change at a time: each reads what the last one left. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: RecentStore,
    private readonly now: () => number = Date.now,
  ) {}

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(work);
    this.#queue = result.catch(() => {});
    return result;
  }

  /** `username` was just filled on `site`. */
  use(site: string, username: string): Promise<void> {
    return this.#serial(async () => {
      const data = (await this.store.load()) ?? { salt: crypto.randomUUID(), sites: {} };
      const siteKey = await hash(data.salt, site);
      const users = { ...data.sites[siteKey], [await hash(data.salt, username)]: this.now() };
      const kept = Object.entries(users)
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_USERNAMES);
      const sites = Object.entries({ ...data.sites, [siteKey]: Object.fromEntries(kept) })
        .sort((a, b) => newest(b[1]) - newest(a[1]))
        .slice(0, MAX_SITES);
      await this.store.save({ salt: data.salt, sites: Object.fromEntries(sites) });
    });
  }

  /** `logins` with the one used last on `site` first, and so on; those never used keep their order. */
  async sort<T extends { username: string }>(site: string, logins: T[]): Promise<T[]> {
    const data = await this.store.load();
    if (!data || logins.length < 2) return logins;
    const used = data.sites[await hash(data.salt, site)];
    if (!used) return logins;
    const times = await Promise.all(logins.map(async ({ username }) => used[await hash(data.salt, username)] ?? 0));
    return logins
      .map((login, i) => ({ login, at: times[i] as number }))
      .sort((a, b) => b.at - a.at)
      .map(({ login }) => login);
  }

  clear(): Promise<void> {
    return this.#serial(() => this.store.save(undefined));
  }
}
