import { describe, expect, it, vi } from "vitest";
import type { LoginRef } from "../../src/accounts/registry.ts";
import { FillShortcut, type FillShortcutDeps } from "../../src/background/fill-shortcut.ts";

const login = (ref: string, elsewhere = false): LoginRef => ({
  ref,
  account: "a",
  username: ref,
  ...(elsewhere ? { elsewhere: true as const } : {}),
});

function shortcut({ url = "https://example.com/", unlocked = true } = {}) {
  let page = url;
  let order = [login("one"), login("near", true), login("two")];
  const memory = new Map<string, unknown>();
  const deps = {
    session: {
      get: async (key: string) => (memory.has(key) ? { [key]: memory.get(key) } : {}),
      set: async (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) memory.set(k, v);
      },
      remove: async (key: string) => void memory.delete(key),
    },
    tabUrl: async () => new URL(page),
    logins: async () => ({ logins: [...order] }),
    fill: vi.fn(async (_tab: number, _ref: string) => "filled"),
    anyUnlocked: () => unlocked,
    openPopup: vi.fn(async () => {}),
  } satisfies FillShortcutDeps;
  return {
    shortcut: new FillShortcut(deps),
    // the MV3 worker slept: a new instance, the same storage.session
    wake: () => new FillShortcut(deps),
    deps,
    go: (to: string) => (page = to),
    reorder: (refs: string[]) => (order = refs.map((ref) => login(ref))),
  };
}

describe("the fill shortcut", () => {
  it("fills the page's own logins one after the other, then starts again", async () => {
    const { shortcut: s, deps } = shortcut();
    for (let i = 0; i < 3; i++) await s.run(1);
    expect(deps.fill.mock.calls.map(([, ref]) => ref)).toEqual(["one", "two", "one"]);
  });

  it("keeps cycling after the service worker sleeps and wakes", async () => {
    const { shortcut: s, deps, wake } = shortcut();
    await s.run(1);
    await wake().run(1);
    await wake().run(1);
    expect(deps.fill.mock.calls.map(([, ref]) => ref)).toEqual(["one", "two", "one"]);
    await wake().forget(1);
    await wake().run(1);
    expect(deps.fill.mock.calls.at(-1)?.[1]).toBe("one");
  });

  it("starts again on another host of the same tab", async () => {
    const { shortcut: s, deps, go } = shortcut();
    await s.run(1);
    go("https://other.example.org/");
    await s.run(1);
    expect(deps.fill.mock.calls.map(([, ref]) => ref)).toEqual(["one", "one"]);
  });

  it("keeps cycling when filling a first step moves that login to the top of the list", async () => {
    const { shortcut: s, deps, reorder } = shortcut();
    await s.run(1);
    reorder(["two", "one"]);
    await s.run(1);
    reorder(["two", "one"]);
    await s.run(1);
    expect(deps.fill.mock.calls.map(([, ref]) => ref)).toEqual(["one", "two", "one"]);
  });

  it("opens the popup to unlock instead of filling while locked", async () => {
    const { shortcut: s, deps } = shortcut({ unlocked: false });
    expect(await s.run(1)).toBe("locked");
    expect(deps.openPopup).toHaveBeenCalled();
    expect(deps.fill).not.toHaveBeenCalled();
  });
});
