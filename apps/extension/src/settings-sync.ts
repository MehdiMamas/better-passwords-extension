// The settings that follow the browser profile (storage.sync), apart from those that belong to one
// computer. Local storage stays the working copy the extension reads; sync is mirrored to it: pulled
// when the extension starts and when another device changes it, and pushed key by key on every save,
// so two devices changing different settings don't undo each other (for one key, the last save wins).
// Where sync isn't there (a browser without an account, over quota), everything stays local.

import { DEFAULT_SETTINGS, type Settings } from "./messages.ts";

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

/** The synced settings found in `value`, of the right type: a corrupt or foreign value is dropped. */
export function syncedPart(value: unknown): Partial<Settings> {
  const found: Record<string, unknown> = {};
  if (typeof value !== "object" || value === null) return found;
  for (const key of SYNCED) {
    const item = (value as Record<string, unknown>)[key];
    const fits = Array.isArray(DEFAULT_SETTINGS[key])
      ? Array.isArray(item) && item.every((x) => typeof x === "string")
      : typeof item === typeof DEFAULT_SETTINGS[key];
    if (fits) found[key] = item;
  }
  return found as Partial<Settings>;
}

/** Sends the synced ones of `changes` to the profile. Never throws. */
export async function pushToSync(sync: Area, changes: Partial<Settings>): Promise<void> {
  const part = syncedPart(changes);
  if (Object.keys(part).length === 0) return;
  try {
    const current = syncedPart((await sync.get(KEY))[KEY]);
    await sync.set({ [KEY]: { ...current, ...part } });
  } catch {
    // no sync (or no room): the settings stay on this computer
  }
}

/** Makes local follow what sync holds. Returns whether local changed. Never throws. */
export async function applySync(local: Area, incoming: unknown): Promise<boolean> {
  const part = syncedPart(incoming);
  try {
    const stored = ((await local.get(KEY))[KEY] ?? {}) as Record<string, unknown>;
    const same = Object.entries(part).every(([key, value]) => JSON.stringify(stored[key]) === JSON.stringify(value));
    if (same) return false;
    await local.set({ [KEY]: { ...stored, ...part } });
    return true;
  } catch {
    return false;
  }
}

/**
 * At start: what the profile holds wins over this computer's; a profile that holds nothing yet
 * (first run of this version, or a new profile) takes this computer's, so nobody loses a setting.
 */
export async function pullFromSync(local: Area, sync: Area): Promise<boolean> {
  let held: Partial<Settings>;
  try {
    held = syncedPart((await sync.get(KEY))[KEY]);
  } catch {
    return false;
  }
  if (Object.keys(held).length > 0) return applySync(local, held);
  try {
    await pushToSync(sync, syncedPart((await local.get(KEY))[KEY]));
  } catch {
    // as in pushToSync
  }
  return false;
}
