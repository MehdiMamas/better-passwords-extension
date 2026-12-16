import { describe, expect, it, vi } from "vitest";
import { ContextMenu, type ContextMenuDeps, MENU_ITEMS } from "../../src/background/context-menu.ts";

function menu({ allowed = true, code = "123456" as string | null } = {}) {
  const deps = {
    menus: { removeAll: vi.fn(async () => {}), create: vi.fn(), update: vi.fn(async () => {}) },
    title: (item: string) => item,
    allowed: async () => allowed,
    fill: vi.fn(async () => "filled"),
    login: async () => ({ ref: "r1", account: "a", username: "ada" }),
    credential: vi.fn(async () => ({ username: "ada", password: "hunter2" })),
    code: async () => code ?? undefined,
    hasCode: async () => code !== null,
    copy: vi.fn(async (_text: string) => true),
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
});
