# PassBridge parity

Checked 2026-12-17. What PassBridge (Apple Passwords in Chrome, `MehdiMamas/passbridge`, `origin/main` at `5cbb25c`, release 1.4.35) does, and whether this fork's `main` (`7e20ef5`) does it too.
Paths are in this repo unless marked `PB:` (the PassBridge repo). Fork paths are under `apps/extension/` unless they start with `packages/`, `docs/` or `scripts/`.
Checked by reading code, the English message catalog (`PB: _locales/en/messages.json`, every string is a feature hint), `PB: docs/agent-protocol.md`, `PB: SETUP.md` and the last ~150 commits, not by running both. The earlier version of this file (74 rows, PassBridge 1.4.23) was stale: it missed everything after `e2ddc77`.

Status: Migrated (same or better), Partial, Missing, Not needed.

| Capability | PassBridge | Better Passwords fork | Status | Evidence |
|---|---|---|---|---|
| **Filling** | | | | |
| Inline menu on login fields | Icon in field, keyboard nav, top-layer popover | Same, arrow keys, top layer | Migrated | `entrypoints/menu/main.ts`, `src/autofill/top-layer.ts`; PB: `src/content.js:985`, `src/menu.js` |
| Menu visibility (on focus / on click / off) | `inlineMenuVisibility`, three modes | `minimalMode` (icon or arrow opens) plus `inlineMenu` on/off | Migrated | `src/messages.ts` (`minimalMode`, `inlineMenu`); PB: `src/settings.js:6`, `src/content.js:58` |
| Autofill on page load | `autofillOnPageLoad`, fills when exactly one login matches | No fill on load (codes "deliberately not", passwords not found) | Missing | PB: `src/content.js:2217`; fork: `docs/everyday.md` "on page load is deliberately not done"; no page-load code in `src/` |
| Fill on plain-http pages | One switch, all http pages | Per-host opt-in, local addresses only | Partial | `docs/local-http.md`, `src/url-policy.ts:53-65`; PB: `src/settings.js:9` |
| Sites with no inline menu | `blockedDomains` | `neverOfferOn`: no menu, icon, save card, shortcut or right-click | Migrated | `src/never-offer.ts`, `src/messages.ts`; PB: `src/settings.js:20` |
| Website icons in the popup | `showFavicons` (DuckDuckGo icons) | No site icons. Accounts get a provider badge | Missing | PB: `src/ui/popup-screen.jsx:435`; fork: no favicon code, `src/ui/providers.ts` badges only |
| Fill animation | `showAnimations` highlights each field as filled | No switch and no fill highlight found. Popup list fades in and honours reduced motion | Missing | PB: `src/settings.js:22`; fork: `entrypoints/popup/main.ts:1490` (popup only) |
| Match login to site, `www` form too | Apple helper, plus `www.` lookup | Same helper, Bitwarden, site-match rules | Migrated | `src/accounts/site-match.ts`; PB: `src/session/site-domain.js` |
| Logins ordered by most recent use, kept across restarts (hashed) | MRU per site, Clear button | Account order only, nothing remembered per login | Missing | PB: `src/session/mru.js:58,79`, `src/ui/options-screen.jsx:312`; fork: `src/background/fill-shortcut.ts` cycles in account order |
| Frames, iframes, shadow DOM | Yes | Frame rules, same-site frames, shadow roots | Migrated | `src/same-site-frame.ts`, `src/autofill/shadow.ts`, `src/autofill/field-frame.ts` |
| Field detection (CJK labels, `totpPin`, unlabelled email box, form-less username) | Bitwarden lists plus fixes #137 #143 #147 | Own lexicon in 12 languages, field rules | Migrated | `src/autofill/lexicon/`, `src/autofill/fields.ts`; PB: `src/autofill/hints.ts`. Per-site cases not re-tested |
| Site-specific fixes | `patches/site-fixes.md`, vendored lists | Password site rules (1376 lines) | Migrated | `src/passwords/site-rules.json`; PB: `patches/site-fixes.md` |
| Generated password also fills the confirm box | #169 | New password goes to the menu's field and the form's confirmation | Migrated | `src/fill.ts:135-145` |
| **Shortcuts, right-click menu, badge** | | | | |
| Fill and cycle logins | `autofill-login` Ctrl/Cmd+Shift+L | `fill-login`, same keys, next login each press | Migrated | `wxt.config.ts:132-137`, `src/background/fill-shortcut.ts`; PB: `manifest.json:32`, `src/background.js:1096` |
| Show logins for the focused field | `fill-login` Ctrl/Cmd+Shift+Period | No key to open the menu. Opens on focus, icon or arrow | Partial | PB: `manifest.json:25`; fork: `entrypoints/menu/main.ts` |
| Lock from the keyboard | `lock-vault` command, no default key | Lock is a popup button only | Missing | PB: `manifest.json:39`, `src/background.js:1097`; fork: `entrypoints/popup/main.ts:1518` |
| Right-click: fill, copy username, password, code | Yes | Same four items (`contextMenu`) | Migrated | `src/background/context-menu.ts:9-12`; PB: `src/menu.js:28-43` |
| Right-click: Unlock when locked | `pb-unlock` item | Not found | Missing | PB: `src/menu.js:25`; fork: `src/background/context-menu.ts` |
| Right-click: generate and fill or copy (strong, no special characters), copy last generated | Five items | Generation is in the inline menu on sign-up fields only | Partial | PB: `src/menu.js:46-50`; fork: `src/passwords/generate.ts`, `entrypoints/menu/main.ts:596` |
| Right-click: scan this image for a verification code | `pb-qr-image` | Not found | Missing | PB: `src/menu.js:51`, `src/background.js:1134`; fork: none |
| Right-click: Report this page | Item | Not in the menu | Partial | PB: `src/menu.js:53`; fork: `src/ui/report.ts` |
| Toolbar badge with login count | `enableBadge`, count per tab ("9+") | "!" only when an account is unavailable | Partial | PB: `src/background.js:1015`; fork: `entrypoints/background.ts:249-255` |
| Badge "NEW" while an update waits | Yes | Popup update button only | Partial | PB: `src/background.js:1028`; fork: `entrypoints/popup/main.ts:882` |
| Open-lock hint on local http pages | None | Yes | Migrated (fork extra) | `src/background/toolbar-hint.ts` |
| **Save and update** | | | | |
| Save bar for a new login | Hands the password to Apple's save sheet | Card on the page, saves to the account named on the button | Migrated | `docs/saving.md`, `src/saving/save-cards.ts`; PB: `overlay/save-bar.html`, `src/ui/save-prompt.jsx` |
| Update bar for a changed password (also one corrected after autofill, #224) | `askToUpdate` | Update card shows what changes; compares with the vault | Migrated | `docs/saving.md` "The plan"; PB: `src/background.js:2140` |
| Switches to turn the save and update bars off | `askToSave`, `askToUpdate` | No switch. Per-site "Never" only | Partial | PB: `src/settings.js:14-15`, `src/background.js:225,1459`; fork: no such key in `src/messages.ts` |
| Never-save sites | `excludedDomains` | `neverSaveSites`, `neverOfferOn` | Migrated | `docs/saving.md`; PB: `src/settings.js:19` |
| Save new logins without asking (#331) | `autoSaveLogins`, opt-in | `saveWithoutAsking` | Migrated | `src/messages.ts` (`saveWithoutAsking`); PB: `src/settings.js:17`, `src/background.js:627` |
| Save bar: website field, "Save as new login", drag to move | #150 #284 | Site is the page's. No website field or drag found | Missing | PB: `src/ui/save-prompt.jsx:166`; fork: `entrypoints/save/main.ts` |
| "Allow agents to sign in on this site" tick on the save bar | Yes (#173) | Not found. Sites go on the Agents page by hand | Missing | PB: `src/ui/save-prompt.jsx:152`; fork: `entrypoints/agents/main.ts` |
| Add a login from the popup (site, username, password, Generate) | Form, uses Passwords' new-login sheet when the username exists (#151 #187 #194) | Not found | Missing | PB: `src/ui/popup-screen.jsx:606`, `src/background.js:1758`; fork: none in `entrypoints/popup/` |
| **Verification codes** | | | | |
| Codes in the inline menu | Yes | `oneTimeCodes`, Touch ID | Migrated | `src/passwords/one-time-codes.ts`, `docs/protocol.md` "Verification codes" |
| Codes from Messages and Mail (the "SMS" row) | Own label | Listed and filled as the helper reports them. No separate label | Migrated | `packages/protocol/src/client.ts:377` (non-totp used as listed), `docs/protocol.md:80` |
| Codes in the popup, copy a code, Windows listing | Yes (#205) | Yes, Windows list by account search | Migrated | `entrypoints/popup/main.ts`, `docs/protocol.md:92` |
| Copy code after fill | `copyTotpAfterFill` | `copyCodeAfterFill` | Migrated | `src/background/code-after-fill.ts`; PB: `src/settings.js:12` |
| Clipboard clear time | 10 s to 5 min, default 10 s | Fixed 90 s | Partial | `src/clipboard.ts:11`; PB: `src/settings.js:13`, `src/ui/options-screen.jsx:309` |
| **Verification code setup** | | | | |
| Bar when a page shows a QR or setup key | Overlay bar saves to Apple | Not found. Apple's QR command "isn't used" | Missing | PB: `overlay/totp-bar.js`, `src/qr-page.js:75`, `src/background.js:1550`; fork: `docs/protocol.md:30` |
| Add a code from the popup (paste key or `otpauth://`, scan visible page) | Yes | Not found | Missing | PB: `src/popup-screen.jsx:611`, `src/otpauth.js:3`, `src/totp-setup.js`; fork: `packages/otp/src/totp.ts` only computes codes |
| Decode a QR image (offscreen) | Yes | Not found | Missing | PB: `src/offscreen.js`, `src/qr-page.js:42` |
| **Passwords and passkeys** | | | | |
| Password generator | Apple-style 20 chars, or alphanumeric | Apple-style, site rules and length limits honoured | Migrated (better) | `src/passwords/generate.ts`; PB: `src/password-generate.js` |
| Recent generated passwords | "Copy generated" in right-click | "Recent Passwords" in popup | Migrated | `public/_locales/en/messages.json:499` |
| Hide the browser's passkey list | `hidePasskeys` page guard | `hidePasskeyList`, `hideAddressList` | Migrated | `entrypoints/browser-lists.content.ts`; PB: `src/passkey-guard.js` |
| Apple passkeys: save, sign in, import, Sync all (WebAuthn proxy) | Passkey store in iCloud Passwords, opt-in on Windows, catches new passkeys on any site | Bitwarden passkeys only. Apple's stay with the browser | Missing | PB: `src/passkeys/proxy.ts`, `src/passkeys/store.ts`, `src/passkeys/import.ts`, `manifest.json:91`, `src/ui/options-screen.jsx:366-393`; fork: `docs/passkeys.md` rule 1 |
| Hide the browser's password manager by policy (macOS profile, Windows registry) | `hidePm`: stops its save offer and its filling (#308), Chrome, Brave, Edge, Arc, Vivaldi, Chromium | Not found. Only the save bubble is turned off through `chrome.privacy` | Partial | PB: `native/passbridge-policy.py:1-30`, `native/windows/passbridge-policy.py`, `src/ui/options-screen.jsx:464`; fork: `src/background/personal-settings.ts:15-23` |
| Turn off Chrome's save bubble and address autofill | `suppressSaveBubble` (on), `suppressAddressAutofill` | Same, same defaults | Migrated | `src/background/personal-settings.ts`; PB: `src/settings.js:22-23` |
| **Agent sign-in** | | | | |
| Master switch, off by default | `agentSignIn` | Yes | Migrated | `entrypoints/agents/main.ts:183`; PB: `src/settings.js:25` |
| Allowed sites | One list, 4 defaults | Per program, exact https origins, no defaults | Migrated (stricter) | `docs/agent-sign-in.md` §2.3; PB: `src/settings.js:26` |
| Allow every site (`*`) | `agentAllowAll` | Not offered, by design | Not needed | `docs/agent-sign-in.md` §2.3 |
| `logins` and `sign_in`, fixed-account check, choose a login | Yes (#339 #341) | Yes (`fixedAccount`, `choose_login`) | Migrated | `src/background/agent-sign-in.ts`, `src/agent-page.ts`; PB: `src/agent.js:560-630` |
| `tabs` op, per-program tokens, revoke | One shared socket | Token per program, revocable | Migrated (better) | `entrypoints/agents/main.ts:56-73` |
| Add a login by agent (`save`, also by `url`) | #260 | `save` op, off per program | Migrated | `src/background/agent-sign-in.ts:19-21,64-68`; PB: `src/agent.js:198` |
| Enter a code Apple Passwords holds for the site (`verify_code`, non-Apple sites) | #340 #346, code must name the site | `code` op, only a code saved for the site, off per program | Migrated | `src/background/agent-sign-in.ts:258-292`; PB: `src/agent.js:559` |
| Enter an Apple Account verification code by agent (code reader presses Allow on Apple's prompt) | #320 #322 #325; macOS app, Windows script | Not found | Missing | PB: `native/code-reader/main.swift`, `native/windows/code-reader.ps1`, `src/agent.js:49`, `src/background.js:2071`; fork: none |
| Auto-fill Apple verification codes on your own sign-ins | #329 #334; focus empty code field on Apple hosts, reader presses Allow | Not found. `icloud-sign-in.content.ts` only shows a hint | Missing | PB: `docs/agent-protocol.md:95-100`, `src/ui/options-screen.jsx` (`agentCodeReader`); fork: `entrypoints/icloud-sign-in.content.ts` |
| Agent pairs a locked store (`pair_start`, `pair_pin`, `unlock`) | #271 #328 #332 | Not found. Fork's `read_pin` is popup-only | Missing | PB: `src/agent.js:554-558`, `native/passbridge-agent-cli.py:12`; fork: `packages/agent/src/ops.ts:100-105` |
| Misses explained (`lookedUp`, `near`, `nearSites`), `--wait`, `--site` | #342 #343 | Not found | Missing | PB: `docs/agent-protocol.md:152`, `native/passbridge-agent-cli.py:14`; fork: `packages/agent/src/cli.ts` |
| CLI and MCP | `passbridge-agent-cli.py`; Claude Code plugin `passbridge-signin` (#362) | `bp-agent` CLI and MCP server (Claude Code, Codex) | Migrated (better) | `packages/agent/README.md`, `docs/personal.md`; PB: `plugins/passbridge-signin/hooks/register.ts` |
| CLI from WSL (re-runs through Windows Python) | #259 | Not found | Missing | PB: `native/passbridge-agent-cli.py:26-49`; fork: none |
| Rate limits, activity log in session storage | 10 per 10 min, log of 50 | 10 per 10 min, redacted list | Migrated | `docs/agent-sign-in.md` §2.7; PB: `src/ui/options-screen.jsx:215` |
| Several browsers or profiles share one relay | Standby notice | Peers join the first host | Migrated | `packages/agent/README.md` "Wire format"; PB: `docs/agent-protocol.md:36` |
| **Pairing and unlocking** | | | | |
| Mac: Unlock reads the pairing code itself (#376 #381 #385) | Code reader app reads Apple's window, opt-in, Accessibility | Companion app: Touch ID, then it reads the code off Apple's window | Migrated | `docs/companion.md`; PB: `native/code-reader/main.swift`, `src/background.js:1839`. Differs: fork needs Touch ID, PB needs only the switch |
| Windows: pairing code entered by itself | `read-pair-code.ps1` (#275) | `autoReadPin` via UI Automation | Migrated | `src/background/personal-settings.ts:21`, `packages/agent/src/read-pair-code.ts`; PB: `native/windows/read-pair-code.ps1` |
| Say why auto-pair failed (rate limit, no prompt, no access, reader missing) | #381 | Failure is silent, code box stays | Missing | PB: `_locales/en/messages.json` `autoPair*`; fork: `entrypoints/background.ts:1011-1015` (`.catch(() => {})`) |
| Type the code, get a new code, wrong-code message | Popup | Popup and setup page | Migrated | `entrypoints/popup/main.ts`, `src/ui/code-input.ts` |
| Lock, and auto-lock | Lock button | Lock, idle timer, lock with screen | Migrated (fork extra) | `entrypoints/popup/main.ts:1518,1651` |
| **Updates** | | | | |
| On/off switch for update checks, Check now | `canCheckForUpdates`, every 30 min | Check every 6 h, no switch, no button | Partial | PB: `src/background.js:426`, `src/ui/options-screen.jsx:533`; fork: `src/background/personal-update.ts:9` |
| Update now, view release, dismiss | Popup | Update button only | Partial | PB: `src/ui/popup-screen.jsx:339-344`; fork: `entrypoints/popup/main.ts:882` |
| Helper installs the update by itself | `autoInstallUpdates` | `bp-agent` stages it, swapped at a restart that loses nothing | Migrated | `packages/agent/src/ops.ts`, `src/updates.ts`; PB: `src/update/install.js`, `native/passbridge-updater.py` |
| Signed releases (`.sig`, pinned Ed25519 key) | Refuses unsigned | GitHub SHA-256 digest only | Partial | PB: `src/update/verify.js:35`; fork: `packages/agent/src/ops.ts:128-135`, `src/background/personal-update.ts:5-6` |
| Roll back to the previous version | "Restore previous version", interrupted-update recovery | `.old` folder kept for a hand swap | Partial | PB: `src/ui/update-screen.jsx:208`, `src/update/files.js:130`; fork: `packages/agent/src/ops.ts:84` |
| Update with no helper (folder picker) | Update page | None. Needs `bp-agent` | Not needed | `docs/personal.md` "Updates"; PB: `src/ui/update-screen.jsx` |
| Other profiles on the same folder reload after an update (#279) | `reloadIfStale` | Worker restarts itself when nothing is lost | Not needed | `docs/architecture.md:109`; PB: `src/update/stale.js` |
| Managed installs hide the Updates tab | `managed.json` | Not applicable | Not needed | PB: `src/managed.js`, `managed.json` |
| **Platform and install** | | | | |
| macOS | Python helper, `native/install.sh`, signed code reader | Native Apple helper, setup script, companion app, `bp-agent` | Migrated | `scripts/personal/install-mac.sh`, `scripts/setup-mac.sh`; PB: `native/install.sh` |
| Windows (iCloud for Windows) | Python, `install.cmd` / `install.ps1` (#211) | `install-windows.ps1`, `bp-agent.exe`, no Python | Migrated (better) | `scripts/personal/install-windows.ps1`, `scripts/setup-windows.ps1`; PB: `native/windows/install.ps1` |
| Uninstall | `uninstall.sh`, `uninstall.cmd` | `bp-agent uninstall` | Migrated | `packages/agent/src/main.ts:26`; PB: `native/uninstall.sh`, `native/windows/uninstall.ps1` |
| Browsers | Chrome family (Chrome, Brave, Edge, Arc, Vivaldi, Chromium) | Chromium family list plus Firefox (store version) | Migrated (better) | `scripts/setup-mac.sh:48-52`, `docs/personal.md`; PB: `native/passbridge-policy.py:12-24` |
| Same extension id as Apple's | Manifest key | Same id as the store build | Migrated | `docs/personal.md` |
| Windows: helper state rechecked from the page | Options page | Popup and setup page | Migrated | `entrypoints/setup/main.ts`, `src/setup/screens.ts` |
| **Settings, look, language** | | | | |
| Settings page with tabs (Autofill, Appearance, Browser, Agents, Updates) | One Options page | Popup settings, setup page, Agents page | Partial | PB: `src/ui/options-screen.jsx:266,319,431,486,533`; fork: `entrypoints/popup/main.ts:1457`, `entrypoints/agents/` |
| Settings follow the browser profile | `storage.sync` | `storage.sync` mirror | Migrated | `src/settings-sync.ts`; PB: `src/settings.js:49` |
| Theme (System, Light, Dark) | `theme` | Follows page and system, no switch | Partial | `src/autofill/page-scheme.ts:48`; PB: `src/settings.js:30` |
| UI language override | `uiLanguage` picker | Follows the browser | Partial | `src/i18n.ts:39`; PB: `src/i18n/runtime.js`, `src/ui/options-screen.jsx:333` |
| Locales | en, es, tr, zh_CN, zh_TW | en, ar, de, es, fr, it, ja, ko, nl, pl, pt_BR, zh_CN. No tr, no zh_TW | Partial | `public/_locales/`; PB: `_locales/` |
| Popup lookup by site and username | Yes (#204) | Search by site and username | Migrated | `src/popup/search.ts:1-25`; PB: `src/ui/username-filter.js` |
| Open the Passwords app, per entry | "Open in Passwords app" | "Open Passwords app" row, no per-entry link | Partial | `entrypoints/popup/main.ts:1105`; PB: `src/ui/popup-screen.jsx:620` |
| **Diagnostics and recovery** | | | | |
| Report this page with scrubbed page HTML | Saved file plus GitHub issue | Pre-filled issue or email, versions only | Partial | `src/ui/report.ts:36`; PB: `src/report-scrub.js`, `src/ui/report.jsx` |
| Reload recovery (re-inject, old copy steps aside) | `reload-recovery.js` | Re-injects, old copy steps aside | Migrated | `entrypoints/background.ts:321-331`, `docs/architecture.md:109`; PB: `src/reload-recovery.js:75` |
| Settings move from local to sync | `migrateSettingsToSync` | Profile wins, empty profile takes local | Migrated | `docs/everyday.md`; PB: `src/settings.js:49` |
| Test harness, CI, repo health files | Playwright, Scorecard | Own tests and CI | Not needed | `docs/testing.md`; PB: `test-harness/`, `.github/workflows` |
| Fork features PassBridge lacks | None | Bitwarden, Strongbox, payment cards, Hide My Email, bank connections, companion app | Migrated (fork extra) | `docs/bitwarden.md`, `docs/strongbox.md`, `docs/bank-connections.md`, `docs/companion.md` |

## Count

92 rows: Migrated 48 (39 same, 5 better, 1 stricter, 3 fork extras), Partial 19, Missing 20, Not needed 5.

## Gaps, ranked

How often a user would notice (daily, sometimes, rare), size (S under a day, M a few days, L a week or more), and who it fits. "Upstream" means a candidate for `fanckush/better-passwords-extension` (MIT). Code of PassBridge (GPL-3.0) can't be copied into an MIT repo by a third party; the repo owner wrote it and could relicense his own code, which is flagged here, not decided.

| # | Gap | Noticed | Size | Where |
|---|---|---|---|---|
| 1 | Autofill on page load | daily | M | Upstream candidate (own implementation, no PassBridge code needed) |
| 2 | Add a verification code from a QR, setup key or `otpauth://` link: page bar, popup, image right-click | sometimes | L | Upstream candidate. Needs a QR decoder library (MIT) and Apple's QR command; PassBridge's `qr-page.js`, `offscreen.js`, `otpauth.js` would need owner relicensing if copied |
| 3 | Auto-fill Apple verification codes on own sign-ins and by agent (code reader) | sometimes | L | Personal only: presses Apple's Allow button, needs Accessibility (Mac) or UI Automation (Windows). Fork has `read_pin` for Windows pairing already |
| 4 | Apple passkeys: save, sign in, import, Sync all | sometimes on Windows, rare on Mac | L | Personal first. Upstream `docs/passkeys.md` rule 1 keeps Apple's to the browser. PassBridge `src/passkeys/` is the source if relicensed |
| 5 | Login order by most recent use, kept across restarts | daily | M | Upstream candidate (hash per site, own code) |
| 6 | Add a login from the popup | sometimes | M | Upstream candidate for Apple; Bitwarden has its own path |
| 7 | Agent pairs a locked store (`pair_start`, `pair_pin`, `unlock`) and says why auto-pair failed | rare | M | Personal only (needs the code reader, gap 3) |
| 8 | Hide the browser's password manager by policy (profile on macOS, registry on Windows), including its own filling | sometimes | M | Personal only: needs an installed profile and a one-time approval. Fork's `chrome.privacy` covers the save bubble |
| 9 | Toolbar badge login count | daily | S | Upstream candidate |
| 10 | Switches for the save and update bars (`askToSave`, `askToUpdate`) | sometimes | S | Upstream candidate |
| 11 | Clipboard clear time setting (fixed 90 s) | rare | S | Upstream candidate |
| 12 | "Allow agents to sign in on this site" tick on the save card | sometimes | S | Personal only (agent sign-in is personal) |
| 13 | Right-click: generate and fill, copy generated, scan image, Unlock, Report | rare | S | Upstream candidate for generate and Unlock |
| 14 | Update controls: on/off switch, Check now, release link, dismiss, NEW badge; signed releases; roll back | rare | M | Personal only. Signing matters only if the build is ever shared |
| 15 | Theme switch and interface language picker; `tr` and `zh_TW` locales | rare | S | Upstream candidate (translation files are data, no code copied) |
| 16 | Fill on plain-http: allow a public site | rare | S | Upstream decision: refused on purpose (`docs/local-http.md`) |
| 17 | Website icons, fill animation switches | rare | S | Upstream candidate |
| 18 | Lock shortcut (`lock-vault`) and a key to open the menu | rare | S | Upstream candidate |
| 19 | Save card: website field, drag to move | rare | S | Upstream candidate |
| 20 | Per-entry "Open in Passwords" link | rare | S | Upstream candidate |
| 21 | Report this page with scrubbed page HTML | rare | M | Upstream candidate. `report-scrub.js` is GPL; owner relicensing needed if copied |
| 22 | Agent misses explained, `--wait`, `--site`; CLI from WSL | rare | S | Personal only |

## Rows of the earlier file that were wrong

1. "Passkeys: left to the browser. Not a passkey store" (PassBridge column). PassBridge has had its own Apple passkey store since #197 (1.4.24): `PB: src/passkeys/`, `manifest.json:91`.
2. "Windows: pairing code entered by itself: Not present" in PassBridge. PassBridge does it on Windows (#275) and, since #385, on macOS too, and has `unlock`, `pair_start` and `pair_pin` for agents.
3. "SMS codes row: Missing". The fork lists and fills Messages and Mail codes as the helper reports them (`packages/protocol/src/client.ts:377`); only the separate label is absent.
4. "Reload recovery: old-copy clean-up not found". `docs/architecture.md:109` says the old copy notices the new one and steps aside.
5. Locales: PassBridge now also has `es` and `tr` (`PB: _locales/`).
6. "Fill animation": the earlier row cited a popup fade as the equivalent; there is no fill highlight, so it is Missing, not Partial.
7. Header named PassBridge 1.4.23; the rows after #212 (code reader, auto-pair, agent unlock, passkey store, `save` by url, WSL, Turkish and Spanish, Lucide popup, hide password manager filling) were never checked.
8. "Second shortcut `fill-login` (Ctrl+Shift+.): Not needed" is now Partial: it opens the menu on demand, which the fork has no key for.
