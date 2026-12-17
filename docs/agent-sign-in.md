# Agent sign-in (RFC, proof of concept)

Status: **proposal** for [#70](https://github.com/fanckush/better-passwords-extension/issues/70). The branch offered upstream (`agent-signin-rfc`) has only the pure decision module and its tests. This fork's personal build (docs/personal.md) also wires it up: the settings page `agents.html` (from the popup's "Agents…"), the native-host link `src/background/agent-bridge.ts`, and the local program `packages/agent` (`bp-agent`: relay, CLI, MCP server). Beyond the RFC, the personal build adds a per-client **Any site** switch (off by default: the origin list is ignored, so the guarantee in section 2 widens to every login the extension would fill for a person; `fillableUrl`, tab binding, single-use choices, the recheck before the fill, the rate limit and the locked-vault and Touch ID rules all still apply, and related-domain logins are still never listed), a system notification for every successful `sign_in`, `save`, `code` and `passkey` (client name and site only; Chromium, `notifications` permission), a per-client **Passkeys** switch (off by default; see the next paragraph), and `tabs`, add-only `save` and `code` (each off per client until the user turns it on) and the fixed-account check.

**Passkeys (personal build only).** For a client with the Passkeys switch on, the op `passkey` arms one tab and origin (the origin must be allowed for the client, as for `sign_in`; the tab must be on it) for 2 minutes and a single use; it needs an unlocked vault and a Bitwarden passkey for the site. The agent then clicks the site's own passkey button. When the page's `navigator.credentials.get` reaches the background on that tab and origin and exactly one Bitwarden passkey fits, it is answered with no prompt and no user gesture, the arm is used up, and a notification "Agent used a passkey" (client name and site, no username or credential) shows. Several passkeys, a site asking for a verified user, a conditional (autofill-list) request, an expired or used arm, another tab or a changed origin all leave the normal prompt as it was. Uses count in the sign-in allowance. The owner of this build chose to accept that no user is present for these clients. Honest limits: the notification comes after the fact, and an agent that can script the page can trigger the same request. Apple passkeys are not covered (macOS needs Touch ID). The reply only says ok or an error code.

The goal: a program the user runs on their own computer (Claude Code, Codex) can ask Better Passwords to sign in on a tab, **without the program ever receiving the password**, and only where the user said it may.

## 1. Can't agents already use extensions?

Partly, yes, and that should be said plainly.

**Where ordinary browser automation is enough.** An agent that drives the user's real browser with screenshots and real mouse clicks (computer use, or a browser extension like Claude in Chrome) can focus a login field, see our inline menu, and click a login, like a person. The menu's protections still hold: the click must be on a genuinely visible menu, the fill goes only to the page's origin, and a locked vault needs the user. For one person occasionally letting an agent finish a sign-in, that may be all that's needed, and costs nothing to build.

**Where it falls short.**

| Need | Plain automation | A dedicated local interface |
|---|---|---|
| Knowing the state (locked, no login saved, which logins exist) | Reads it off screenshots | A structured answer: `locked`, `no_login`, a list of choices. Usernames reach the model either way: here as text, for the allowed origin only |
| Choosing among several accounts | Visual, error-prone | The client names the choice it was given for that tab |
| Scope of consent | Whatever a human could do: any site, any login, popup search included | Only clients the user authorized, only on origins the user listed for each |
| Binding to the right tab and origin | Implicit: whatever is on screen when the click lands | The request names the tab and exact origin; both are checked when listing and again right before the fill |
| The toolbar popup, unlock | Often unreachable to automation tools (it's browser UI), which is correct for unlock | Unchanged: unlock stays with the user |
| Agents that start their own browser (Playwright MCP and similar) | No extension, no session: nothing to use | Still nothing; out of scope (see Limits) |
| Recovering from an interruption | Re-screenshot and guess | Structured errors (`stale_choice`, `tab_changed`) say what to do next |
| An audit of what the agent did | None | A redacted activity list per client |

So the real value is not "agents can't sign in without this". It is **narrower consent, deterministic state, and an audit trail**, for users who want an agent to sign in routinely. If that isn't worth the maintenance, the honest alternative is to document the plain-automation path and stop there.

## 2. How do we support agents without exposing passwords to LLMs?

### What hiding secrets from replies does and doesn't do

No reply to an agent contains a password, a verification code, a vault key or a token: replies are built from a closed set of fields (`AgentReply`), so a new provider field can't leak into one. **Usernames are returned** (so the client can choose among accounts), and so reach the model; only for logins of an origin the client is allowed on. The activity list keeps no usernames. This keeps passwords out of model context, transcripts, logs and provider servers in the normal case. That matters, and it is not the whole story.

**Filling a password into a page puts it where the page, and anything that can script the page, can read it.** An agent that can run JavaScript in the tab (most browser-automation tools can) or read the DOM can read the field's value after we fill it, rewrite the form's `action` before the fill, or add a listener that copies keystrokes. Our content script fills exactly as it does for a human; it can't stop the page's own world from reading the field. No design that fills into a page prevents a malicious agent with script access from taking the password of the site it was allowed to sign in to.

### The trust boundary we can enforce

What is enforceable, and what this proposal enforces:

1. **Off by default.** With it off, no host is started and nothing listens.
2. **Explicit, revocable client authorization.** The user authorizes each client in our own settings page (never in a page, never by the agent). It gets a token shown once; we keep only its SHA-256. Revoking takes effect on the next check, including for a sign-in already waiting on Touch ID (see 4); the wiring also calls `forget()` to drop pending choices.
3. **Per-client origin allowlist, exact origins only.** `https://github.com` doesn't allow `https://evil.github.com` or `https://github.com.evil.io`. Logins offered from related domains (`elsewhere` in `Accounts.logins`) are never listed to an agent.
4. **Bound to tab and origin.** Every request names the tab id and origin. The origin is checked against the client's list first (so a client can't probe which origin another tab is on), then the tab's current URL must be on exactly that origin and pass `fillableUrl`, the same rule human fills use. **Right before the fill**, after the password was read (which can wait on Touch ID), all of it is checked again: the switch is still on, the client still authorized, the origin still on its list, the tab still there. The request also names a browser profile; that only stops a request routed to the wrong profile, it isn't a defence against an attacker.
5. **Choices, not refs.** `logins` returns opaque, single-use choices bound to client, tab and origin, valid for two minutes. `sign_in` accepts only such a choice: no raw item ids, no search, no other site.
6. **The provider's own protections stay.** Locked means `locked`; the agent can't unlock (pairing code, master password, Touch ID stay with the user). If macOS asks for Touch ID before releasing a password, it still asks, and a refusal is `declined`.
7. **Rate limit** of 10 sign-ins per client per 10 minutes, and **a redacted activity list**: client, op, origin, outcome, time. Never a username, password, code or token.
8. **Fail closed.** Unknown op, malformed request, wrong profile, changed tab, locked vault, a deleted login, a failed fill, or anything unexpected throwing: an error, never a partial fill. Callers without a valid token can't write their own text into the activity list.

The resulting guarantee, stated honestly: **a compromised or prompt-injected agent can at most obtain, one fill at a time, rate-limited and logged, the passwords of the logins on origins the user explicitly allowed for that client, and only while the vault is unlocked (and, where the provider asks, only with the user's Touch ID).** It can never list or read other sites' logins, and never get a secret through the protocol itself.

That guarantee is the protocol's, not the computer's. Hiding secrets from the replies does not stop exfiltration by an agent that can do more than call these tools. An agent that runs code as the same user can read other programs' token files, change the extension's files in the folder Chrome loads, or run script in a page after the fill and read the password field. Agent sign-in helps only when the agent is limited to these tools, by its own sandbox or permissions.

### The fill itself

`AgentDeps.fill` is an interface only; the wiring PR implements it with the popup's own fill path, which already fills from the background without a click in the page: `pageFrames(tabId)` (the top frame and its own-origin frames) and `fillCredentials(expectedOrigin, username, password)` injected into each, which refuses unless the frame's own `location.origin` still equals the expected origin and writes only visible fields. It does **not** use `sameSiteFrames` or the "Fill anyway" path (`deliberate`, other sites' frames, added in 2.10.1): those rest on the user picking a login for that page, which an agent request isn't. On Firefox, where the user now chooses which sites the extension can access (2.10.0), a site without access is refused before anything else, the same way the extension already can't fill it. Until the wiring lands, the guarantee above is the module's, not the extension's.

### Risks that remain

- Script-capable agents can read a filled password on an allowed origin (above). Users should allow only sites they'd trust the agent to know the password of.
- Any program running as the same OS user can already reach Apple's helper as we do (see the threat model). The local token raises the bar for drive-by local clients; it doesn't defend against malware with the user's privileges, which could read the token's file.
- Strongbox's local API already answers any program of the user (threat model); this adds nothing there.

### Not proposed

No credential export, no raw-secret API, no remote or network listener, no unattended unlock, no OTP filling, no account creation, no bypass of Touch ID. Each could be discussed separately later; none is needed for the first step.

## 3. Transport (to decide together)

The decision module is transport-agnostic. Options, cheapest first:

- **A small native host, registered only when the user opts in** (as PassBridge does): the extension connects to it only while agent sign-in is on; it listens on a Unix socket (mode 0600, in a 0700 folder) on macOS, and on a named pipe on Windows. The pipe's name comes from a random per-user relay key (`relay-key` in `%APPDATA%\Better Passwords`, which other Windows users can't read), so another user can't guess the name to create the pipe first and catch tokens (pipe names can be listed, but only once the host has made it). The pipe still has Windows' default security, not an ACL of its own, which Node can't set. A second browser's host joins the first as a peer only if it presents the same relay key; a client that just claims to be a peer is dropped. `nativeMessaging` is already in the manifest, so no new permission. Firefox native messaging works the same.
- **The companion app**, which already has signed XPC and caller checks: Mac only, so no Windows.
- **A CLI or local MCP server** on top of either, so Claude Code or Codex call it as a tool. Both support local stdio MCP servers when signed in with the user's existing plan, so no extra API key is needed. Interactive use is clearly covered by those plans; scripted or unattended use is less clearly documented by the providers, so the client should not promise it.

## 4. Proposed steps

1. This RFC and the decision module (this PR). Agree on the boundary.
2. Settings page section (off by default): authorize, list and revoke clients, per-client origins, activity list. Wire `AgentSignIn` into the background with the popup's fill path (see "The fill itself"). When the page shows a fixed account (a read-only username, an account chip), a choice for a different username is refused and nothing is filled; PassBridge learned this from a real password-only step that rejected the wrong login. Update docs/threat-model.md with the new trust boundary. E2E tests with the fake helper.
3. The native host and a reference CLI/MCP adapter, in its own package, not bundled into the store builds' required parts. PassBridge's `passbridge-signin` Claude Code plugin (status, logins, sign-in tools; one author, who can offer it under MIT) is a candidate starting point, adapted to this protocol.
4. Later, separately, only if agreed: session recovery, verification codes (only a code that names the tab's site, as PassBridge now requires), add-only account creation.

## 5. Provenance

All code in this PR was written for Better Passwords, against its own `Accounts`, `fillableUrl` and test support, under its MIT license. No code was copied from PassBridge (GPL-3.0) or from Bitwarden. The ideas it shares with PassBridge's agent protocol (an off-by-default switch, a site allowlist, a rate limit, no secrets in replies) are design ideas; their expression here is new, and stricter (per-client tokens, exact origins, profile and tab binding, single-use choices, the check before filling).

## 6. Tests

`apps/extension/test/unit/agent-sign-in.test.ts` runs against the real `Accounts` registry with `MemoryAccount` and made-up credentials. It covers: off by default; an authorized sign-in filling the chosen login; several logins listed, related sites' excluded; no password or token in any reply or event, and no username in events, including when asked for secrets outright; unknown clients and wrong tokens; revocation with a pending choice, and revoking, turning off or removing the origin while Touch ID is up; wrong profile; disallowed origins and subdomains (as a page's injected instructions might ask), and no probing of other tabs' origins; a tab on another origin, or on an allowed origin the extension wouldn't fill for a person (public http); a tab that navigates while Touch ID is up; choices of another client, another tab, another origin, expired, reused, forgotten, and lost to a worker restart; locked vault, locking between steps, a refused Touch ID, a deleted login; a fill that fails or throws; anything unexpected failing; the rate limit per client and its window; the activity list, and unauthenticated callers kept out of it. Each of these checks was removed in turn to confirm a test fails without it.
