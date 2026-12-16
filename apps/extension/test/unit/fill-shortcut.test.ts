import { describe, expect, it, vi } from "vitest";
import type { LoginRef } from "../../src/accounts/registry.ts";
import { FillShortcut, type FillShortcutDeps } from "../../src/background/fill-shortcut.ts";
import { DEFAULT_SETTINGS } from "../../src/messages.ts";

const login = (ref: string, elsewhere = false): LoginRef => ({
  ref,
  account: "a",
  username: ref,
  ...(elsewhere ? { elsewhere: true as const } : {}),
});

function shortcut({ url = "https://example.com/", never = [] as string[], unlocked = true } = {}) {
  let page = url;
  const deps = {
    tabUrl: async () => new URL(page),
    settings: async () => ({ ...DEFAULT_SETTINGS, neverOfferOn: never }),
    logins: async () => ({ logins: [login("one"), login("near", true), login("two")] }),
    fill: vi.fn(async (_tab: number, _ref: string) => "filled"),
    anyUnlocked: () => unlocked,
    openPopup: vi.fn(async () => {}),
  } satisfies FillShortcutDeps;
  return { shortcut: new FillShortcut(deps), deps, go: (to: string) => (page = to) };
}

describe("the fill shortcut", () => {
  it("fills the page's own logins one after the other, then starts again", async () => {
    const { shortcut: s, deps } = shortcut();
    for (let i = 0; i < 3; i++) await s.run(1);
    expect(deps.fill.mock.calls.map(([, ref]) => ref)).toEqual(["one", "two", "one"]);
  });

  it("starts again on another host of the same tab", async () => {
    const { shortcut: s, deps, go } = shortcut();
    await s.run(1);
    go("https://other.example.org/");
    await s.run(1);
    expect(deps.fill.mock.calls.map(([, ref]) => ref)).toEqual(["one", "one"]);
  });

  it("does nothing on a site the user wants left alone, and fills on the same steps elsewhere", async () => {
    const refused = shortcut({ never: ["example.com"] });
    expect(await refused.shortcut.run(1)).toBe("nothing");
    expect(refused.deps.fill).not.toHaveBeenCalled();
    const allowed = shortcut({ never: ["other.org"] });
    expect(await allowed.shortcut.run(1)).toBe("filled");
  });

  it("opens the popup to unlock instead of filling while locked", async () => {
    const { shortcut: s, deps } = shortcut({ unlocked: false });
    expect(await s.run(1)).toBe("locked");
    expect(deps.openPopup).toHaveBeenCalled();
    expect(deps.fill).not.toHaveBeenCalled();
  });
});
