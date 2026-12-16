// Personal build updates: which release is newer, and that nothing is swapped in that the agent
// program didn't unpack and check.

import { describe, expect, it } from "vitest";
import { isPersonal, newer, newestPersonal, PersonalUpdates } from "../../src/background/personal-update.ts";

const release = (tag: string, extra: object = {}) => ({ tag_name: tag, draft: false, prerelease: false, ...extra });

describe("personal updates", () => {
  it("tells a personal build by its version name", () => {
    expect(isPersonal({ version_name: "2.10.3-personal.4" })).toBe(true);
    expect(isPersonal({ version_name: "2.10.3+abc" })).toBe(false);
    expect(isPersonal({})).toBe(false);
  });

  it("compares versions part by part", () => {
    expect(newer("2.10.3.12", "2.10.3.9")).toBe(true);
    expect(newer("2.11.0.1", "2.10.3.40")).toBe(true);
    expect(newer("2.10.3.4", "2.10.3.4")).toBe(false);
    expect(newer("2.10.3", "2.10.3.1")).toBe(false);
  });

  it("picks the newest published personal release, ignoring drafts, betas and upstream tags", () => {
    expect(
      newestPersonal([
        release("extension-v9.9.9"),
        release("personal-v2.10.3.9"),
        release("personal-v2.10.3.12"),
        release("personal-v2.10.3.20", { draft: true }),
        release("personal-v2.10.3.30", { prerelease: true }),
        release("personal-v.1"),
      ]),
    ).toEqual({ tag: "personal-v2.10.3.12", version: "2.10.3.12" });
    expect(newestPersonal({ message: "rate limited" })).toBeUndefined();
  });

  it("stages a newer release once, and swaps in only what was staged", async () => {
    const sent: unknown[] = [];
    let answer: unknown = { ok: true, version: "2.10.3.5" };
    const updates = new PersonalUpdates({
      current: "2.10.3.4",
      releases: async () => [release("personal-v2.10.3.5")],
      native: async (m) => {
        sent.push(m);
        return answer;
      },
    });
    expect(await updates.apply()).toBe(false);
    expect(await updates.check()).toBe("2.10.3.5");
    expect(await updates.check()).toBeUndefined();
    answer = { ok: true };
    expect(await updates.apply()).toBe(true);
    expect(sent).toEqual([
      { type: "stage", tag: "personal-v2.10.3.5" },
      { type: "apply", version: "2.10.3.5" },
    ]);
  });

  it("doesn't count a release the agent program didn't unpack as the same version", async () => {
    const updates = new PersonalUpdates({
      current: "2.10.3.4",
      releases: async () => [release("personal-v2.10.3.5")],
      native: async () => ({ ok: true, version: "2.10.3.6" }),
    });
    expect(await updates.check()).toBeUndefined();
    expect(updates.staged).toBeUndefined();
  });
});
