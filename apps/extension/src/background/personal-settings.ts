// The personal build's own switches (docs/personal.md), kept apart from upstream's Settings: Chrome's
// own password and address prompts, and on Windows entering the pairing code by itself.

export interface PersonalSettings {
  /** Chromium: turn off Chrome's own "Save password?" bubble, so only ours asks. */
  suppressSaveBubble: boolean;
  /** Chromium: turn off Chrome's own address autofill. */
  suppressAddressAutofill: boolean;
  /**
   * Windows: when a pairing code is asked for, bp-agent reads it from iCloud's window and enters it.
   * Anyone who can open the popup can then pair this browser, as with the code on screen.
   */
  autoReadPin: boolean;
}

export const PERSONAL_DEFAULTS: PersonalSettings = {
  suppressSaveBubble: true,
  suppressAddressAutofill: false,
  autoReadPin: false,
};

type ChromeSetting = { set(details: { value: boolean }): Promise<void>; clear(details: object): Promise<void> };
interface PrivacyApi {
  services?: { passwordSavingEnabled?: ChromeSetting; autofillAddressEnabled?: ChromeSetting };
}

export async function personalSettings(): Promise<PersonalSettings> {
  const { personal } = await browser.storage.local.get("personal");
  const stored = (personal ?? {}) as Partial<Record<keyof PersonalSettings, unknown>>;
  const pick = (key: keyof PersonalSettings) =>
    typeof stored[key] === "boolean" ? (stored[key] as boolean) : PERSONAL_DEFAULTS[key];
  return {
    suppressSaveBubble: pick("suppressSaveBubble"),
    suppressAddressAutofill: pick("suppressAddressAutofill"),
    autoReadPin: pick("autoReadPin"),
  };
}

export async function setPersonalSettings(changes: Partial<PersonalSettings>): Promise<PersonalSettings> {
  const next = { ...(await personalSettings()) };
  for (const key of Object.keys(PERSONAL_DEFAULTS) as (keyof PersonalSettings)[]) {
    if (typeof changes[key] === "boolean") next[key] = changes[key] as boolean;
  }
  await browser.storage.local.set({ personal: next });
  await applyPrivacy(next);
  return next;
}

/** Puts Chrome's own prompts where the settings say (Chromium only; Firefox has no such API). */
export async function applyPrivacy(settings: PersonalSettings): Promise<void> {
  const privacy = (browser as unknown as { privacy?: PrivacyApi }).privacy;
  // off means hand the setting back to the user (clear), never force Chrome's prompt on
  const put = (setting: ChromeSetting | undefined, suppress: boolean) =>
    (suppress ? setting?.set({ value: false }) : setting?.clear({}))?.catch(() => {});
  await put(privacy?.services?.passwordSavingEnabled, settings.suppressSaveBubble);
  await put(privacy?.services?.autofillAddressEnabled, settings.suppressAddressAutofill);
}
