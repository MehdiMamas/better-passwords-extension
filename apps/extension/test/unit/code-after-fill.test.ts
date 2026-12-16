import { describe, expect, it, vi } from "vitest";
import { codeOf, copyCodeAfterFill } from "../../src/background/code-after-fill.ts";

const deps = (enabled: boolean, code: string | undefined) => ({
  enabled: async () => enabled,
  code: async () => code,
  copy: vi.fn(async (_text: string) => true),
});

describe("copying the code after a fill", () => {
  it("copies the login's code when the setting is on", async () => {
    const d = deps(true, "123456");
    expect(await copyCodeAfterFill(d, 1, "ada")).toBe(true);
    expect(d.copy).toHaveBeenCalledWith("123456");
  });

  it("copies nothing with the setting off, or a login without a code", async () => {
    const off = deps(false, "123456");
    expect(await copyCodeAfterFill(off, 1, "ada")).toBe(false);
    expect(off.copy).not.toHaveBeenCalled();
    const none = deps(true, undefined);
    expect(await copyCodeAfterFill(none, 1, "ada")).toBe(false);
    expect(none.copy).not.toHaveBeenCalled();
  });

  it("leaves a fill that worked alone when the code can't be read", async () => {
    const d = { ...deps(true, "1"), code: async () => Promise.reject(new Error("cancelled")) };
    expect(await copyCodeAfterFill(d, 1, "ada")).toBe(false);
  });

  it("takes the code of the login filled, never another account's", () => {
    const codes = [
      { username: "bob", id: "1" },
      { username: "ada", id: "2" },
    ];
    expect(codeOf(codes, "ada")?.id).toBe("2");
    expect(codeOf(codes, "eve")).toBeUndefined();
  });
});
