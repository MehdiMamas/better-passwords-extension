import { type BrowserContext, expect as check } from "@playwright/test";
import { type Envelope, expect, extensionPage, PAIRING_CODE, saveSettings, test } from "./fixtures.ts";

// Fill on load (docs/fill-on-load.md): a page with one saved login is filled as it loads, when the
// setting is on and the vault is unlocked; with it off, or locked, nothing is.

async function unlock(context: BrowserContext) {
  const { page, ask } = await extensionPage(context);
  check(((await ask({ type: "request-code" })) as Envelope).ok).toBe(true);
  check(((await ask({ type: "verify-code", code: PAIRING_CODE })) as Envelope).ok).toBe(true);
  await page.close();
}

test("fills a one-login page as it loads, when the setting is on", async ({ context, siteUrl }) => {
  await saveSettings(context, { fillOnLoad: true });
  await unlock(context);
  const page = await context.newPage();
  await page.goto(`${siteUrl}/login.html`);
  await expect(page.locator("#user")).toHaveValue("e2e-user");
  await expect(page.locator("#pass")).toHaveValue("e2e-pass");
});

test("fills nothing with the setting off", async ({ context, siteUrl }) => {
  await saveSettings(context, { fillOnLoad: false });
  await unlock(context);
  const page = await context.newPage();
  await page.goto(`${siteUrl}/login.html`);
  // the content script tries for 3 s after the load
  await page.waitForTimeout(4000);
  await expect(page.locator("#user")).toHaveValue("");
  await expect(page.locator("#pass")).toHaveValue("");
});

test("fills nothing while the vault is locked, and asks nothing", async ({ context, siteUrl }) => {
  await saveSettings(context, { fillOnLoad: true });
  const page = await context.newPage();
  await page.goto(`${siteUrl}/login.html`);
  await page.waitForTimeout(4000);
  await expect(page.locator("#user")).toHaveValue("");
  await expect(page.locator("#pass")).toHaveValue("");
  expect(page.frames().some((frame) => frame.url().includes("/menu.html"))).toBe(false);
});
