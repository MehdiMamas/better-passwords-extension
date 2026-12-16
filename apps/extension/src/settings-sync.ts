// The settings that follow the browser profile (storage.sync), apart from those that belong to one
// computer. Local storage stays the working copy the extension reads; sync is mirrored to it: pulled
// when the extension starts and when another device changes it, and pushed key by key on every save,
// so two devices changing different settings don't undo each other (for one key, the last save wins).
// Where sync isn't there (a browser without an account, over quota), everything stays local.

import { DEFAULT_SETTINGS, type Settings } from "./messages.ts";
import { MAX_NEVER_OFFER } from "./never-offer.ts";

/**
 * What follows the profile. Not the accounts saved to (they name this browser's accounts), the
 * dismissed hints, nor Hide My Email (its consent is asked per computer).
 */
export const SYNCED = [
  "inlineMenu",
  "oneTimeCodes",
  "cards",
  "generatePasswords",
  "hidePasskeyList",
  "hideAddressList",
  "minimalMode",
  "neverOfferOn",
  "contextMenu",
  "copyCodeAfterFill",
  "saveWithoutAsking",
] as const satisfies readonly (keyof Settings)[];

/** The part of a storage area used here (local or sync). */
export interface Area {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

const KEY = "settings";

/** `area` where a call that takes longer than `ms` fails, so a sync that hangs never holds the queue. */
export function boundedArea(area: Area, ms = 3000): Area {
  const within = <T>(job: Promise<T>) =>
    Promise.race([job, new Promise<never>((_, no) => setTimeout(() => no(new Error("sync timed out")), ms))]);
  return { get: (key) => within(area.get(key)), set: (items) => within(area.set(items)) };
}

/** What differs from the defaults: a save writes the defaults too, and those say nothing the user chose. */
function chosen(part: Partial<Settings>): Partial<Settings> {
  return Object.fromEntries(
    Object.entries(part).filter(
      ([key, v]) => JSON.stringify(v) !== JSON.stringify(DEFAULT_SETTINGS[key as keyof Settings]),
    ),
  );
}

/** The synced settings found in `value`, of the right type: a corrupt or foreign value is dropped. */
export function syncedPart(value: unknown): Partial<Settings> {
  const found: Record<string, unknown> = {};
  if (typeof value !== "object" || value === null) return found;
  for (const key of SYNCED) {
    const item = (value as Record<string, unknown>)[key];
    const fits = Array.isArray(DEFAULT_SETTINGS[key])
      ? Array.isArray(item) && item.every((x) => typeof x === "string")
      : typeof item === typeof DEFAULT_SETTINGS[key];
    // the list stays under what a synced setting may hold (8 KB)
    if (fits) found[key] = Array.isArray(item) ? item.slice(0, MAX_NEVER_OFFER) : item;
  }
  return found as Partial<Settings>;
}

/** Where the keys whose last push failed are kept (local), until a push gets them through. */
const DIRTY = "settingsDirty";

/**
 * Keeps local and sync in step. Pushes run one at a time. A key whose push failed (offline, over
 * quota) is remembered as dirty: it keeps its local value, which neither a pull nor a change from
 * another device may overwrite, and is pushed again at the next start or save.
 */
export class SettingsSync {
  #chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly local: Area,
    private readonly sync: Area,
  ) {}

  /** Runs `job` after the ones before it; its failure never stops the next. */
  #queue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.#chain.then(job, job);
    this.#chain = run.catch(() => {});
    return run;
  }

  async #dirty(): Promise<string[]> {
    const stored = (await this.local.get(DIRTY))[DIRTY];
    return Array.isArray(stored) ? stored.filter((k): k is string => typeof k === "string") : [];
  }

  /** Pushes the dirty keys' local values; those that get through stop being dirty. Never throws. */
  async #flush(): Promise<void> {
    try {
      const dirty = await this.#dirty();
      if (dirty.length === 0) return;
      const mine = syncedPart((await this.local.get(KEY))[KEY]);
      const send = Object.fromEntries(Object.entries(mine).filter(([key]) => dirty.includes(key)));
      const current = syncedPart((await this.sync.get(KEY))[KEY]);
      await this.sync.set({ [KEY]: { ...current, ...send } });
      await this.local.set({ [DIRTY]: [] });
    } catch {
      // no sync (or no room): the settings stay on this computer, dirty
    }
  }

  /** Sends the synced ones of `changes` (already saved locally) to the profile. Never throws. */
  push(changes: Partial<Settings>): Promise<void> {
    const keys = Object.keys(syncedPart(changes));
    if (keys.length === 0) return Promise.resolve();
    return this.#queue(async () => {
      try {
        await this.local.set({ [DIRTY]: [...new Set([...(await this.#dirty()), ...keys])] });
      } catch {
        return;
      }
      await this.#flush();
    });
  }

  /** Makes local follow `incoming` (what sync holds), except keys still waiting to be pushed. Whether local changed. */
  apply(incoming: unknown): Promise<boolean> {
    return this.#queue(() => this.#applyClean(syncedPart(incoming)));
  }

  /**
   * At start: pushes what's still waiting, then what the profile holds wins over the computer's,
   * except that an empty profile takes the computer's choices (not the defaults), so nobody loses a setting.
   */
  pull(): Promise<boolean> {
    return this.#queue(async () => {
      await this.#flush();
      let held: Partial<Settings>;
      try {
        held = syncedPart((await this.sync.get(KEY))[KEY]);
      } catch {
        return false;
      }
      if (Object.keys(held).length > 0) return this.#applyClean(held);
      try {
        const mine = chosen(syncedPart((await this.local.get(KEY))[KEY]));
        if (Object.keys(mine).length > 0) await this.sync.set({ [KEY]: mine });
      } catch {
        // as above: stays local
      }
      return false;
    });
  }

  /** Writes `held` to local, but not the keys still waiting to be pushed. */
  async #applyClean(held: Partial<Settings>): Promise<boolean> {
    try {
      const dirty = await this.#dirty();
      const part = Object.fromEntries(Object.entries(held).filter(([key]) => !dirty.includes(key)));
      const stored = ((await this.local.get(KEY))[KEY] ?? {}) as Record<string, unknown>;
      const same = Object.entries(part).every(([k, v]) => JSON.stringify(stored[k]) === JSON.stringify(v));
      if (same) return false;
      await this.local.set({ [KEY]: { ...stored, ...part } });
      return true;
    } catch {
      return false;
    }
  }
}
