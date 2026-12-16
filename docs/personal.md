# Personal build

This fork's `main` is upstream Better Passwords plus changes kept for one person's own use (plan: [MehdiMamas/passbridge#384](https://github.com/MehdiMamas/passbridge/issues/384)). Pieces upstream may want go to them as separate PRs.

- Every push to `main` that passes `bun run check` becomes a release `personal-v<upstream version>.<run>` ([personal.yml](../.github/workflows/personal.yml)). Upstream's own release and store jobs don't run in the fork.
- Same extension id as the store build, so `setup-mac.sh`, `setup-windows.ps1` and the companion app connect it unchanged. It replaces the store install (Chrome can't hold both).
- Install or update: `sh scripts/personal/install-mac.sh` on a Mac, `powershell -ExecutionPolicy Bypass -File scripts/personal/install-windows.ps1` on Windows. Then load the folder it prints unpacked, once.
- Firefox: an unsigned build only loads as a temporary add-on, so Firefox stays on the store version for now.
