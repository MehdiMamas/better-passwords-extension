import { describe, expect, it } from "vitest";
import { MAX_SITES, MAX_USERNAMES, type RecentData, RecentLogins } from "../../src/recent-logins.ts";

function setup() {
  let data: RecentData | undefined;
  let clock = 1;
  const recent = new RecentLogins(
    {
      load: async () => structuredClone(data),
      save: async (next) => {
        data = structuredClone(next);
      },
    },
    () => clock++,
  );
  return { recent, stored: () => data };
}

const logins = ["work@example.com", "me@example.com", "other@example.com"].map((username) => ({ username }));
const names = (list: { username: string }[]) => list.map((l) => l.username);

describe("RecentLogins", () => {
  it("keeps the order until a login is used, then lists it first, per site", async () => {
    const { recent } = setup();
    expect(names(await recent.sort("a.com", logins))).toEqual(names(logins));
    await recent.use("a.com", "other@example.com");
    expect(names(await recent.sort("a.com", logins))[0]).toBe("other@example.com");
    expect(names(await recent.sort("b.com", logins))).toEqual(names(logins));
    await recent.use("a.com", "me@example.com");
    expect(names(await recent.sort("a.com", logins))).toEqual([
      "me@example.com",
      "other@example.com",
      "work@example.com",
    ]);
  });

  it("ignores case in the username and the site", async () => {
    const { recent } = setup();
    await recent.use("A.com", "Other@Example.com");
    expect(names(await recent.sort("a.com", logins))[0]).toBe("other@example.com");
  });

  it("stores no site or username, only hashes", async () => {
    const { recent, stored } = setup();
    await recent.use("secret-site.com", "alice@example.com");
    const text = JSON.stringify(stored());
    expect(text).not.toContain("secret-site");
    expect(text).not.toContain("alice");
  });

  it("forgets everything on clear", async () => {
    const { recent, stored } = setup();
    await recent.use("a.com", "other@example.com");
    await recent.clear();
    expect(stored()).toBeUndefined();
    expect(names(await recent.sort("a.com", logins))).toEqual(names(logins));
  });

  it("keeps the latest sites and usernames only", async () => {
    const { recent, stored } = setup();
    for (let i = 0; i < MAX_SITES + 5; i++) await recent.use(`site${i}.com`, "a@b.c");
    expect(Object.keys(stored()?.sites ?? {})).toHaveLength(MAX_SITES);
    for (let i = 0; i < MAX_USERNAMES + 5; i++) await recent.use("site.com", `user${i}@b.c`);
    const [newest] = await recent.sort("site.com", [
      { username: "user0@b.c" },
      { username: `user${MAX_USERNAMES + 4}@b.c` },
    ]);
    expect(newest?.username).toBe(`user${MAX_USERNAMES + 4}@b.c`);
    const counts = Object.values(stored()?.sites ?? {}).map((users) => Object.keys(users).length);
    expect(Math.max(...counts)).toBe(MAX_USERNAMES);
  });
});
