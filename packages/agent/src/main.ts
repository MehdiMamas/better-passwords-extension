#!/usr/bin/env bun
// bp-agent: host (started by the browser), CLI, MCP server, install. See README.md.

import { runCli } from "./cli.ts";
import { caller } from "./client.ts";
import { Host } from "./host.ts";
import { binPath, FIREFOX_ID, install, isInterpreter, plan, uninstall } from "./install.ts";
import { runMcp } from "./mcp.ts";
import { platformOf, relayKey, socketPath, tokenPath } from "./paths.ts";

const argv = process.argv.slice(2);
// browsers pass the caller: chrome-extension://<id>/ (Chromium) or the manifest path and add-on id (Firefox)
const launchedByBrowser = argv.some((a) => a.startsWith("chrome-extension://") || a === FIREFOX_ID);

if (launchedByBrowser || argv[0] === "host") {
  const host = new Host({
    input: process.stdin,
    output: process.stdout,
    endpoint: socketPath(),
    relayKey: relayKey(),
    onExit: () => process.exit(0),
  });
  await host.start();
} else if (argv[0] === "mcp") {
  await runMcp(caller(socketPath(), tokenPath()));
} else if (argv[0] === "install" || argv[0] === "uninstall") {
  const dry = argv.includes("--dry-run");
  const fromIndex = argv.indexOf("--from");
  const from = fromIndex > 0 ? (argv[fromIndex + 1] ?? "") : process.execPath;
  if (!from || isInterpreter(from)) {
    console.error("Run this from the compiled bp-agent binary (or pass --from <path to it>).");
    process.exit(1);
  }
  const env = { platform: platformOf(), env: process.env, from };
  if (env.platform === "linux") {
    console.error(
      `Not supported on Linux yet: put a manifest for app.betterpasswords.agent pointing at ${binPath(env)} in your browser's NativeMessagingHosts folder.`,
    );
    process.exit(1);
  }
  const steps = plan(env);
  const lines = argv[0] === "install" ? install(steps, dry) : uninstall(steps, dry);
  console.log(lines.length > 0 ? lines.join("\n") : "nothing to change");
} else {
  const code = await runCli(argv, {
    call: caller(socketPath(), tokenPath()),
    tokenFile: tokenPath(),
    readStdin: () => new Response(Bun.stdin.stream()).text(),
    out: (t) => process.stdout.write(t),
  });
  process.exit(code);
}
