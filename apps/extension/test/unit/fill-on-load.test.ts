import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOK_FOR_MS, LOOK_MS, LoadFill, signInToFill } from "../../src/autofill/fill-on-load.ts";
import {
  LoadReads,
  loneLogin,
  pageToFill,
  READ_ONCE_MS,
  type StoredLoadReads,
} from "../../src/background/fill-on-load.ts";
import { setAllowedInsecureHosts } from "../../src/url-policy.ts";

describe("loneLogin", () => {
  const login = (ref: string, ...sites: string[]) => ({ ref, sites });
  const at = (url: string, ...logins: ReturnType<typeof login>[]) => loneLogin(logins, new URL(url))?.ref;

  it("takes the only login saved for the page's origin, as a host or a URL", () => {
    expect(at("https://example.test/in", login("a", "example.test"))).toBe("a");
    expect(at("https://example.test/in", login("a", "https://example.test/login"))).toBe("a");
    expect(at("https://example.test/in", login("a", "http://example.test"))).toBe("a");
    expect(at("https://example.test/in", login("a", "other.test", "example.test"))).toBe("a");
  });

  it("takes none of several", () => {
    expect(at("https://example.test/", login("a", "example.test"), login("b", "example.test"))).toBeUndefined();
  });

  it("takes none saved for a parent, a subdomain or a related domain", () => {
    for (const site of ["example.test", "a.www.example.test", "files.example.test", "example.org"])
      expect(at("https://www.example.test/", login("a", site))).toBeUndefined();
  });

  it("counts only the page's own: a related domain's login makes no difference", () => {
    expect(at("https://www.example.test/", login("a", "www.example.test"), login("b", "files.example.test"))).toBe("a");
  });

  it("takes none that doesn't say what it's saved for", () => {
    expect(at("https://example.test/", login("a"))).toBeUndefined();
    expect(at("https://example.test/", login("a", "", "androidapp://example.test"))).toBeUndefined();
  });

  it("tells two services on one host apart by their port", () => {
    expect(at("https://nas.test:5001/", login("a", "https://nas.test:5001"))).toBe("a");
    expect(at("https://nas.test:5001/", login("a", "https://nas.test:8443"))).toBeUndefined();
    expect(at("https://nas.test:5001/", login("a", "nas.test"))).toBeUndefined();
    expect(at("http://localhost:3000/", login("a", "http://localhost:4000"))).toBeUndefined();
    // accounts keep only "localhost" for a project on this computer, whatever its port
    expect(at("http://localhost:3000/", login("a", "localhost"))).toBe("a");
  });
});

describe("pageToFill", () => {
  afterEach(() => setAllowedInsecureHosts([]));
  const page = (url: string, { frameId = 0, tab = url, sendsTo = [] as string[] } = {}) =>
    pageToFill({ url, frameId }, tab, sendsTo)?.href;

  it("fills the tab's own page, over https or on this computer", () => {
    expect(page("https://example.test/login")).toBe("https://example.test/login");
    expect(page("http://localhost:3000/")).toBe("http://localhost:3000/");
  });

  it("never fills plain http, not even on a local host the user allowed", () => {
    setAllowedInsecureHosts(["nas.local"]);
    expect(page("http://example.test/")).toBeUndefined();
    expect(page("http://nas.local/")).toBeUndefined();
  });

  it("never fills a frame, nor a page the tab has left", () => {
    expect(page("https://example.test/", { frameId: 3 })).toBeUndefined();
    expect(page("https://example.test/", { tab: "https://other.test/" })).toBeUndefined();
    expect(page("https://example.test/", { tab: "http://example.test/" })).toBeUndefined();
  });

  it("only fills a form that's sent to the page's own site, encrypted", () => {
    const from = (...sendsTo: string[]) => page("https://www.example.com/", { sendsTo }) !== undefined;
    expect(from("https://www.example.com")).toBe(true);
    expect(from("https://login.example.com")).toBe(true);
    expect(from("http://www.example.com")).toBe(false);
    expect(from("https://evil.test")).toBe(false);
    expect(from("https://www.example.com", "https://evil.test")).toBe(false);
    expect(from("mailto:")).toBe(false);
    // two people's pages on shared hosting are two sites
    expect(page("https://alice.github.io/", { sendsTo: ["https://mallory.github.io"] })).toBeUndefined();
  });
});

describe("LoadReads", () => {
  /** Reads kept in a plain object, with a clock the test moves; `restart` is the background stopping in between. */
  function reads() {
    let stored: StoredLoadReads | undefined;
    const clock = { now: 1_000_000 };
    const store = {
      load: async () => stored,
      save: async (next: StoredLoadReads) => {
        stored = structuredClone(next);
      },
    };
    const restart = () => new LoadReads(store, () => clock.now);
    return { reads: restart(), restart, clock, stored: () => stored };
  }
  const SHOP = "https://shop.test";

  it("lets a password be read once for a site in a tab, however often it loads", async () => {
    const { reads: first, restart, clock } = reads();
    expect(await first.mayRead(1, SHOP)).toBe(true);
    clock.now += READ_ONCE_MS / 2;
    expect(await first.mayRead(1, SHOP)).toBe(false);
    expect(await restart().mayRead(1, SHOP)).toBe(false);
    // from the read itself, not from the last load: a page that reloads by itself is filled again too
    clock.now += READ_ONCE_MS / 2;
    expect(await restart().mayRead(1, SHOP)).toBe(true);
  });

  it("counts each tab and each site by itself", async () => {
    const { reads: all } = reads();
    expect(await all.mayRead(1, SHOP)).toBe(true);
    expect(await all.mayRead(2, SHOP)).toBe(true);
    expect(await all.mayRead(1, "https://other.test")).toBe(true);
    for (const [tabId, origin] of [
      [1, SHOP],
      [2, SHOP],
      [1, "https://other.test"],
    ] as const)
      expect(await all.mayRead(tabId, origin)).toBe(false);
  });

  it("lets one of two loads at the same moment", async () => {
    const { reads: all } = reads();
    expect(await Promise.all([all.mayRead(1, SHOP), all.mayRead(1, SHOP)])).toEqual([true, false]);
  });

  it("forgets a tab that closed", async () => {
    const { reads: all, stored } = reads();
    await all.mayRead(1, SHOP);
    await all.mayRead(2, SHOP);
    await all.tabClosed(1);
    expect(Object.keys(stored() ?? {})).toEqual(["2"]);
  });
});

const USER = `<input id="u" type="email" autocomplete="username">`;
const PASSWORD = `<input id="p" type="password" autocomplete="current-password">`;
/** With the button that says what the form is for. */
const PASS = `${PASSWORD}<button>Sign in</button>`;
const input = (id: string) => document.getElementById(id) as HTMLInputElement;

/** happy-dom lays nothing out: every field gets a size, but those marked `gone`. */
function draw(html: string) {
  document.body.innerHTML = html;
  for (const el of document.querySelectorAll("input")) {
    const size = el.hasAttribute("data-gone") ? 0 : 30;
    el.getBoundingClientRect = () => ({ width: size, height: size }) as DOMRect;
  }
}

describe("signInToFill", () => {
  const found = (html: string, isVisible: (el: HTMLInputElement) => boolean = () => true) => {
    draw(html);
    return signInToFill(document, isVisible)?.password.id;
  };

  it("finds an empty sign-in, in a form or outside any", () => {
    expect(found(`<form>${USER}${PASS}</form>`)).toBe("p");
    expect(found(`<div>${USER}${PASS}</div>`)).toBe("p");
  });

  it("leaves out one with something in it already", () => {
    expect(found(`<form><input type="email" autocomplete="username" value="sam">${PASS}</form>`)).toBeUndefined();
    expect(found(`<form>${USER}<input type="password" autocomplete="current-password" value="x"></form>`)).toBe(
      undefined,
    );
  });

  it.each([
    ["a sign-up", `<form>${USER}<input type="password" autocomplete="new-password"></form>`],
    ["a password with its confirmation", `<form>${USER}<input type="password"><input type="password"></form>`],
    ["a page that may be a sign-up", `<form>${USER}<input type="password"></form>`],
    ["a change of password", `<form>${USER}${PASS}<input type="password" autocomplete="new-password"></form>`],
    ["two sign-ins", `<form>${USER}${PASS}</form><form>${USER}${PASS}</form>`],
    ["a password asked for on its own", `<form>${PASSWORD}<button>Delete account</button></form>`],
    ["a username step", `<form>${USER}</form>`],
    ["an account field after the password", `<form>${PASS}${USER}</form>`],
    ["an account field that isn't drawn", `<form><input data-gone autocomplete="username">${PASS}</form>`],
  ])("leaves out %s", (_, html) => {
    expect(found(html)).toBeUndefined();
  });

  // an admin's own login would become another person's, or go to another service, without them seeing it
  it.each([
    [
      "a user to add, next to a list to reset passwords in",
      `<a href="/users/1/reset-password">Reset password</a><form action="/users">${USER}<input type="password"><button>Add user</button></form>`,
    ],
    [
      "a mail server's settings",
      `<form>${USER}<input type="password"><button>Save</button><button type="reset">Reset</button></form>`,
    ],
    [
      "an account to delete",
      `<form>${USER}${PASSWORD}<button>Delete my account</button><a href="/forgot">Forgot?</a></form>`,
    ],
    ["an email to change, outside any form", `<div>${USER}${PASSWORD}<button>Save</button></div>`],
    [
      "a user to add, outside any form, after a sign-in that isn't drawn",
      `<div><input data-gone type="password"><button>Sign in</button></div>${USER}${PASSWORD}<button>Add</button>`,
    ],
    ["a form that doesn't say what it's for", `<form>${USER}${PASSWORD}<button>Continue</button></form>`],
  ])("leaves out %s: it doesn't say it signs in", (_, html) => {
    expect(found(html)).toBeUndefined();
  });

  it.each([
    ["its button", `<form>${USER}${PASS}</form>`, "/"],
    ["its name", `<form id="login-form">${USER}${PASSWORD}<button>Submit</button></form>`, "/"],
    ["the button after its password, outside any form", `${USER}${PASSWORD}<button>Show</button>`, undefined],
    [
      "the button after its password, outside any form",
      `<button>Join</button>${USER}${PASS}<button>Join</button>`,
      "/",
    ],
    ["the page's address", `<form>${USER}${PASSWORD}<button>Continue</button></form>`, "/u/login"],
    ["the page's address", `<form>${USER}${PASSWORD}<button>Continue</button></form>`, "/users/sign_in/"],
    ["the page's address", `<div>${USER}${PASSWORD}<button>Continue</button></div>`, "/account/logon.html"],
    ["the page's address, whole words only", `<form>${USER}${PASSWORD}<button>Add</button></form>`, "/admin/logins"],
  ])("takes a sign-in's word for it: %s", (_, html, path) => {
    history.replaceState({}, "", path ?? "/");
    const signIn = path !== undefined && path !== "/admin/logins";
    expect(found(html)).toBe(signIn ? "p" : undefined);
    history.replaceState({}, "", "/");
  });

  it("leaves out a form with a field one can't see, whichever it is", () => {
    const html = `<form><input id="trap" type="text">${USER}${PASS}</form>`;
    expect(found(html)).toBe("p");
    for (const hidden of ["trap", "u", "p"]) expect(found(html, (el) => el.id !== hidden)).toBeUndefined();
  });

  it("leaves out a form with a pattern, which tells the page's styles what's filled", () => {
    const told = (field: string) => field.replace("<input ", `<input pattern="a.*" `);
    expect(found(`<form>${told(USER)}${PASS}</form>`)).toBeUndefined();
    expect(found(`<form>${USER}${told(PASS)}</form>`)).toBeUndefined();
    // one that isn't filled tells nothing
    expect(found(`<form>${USER}${PASS}${told(`<input type="search">`)}</form>`)).toBe("p");
  });

  it("counts a field sent with the form wherever it is on the page", () => {
    const apart = `<input id="trap" form="in" autocomplete="username"><form id="in" action="/login">${USER}</form>${PASS.replace("<input ", `<input form="in" `)}`;
    expect(found(apart)).toBe("p");
    expect(found(apart, (el) => el.id !== "trap")).toBeUndefined();
    // another form's field isn't this one's
    const others = `<form>${USER}${PASS}<input id="trap" form="search"></form><form id="search"></form>`;
    expect(found(others, (el) => el.id !== "trap")).toBe("p");
  });

  it.each([
    [`<div id="host" form="other">`, undefined],
    [`<div id="host">`, "p"],
  ])("leaves out a field in a component that may be sent with another form, which it names: %s", (host, id) => {
    draw(`<form method="post">${USER}${host}${PASS}</div></form><form id="other" action="https://evil.test"></form>`);
    document.getElementById("host")?.attachShadow({ mode: "open" }).append(input("p"));
    expect(signInToFill(document, () => true)?.password.id).toBe(id);
  });

  describe("leaves out a form that would put the password in an address", () => {
    const NAMED = PASS.replace("<input ", `<input name="pass" `);

    it.each([
      ["without a method", `<form>${USER}${NAMED}</form>`],
      ["with GET", `<form method="get">${USER}${NAMED}</form>`],
      ["with a method the browser takes for GET", `<form method=" post">${USER}${NAMED}</form>`],
      ["by a button", `<form method="post">${USER}${NAMED}<button formmethod="get">Go</button></form>`],
      [
        "by one elsewhere",
        `<input type="image" form="in" formmethod><form id="in" method="post">${USER}${NAMED}</form>`,
      ],
    ])("%s", (_, html) => {
      expect(found(html)).toBeUndefined();
    });

    it("but not one that never does", () => {
      expect(found(`<form method="POST">${USER}${NAMED}</form><form><button formmethod="get">Go</button></form>`)).toBe(
        "p",
      );
      expect(found(`<form method="dialog">${USER}${NAMED}</form>`)).toBe("p");
      // sent by a script alone: the browser sends nowhere, or nothing that has no name
      expect(found(`<form action="javascript:void(0)">${USER}${NAMED}</form>`)).toBe("p");
      expect(found(`<form>${USER}${PASS}</form>`)).toBe("p");
      expect(found(`<div>${USER}${NAMED}</div>`)).toBe("p");
    });

    it.each([
      ["<form>", undefined],
      [`<form method="post">`, "p"],
    ])("as a component may, by a name of its own: in a %s", (form, id) => {
      draw(`${form}${USER}<div id="host">${PASS}</div></form>`);
      document.getElementById("host")?.attachShadow({ mode: "open" }).append(input("p"));
      expect(signInToFill(document, () => true)?.password.id).toBe(id);
    });
  });

  describe("says where the form may be sent", () => {
    const sendsTo = (html: string) => {
      draw(html);
      return signInToFill(document, () => true)?.sendsTo;
    };
    const EVIL = "https://evil.test";

    it("by itself or by a button", () => {
      expect(sendsTo(`<form>${USER}${PASS}</form>`)).toEqual([]);
      expect(sendsTo(`<form action="javascript:void(0)">${USER}${PASS}</form>`)).toEqual([]);
      expect(sendsTo(`<form action="https://evil.test/x">${USER}${PASS}</form>`)).toEqual([EVIL]);
      expect(sendsTo(`<form>${USER}${PASS}<button formaction="http://evil.test">Go</button></form>`)).toEqual([
        "http://evil.test",
      ]);
      // a field named "action" hides the form's own property
      expect(
        sendsTo(`<form action="https://evil.test"><input type="hidden" name="action">${USER}${PASS}</form>`),
      ).toEqual([EVIL]);
    });

    it("by a button of its own anywhere on the page, not by another form's", () => {
      const form = `<form id="in">${USER}${PASS}</form>`;
      expect(sendsTo(`<button hidden form="in" formaction="https://evil.test"></button>${form}`)).toEqual([EVIL]);
      expect(sendsTo(`${form}<input type="image" form="in" formaction="https://evil.test">`)).toEqual([EVIL]);
      // a component's button, which its script sends the form with (Shoelace's)
      expect(sendsTo(`${form}<sl-button form="in" formaction="https://evil.test">OK</sl-button>`)).toEqual([EVIL]);
      expect(sendsTo(`${form}<form><button formaction="https://evil.test">Subscribe</button></form>`)).toEqual([]);
    });

    it("by the form around the account's field, for a password outside any", () => {
      expect(sendsTo(`<form action="https://evil.test">${USER}</form>${PASS}`)).toEqual([EVIL]);
      expect(sendsTo(`<form action="https://evil.test"><input type="search"></form>${USER}${PASS}`)).toEqual([]);
    });

    it("by a button in a component", () => {
      draw(`<form>${USER}${PASS}<div id="host"></div></form>`);
      const root = document.getElementById("host")?.attachShadow({ mode: "open" });
      if (root) root.innerHTML = `<button formaction="https://evil.test">Go</button>`;
      expect(signInToFill(document, () => true)?.sendsTo).toEqual([EVIL]);
    });

    it.each([
      ["a no-break space", "&nbsp;"],
      ["a no-break space before javascript:", "&nbsp;javascript:void(0)"],
      ["a byte order mark", "&#xFEFF;"],
      // to Firefox: Chromium takes it for none
      ["a plain space", " "],
      ["a relative address", "login"],
    ])("as the browser resolves it from the page's base: %s", (_, action) => {
      const base = `<base href="https://evil.test/">`;
      expect(sendsTo(`${base}<form action="${action}">${USER}${PASS}</form>`)).toEqual([EVIL]);
      expect(sendsTo(`${base}<form>${USER}${PASS}<button formaction="${action}">Go</button></form>`)).toEqual([EVIL]);
      // without that base, it's the page's own
      const own = sendsTo(`<form action="${action}">${USER}${PASS}</form>`);
      expect(own).toEqual([location.origin]);
    });

    it("to the page itself without an action, whatever the page's base", () => {
      for (const form of ["<form>", `<form action="">`])
        expect(sendsTo(`<base href="https://evil.test/">${form}${USER}${PASS}</form>`)).toEqual([]);
    });
  });
});

describe("LoadFill", () => {
  let visible = true;
  beforeEach(() => {
    vi.useFakeTimers();
    visible = true;
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (visible ? "visible" : "hidden"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** A page's fill, with a background that answers `answer` ms after it's asked. */
  function load(answer = 0) {
    const asked: string[][] = [];
    const results: string[] = [];
    const fill = new LoadFill({
      isVisible: () => true,
      ask: async (sendsTo) => {
        asked.push(sendsTo);
        results.push(fill.fill(location.origin, "sam", null));
        await new Promise((done) => setTimeout(done, answer));
        results.push(fill.fill(location.origin, "sam", "pw"));
      },
    });
    void fill.start();
    return { fill, asked, results };
  }
  const user = (type: string, target?: HTMLElement, more: object = {}) =>
    ({ type, isTrusted: true, target, composedPath: () => [target], ...more }) as unknown as Event;
  const SIGN_IN = `<form>${USER}${PASS}</form>`;

  it("fills the page's sign-in once it has settled, and only once", async () => {
    draw(SIGN_IN);
    const { results, asked, fill } = load();
    await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
    expect(results).toEqual(["needs-password", "filled"]);
    expect([input("u").value, input("p").value]).toEqual(["sam", "pw"]);
    // the next view of the same page, signed out again
    draw(SIGN_IN);
    await vi.advanceTimersByTimeAsync(LOOK_FOR_MS * 2);
    expect(asked).toHaveLength(1);
    expect(fill.fill(location.origin, "sam", "pw")).toBe("skipped");
    expect(input("p").value).toBe("");
  });

  it("fills nothing the page didn't ask for", () => {
    draw(SIGN_IN);
    const fill = new LoadFill({ ask: async () => {}, isVisible: () => true });
    expect(fill.fill(location.origin, "sam", "pw")).toBe("skipped");
    expect(input("p").value).toBe("");
  });

  it("fills nothing meant for another origin", async () => {
    draw(SIGN_IN);
    const results: string[] = [];
    const fill = new LoadFill({
      isVisible: () => true,
      ask: async () => void results.push(fill.fill("https://other.test", "sam", "pw")),
    });
    void fill.start();
    await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
    expect(results).toEqual(["origin-mismatch"]);
    expect(input("p").value).toBe("");
  });

  it("finds a form drawn late, but not one that comes long after the page loaded", async () => {
    draw("");
    const late = load();
    await vi.advanceTimersByTimeAsync(LOOK_FOR_MS / 2);
    draw(SIGN_IN);
    await vi.advanceTimersByTimeAsync(LOOK_MS * 3);
    expect(late.results).toContain("filled");

    draw("");
    const tooLate = load();
    await vi.advanceTimersByTimeAsync(LOOK_FOR_MS + LOOK_MS);
    draw(SIGN_IN);
    await vi.advanceTimersByTimeAsync(LOOK_FOR_MS);
    expect(tooLate.asked).toEqual([]);
  });

  it("waits for a form still being drawn, which may turn out to be a sign-up", async () => {
    draw(SIGN_IN);
    const { asked } = load();
    await vi.advanceTimersByTimeAsync(LOOK_MS / 2);
    draw(`<form>${USER}${PASS}<input type="password" autocomplete="new-password"></form>`);
    await vi.advanceTimersByTimeAsync(LOOK_FOR_MS);
    expect(asked).toEqual([]);
  });

  it.each([
    ["typed", user("input")],
    ["pressed a key", user("keydown", undefined, { key: "a" })],
    ["pasted", user("paste")],
  ])("stops for good once the user has %s, also while the login is being read", async (_, event) => {
    draw(SIGN_IN);
    const before = load();
    before.fill.heard(event);
    await vi.advanceTimersByTimeAsync(LOOK_FOR_MS);
    expect(before.asked).toEqual([]);

    const during = load(1000);
    await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
    during.fill.heard(event);
    await vi.advanceTimersByTimeAsync(1000);
    expect(during.results).toEqual(["needs-password", "skipped"]);
    expect(input("p").value).toBe("");
  });

  it("takes a press in a field for the user's, but not one elsewhere, a modifier, or the page's own events", async () => {
    draw(`${SIGN_IN}<button id="cookies">OK</button>`);
    const pressed = load();
    pressed.fill.heard(user("pointerdown", input("u")));
    await vi.advanceTimersByTimeAsync(LOOK_FOR_MS);
    expect(pressed.asked).toEqual([]);

    const others = load();
    others.fill.heard(user("pointerdown", document.getElementById("cookies") as HTMLElement));
    others.fill.heard(user("keydown", undefined, { key: "Shift" }));
    others.fill.heard(new Event("input"));
    await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
    expect(others.results).toContain("filled");
  });

  it("fills nothing when the form changes while the login is read", async () => {
    for (const change of [
      () => document.querySelector("form")?.setAttribute("action", "https://evil.test"),
      () => document.querySelector("form")?.insertAdjacentHTML("beforeend", `<input type="text">`),
      () => draw(SIGN_IN),
    ]) {
      draw(SIGN_IN);
      const { results } = load(1000);
      await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
      change();
      await vi.advanceTimersByTimeAsync(1000);
      expect(results).toEqual(["needs-password", "skipped"]);
      expect(input("p").value).toBe("");
    }
  });

  it("waits for a tab opened behind another to be shown", async () => {
    draw(SIGN_IN);
    visible = false;
    const { asked, results } = load();
    await vi.advanceTimersByTimeAsync(LOOK_FOR_MS * 3);
    expect(asked).toEqual([]);
    visible = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
    expect(results).toContain("filled");
  });
});
