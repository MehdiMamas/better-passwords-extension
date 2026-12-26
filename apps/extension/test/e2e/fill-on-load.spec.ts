import type { BrowserContext, Page } from "@playwright/test";
import { expect, extensionPage, PAIRING_CODE, setSettings, test } from "./fixtures.ts";

// Fill on load (docs/fill-on-load.md): the page, its content script and the background together. Which
// forms count, and when the user has taken over, is in test/unit/fill-on-load.test.ts; which fields are
// plainly visible, in visibility.spec.ts. A refusal is paired with a page that is filled, so a fill that
// never works doesn't pass for one that's refused.

/** Longer than the content script looks for a form (LOOK_FOR_MS), for tests of what isn't filled. */
const NOT_FILLED_AFTER = 6_000;

async function unlock(context: BrowserContext) {
  const { page, send } = await extensionPage(context);
  await send({ type: "request-code" });
  await send({ type: "verify-code", code: PAIRING_CODE });
  await page.close();
}

async function turnOn(context: BrowserContext) {
  await setSettings(context, { fillOnLoad: true });
  await unlock(context);
}

const FIELDS = `<label>Email <input id="user" type="email" autocomplete="username"></label>
  <label>Password <input id="pass" type="password" autocomplete="current-password"></label><button>Sign in</button>`;

/** Serves sign-in pages at real addresses: each path of `site` with its own form tag, fields and headers. */
async function serve(
  context: BrowserContext,
  site: string,
  pages: Record<string, { form?: string; fields?: string; csp?: string }>,
) {
  await context.route(`${site}/**`, (route) => {
    const { form = "<form>", fields = FIELDS, csp } = pages[new URL(route.request().url()).pathname] ?? {};
    return route.fulfill({
      contentType: "text/html",
      ...(csp ? { headers: { "content-security-policy": csp } } : {}),
      body: `<!doctype html><title>Sign in</title>${form}${fields}</form>`,
    });
  });
}

async function expectFilled(page: Page) {
  await expect(page.locator("#user")).toHaveValue("e2e-user");
  await expect(page.locator("#pass")).toHaveValue("e2e-pass");
}

async function expectEmpty(page: Page) {
  await expect(page.locator("#user")).toHaveValue("");
  await expect(page.locator("#pass")).toHaveValue("");
}

/** Opens each page in turn, and gives it all the time it has: none is filled. */
async function expectNoneFilled(page: Page, pages: readonly (readonly [why: string, url: string])[]) {
  for (const [why, url] of pages) {
    await test.step(`not: ${why}`, async () => {
      await page.goto(url);
      await page.waitForTimeout(NOT_FILLED_AFTER);
      await expectEmpty(page);
    });
  }
}

test("fills a page as it loads once it's turned on, never with it off or the vault locked", async ({
  context,
  siteUrl,
  passwordReads,
}) => {
  const page = await context.newPage();
  await test.step("off, which it is until the user turns it on", async () => {
    await unlock(context);
    await page.goto(`${siteUrl}/login.html`);
    await page.waitForTimeout(NOT_FILLED_AFTER);
    await expectEmpty(page);
  });
  await test.step("on", async () => {
    await setSettings(context, { fillOnLoad: true });
    await page.goto(`${siteUrl}/login.html`);
    await expectFilled(page);
    expect(passwordReads()).toBe(1);
  });
  await test.step("locked: it fills nothing, and asks nothing", async () => {
    const { page: ours, send } = await extensionPage(context);
    await send({ type: "lock" });
    await ours.close();
    // in a tab of its own, as the first one had its fill for now
    const tab = await context.newPage();
    await tab.goto(`${siteUrl}/login.html`);
    await tab.waitForTimeout(NOT_FILLED_AFTER);
    await expectEmpty(tab);
    expect(tab.frames().some((frame) => frame.url().includes("/menu.html"))).toBe(false);
    expect(passwordReads()).toBe(1);
  });
});

test("fills a site once in a tab for a while, though it loads again, and anew in another tab", async ({
  context,
  siteUrl,
  passwordReads,
}) => {
  await turnOn(context);
  const page = await context.newPage();
  await page.goto(`${siteUrl}/login.html`);
  await expectFilled(page);
  for (const loadAgain of [() => page.reload(), () => page.goto(`${siteUrl}/login.html?expired`)]) {
    await loadAgain();
    await page.waitForTimeout(NOT_FILLED_AFTER);
    await expectEmpty(page);
  }
  // each read may ask for Touch ID
  expect(passwordReads()).toBe(1);

  const another = await context.newPage();
  await another.goto(`${siteUrl}/login.html`);
  await expectFilled(another);
  expect(passwordReads()).toBe(2);
});

test("fills a field the page focused itself, under its open menu, and closes the menu", async ({
  context,
  siteUrl,
}) => {
  await turnOn(context);
  await context.route("**/autofocus", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Sign in</title><form>${FIELDS.replace("<input ", "<input autofocus ")}</form>`,
    }),
  );
  const page = await context.newPage();
  await page.goto(`${siteUrl}/autofocus`);
  await expectFilled(page);
  await expect.poll(() => page.frames().some((frame) => frame.url().includes("/menu.html"))).toBe(false);
});

test("fills fields that our own icons are on, in minimal mode", async ({ context, siteUrl }) => {
  await setSettings(context, { fillOnLoad: true, minimalMode: true });
  await unlock(context);
  // a bare field in a box the site draws, with a button of its own at the end: our icon goes next to that, over
  // where the field's text goes
  const box = "position: relative; display: inline-block; padding: 12px; border: 1px solid gray; border-radius: 4px";
  const bare = "width: 200px; height: 24px; padding: 0; border: 0; background: none; font-size: 16px";
  const button = `<button type="button" style="position: absolute; right: 12px; top: 12px; width: 48px; height: 24px">Clear</button>`;
  const fields = FIELDS.replace(/<input /g, `<input style="${bare}" `).replace(
    /<input [^>]*>/g,
    (field) => `<span style="${box}">${field}${button}</span>`,
  );
  await context.route("**/boxed", (route) =>
    route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Sign in</title><form>${fields}</form>` }),
  );
  const page = await context.newPage();
  await page.goto(`${siteUrl}/boxed`);
  await expect(page.locator("app-autofill-icon")).toHaveCount(2);
  await expectFilled(page);
});

test("never fills a frame, of the page's own origin or another", async ({ context, siteUrl, passwordReads }) => {
  await turnOn(context);
  const page = await context.newPage();
  await page.goto(`${siteUrl}/framed-login.html`);
  const other = siteUrl.replace("localhost", "127.0.0.1");
  // another site around a page we'd fill on its own
  const around = await context.newPage();
  await around.goto(`${other}/welcome.html`);
  await around.evaluate((src) => {
    const frame = document.createElement("iframe");
    frame.id = "widget";
    frame.style.cssText = "width: 600px; height: 400px";
    frame.src = src;
    document.body.append(frame);
  }, `${siteUrl}/login.html`);
  await around.waitForTimeout(NOT_FILLED_AFTER);
  await page.bringToFront();
  await page.waitForTimeout(NOT_FILLED_AFTER);
  for (const framed of [page, around]) {
    const form = framed.frameLocator("#widget");
    await expect(form.locator("#user")).toHaveValue("");
    await expect(form.locator("#pass")).toHaveValue("");
  }
  expect(passwordReads()).toBe(0);
  await page.goto(`${siteUrl}/login.html`);
  await expectFilled(page);
});

test.describe("on a site with a login", () => {
  test.use({
    // Playwright reads a bare array here as [value, options], so the list goes in a pair of its own
    vaultEntries: [
      [
        { hostname: "www.shop.test", username: "e2e-user", password: "e2e-pass" },
        { hostname: "two.test", username: "work", password: "pw" },
        { hostname: "two.test", username: "home", password: "pw" },
        {
          hostname: "files.shop.test",
          username: "files",
          password: "pw",
          alsoOfferedOn: ["home.shop.test", "www.shop.test"],
        },
      ],
      { scope: "test" },
    ],
  });

  test("fills only the one login of the page's own origin, over https, in a form that stays there", async ({
    context,
    passwordReads,
  }) => {
    const pages = {
      "/sandboxed": { csp: "sandbox allow-scripts allow-forms" },
      "/downgraded": { form: `<form method="post" action="http://www.shop.test/login">` },
      "/elsewhere": { form: `<form method="post" action="https://evil.test/login">` },
      "/login": { form: `<form method="post" action="https://accounts.shop.test/login">` },
    };
    for (const site of ["https://www.shop.test", "http://www.shop.test", "https://home.shop.test", "https://two.test"])
      await serve(context, site, pages);
    await turnOn(context);
    const page = await context.newPage();
    await expectNoneFilled(page, [
      ["plain http, which anyone on the network can write", "http://www.shop.test/login"],
      ["a login saved for a related domain only", "https://home.shop.test/login"],
      ["two logins", "https://two.test/login"],
      ["a sandboxed page, which isn't its host's", "https://www.shop.test/sandboxed"],
      ["a form sent unencrypted", "https://www.shop.test/downgraded"],
      ["a form sent to another site", "https://www.shop.test/elsewhere"],
    ]);
    expect(passwordReads()).toBe(0);
    await page.goto("https://www.shop.test/login");
    await expectFilled(page);
  });

  test("fills only the page that asked, not one the tab moved on to while the password was read", async ({
    context,
    passwordReads,
  }) => {
    await serve(context, "https://www.shop.test", {
      "/login": { form: `<form method="post" action="/login">` },
      // of the same site, but one click there would give the login to another
      "/next": { form: `<form method="post" action="https://evil.test/">` },
    });
    await turnOn(context);
    // Touch ID that takes a while: the password waits until the next page has asked too, whose own answer waits longer
    const [worker] = context.serviceWorkers();
    if (!worker) throw new Error("no background");
    await worker.evaluate(() => {
      type Tabs = Record<"get" | "sendMessage", (...args: unknown[]) => Promise<unknown>>;
      const { tabs } = (globalThis as unknown as { chrome: { tabs: Tabs } }).chrome;
      const { get, sendMessage } = tabs;
      let nextAsked = () => {};
      const nextAsks = new Promise<void>((done) => {
        nextAsked = done;
      });
      let sent = () => {};
      const passwordSent = new Promise<void>((done) => {
        sent = done;
      });
      tabs.sendMessage = async (...args) => {
        if (!(args[1] as { password?: string }).password) return sendMessage(...args);
        await nextAsks;
        return sendMessage(...args).finally(sent);
      };
      tabs.get = async (...args) => {
        const tab = (await get(...args)) as { url: string };
        if (!tab.url.endsWith("/next")) return tab;
        nextAsked();
        await passwordSent;
        return tab;
      };
    });
    const page = await context.newPage();
    await page.goto("https://www.shop.test/login");
    await expect.poll(passwordReads).toBe(1);
    await page.goto("https://www.shop.test/next");
    await page.waitForTimeout(NOT_FILLED_AFTER);
    await expectEmpty(page);
  });

  // someone who gets HTML and CSS into the site's own page, but no script
  test("fills no form that HTML put into the page could send elsewhere, hide or read", async ({
    context,
    passwordReads,
  }) => {
    const FORM = `<form id="in" method="post" action="/login">`;
    // with something over each field, and not in its label, which may be over it
    const under = (over: string) =>
      FIELDS.replace(/id="(\w+)"/g, `id="$1" name="$1"`)
        .replace(/<\/?label>/g, "")
        .replace(
          /<input [^>]*>/g,
          (field) => `<span style="position: relative; display: inline-block">${field}${over}</span>`,
        );
    // the site's own button, over the whole end of the field
    const fields = under(
      `<button type="button" style="position: absolute; inset: 0 0 0 auto; width: 40px">Show</button>`,
    );
    // a cover over all of the field but its middle
    const covered = under(`<i style="position: absolute; inset: 0; background: white; clip-path: polygon(evenodd,
      0 0, 0 100%, 100% 100%, 100% 0, 0 0, 45% 40%, 45% 60%, 55% 60%, 55% 40%, 45% 40%)"></i>`);
    await serve(context, "https://www.shop.test", {
      "/login": { form: FORM, fields },
      "/button": { form: `<button form="in" formaction="https://evil.test">Accept cookies</button>${FORM}`, fields },
      "/base": { form: `<base href="https://evil.test"><form method="post" action="&nbsp;">`, fields },
      "/get": { form: `<button form="in" formmethod="get">Accept cookies</button>${FORM}`, fields },
      "/covered": { form: FORM, fields: covered },
      "/pattern": {
        form: `<style>#pass:valid { background: url(https://evil.test/starts-with-e) }</style>${FORM}`,
        fields: fields.replace(`<input id="pass"`, `<input id="pass" pattern="e.*"`),
      },
    });
    await turnOn(context);
    const page = await context.newPage();
    await expectNoneFilled(page, [
      ["a button elsewhere on the page sends it to another site", "https://www.shop.test/button"],
      ["its address only looks empty, and the page's base is another site", "https://www.shop.test/base"],
      ["a button puts the password in the site's own address", "https://www.shop.test/get"],
      ["its fields are covered, all but their middle", "https://www.shop.test/covered"],
      ["a pattern tells the page's styles what's in the password", "https://www.shop.test/pattern"],
    ]);
    expect(passwordReads()).toBe(0);
    await page.goto("https://www.shop.test/login");
    await expectFilled(page);
  });
});

test("leaves the form to a user already typing", async ({ context, siteUrl, passwordReads }) => {
  await turnOn(context);
  const page = await context.newPage();
  await page.goto(`${siteUrl}/login.html`, { waitUntil: "commit" });
  await page.locator("#user").pressSequentially("me", { delay: 20 });
  // emptied again: what matters is that they're there
  await page.locator("#user").press("Backspace");
  await page.locator("#user").press("Backspace");
  await page.waitForTimeout(NOT_FILLED_AFTER);
  await expectEmpty(page);
  expect(passwordReads()).toBe(0);
});

test("fills a form a script draws after the load, once: not the next view of the same page", async ({
  context,
  siteUrl,
  passwordReads,
}) => {
  await turnOn(context);
  const show = (tab: Page, path: string) =>
    tab.evaluate(
      ([path, fields]) => {
        history.pushState({}, "", path);
        document.body.innerHTML = `<form>${fields}</form>`;
      },
      [path, FIELDS] as const,
    );
  const page = await context.newPage();
  await page.goto(`${siteUrl}/welcome.html`);
  await page.waitForTimeout(1_000);
  await show(page, "/login");
  await expectFilled(page);
  await show(page, "/login-again");
  await page.waitForTimeout(NOT_FILLED_AFTER);
  await expectEmpty(page);
  expect(passwordReads()).toBe(1);

  // the user moves on to a sign-in in the same page, long after it loaded: the menu is for that. In a tab
  // of its own, as the first one had its fill for now
  const later = await context.newPage();
  await later.goto(`${siteUrl}/welcome.html`);
  await later.waitForTimeout(NOT_FILLED_AFTER);
  await show(later, "/login");
  await later.waitForTimeout(NOT_FILLED_AFTER);
  await expectEmpty(later);
});
