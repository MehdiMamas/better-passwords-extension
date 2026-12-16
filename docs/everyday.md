# Everyday settings

Settings and shortcuts for filling without opening the popup. Each is a switch or list in the popup's settings.

## Keyboard shortcut (`fill-login`)

Suggested keys Ctrl+Shift+L (Command+Shift+L on a Mac); the browser's own shortcuts page changes them, and the popup shows the keys in use. The shortcut fills the active tab's next saved login of its own site (not those saved for a sibling site), one more each press, starting again on another host or after the tab navigates. It picks the login and nothing else: the fill is the popup's (`fillFromPopup`), so Touch ID, origin checks and frame rules are the same. While every account is locked it opens the popup if the browser can (`action.openPopup`), else does nothing. Pages we don't fill, and sites in the list below, are left alone (`src/background/fill-shortcut.ts`).

## Right-click menu (`contextMenu`, on by default)

On editable fields: Fill login (the shortcut), Copy username, Copy password, and Copy verification code, which shows only while the page's login has a code. Needs the `contextMenus` permission (no install warning). A copy goes through the clipboard helper the popup uses (`src/clipboard.ts`): the background writes it (an offscreen document on Chromium, the background page on Firefox, which asks for `clipboardWrite` once) and the clipboard is cleared after the usual 90 seconds. Nothing is copied where it can't be cleared (`src/background/context-menu.ts`).

## Sites where nothing is offered (`neverOfferOn`)

Host names, each covering its subdomains. On such a site there is no inline menu, field icon or save card (the background ignores the page's sent logins and cards), and the shortcut and right-click menu do nothing. The one place fields ask whether to offer is `MenuOffers.#menuToShow`, which refuses there for the page and for the tab's real top address (`tab.url`) when the field is in a frame; the save path, shortcut and right-click menu do the same. Entries and hosts are compared in lower case without a trailing dot. The popup still lists the logins, says suggestions are off, and offers "Offer suggestions on this site again"; the settings have "Don't offer on <host>" and the list to remove entries from. Passkey requests are not covered: the page itself asks for those.

## Settings that follow the browser profile

`src/settings-sync.ts`. The switches above, the suggestion switches, minimal mode and the browser-list switches (`SYNCED`) are mirrored to `storage.sync`. Local storage stays the working copy the extension reads. At start the profile's values win over the computer's, except that an empty profile takes the computer's, so existing users lose nothing. A save sends the keys it changed, merged into what the profile holds; a change from another device is written to local. Two devices changing different settings don't undo each other; for the same setting the last save wins. Where sync is missing or over quota, settings stay local without a message. Pushes run one at a time; a key whose push failed stays dirty (kept in local storage), keeps its local value against pulls and other devices' changes, and is pushed again at the next start or save. The list is capped at 200 entries. Which account new items are saved to, the dismissed hints and Hide My Email (its consent is per computer) are never synced.

## Save new logins without asking (`saveWithoutAsking`, off)

See [saving.md](saving.md). Only when the user picked the account in "Save new logins to" (the default first account doesn't count), at most 3 a site an hour, and only for a new login with a username, to the account "Save new logins to" names, which the setting's label says.

## Copy the verification code after filling (`copyCodeAfterFill`, off)

After a login's password is filled (popup, menu, shortcut), the verification code saved for that same username (never another login's) goes to the clipboard and is cleared like any copy. On macOS, reading the code asks for Touch ID as everywhere. Turning it on in the popup asks Firefox for `clipboardWrite`. Filling a code on page load is deliberately not done.
