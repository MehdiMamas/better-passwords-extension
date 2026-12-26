import { describe, expect, it } from "vitest";
import { askToClearClipboard, CLEAR_CLIPBOARD_CHOICES, clearClipboardAt } from "../../src/clipboard.ts";
import { DEFAULT_SETTINGS } from "../../src/messages.ts";

describe("when a copy is cleared", () => {
  it("is the chosen number of seconds after the copy", () => {
    expect(clearClipboardAt(30, 1_000)).toBe(31_000);
    expect(clearClipboardAt(300, 0)).toBe(300_000);
  });

  it("is never with 0, or a stored value that isn't a time", () => {
    for (const bad of [0, -5, "90", undefined, null, Number.NaN]) expect(clearClipboardAt(bad, 1_000)).toBeUndefined();
  });

  it("keeps today's 90 seconds by default, among the choices", () => {
    expect(DEFAULT_SETTINGS.clearClipboardAfter).toBe(90);
    expect(CLEAR_CLIPBOARD_CHOICES).toContain(DEFAULT_SETTINGS.clearClipboardAfter);
  });

  it("asks for no permission when copies aren't cleared", async () => {
    expect(await askToClearClipboard(0)).toBe(false);
  });
});
