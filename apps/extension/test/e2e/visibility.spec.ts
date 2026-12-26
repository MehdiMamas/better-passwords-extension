import { readFileSync } from "node:fs";
import { resolve } from "node:path";
// a plain page is enough: no extension, no fake helper
import { expect, test } from "@playwright/test";
import { transformWithOxc } from "vite";

// Runs the content script's clickjacking check in a real browser page. In Chromium the menu also
// tracks its own visibility, but Firefox relies on this check alone.
const path = resolve(import.meta.dirname, "../../src/autofill/visibility.ts");
const script = transformWithOxc(readFileSync(path, "utf8"), path, { target: "es2022" }).then(({ code }) =>
  code.replace(/^export /gm, ""),
);

test.describe("isMenuGenuinelyVisible", () => {
  test.beforeEach(async ({ page }) => {
    await page.setContent("<p>page</p>");
    await page.addScriptTag({ content: `${await script}\nwindow.check = () => isMenuGenuinelyVisible(window.host);` });
    await page.evaluate(() => {
      const host = document.createElement("app-autofill-menu");
      host.setAttribute("popover", "manual");
      host.style.cssText = "position:fixed;inset:auto;left:20px;top:20px;width:300px;height:100px;margin:0;border:0;";
      document.documentElement.append(host);
      host.showPopover();
      Object.assign(window, { host });
    });
  });

  const check = (page: import("@playwright/test").Page) =>
    page.evaluate(() => (window as unknown as { check(): boolean }).check());

  test("accepts an open, unobstructed menu", async ({ page }) => {
    expect(await check(page)).toBe(true);
  });

  test("rejects a closed menu", async ({ page }) => {
    await page.evaluate(() => (window as unknown as { host: HTMLElement }).host.hidePopover());
    expect(await check(page)).toBe(false);
  });

  for (const [name, css] of [
    ["opacity", "opacity: 0.5"],
    ["a filter", "filter: blur(2px)"],
    ["a blend mode", "mix-blend-mode: multiply"],
  ]) {
    test(`rejects ${name} on the page root`, async ({ page }) => {
      await page.evaluate((style) => document.documentElement.setAttribute("style", style), css as string);
      expect(await check(page)).toBe(false);
    });
  }

  // DOM-based extension clickjacking (Tóth, 2025) and its variants: ways a page can make the menu
  // invisible while it still takes clicks, on the menu's own element or on the page root
  for (const [name, css] of [
    ["opacity", "opacity: 0"],
    ["a mask", "mask-image: linear-gradient(transparent, transparent)"],
    ["a prefixed mask", "-webkit-mask-image: linear-gradient(transparent, transparent)"],
    ["visibility: collapse", "visibility: collapse"],
    ["content-visibility: hidden", "content-visibility: hidden"],
    ["an opacity filter", "filter: opacity(0)"],
  ]) {
    test(`rejects ${name} on the menu itself`, async ({ page }) => {
      await page.evaluate((style) => {
        (window as unknown as { host: HTMLElement }).host.style.cssText += `;${style}`;
      }, css as string);
      expect(await check(page)).toBe(false);
    });
  }

  test("rejects a legacy clip on the menu", async ({ page }) => {
    await page.evaluate(() => {
      const { host } = window as unknown as { host: HTMLElement };
      host.style.cssText += ";clip: rect(0 0 0 0)";
    });
    expect(await check(page)).toBe(false);
  });

  test("rejects a mask on the page root", async ({ page }) => {
    await page.evaluate(() =>
      document.documentElement.setAttribute("style", "mask-image: linear-gradient(transparent, transparent)"),
    );
    expect(await check(page)).toBe(false);
  });

  test("rejects another top-layer element opened above the menu", async ({ page }) => {
    await page.evaluate(() => {
      const cover = document.createElement("div");
      cover.setAttribute("popover", "manual");
      cover.style.cssText = "position:fixed;inset:0;margin:0;pointer-events:none;background:transparent;";
      document.body.append(cover);
      cover.showPopover();
    });
    expect(await check(page)).toBe(false);
  });

  test("rejects a menu shrunk too small to read", async ({ page }) => {
    await page.evaluate(() => {
      (window as unknown as { host: HTMLElement }).host.style.height = "4px";
    });
    expect(await check(page)).toBe(false);
  });

  test("rejects a menu pushed off screen", async ({ page }) => {
    await page.evaluate(() => {
      (window as unknown as { host: HTMLElement }).host.style.left = "-1000px";
    });
    expect(await check(page)).toBe(false);
  });
});

// Whether a sign-in's field may be filled with nobody asking (docs/fill-on-load.md)
test.describe("isPlainlyVisible", () => {
  const FIELD = `<div id="card"><label>Password <input id="field" type="password" style="width: 200px; height: 30px"></label></div>`;

  async function check(page: import("@playwright/test").Page, html: string): Promise<boolean> {
    await page.setContent(html);
    await page.addScriptTag({ content: `${await script}\nObject.assign(window, { isPlainlyVisible });` });
    return page.evaluate(() => {
      const { isPlainlyVisible } = window as unknown as {
        isPlainlyVisible(field: Element | null | undefined, ours: Element[]): boolean;
      };
      const field =
        document.querySelector("#field") ?? document.querySelector("#host")?.shadowRoot?.querySelector("#field");
      return isPlainlyVisible(field, [...document.querySelectorAll(".ours")]);
    });
  }
  const over = (attributes: string) =>
    `${FIELD}<div ${attributes} style="position: fixed; inset: 0; background: white"></div>`;
  /** The field with `more` in its box, over it. */
  const boxed = (more: string, css = "") => `<div style="position: relative; width: 200px; height: 48px">
    <input id="field" type="password" style="box-sizing: border-box; width: 100%; height: 100%; ${css}">${more}</div>`;
  /** The field with something over a part of it, from its top to its bottom unless `part` says otherwise. */
  const partly = (part: string, css = "") =>
    boxed(`<div style="position: absolute; top: 0; bottom: 0; background: white; ${part}"></div>`, css);

  /** The field with the site's icon over its start, as it's drawn: `width` and `height` in the page's pixels. */
  const icon = (css: string, width: number, height: number) =>
    boxed(
      `<i style="position: absolute; left: 0; top: 0; width: ${width}px; height: ${height}px; background: gray"></i>`,
      css,
    );
  /** A form's own buttons, named as what a walk up the page reads: they hide the form's own properties. */
  const NAMED = ["assignedSlot", "parentElement", "getRootNode"]
    .map((name) => `<button form="in" name="${name}">Help</button>`)
    .join("");

  for (const [name, html] of [
    ["a field in view", FIELD],
    [
      "a field under its floating label",
      `<label for="field" style="position: absolute; left: 60px; top: 10px; width: 150px; height: 30px">Password</label>${FIELD}`,
    ],
    ["a field with round ends and no padding", boxed("", "border-radius: 99px; padding: 0")],
    ["a field with the site's button over its end", partly("right: 0; width: 44px")],
    ["a field with the site's icon over its padding", partly("left: 0; width: 44px", "padding-left: 48px")],
    ["a field with a caption above its text", partly("left: 0; width: 90px; bottom: 26px", "padding-top: 24px")],
    ["a right-to-left field with the site's button over its end", partly("left: 0; width: 44px", "direction: rtl")],
    ["a field with its text on the right, a button on the left", partly("left: 0; width: 44px", "text-align: right")],
    ["a zoomed field with the site's icon over its padding", icon("zoom: 1.5; padding-left: 44px", 66, 72)],
    ["one scaled up", icon("transform: scale(1.5); transform-origin: 0 0; padding-left: 44px", 66, 72)],
    ["a field with the site's icon in its text's indent", icon("text-indent: 44px", 44, 48)],
    ["a field under our own open menu", over(`class="ours"`)],
    ["one in a form with buttons named as what's around it", `<form id="in">${NAMED}${FIELD}</form>`],
    ["a field in a component", `<div id="host"><template shadowrootmode="open"><input id="field"></template></div>`],
  ] as const) {
    test(`accepts ${name}`, async ({ page }) => {
      expect(await check(page, html)).toBe(true);
    });
  }

  const styled = (css: string) => FIELD.replace(`id="card"`, `id="card" style="${css}"`);
  for (const [name, html] of [
    ["one in a transparent box", styled("opacity: 0.02")],
    ["one in a hidden box", styled("visibility: hidden")],
    ["one in a clipped box", styled("clip-path: inset(100%)")],
    ["one in a masked box", styled("mask-image: linear-gradient(transparent, transparent)")],
    [
      "one in a transparent box, its form with buttons outside, named as what's around it",
      `${NAMED}<div style="opacity: 0"><form id="in">${FIELD}</form></div>`,
    ],
    ["a zoomed one with something over the start of its text", icon("zoom: 1.5; padding-left: 20px", 66, 72)],
    ["one with something over the start of its indented text", icon("text-indent: 90px", 120, 48)],
    ["one in a box of no height", styled("height: 0; overflow: hidden")],
    ["one in a box shrunk away", styled("transform: scale(0.01)")],
    ["one off to the side", styled("position: absolute; left: -9999px")],
    ["one far down the page", styled("margin-top: 5000px")],
    ["one with something over it", over("")],
    [
      "one with something over all of it but its middle",
      boxed(`<div style="position: absolute; inset: 0; background: white; clip-path: polygon(evenodd,
        0 0, 0 100%, 100% 100%, 100% 0, 0 0, 90px 20px, 90px 28px, 110px 28px, 110px 20px, 90px 20px)"></div>`),
    ],
    ["one with something over the start of its text", partly("left: 0; width: 40px; top: 14px; bottom: 14px")],
    ["one with something over the middle of its text", partly("left: 40%; width: 20%; top: 28px", "padding-top: 24px")],
    ["one with something over the upper half of its text", partly("left: 0; right: 0; top: 14px; bottom: 26px")],
    ["one with something over the lower half of its text", partly("left: 0; right: 0; top: 26px; bottom: 14px")],
    ["one with something over its first two thirds", partly("left: 0; width: 67%")],
    ["one with something over more than its last third", partly("right: 0; width: 40%")],
    ["one with a bar across the middle of its text", partly("left: 0; right: 0; top: 20px; bottom: 20px")],
    ["a right-to-left one with something over its start", partly("right: 0; width: 30%", "direction: rtl")],
    ["one with its text on the right, under something", partly("right: 0; width: 30%", "text-align: right")],
    ["one with no room for text inside its padding", boxed("", "padding: 0 90px")],
    ["one a pixel wide", FIELD.replace("width: 200px", "width: 1px; padding: 0; border: 0")],
    ["one a few pixels high", FIELD.replace("height: 30px", "height: 4px; padding: 0; border: 0; font-size: 2px")],
    [
      "one in a transparent component",
      `<div id="host" style="opacity: 0"><template shadowrootmode="open"><input id="field"></template></div>`,
    ],
  ] as const) {
    test(`rejects ${name}`, async ({ page }) => {
      expect(await check(page, html)).toBe(false);
    });
  }
});
