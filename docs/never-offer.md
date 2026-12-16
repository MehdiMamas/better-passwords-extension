# Sites where nothing is offered

The setting `neverOfferOn` is a list of host names, each covering its subdomains. On such a site there is no inline menu, field icon or save card: the background ignores the page's sent logins and cards. The popup still lists the logins, says suggestions are off, and offers "Offer suggestions on this site again". The popup's settings have "Don't offer on <host>" and the list to remove entries from. Passkey requests are not covered: the page itself asks for those.

The one place fields ask whether to offer is `MenuOffers.#neverHere`, which refuses when the page, or the tab's own address (`tab.url`, not a sign-in frame's) when the field is in a frame, is on the list. The save path judges the same way (`neverHere` in `entrypoints/background.ts`).

Entries and hosts are compared in lower case without a trailing dot (`src/never-offer.ts`). The list is capped at 200 entries. Anything in the stored list that isn't a string is dropped when settings are read, so a damaged value can't break the check; an empty list is answered before the tab is looked up.

## How this differs from the per-site "Never" lists

The save card's "Never for This Site" lists (`neverSaveSites`, `neverSaveCardSites`) stop only the offer to save, and match the exact host. This list stops everything: the inline menu, field icons, filling (including the keyboard shortcut and the right-click menu, where those exist) and the save card, and an entry covers its subdomains too. Use the per-site lists for "never ask to save here"; use this one for "leave this site alone".

Tested by `never-offer.test.ts` and the end-to-end `never-offer.spec.ts`.
