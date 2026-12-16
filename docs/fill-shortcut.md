# Fill shortcut

A keyboard shortcut (`fill-login` in the manifest's `commands`) fills the active tab's saved logins one after the other. The suggested keys are Ctrl+Shift+L (Command+Shift+L on a Mac). They are only a suggestion: if another extension (Bitwarden, for one) already uses them, the browser leaves this shortcut unassigned until the user picks keys on the browser's own shortcuts page (which also changes them any time). The popup's settings show the keys in use.

- It fills the next saved login of the tab's own site (not those saved for a sibling site), one more on each press, and starts again on another host or after the tab navigates. Where the last press stopped is kept per tab in `storage.session`, so the cycle carries on after the service worker sleeps and wakes.
- It picks the login and nothing else: the fill is the popup's (`fillFromPopup`), so Touch ID, origin checks and frame rules are the same.
- The logins are stepped through in a fixed order (by reference), because filling the first one moves it to the top of the popup's list.
- While every account is locked it opens the popup if the browser can (`action.openPopup`), else does nothing.
- Pages we don't fill (browser pages, plain http that wasn't allowed) are left alone.

The code is `src/background/fill-shortcut.ts`; `fill-shortcut.test.ts` covers cycling, the reorder case and the locked case.
