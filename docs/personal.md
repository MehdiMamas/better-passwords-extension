# Personal build

This fork's `main` is upstream Better Passwords plus changes kept for one person's own use (plan: [MehdiMamas/passbridge#384](https://github.com/MehdiMamas/passbridge/issues/384)). Pieces upstream may want go to them as separate PRs.

## Releases and installing
- Every push to `main` that passes `bun run check` becomes a release `personal-v<upstream version>.<run>` ([personal.yml](../.github/workflows/personal.yml)) with the Chrome and Firefox ZIPs and `bp-agent` for macOS (arm64, x64) and Windows. Upstream's own release and store jobs don't run in the fork.
- Same extension id as the store build, so `setup-mac.sh`, `setup-windows.ps1` and the companion app connect it unchanged. It replaces the store install (Chrome can't hold both).
- Install: `sh scripts/personal/install-mac.sh` on a Mac, `powershell -ExecutionPolicy Bypass -File scripts/personal/install-windows.ps1` on Windows. They unpack the build into a fixed folder, install `bp-agent`, record the folder for updates, and run the setup script. Then load that folder unpacked in `chrome://extensions`, once.
- Firefox: an unsigned build only loads as a temporary add-on, so Firefox stays on the store version.

## Updates
Every 6 hours the extension looks for a newer `personal-v*` release. `bp-agent` downloads it from this repo only, checks GitHub's SHA-256 digest, and unpacks it beside the loaded folder. It's swapped in at the next restart that loses nothing (the same rule store updates follow, `src/updates.ts`), or when you press the popup's update button. See `src/background/personal-update.ts` and `packages/agent/src/ops.ts`. After the installer replaces bp-agent itself, restart your browsers so their hosts all run the new version.

## Agent sign-in
Popup → "Agents…": turn it on, add a program (its token shows once; give it to `bp-agent token set`), list the exact https sites it may use, and optionally let it add new logins or enter codes there. Then:
- One token per program, so each has its own sites and can be revoked alone: store each in its own file with `BP_AGENT_TOKEN_FILE=<file> bp-agent token set` (paste, then Ctrl-D), and give the same variable to that program's MCP entry.
- Claude Code: `claude mcp add better-passwords -e BP_AGENT_TOKEN_FILE="$HOME/.bp-claude-token" -- "$HOME/Library/Application Support/Better Passwords/bin/bp-agent" mcp`
- Codex (`~/.codex/config.toml`): `[mcp_servers.better-passwords]` with `command` set to the same path, `args = ["mcp"]` and `env = { BP_AGENT_TOKEN_FILE = "<home>/.bp-codex-token" }`.
How it's bounded, and what it can't prevent: [agent-sign-in.md](agent-sign-in.md).

## Personal switches (on the Agents page)
- Turn off Chrome's own "Save password?" bubble (on by default) and address autofill (off by default), through `chrome.privacy`.
- Windows: enter the pairing code by itself. `bp-agent` reads it from iCloud's window through UI Automation, also in a remote session where it shows black. Off by default.
