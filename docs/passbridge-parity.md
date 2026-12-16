# PassBridge parity

What PassBridge (Apple Passwords in Chrome, `MehdiMamas/passbridge` 1.4.23) does, and whether this fork's `main` does it too.
Paths are in this repo unless marked `PB:` (the PassBridge repo). Checked by reading the code and docs, not by running both.

Status: Migrated (same or better), Partial, Missing, Not needed.

| Capability | PassBridge | Better Passwords fork | Status | Evidence |
|---|---|---|---|---|
| **Filling** | | | | |
| Inline menu on login fields | Icon in field, keyboard nav, top-layer popover | Same, with arrow keys and top-layer handling | Migrated | `apps/extension/entrypoints/menu/main.ts:1308`, `src/autofill/top-layer.ts`, `docs/architecture.md` |
| `inlineMenuVisibility` (on-focus / on-click / off) | Three modes | "Minimal mode" (click or arrow opens) plus an on/off "Saved passwords" switch | Migrated | `src/messages.ts:385,424`; popup `entrypoints/popup/main.ts:1530` |
| `autofillOnPageLoad` | Fill when the page loads (off by default) | No fill on load. Docs say a code is "deliberately not" filled on load. Nothing found for passwords | Missing (not found) | Searched `src/`, `docs/` for page-load fill; only `src/background/code-after-fill.ts:2` ("Never fills on page load") |
| `canFillOnHttp` | One switch for all plain-http pages | Per-host opt-in, local addresses only; public http never offered | Partial | `docs/local-http.md`, `src/url-policy.ts:53-65`, `src/background/insecure-hosts.ts`. No way to allow a public http site |
| `blockedDomains` (no fill on site) | Blocked sites list | `neverOfferOn`: no menu, icon, save card, shortcut or right-click on those hosts | Migrated | `docs/everyday.md` "Sites where nothing is offered", `src/never-offer.ts`, `src/messages.ts:399` |
| `showFavicons` | Switch | No site favicons found in the popup or menu; accounts get a provider badge instead | Missing (not found) | Searched `src/`, `entrypoints/` for favicon; only `src/ui/providers.ts:28` badges |
| `showAnimations` | Switch | No switch. Popup honours `prefers-reduced-motion` | Partial | `entrypoints/popup/main.ts:1496` |
| Matching login to site | Apple helper does it | Same helper, plus Bitwarden, site-match rules | Migrated | `src/accounts/site-match.ts`, `docs/architecture.md` |
| Logins ordered by most recent use, kept across restarts (hashed) | MRU order, "Clear recent" button | Order is the user's account order. No per-login recent order found | Missing (not found) | PB: `src/session/mru.js`. Searched `src/`, `entrypoints/` for lastUsed/usedAt; only Bitwarden idle timers match |
| Multiple frames, shadow DOM fields | Yes | Frame handling, same-site frames, shadow roots | Migrated | `src/same-site-frame.ts`, `src/autofill/shadow.ts`, `src/autofill/field-frame.ts` |
| Site-specific fixes | `patches/site-fixes.md`, vendored Bitwarden lists | Own field lexicon in 12 languages and password site rules (1376 lines) | Migrated | `src/autofill/lexicon/`, `src/passwords/site-rules.json` |
| **Shortcuts, menu, badge** | | | | |
| Shortcut: fill and cycle logins | `autofill-login` Ctrl/Cmd+Shift+L | `fill-login`, same keys, fills the site's next login each press | Migrated | `wxt.config.ts:132-137`, `docs/everyday.md`, `src/background/fill-shortcut.ts` |
| Second shortcut `fill-login` (Ctrl+Shift+.) | Separate fill command | One command only | Not needed | Cycling shortcut covers both. `wxt.config.ts:132` |
| `lock-vault` command (no default key) | Lock from the keyboard | No lock command. Lock is a popup button | Partial | `wxt.config.ts:132`; `entrypoints/popup/main.ts:1518` |
| `enableContextMenu` + right-click: fill, copy username, copy password, copy code | Yes | Same four items, setting `contextMenu` | Migrated | `src/background/context-menu.ts:9-12`, `docs/everyday.md` |
| Right-click: generate and fill / copy password (strong, alphanumeric), copy last generated | Yes | Not in the menu. Generation happens in the inline menu on sign-up fields | Partial | `src/background/context-menu.ts:9-12` (4 items only); generator at `src/passwords/generate.ts` |
| Right-click: scan QR image | Yes | Not found | Missing (not found) | Searched `src/background/context-menu.ts`, `src/` for QR scan |
| Right-click: Report this page | Yes | Not in the menu; popup/setup have a report link | Partial | `src/ui/report.ts` |
| `enableBadge`: login count on the icon | Count per tab | Badge shows "!" only when an account is unavailable. No count | Partial | `entrypoints/background.ts:249-255`; PB: `src/background.js:793` |
| Lock icon on http pages | Not present | Open-lock hint on local http sign-in pages | Migrated (fork extra) | `src/background/toolbar-hint.ts` |
| **Save and update** | | | | |
| Save bar for new login | Hands password to Apple's save sheet | Card on the page; Apple gets it, macOS asks. Bitwarden saved directly | Migrated | `docs/saving.md`, `src/saving/save-cards.ts` |
| Update bar for changed password | `askToUpdate` | Update card, shows what changes | Migrated | `docs/saving.md` "The plan" |
| `askToSave` / `askToUpdate` switches | Turn each off | No switch to turn off the save card. Per-site "Never for This Site" only | Partial | `src/messages.ts:385-431` has no such key; `docs/saving.md` "Never for This Site" |
| `excludedDomains` (never save here) | Never-save list | `neverSaveSites` / `neverSaveCardSites`, plus `neverOfferOn` | Migrated | `docs/saving.md` "Kept apart" |
| Save without asking | Not present | `saveWithoutAsking` | Migrated (fork extra) | `docs/everyday.md`, `src/messages.ts:408` |
| "Let agents sign in on this site" tick on the save bar | Yes, starts ticked for generated passwords | Not found. Sites are added on the Agents page by hand | Missing (not found) | Searched `src/saving/`, `entrypoints/save/` for agent; none. PB: `src/background.js:1280` |
| Add a login from the popup | Form: site, username, password, generate | Not found | Missing (not found) | Searched `entrypoints/popup/main.ts` for add-login; PB: `src/ui/popup-screen.jsx:399` |
| **Verification codes** | | | | |
| Fill codes from Apple Passwords in the inline menu | Yes | `oneTimeCodes` switch, inline menu, Touch ID | Migrated | `docs/protocol.md` "Verification codes", `src/passwords/one-time-codes.ts`, `test/e2e/one-time-code.spec.ts` |
| Codes in the popup, copy a code | Yes, grouped under logins | Popup lists codes, copy button | Migrated | `entrypoints/popup/main.ts` (`verification_codes`, `copy`) |
| Copy code after fill (`copyTotpAfterFill`) | Switch | `copyCodeAfterFill` | Migrated | `docs/everyday.md`, `src/background/code-after-fill.ts` |
| SMS codes row in popup | Shown | Not found | Missing (not found) | Searched `src/passwords/one-time-codes.ts`, `src/accounts/apple/` for sms |
| `clipboardClearMs` (10s to 5m) | Configurable | Fixed 90 s, not configurable | Partial | `src/clipboard.ts:11` |
| **TOTP setup** | | | | |
| TOTP bar when a page shows a QR or setup key | Overlay bar, saves to Apple | Not found. `docs/protocol.md` says Apple's QR-scan command "isn't used" | Missing | `docs/protocol.md:33`; PB: `overlay/totp-bar.html`, `src/otpauth.js` |
| Add a code in popup by pasted key or `otpauth://` link | Yes | Not found | Missing (not found) | Searched popup, `packages/otp` for setup input; `packages/otp/src/totp.ts` only computes codes |
| Scan a QR on the page or from an image | Yes (`qr-page.js`, offscreen decoder) | Not found | Missing (not found) | Searched `src/`, `entrypoints/` for QR; only `field-icon-layout.ts` matched on text |
| **Passwords and passkeys** | | | | |
| Password generator | Apple-style 20 chars, or alphanumeric 15 | Apple-style default; site `passwordrules` and length limits honoured; weaker result labelled | Migrated (better) | `src/passwords/generate.ts:1-12`, `docs/architecture.md` |
| Recent generated passwords | "Copy generated" in right-click | "Recent Passwords" in popup | Migrated | `public/_locales/en/messages.json:499` |
| `hidePasskeys`: hide the browser's passkey list | Page guard swallows conditional get | `hidePasskeyList` (on by default), plus `hideAddressList` | Migrated | `src/messages.ts:370-380`, `entrypoints/browser-lists.content.ts`, `docs/passkeys.md` |
| Passkeys | Left to the browser. Not a passkey store | Bitwarden passkeys sign in and save; Apple's stay with the browser | Migrated (better) | `docs/passkeys.md` rules 1-3 |
| Hide the browser's password manager (macOS policy profile) | Helper installs a config profile | Not found. The "Save password?" bubble is turned off via `chrome.privacy` instead | Partial | `src/background/personal-settings.ts:15-23`; searched repo for `PasswordManagerEnabled` and `mobileconfig`, none |
| `suppressSaveBubble` | On by default | `suppressSaveBubble`, on by default | Migrated | `src/background/personal-settings.ts:17-23`, `docs/personal.md` |
| `suppressAddressAutofill` | Off by default | Same | Migrated | `src/background/personal-settings.ts:19-23` |
| **Agent sign-in** | | | | |
| `agentSignIn` master switch, off by default | Yes | Yes | Migrated | `entrypoints/agents/main.ts:183`, `docs/agent-sign-in.md` §2.1 |
| Allowed sites (`agentAllowlist`) | One global list, with 4 defaults | Per program, exact https origins, no subdomains, no defaults | Migrated (stricter) | `entrypoints/agents/main.ts:88`, `docs/agent-sign-in.md` §2.3 |
| `agentAllowAll` (any https site with a saved login) | Switch | Not offered, by design | Not needed | `docs/agent-sign-in.md` §2.3 (exact origins only) |
| CLI client | `passbridge-agent-cli.py` | `bp-agent` CLI, plus MCP server (Claude Code, Codex) | Migrated (better) | `packages/agent/README.md`, `docs/personal.md` |
| Per-program tokens, revoke | One shared local socket | Token per program, shown once, revocable | Migrated (better) | `entrypoints/agents/main.ts:56-73` |
| Rate limit, activity log | 10 per 10 min, log on Agents tab | 10 per 10 min, redacted activity list, Clear button | Migrated | `docs/agent-sign-in.md` §2.7, `entrypoints/agents/main.ts:96,168` |
| No secrets in replies | Keys dropped from replies | Closed reply type with no secret fields | Migrated | `src/background/agent-sign-in.ts:3`, `docs/agent-sign-in.md` §2 |
| Fixed-account check on password-only steps | Yes | Yes (`fixedAccount`) | Migrated | `src/agent-page.ts:1-20` |
| Add logins and enter codes by agent | Not present | `save` and `code` ops, off per program | Migrated (fork extra) | `src/background/agent-sign-in.ts:19-21,64-68` |
| **Updates** | | | | |
| `canCheckForUpdates` switch | Switch, check every 30 min, Check now | Check every 6 h. No on/off switch, no Check now button found | Partial | `src/background/personal-update.ts:9`; popup has `update_available` only |
| Update now in popup, release link, dismiss | Yes | Update button in popup | Partial | `public/_locales/en/messages.json:302-305`. Release link and dismiss not found |
| `autoInstallUpdates` (helper installs by itself) | Yes | `bp-agent` unpacks it; swap at next restart that loses nothing, or on button | Migrated | `docs/personal.md` "Updates", `src/updates.ts`, `packages/agent/src/ops.ts` |
| Signed releases (`.sig`, pinned public key) | Refuses unsigned | GitHub SHA-256 digest only, from this repo. Code says it proves the file, not the maker | Partial | `src/background/personal-update.ts:5-6` (shortcut note), `packages/agent/src/ops.ts:128-135` |
| Updater without helper (folder picker) | Update page | None. Needs `bp-agent` | Not needed | The fork's installer and `bp-agent` replace it: `scripts/personal/install-*.{sh,ps1}` |
| **Platform and install** | | | | |
| macOS support | Helper, Python | Native Apple helper, setup script, companion app, `bp-agent` | Migrated | `docs/personal.md`, `scripts/setup-mac.sh`, `scripts/personal/install-mac.sh` |
| Windows support (iCloud for Windows) | `install.cmd` / `install.ps1`, Python | `install-windows.ps1`, `setup-windows.ps1`, `bp-agent.exe`, no Python | Migrated (better) | `scripts/personal/install-windows.ps1`, `docs/personal.md` |
| Windows: pairing code entered by itself | Not present | `autoReadPin` via UI Automation | Migrated (fork extra) | `src/background/personal-settings.ts:21`, `docs/personal.md` |
| Helper rechecks from Options | Options page checks helper | Popup and setup page show state | Migrated | `entrypoints/setup/main.ts`, `src/setup/screens.ts` |
| Same extension id as Apple's | Forced by manifest key | Same id as the store build | Migrated | `docs/personal.md` "Releases and installing" |
| Other browsers | Chrome family | Chrome family and Firefox (store version) | Migrated (better) | `docs/personal.md` |
| **Settings, look, language** | | | | |
| Settings page (Options tabs) | General, Appearance, Privacy, Agents, Updates | Settings in the popup, setup page (accounts), Agents page | Partial | `entrypoints/popup/main.ts:1457+`, `entrypoints/setup/`, `entrypoints/agents/` |
| Settings follow the Chrome profile (sync) | `storage.sync` | `storage.sync` mirror, merge rules | Migrated | `src/settings-sync.ts`, `docs/everyday.md` |
| `theme` (system / light / dark) | Switch | Follows the page and system, no switch | Partial | `src/autofill/page-scheme.ts:48`; no theme key in `src/messages.ts` |
| `uiLanguage` override | Picker in Options | Follows the browser's language, no picker found | Partial | `src/i18n.ts`; searched `src/` for uiLanguage |
| Locales | en, zh_CN, zh_TW | en, ar, de, es, fr, it, ja, ko, nl, pl, pt_BR, zh_CN. No zh_TW | Partial | `public/_locales/`; PB: `_locales/` |
| Pairing code, unlock, lock | Popup | Popup and setup page, Touch ID | Migrated | `entrypoints/popup/main.ts`, `docs/architecture.md` |
| Open entry in Passwords app / open app | Link on each entry | "Open Passwords app" row in search | Partial | `entrypoints/popup/main.ts:1094`. Per-entry link not found |
| Username filter in popup | Lookup by site and username | Search by site and username | Migrated | `src/popup/search.ts:1-25` |
| **Diagnostics and recovery** | | | | |
| "Report this page" with scrubbed page HTML | Report page, strips emails, tokens, long ids | Pre-filled GitHub issue or email with versions only | Partial | `src/ui/report.ts:1-12`; PB: `src/report-scrub.js`, `src/ui/report.jsx`. No page capture |
| Reload recovery (re-inject after update, clean old copy) | `reload-recovery.js` | Re-injects content scripts into open tabs on install and update. Old-copy clean-up not found | Partial | `entrypoints/background.ts:321-331`, `src/background/content-scripts.ts` |
| Settings migration from local to sync | `migrateSettingsToSync` | Profile wins, empty profile takes local | Migrated | `docs/everyday.md` "Settings that follow the browser profile" |
| Other fork features not in PassBridge | None | Bitwarden, Strongbox, payment cards, Hide My Email, bank connections, companion app | Migrated (fork extra) | `docs/bitwarden.md`, `docs/strongbox.md`, `docs/bank-connections.md`, `docs/companion.md` |

## Missing or partial

Sorted by how much a daily user would notice.

1. Add a verification code from a QR, a setup key or an otpauth link (popup, page bar, image right-click). Not in the fork at all.
2. Add a login from the popup. Missing.
3. Autofill on page load. Missing for passwords (and codes, by choice).
4. Logins ordered by most recent use. The fork uses account order only.
5. Login count on the toolbar badge. The fork shows only a "!" for an unavailable account.
6. Switches to turn off the save card and the update card. Only per-site "Never" and "Save without asking" exist.
7. Right-click: generate and fill, copy generated, scan QR image. Only fill and three copies exist.
8. Update controls: no on/off check switch, no Check now, no release link or dismiss; check every 6 h not 30 min; releases are not signed, only digest-checked.
9. Clipboard clear time is fixed at 90 s (PassBridge: 10 s to 5 min).
10. "Let agents sign in on this site" tick on the save card. Sites must be typed on the Agents page.
11. Plain-http sites: the fork allows local addresses only. No way to allow a public http site.
12. Theme switch, interface language picker and zh_TW locale.
13. Favicons and animations switches.
14. Per-entry "Open in Passwords" link (the fork has an open-app row only).
15. SMS codes row in the popup. No lock shortcut.
16. "Report this page" with scrubbed page HTML. The fork's report sends versions only.
17. Reload recovery: the fork re-injects scripts, but removing the old copy's UI was not found.
18. Hide the browser's password manager by macOS policy profile. The fork turns off Chrome's save bubble instead, which covers the daily case.
19. Allow-all-sites agent switch, by design left out.
