// The personal build's own switches, and that Chrome's prompts follow them.

import { beforeEach, describe, expect, it } from "vitest";
import { personalSettings, setPersonalSettings } from "../../src/background/personal-settings.ts";

let store: Record<string, unknown>;
let chromeSettings: Record<string, boolean>;

beforeEach(() => {
  store = {};
  chromeSettings = {};
  const setting = (name: string) => ({
    set: async ({ value }: { value: boolean }) => {
      chromeSettings[name] = value;
    },
    clear: async () => {
      delete chromeSettings[name];
    },
  });
  const existing = (globalThis as { browser?: Record<string, unknown> }).browser;
  (globalThis as { browser?: unknown }).browser = {
    ...existing,
    storage: {
      local: {
        get: async (key: string) => ({ [key]: store[key] }),
        set: async (items: Record<string, unknown>) => Object.assign(store, items),
      },
    },
    privacy: {
      services: {
        passwordSavingEnabled: setting("passwordSaving"),
        autofillAddressEnabled: setting("addressAutofill"),
      },
    },
  };
});

describe("personal settings", () => {
  it("starts with Chrome's save bubble off and the code reader off", async () => {
    expect(await personalSettings()).toEqual({
      suppressSaveBubble: true,
      suppressAddressAutofill: false,
      autoReadPin: false,
    });
  });

  it("keeps only known switches with true or false, and sets Chrome's prompts to match", async () => {
    const next = await setPersonalSettings({
      suppressAddressAutofill: true,
      autoReadPin: "yes" as unknown as boolean,
    } as never);
    expect(next).toEqual({ suppressSaveBubble: true, suppressAddressAutofill: true, autoReadPin: false });
    expect(chromeSettings).toEqual({ passwordSaving: false, addressAutofill: false });
    // off hands Chrome's setting back to the user instead of forcing it on
    await setPersonalSettings({ suppressSaveBubble: false });
    expect(chromeSettings).toEqual({ addressAutofill: false });
  });
});
