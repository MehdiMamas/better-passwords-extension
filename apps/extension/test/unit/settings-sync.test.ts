import { describe, expect, it } from "vitest";
import { type Area, applySync, pullFromSync, pushToSync, SYNCED } from "../../src/settings-sync.ts";

function area(initial: Record<string, unknown> = {}, broken = false) {
  const data = { ...initial };
  const a: Area & { data: Record<string, unknown> } = {
    data,
    get: async (key) => {
      if (broken) throw new Error("no sync");
      return key in data ? { [key]: data[key] } : {};
    },
    set: async (items) => {
      if (broken) throw new Error("quota");
      Object.assign(data, items);
    },
  };
  return a;
}

describe("settings that follow the browser profile", () => {
  it("sends only the ones that follow it, merged into what the profile holds", async () => {
    const sync = area({ settings: { minimalMode: true } });
    await pushToSync(sync, { cards: false, saveNewLoginsTo: "work", hideMyEmail: true });
    expect(sync.data.settings).toEqual({ minimalMode: true, cards: false });
    expect(SYNCED).not.toContain("saveNewLoginsTo");
    expect(SYNCED).not.toContain("hideMyEmail");
  });

  it("takes the profile's values over this computer's, keeping what stays local", async () => {
    const local = area({ settings: { cards: true, saveNewLoginsTo: "work", hideMyEmail: true } });
    const sync = area({ settings: { cards: false, neverOfferOn: ["example.com"] } });
    expect(await pullFromSync(local, sync)).toBe(true);
    expect(local.data.settings).toEqual({
      cards: false,
      neverOfferOn: ["example.com"],
      saveNewLoginsTo: "work",
      hideMyEmail: true,
    });
  });

  it("gives an empty profile this computer's settings, so an existing user loses nothing", async () => {
    const local = area({ settings: { cards: false, saveNewLoginsTo: "work" } });
    const sync = area();
    expect(await pullFromSync(local, sync)).toBe(false);
    expect(sync.data.settings).toEqual({ cards: false });
  });

  it("ignores a value of the wrong type from the profile", async () => {
    const local = area({ settings: { cards: true } });
    await applySync(local, { cards: "no", neverOfferOn: [1] });
    expect(local.data.settings).toEqual({ cards: true });
  });

  it("falls back to local silently where sync is missing or over quota", async () => {
    const local = area({ settings: { cards: true } });
    const broken = area({}, true);
    await expect(pushToSync(broken, { cards: false })).resolves.toBeUndefined();
    expect(await pullFromSync(local, broken)).toBe(false);
    expect(local.data.settings).toEqual({ cards: true });
  });
});
