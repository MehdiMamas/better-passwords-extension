# Settings that follow the browser profile

`src/settings-sync.ts` mirrors the switches that are about how the extension behaves (`SYNCED`: the suggestion switches, minimal mode and the browser-list switches) to `storage.sync`, so they follow the user's browser profile to its other computers. Local storage stays the working copy the extension reads.

- **Opt-in.** Off by default (`syncSettings`, the "Sync these settings" switch in the popup, kept only on this computer). While it's off nothing reads or writes `storage.sync`. Turning it on does a pull at once.
- **At start** the profile's values win over the computer's, except that an empty profile takes the computer's choices (only what differs from the defaults, so a computer that never changed anything can't override another's choice). The background reads no setting before this has run (`settingsReady`).
- **A save** sends the keys it changed, merged into what the profile holds, so two devices changing different settings don't undo each other. For the same setting the last save wins. A change from another device is written to local.
- **Pushes run one at a time.** A key whose push failed (offline, over quota) stays dirty, kept in local storage: it keeps its local value against pulls and other devices' changes, and is pushed again at the next start or save.
- **A sync that hangs** is given up on after 3 s: the background carries on with the local settings.
- **Where sync is missing** (a browser without an account, over quota) settings stay local without a message.
- **Never synced:** which account new items are saved to (it names this browser's accounts), the dismissed hints, and Hide My Email (its consent is asked per computer).
- A value of the wrong type found in the profile is dropped.

`settings-sync.test.ts` covers merging, the empty profile and defaults, the switch being off, a hanging sync, wrong types, missing sync, failed pushes and ordering.
