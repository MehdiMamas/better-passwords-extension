import type { Page } from "@playwright/test";
import { expect, menuFrame, setSettings, test } from "./fixtures.ts";

const menuOpen = (page: Page) => page.frames().some((f) => f.url().includes("/menu.html#") && !f.isDetached());

test("offers nothing on a site the user turned suggestions off on, and the same steps work once it's back", async ({
  context,
  siteUrl,
}) => {
  await setSettings(context, { neverOfferOn: [new URL(siteUrl).hostname] });
  const page = await context.newPage();
  await page.goto(`${siteUrl}/login.html`);
  await page.locator("#user").click();
  await page.waitForTimeout(1_500);
  expect(menuOpen(page)).toBe(false);

  await setSettings(context, { neverOfferOn: [] });
  await page.reload();
  await page.locator("#user").click();
  await menuFrame(page);
});
