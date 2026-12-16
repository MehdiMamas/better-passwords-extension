import { describe, expect, it } from "vitest";
import { type Area, boundedArea, SettingsSync, SYNCED } from "../../src/settings-sync.ts";

const on = async () => true;

function area(initial: Record<string, unknown> = {}, { fails = false } = {}) {
  const data = { ...initial };
  const a: Area & { data: Record<string, unknown>; fails: boolean; writes: number } = {
    data,
    fails,
    writes: 0,
    get: async (key) => {
      if (a.fails) throw new Error("no sync");
      return key in data ? { [key]: data[key] } : {};
    },
    set: async (items) => {
      if (a.fails) throw new Error("quota");
      a.writes++;
      Object.assign(data, items);
    },
  };
  return a;
}

describe("settings that follow the browser profile", () => {
  it("sends only the ones that follow it, merged into what the profile holds", async () => {
    const local = area({ settings: { cards: false, saveNewLoginsTo: "work", hideMyEmail: true } });
    const sync = area({ settings: { minimalMode: true } });
    await new SettingsSync(local, sync, on).push({ cards: false, saveNewLoginsTo: "work", hideMyEmail: true });
    expect(sync.data.settings).toEqual({ minimalMode: true, cards: false });
    expect(SYNCED).not.toContain("saveNewLoginsTo");
    expect(SYNCED).not.toContain("hideMyEmail");
  });

  it("takes the profile's values over this computer's, keeping what stays local", async () => {
    const local = area({ settings: { cards: true, saveNewLoginsTo: "work", hideMyEmail: true } });
    const sync = area({ settings: { cards: false, minimalMode: true } });
    expect(await new SettingsSync(local, sync, on).pull()).toBe(true);
    expect(local.data.settings).toEqual({
      cards: false,
      minimalMode: true,
      saveNewLoginsTo: "work",
      hideMyEmail: true,
    });
  });

  it("gives an empty profile this computer's settings, so an existing user loses nothing", async () => {
    const local = area({ settings: { cards: false, saveNewLoginsTo: "work" } });
    const sync = area();
    expect(await new SettingsSync(local, sync, on).pull()).toBe(false);
    expect(sync.data.settings).toEqual({ cards: false });
  });

  it("ignores a value of the wrong type", async () => {
    const local = area({ settings: { cards: true } });
    expect(await new SettingsSync(local, area(), on).apply({ cards: "no" })).toBe(false);
    expect(local.data.settings).toEqual({ cards: true });
  });

  it("falls back to local silently where sync is missing or over quota", async () => {
    const local = area({ settings: { cards: true } });
    const broken = area({}, { fails: true });
    const sync = new SettingsSync(local, broken, on);
    await expect(sync.push({ cards: true })).resolves.toBeUndefined();
    expect(await sync.pull()).toBe(false);
    expect(local.data.settings).toEqual({ cards: true });
  });

  it("keeps a local value whose push failed, until a push gets through", async () => {
    const local = area({ settings: { cards: false } });
    const profile = area({ settings: { cards: true } });
    const sync = new SettingsSync(local, profile, on);
    profile.fails = true;
    await sync.push({ cards: false });
    profile.fails = false;
    // another device's value (or the pull at start) must not undo the unsent change...
    expect(await sync.apply({ cards: true })).toBe(false);
    expect(local.data.settings).toEqual({ cards: false });
    // ...which goes up at the next start, and then follows the profile again
    await new SettingsSync(local, profile, on).pull();
    expect(profile.data.settings).toEqual({ cards: false });
    expect(local.data.settings).toEqual({ cards: false });
    await new SettingsSync(local, profile, on).apply({ cards: true });
    expect(local.data.settings).toEqual({ cards: true });
  });

  it("runs pushes one at a time, the last save ending up in the profile", async () => {
    const local = area({ settings: { cards: true } });
    const profile = area();
    const sync = new SettingsSync(local, profile, on);
    const first = sync.push({ cards: true });
    local.data.settings = { cards: false };
    const second = sync.push({ cards: false });
    await Promise.all([first, second]);
    expect(profile.data.settings).toEqual({ cards: false });
  });

  it("seeds an empty profile only with what differs from the defaults", async () => {
    // a save writes the whole merged settings (defaults included) to local
    const local = area({ settings: { inlineMenu: true, cards: false, neverOfferOn: [] } });
    const sync = area();
    await new SettingsSync(local, sync, on).pull();
    expect(sync.data.settings).toEqual({ cards: false });
  });

  it("writes nothing to an empty profile when this computer kept every default", async () => {
    const local = area({ settings: { inlineMenu: true, cards: true } });
    const sync = area();
    await new SettingsSync(local, sync, on).pull();
    expect(sync.writes).toBe(0);
  });

  it("stops waiting for a sync area that hangs, and carries on with local settings", async () => {
    const local = area({ settings: { cards: false } });
    const hung: Area = { get: () => new Promise(() => {}), set: () => new Promise(() => {}) };
    const sync = new SettingsSync(local, boundedArea(hung, 20), on);
    expect(await sync.pull()).toBe(false);
    await expect(sync.push({ cards: true })).resolves.toBeUndefined();
    expect(local.data.settings).toEqual({ cards: false });
  });

  it("never touches the profile's storage while the switch is off", async () => {
    const local = area({ settings: { cards: false } });
    const profile = area({ settings: { cards: true } });
    const calls: string[] = [];
    const spy: Area = {
      get: async (key) => (calls.push("get"), profile.get(key)),
      set: async (items) => (calls.push("set"), profile.set(items)),
    };
    const off = new SettingsSync(local, spy, async () => false);
    await off.push({ cards: false });
    expect(await off.pull()).toBe(false);
    expect(await off.apply({ cards: true })).toBe(false);
    expect(calls).toEqual([]);
    expect(local.data.settings).toEqual({ cards: false });
  });
});
