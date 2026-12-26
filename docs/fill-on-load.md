# Fill on page load

A setting, off by default (Settings, What to suggest, "Fill on page load"; `fillOnLoad`): when a page loads with a sign-in form and exactly one login is saved for it, the form is filled without a click. Nothing is ever sent for the user.

Every other fill has a person who looks at the page and chooses. This one has nobody, so it fills only where nothing is in doubt, and otherwise does nothing and says nothing: the menu is still there.

## When it fills

All of these, or nothing is filled:

| What | Why |
|---|---|
| The setting is on, and an account is unlocked | A page load never asks to unlock |
| The page is the tab itself, never a frame, whatever its origin | A frame can be hidden or covered by the page around it, which it can't see |
| `https:`, or this computer (`localhost`). Not a local http host the user allowed ([local-http.md](local-http.md)) | On plain http, anyone on the network can put a form in the page |
| The page isn't served sandboxed (a CSP `sandbox`) | It has its host's address but isn't its host's: often a file someone uploaded |
| Exactly one login is saved for this very origin | See below |
| Exactly one password field, with the account's field before it | Not a sign-up, a change of password, or a password asked for on its own, which may confirm a payment or a deletion |
| It says itself that it signs in (`saysItIsSignIn`): by its form's name or buttons, or outside any form by the first button after the password; or the page's address does (`/login`, `/sign_in`). Nothing else on the page counts | Other forms take a name and a password too: a user to add, a mail server's settings. Filled, the user's own password would become someone else's or go to another service, and all they'd see is dots |
| Every form it would fill can only be sent to the page's own site, over https: by itself, and by any of its buttons, wherever on the page (`form="…"`). What counts is the address the browser makes of it, with the page's `<base>`, not how it's written. A field in a component that names a form isn't filled: it may be sent with that one | HTML put into a page could send the form elsewhere without running any script |
| Nothing would put the password in an address: neither the form nor any of its buttons uses GET, which is also what no method means. Only for a password field with a name, or in a component: the browser sends no other | An address stays in the browser's history and the site's logs, and other sites can get it from the page (`Referer`) |
| Every field of the form is empty, and the browser hasn't filled it | What's there is the user's |
| The password field, and every field before it that could take the username, is plainly visible (`isPlainlyVisible`): in view, not transparent, clipped, masked or too small to type in, with nothing but its own label over its middle or where its text goes (its first letter, halfway and two thirds along). A page can still cover it with something that lets clicks through, or that belongs to that label ([below](#what-it-cant-prevent)), but a filled field nobody sees sends nothing by itself | Hidden fields collect what nobody sees filled |
| None of those fields has a `pattern` | It would tell the page's styles, with no script, whether what's filled matches (`:valid`) |
| The user hasn't typed or pasted on the page, pressed a key, or pressed on a field | They're signing in themselves |

**One login, this origin.** Only logins saved for this very host count: none of a parent, a subdomain or a related domain, though the menu lists those. A login that doesn't say its site doesn't count either (a Bitwarden regular expression, a Strongbox entry without a URL). A saved port has to be the page's. Without one, the site is on the usual port, except on this computer, where accounts keep only `localhost`. A login in an account that's locked isn't known, so it can't count as a second one.

## When it looks

From when the page is first shown (a tab opened behind another waits), four times a second for 5 seconds (`LoadFill` in `src/autofill/fill-on-load.ts`). A form has to be the same twice in a row: one drawn piece by piece may turn out to be a sign-up.

It asks once per page load, whatever comes of it. So a form a script draws just after the load is filled, but a sign-in the user goes to later in a single-page app isn't, nor is the one shown after signing out there.

In one tab, a password is read for an origin at most once in five minutes, however often a page of it loads and even if Touch ID was declined (`LoadReads` in `src/background/fill-on-load.ts`). A page can load again and again by itself: each time could ask for Touch ID, and give whatever was put into the page another try at the password. So within that time a page loaded again isn't filled, also after a wrong password or signing out. The site opened in a new tab is.

## How it fills

1. The content script finds the form and asks the background (`fill-on-load`), with every origin the form may be sent to.
2. The background checks the page from what the browser says about it, not the content script, and looks for the one login (`src/background/fill-on-load.ts`).
3. It fills through `fillLogin`, like the menu. The password is read only once the content script has said again that the form wants it. It's sent to the very page that asked (`documentId`), so to none if the tab has moved on meanwhile. Firefox before 153 and Safari before 18.4 don't tell a tab's pages apart: there it's sent if the tab is still on that origin.
4. The content script fills only a form it asked about itself, and only if everything above still holds and the form hasn't changed. That check and the fill are one step, so no key press comes between them.

A page load isn't the user choosing a login, so it doesn't count as the last used one ([last-used.md](last-used.md)).

## Cases

| Situation | What happens |
|---|---|
| macOS asks for Touch ID before Apple Passwords gives a password | It asks as the page loads. Declined, nothing is filled, and it doesn't ask again for that site in that tab for five minutes. Typing meanwhile stops the fill. |
| A Bitwarden login that asks for the master password again | Not filled |
| The page focused its field, so our menu is open | Filled, and the menu closes |
| A cookie banner over the form | Not filled while it covers more of a field than its end; filled if it goes within the 5 seconds |
| The site's own button or icon is over an end of a field ("Show password", a key) | Filled, if it covers no more than the field's padding or indent and the last third of its room for text. Not filled if it's over where the text starts, or reaches further in |
| A sign-in in two steps | Neither step is filled: the first has no password, and the second may be for an account other than the one saved |
| The form is sent to a sign-in service on another domain | Not filled |
| The button only says "Continue", or has no words | Filled if the form's name or the page's address says it signs in. All 39 of the public sign-ins below that are filled do say it: 35 by their form, 4 only by their address |
| A private window | As in any other, if the user lets the extension run there, which browsers don't by default: the same setting, and the same unlocked accounts. Filling on load keeps nothing on disk. The tab and origin of the last read (above) are in memory, until the tab closes |
| A script sends the form, so it says no method | Filled if the password field has no name. With one, not filled: sent before the script runs, or without it, the form would put the password in the address. Of 51 public sign-ins looked at, 17 said no method, and 10 of those had a name |

## What it can't prevent

**A script in the page's own origin** (a cross-site scripting hole, or a compromised script the site loads) can read whatever is filled there. With a menu, it gets the password when the user signs in. With this setting, it gets it when the page loads. That's true of every password manager that fills on load, and why the setting is off until the user turns it on.

**HTML and CSS put into the page, without any script,** can't send the form to another site, or read the password by a `pattern`, if they're there when it's filled. They can still:

- send the form to another site if the page adds them later (comments its script loads, say): all this is checked as the form is filled, not again when it's sent
- tell that a login was filled, how long its password is (a field that grows with its text, by `field-sizing`), whether its username is an email address and which characters it has (a font for each, by `unicode-range`), and whether the username or the password starts with right-to-left text (`dir="auto"`)
- read the password itself where the page's own script copies what's in the field to its `value` attribute, as React does with its controlled fields: a selector like `[value^="a"]` matches it there. That's as true of a password the user types
- hide that a field is filled: cover it with something that lets clicks through (`pointer-events: none`), that belongs to the field's own label (a floating label is over its field too), or that has holes just where we look; draw it through a closed shadow root, which we can't look into; make its letters transparent or tiny; or hide it once it's filled. The check catches a field that's plainly hidden, not one a page is set on hiding. A filled field nobody sees sends nothing by itself, though: the user still has to send the form, or the page to give it away as above
- write a whole sign-in form that's sent to the page's own site, as it should be, but to an address there that publishes what it gets (a comment form, say) or passes it on (a redirect that repeats the POST). No check of where a form goes can stop that. The user still has to send it: a fill never does
