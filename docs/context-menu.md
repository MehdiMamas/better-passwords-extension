# Right-click menu

On editable fields the browser's right-click menu offers Fill login, Copy username, Copy password and Copy verification code. The last shows only while the page's login has a code, and only for the tab in front. The setting `contextMenu` is off by default (opt-in): the popup's settings turn the menu on; the manifest asks for the `contextMenus` permission, which has no install warning.

- **Fill login** fills the page's own first login (not one saved for a sibling site) through the popup's fill (`fillFromPopup`), so Touch ID, origin checks and frame rules are the same. While every account is locked it does nothing.
- **Copies** go through the clipboard helper the popup uses (`src/clipboard.ts`): the background writes the text (an offscreen document on Chromium, which only accepts the background's own messages; the background page on Firefox) and the clipboard is cleared after the usual 90 seconds. Nothing is copied where it can't be cleared: Firefox is asked for `clipboardWrite` only when a copy item is chosen, not for Fill login.
- A code is the one saved for the same username as the login, never another login's.
- The code item is worked out again for the tab in front each time the menu is made, which is on every start of the service worker, so it doesn't stay hidden after the worker wakes.
- Items are created one at a time; a duplicate id from a browser that kept an item is ignored, so the rest are still made.

The code is `src/background/context-menu.ts`; `context-menu.test.ts` covers when the menu is made, what each item copies, and the duplicate id.
