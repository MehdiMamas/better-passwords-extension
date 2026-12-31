# bp-agent

A local relay, a CLI and an MCP server that let an AI agent (Claude Code, Codex) ask the Better Passwords extension to sign in on a tab, **without ever seeing a password**. The extension decides everything (tokens, allowed sites, filling; see [docs/agent-sign-in.md](../../docs/agent-sign-in.md)). `bp-agent` only carries requests. The one secret that passes through it is the client token, which you paste once.

One program, four modes:

| Command | What it is |
|---|---|
| `bp-agent host` | Started by the browser as a native-messaging host (also when the browser passes `chrome-extension://…` or the add-on id). Relays between the extension and local clients. |
| `bp-agent status`, `tabs`, `logins --origin O`, `sign-in --origin O` | The CLI. Prints the reply as JSON; exit 0 when `ok`, 1 otherwise. Options: `--tab ID`, `--profile P`, and for `sign-in` `--username U` and `--choice C`. |
| `bp-agent token set` / `token clear` | Stores the token (read from stdin, never argv) in a 0600 file, or removes it. |
| `bp-agent mcp` | A stdio MCP server with the tools `bp_status`, `bp_tabs`, `bp_logins`, `bp_sign_in`. |
| `bp-agent install` / `uninstall` | Copies the binary to a stable place and registers the host. `--dry-run` only prints. Run it from the compiled binary. |

`sign-in` without `--tab` uses the only tab on that origin; without `--choice` it uses the login whose username is `--username`, or the only login. If it is ambiguous it prints the candidates (`choose_tab`, `choose_login`) and exits 1.

## Where things are

| | macOS | Linux | Windows |
|---|---|---|---|
| Socket / pipe | `~/Library/Application Support/Better Passwords/agent.sock` | `$XDG_RUNTIME_DIR/better-passwords/agent.sock`, else `~/.config/better-passwords/agent.sock` | `\\.\pipe\better-passwords-agent-<hash of the relay key>` |
| Token | `~/Library/Application Support/Better Passwords/agent-token` | `~/.config/better-passwords/agent-token` | `%APPDATA%\Better Passwords\agent-token` |
| Installed binary | `~/Library/Application Support/Better Passwords/bin/bp-agent` | not installed by `install` | `%LOCALAPPDATA%\Better Passwords\bin\bp-agent.exe` |

The socket's folder is mode 0700 and the socket 0600. `BP_AGENT_HOME` replaces the home folder and `BP_AGENT_SOCKET` the socket, for tests.

## Wire format

Host and extension: native messaging (4-byte little-endian length, UTF-8 JSON; at most 1 MiB from the extension, 64 KiB to it). The extension sends `{"type":"hello","profile":"<id>","name":"<label>"}` when it connects. Requests arrive as `{"hid": n, "request": {...}}` and are answered `{"hid": n, "reply": {...}}`.

Host and clients: one JSON object per line, at most 64 KiB.

```
→ {"id": 1, "token": "…", "op": "sign_in", "profile": "…", "tabId": 7, "origin": "https://github.com", "choice": "…"}
← {"id": 1, "ok": true, …}
```

The host answers these itself, in the same shape: `not_running`, `choose_profile` (with `profiles`), `timeout` (90 s), `busy` (more than 16 in flight), `bad_request`. Up to 32 connections. A line that is too long or not JSON gets `bad_request` and the connection is closed. The ops `tabs`, `status`, `logins` and `sign_in` are the extension's (the reply to `tabs` is read as `{"ok":true,"tabs":[{"tabId":n,"origin":"…"}]}`).

Several browsers or profiles each launch their own host. The first binds the socket; the others connect to it as peers (`{"role":"extension","profile":…,"name":…}`, then `hid` lines both ways), and one takes over within a couple of seconds if the first quits.

Nothing logs request or reply bodies.

## Use it

```sh
bun run --filter @app/agent build        # dist/bp-agent-{darwin-arm64,darwin-x64,windows-x64.exe}
./bp-agent install --dry-run             # then without --dry-run
printf %s "<token from the extension's settings>" | ./bp-agent token set
./bp-agent status
```

Claude Code:

```sh
claude mcp add better-passwords -- <path>/bp-agent mcp
```

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.better-passwords]
command = "<path>/bp-agent"
args = ["mcp"]
```
