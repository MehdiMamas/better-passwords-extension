import { describe, expect, it, vi } from "vitest";
import { ContextMenu, type ContextMenuDeps, MENU_ITEMS } from "../../src/background/context-menu.ts";

function menu({ allowed = true, code = "123456" as string | null, user = "ada" } = {}) {
  const deps = {
    menus: { removeAll: vi.fn(async () => {}), create: vi.fn(async () => {}), update: vi.fn(async () => {}) },
    title: (item: string) => item,
    allowed: async () => allowed,
    fill: vi.fn(async () => "filled"),
    login: async () => ({ ref: "r1", account: "a", username: user }),
    credential: vi.fn(async () => ({ username: "ada", password: "hunter2" })),
    // only ada has a code: another login's page must not get it
    code: async (_tab: number, username: string) => (username === "ada" ? (code ?? undefined) : undefined),
    hasCode: async (_tab: number, username: string) => username === "ada" && code !== null,
    copy: vi.fn(async (_text: string) => true),
    activeTab: async () => 7 as number | undefined,
    contexts: ["editable"],
  } satisfies ContextMenuDeps;
  return { menu: new ContextMenu(deps), deps };
}

describe("the right-click menu", () => {
  it("is made on fields when on, and removed when off", async () => {
    const on = menu();
    await on.menu.sync(true);
    expect(on.deps.menus.create).toHaveBeenCalledTimes(4);
    const off = menu();
    await off.menu.sync(false);
    expect(off.deps.menus.removeAll).toHaveBeenCalled();
    expect(off.deps.menus.create).not.toHaveBeenCalled();
  });

  it("copies the password, and nothing where it isn't allowed", async () => {
    const refused = menu({ allowed: false });
    await refused.menu.choose(MENU_ITEMS.password, 1, Promise.resolve(true));
    expect(refused.deps.copy).not.toHaveBeenCalled();
    const ok = menu();
    await ok.menu.choose(MENU_ITEMS.password, 1, Promise.resolve(true));
    expect(ok.deps.copy).toHaveBeenCalledWith("hunter2");
  });

  it("copies nothing it can't clear again", async () => {
    const { menu: m, deps } = menu();
    await m.choose(MENU_ITEMS.password, 1, Promise.resolve(false));
    expect(deps.credential).not.toHaveBeenCalled();
  });

  it("copies the code only where the login has one, and fills like the shortcut", async () => {
    const none = menu({ code: null });
    await none.menu.choose(MENU_ITEMS.code, 1, Promise.resolve(true));
    expect(none.deps.copy).not.toHaveBeenCalled();
    await none.menu.showCode(1);
    expect(none.deps.menus.update).toHaveBeenLastCalledWith(MENU_ITEMS.code, { visible: false });
    const some = menu();
    await some.menu.choose(MENU_ITEMS.code, 1, Promise.resolve(true));
    expect(some.deps.copy).toHaveBeenCalledWith("123456");
    await some.menu.choose(MENU_ITEMS.fill, 1, Promise.resolve(false));
    expect(some.deps.fill).toHaveBeenCalledWith(1);
  });

  it("copies the code of the login it picked only, never another account's", async () => {
    const other = menu({ user: "bob" });
    await other.menu.choose(MENU_ITEMS.code, 1, Promise.resolve(true));
    expect(other.deps.copy).not.toHaveBeenCalled();
    await other.menu.showCode(1);
    expect(other.deps.menus.update).toHaveBeenLastCalledWith(MENU_ITEMS.code, { visible: false });
    const own = menu();
    await own.menu.showCode(1);
    expect(own.deps.menus.update).toHaveBeenLastCalledWith(MENU_ITEMS.code, { visible: true });
  });

  it("shows the code item for the tab in front once the menu is made again (a woken worker)", async () => {
    const { menu: m, deps } = menu();
    await m.sync(true);
    expect(deps.menus.update).toHaveBeenLastCalledWith(MENU_ITEMS.code, { visible: true });
    const none = menu({ code: null });
    await none.menu.sync(true);
    expect(none.deps.menus.update).toHaveBeenLastCalledWith(MENU_ITEMS.code, { visible: false });
  });

  it("makes the other items when one's id was already there", async () => {
    const { menu: m, deps } = menu();
    deps.menus.create.mockRejectedValueOnce(new Error("Cannot create item with duplicate id"));
    await m.sync(true);
    expect(deps.menus.create).toHaveBeenCalledTimes(4);
  });
});
