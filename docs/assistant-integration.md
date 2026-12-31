# Using bp-agent from a personal assistant

This guide is for a personal assistant that drives a real browser to do errands on sites that need a sign-in, for example downloading insurance EOB documents. bp-agent lets it sign in without ever holding the password, and with no extra AI API cost: it runs on Claude Code or Codex under the user's existing subscription.

It covers this fork's own build only, which is loaded unpacked and never published to a store. The design and threat model are in [agent-sign-in.md](agent-sign-in.md).

## What the assistant gets

Five MCP tools from `bp-agent mcp`. The CLI (`bp-agent status | tabs | logins | sign-in | passkey`) does the same with the same JSON.

| Tool | Input | Success reply | What it does |
|---|---|---|---|
| `bp_status` | `profile?` | `{ok:true, op:"status", locked}` | Is the extension reachable, is the vault locked |
| `bp_tabs` | `profile?` | `{ok:true, op:"tabs", tabs:[{tabId, origin}]}` | Open tabs on sites this client may use |
| `bp_logins` | `origin`, `tabId?`, `profile?` | `{ok:true, op:"logins", origin, logins:[{username, choice}]}` | Usernames saved for that site; `choice` is valid for 2 minutes |
| `bp_sign_in` | `origin`, `username?`, `tabId?`, `profile?` | `{ok:true, op:"sign_in", origin, filled:true}` | The extension fills username and password into the page |
| `bp_passkey` | `origin`, `tabId?`, `profile?` | `{ok:true, op:"passkey", origin, armed:true}` | Arms that tab for one Bitwarden passkey sign-in (needs the client's **Passkeys** switch) |

No reply ever contains a password, a verification code, a vault key or a token. `bp_sign_in` fills the fields; it does not press the submit button. The browser worker does that.

## Install and permissions (once, by the user)

1. Build both parts with `bun run --filter @app/extension build:chrome` and `bun run --filter @app/agent build`. Load `apps/extension/.output/chrome-mv3` unpacked in Chrome, then run `bp-agent install`.
2. In the Better Passwords popup, open **Agents…**, turn agent sign-in on, add a client named for the assistant, and copy its token. The token is shown once.
3. Allow only the sites the assistant needs, as exact origins (for example `https://member.insurer.example`). Every other site is refused.
4. Store the token in its own file: `BP_AGENT_TOKEN_FILE=~/.bp-assistant-token bp-agent token set`, paste, then Ctrl-D (Ctrl-Z then Enter on Windows).
5. Register the MCP server with the same variable:
   - Claude Code: `claude mcp add better-passwords -e BP_AGENT_TOKEN_FILE="$HOME/.bp-assistant-token" -- "$HOME/Library/Application Support/Better Passwords/bin/bp-agent" mcp`
   - Codex (`~/.codex/config.toml`): `[mcp_servers.better-passwords]`, `command` = the bp-agent path, `args = ["mcp"]`, `env = { BP_AGENT_TOKEN_FILE = "<home>/.bp-assistant-token" }`.

Optional per client, off by default: **Any site** (the list is ignored; the assistant may use any login the extension would fill for a person, so it can take the password of any site it can script a page on). Every successful sign-in, save or code shows a system notification (needs the `notifications` permission) with the client's name and the site, never a username, password or code.

**Passkeys** (off by default, personal build): call `bp_passkey`, then click the site's own passkey button within 2 minutes. The extension answers that one sign-in with the site's Bitwarden passkey, with no prompt, and shows a notification "Agent used a passkey". It works once, on that tab and site. If the site has several passkeys (`choose_login` in the activity list) or asks for a verified user, the normal prompt shows instead. Errors: `no_login` (no Bitwarden passkey for the site), `locked`, `not_permitted` (switch off), `site_not_allowed`. Apple passkeys stay with the browser.

Save and verification codes are separate opt-ins per client and are off by default. They are not exposed as MCP tools.

## States the assistant must handle

| `error` | Meaning | What the assistant does |
|---|---|---|
| `not_running` | No browser with the extension is connected | Ask the user to open Chrome |
| `disabled` | Agent sign-in is off | Ask the user to turn it on |
| `unauthorized` | Token missing, wrong or revoked | Stop; ask the user for a new token |
| `locked` | The vault is locked (iCloud pairing code or Touch ID needed) | Ask the user to unlock; retry after |
| `site_not_allowed` | The origin is not on this client's list | Stop; ask the user to allow it. Never retry on another origin |
| `no_tab` / `choose_tab` | No tab, or several tabs, on that origin | Open the page first, or pass `tabId` |
| `tab_changed` | The tab left the origin during the request | Navigate back and retry once |
| `no_login` / `choose_login` | No saved login, or several | Pass `username` from the list, or ask the user |
| `stale_choice` | The 2-minute choice expired | Call `bp_logins` again |
| `declined` | The user or the provider refused (for example Touch ID cancelled) | Stop and tell the user |
| `rate_limited` | Over 10 sign-ins in 10 minutes for this client | Wait; don't loop |
| `fill_failed` | No fillable login form on the page | Check the page is the login form, then retry once |
| `username_mismatch` | The login's username changed between listing and sign-in | Call `bp_logins` again |
| `wrong_profile` | The request named a profile this browser isn't | Use a profile from `choose_profile` |
| `not_permitted` | This client isn't allowed that operation (save or codes are opt-in) | Stop; it needs the user's opt-in |
| `bad_request` / `failed` | Malformed request, or an unexpected error | Don't retry in a loop; report it |
| `choose_profile` | Several browser profiles are connected | Pass `profile` from the list |
| `timeout` | No answer in 90 s (often waiting for Touch ID) | Ask the user, then retry |

## How a browser worker uses it

The worker must drive the user's own Chrome profile, where Better Passwords is loaded and paired. A fresh automation profile has no extension and no vault.

For the EOB errand:

1. `bp_status`. If `locked`, ask the user to unlock and wait.
2. The worker opens the insurer's sign-in page in that profile.
3. `bp_tabs` to find the tab on the allowed origin, then `bp_sign_in` with that origin (and `username` if `choose_login` comes back).
4. The worker presses the site's sign-in button.
5. If the site asks for a verification code, the user enters it, or approves it on their phone. Required OS authorization and user presence (pairing, Touch ID, Windows Hello) are never bypassed.
6. The worker goes to claims or EOBs and downloads the PDFs into a folder the user chose.

The assistant never reads the password field, never runs script in the page to read it, and never stores cookies or tokens from the session.

## After updating bp-agent

Restart every browser that uses it. A browser still running the old host can't join the new one (the new host asks for the relay key, and on Windows the pipe's name changed), so its profile won't show to agents until it restarts.

## Limits

- The guarantee covers what flows through the protocol. An assistant that can run arbitrary code as the user, or script the page after the fill, could still read the password. Give it only these tools and the browser worker's own actions.
- The worker needs the user's own browser running and unlocked. Nothing works headless or overnight without the user's vault being unlocked.
- Firefox uses the same host, but this build is only tested in Chromium browsers.
- WSL: bp-agent runs on the Windows side. A WSL program reaches it by calling `bp-agent.exe` (the CLI) through Windows interop. This has not been tested.
