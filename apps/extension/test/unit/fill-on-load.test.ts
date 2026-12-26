import { describe, expect, it } from "vitest";
import type { LoginRef } from "../../src/accounts/registry.ts";
import { mayFillOnLoad } from "../../src/autofill/fill-on-load.ts";
import { loneLogin } from "../../src/background/fill-on-load.ts";

const login = (extra: Partial<LoginRef> = {}): LoginRef => ({ ref: "a", account: "apple", username: "sam", ...extra });

describe("loneLogin", () => {
  it("takes the only login of the page's own host", () => {
    expect(loneLogin([login()], "example.test")).toEqual(login());
    expect(loneLogin([login({ site: "example.test" })], "example.test")).toBeDefined();
  });

  it("takes none of several, or of none", () => {
    expect(loneLogin([login(), login({ ref: "b" })], "example.test")).toBeUndefined();
    expect(loneLogin([], "example.test")).toBeUndefined();
  });

  it("takes none saved for a related domain or another host", () => {
    expect(loneLogin([login({ site: "files.example.test", elsewhere: true })], "home.example.test")).toBeUndefined();
    expect(loneLogin([login({ site: "files.example.test" })], "home.example.test")).toBeUndefined();
  });
});

describe("mayFillOnLoad", () => {
  const page = (html: string) => {
    document.body.innerHTML = html;
    return document;
  };
  // happy-dom lays nothing out: give fields a size, as isGone asks
  const sized = (doc: Document) => {
    for (const el of doc.querySelectorAll("input"))
      el.getBoundingClientRect = () => ({ width: 200, height: 30 }) as DOMRect;
    return doc;
  };
  const form = (user = "", pass = "", passAttrs = `autocomplete="current-password"`) =>
    `<form><input id="u" type="email" autocomplete="username" value="${user}"><input id="p" type="password" ${passAttrs} value="${pass}"></form>`;

  it("accepts an empty sign-in form", () => {
    expect(mayFillOnLoad(sized(page(form())))).toBe(true);
  });

  it("refuses a form with something in it", () => {
    expect(mayFillOnLoad(sized(page(form("sam"))))).toBe(false);
    expect(mayFillOnLoad(sized(page(form("", "secret"))))).toBe(false);
  });

  it("refuses a sign-up, a page that may be one, and several password fields", () => {
    expect(mayFillOnLoad(sized(page(form("", "", `autocomplete="new-password"`))))).toBe(false);
    expect(mayFillOnLoad(sized(page(form("", "", ""))))).toBe(false);
    expect(mayFillOnLoad(sized(page(form() + form())))).toBe(false);
  });

  it("refuses a page without a password field", () => {
    expect(mayFillOnLoad(sized(page(`<form><input type="email" autocomplete="username"></form>`)))).toBe(false);
  });
});
