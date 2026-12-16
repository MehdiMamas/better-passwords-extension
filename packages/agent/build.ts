// Compiles bp-agent for the three supported targets into dist/ (gitignored).
import { $ } from "bun";

const targets = ["bun-darwin-arm64", "bun-darwin-x64", "bun-windows-x64"] as const;
for (const target of targets) {
  const out = `dist/bp-agent-${target.replace("bun-", "")}${target.includes("windows") ? ".exe" : ""}`;
  await $`bun build --compile --minify --target=${target} src/main.ts --outfile ${out}`;
}
