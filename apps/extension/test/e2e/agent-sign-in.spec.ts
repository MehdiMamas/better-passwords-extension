import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_HOST } from "../../src/background/agent-bridge.ts";
import { bunPath, expect, extensionPage, PAIRING_CODE, registerHost, test, testDir } from "./fixtures.ts";

// Agent sign-in end to end: the real bp-agent (packages/agent) started by the browser as a native
// host, its CLI asking for a sign-in over the local socket, the extension filling the page. The
// password must reach the page and never the CLI's output. Synthetic credentials only.

const SITE = "https://login.example.com";
const PASSWORD = "pw-AGENT-synthetic";
const agentMain = resolve(import.meta.dirname, "../../../../packages/agent/src/main.ts");
const loginPage = readFileSync(resolve(import.meta.dirname, "pages/login.html"), "utf8");

test.use({ vaultEntries: [{ hostname: "login.example.com", username: "agent-user", password: PASSWORD }] });

/** Runs bp-agent's CLI against this test's socket and token; its output and exit code. */
function cli(dir: string, args: string[], stdin?: string): Promise<{ out: string; code: number | null }> {
  return new Promise((done) => {
    const child = spawn(bunPath(), [agentMain, ...args], {
      env: { ...process.env, BP_AGENT_HOME: dir, BP_AGENT_SOCKET: join(dir, "agent.sock") },
    });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk) => {
      out += chunk;
    });
    child.on("close", (code) => done({ out, code }));
    child.stdin.end(stdin ?? "");
  });
}

/** One MCP tools/call against `bp-agent mcp`, spoken as raw JSON-RPC over stdio like any MCP client. */
function mcpCall(dir: string, name: string, args: object): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(bunPath(), [agentMain, "mcp"], {
      env: { ...process.env, BP_AGENT_HOME: dir, BP_AGENT_SOCKET: join(dir, "agent.sock") },
    });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const reply = out.split("\n").find((line) => line.includes('"id":2'));
      if (reply) {
        child.kill();
        done(reply);
      }
    });
    child.on("error", fail);
    const send = (m: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    send({
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } },
    });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/call", params: { name, arguments: args } });
  });
}

/** Runs a real agent program (Claude Code or Codex, on the user's own subscription) with bp-agent as its MCP server. */
function realAgent(dir: string, program: "claude" | "codex"): Promise<string> {
  const ask = `Call the better-passwords tool bp_sign_in with origin ${SITE}. Then reply with the word DONE.`;
  const oauth = join(homedir(), ".claude", "oauth-token"); // how this machine's claude -p signs in
  const env: NodeJS.ProcessEnv = { ...process.env, BP_AGENT_HOME: dir, BP_AGENT_SOCKET: join(dir, "agent.sock") };
  if (program === "claude" && existsSync(oauth)) env.CLAUDE_CODE_OAUTH_TOKEN = readFileSync(oauth, "utf8").trim();
  const config = join(dir, "mcp.json");
  writeFileSync(
    config,
    JSON.stringify({
      mcpServers: {
        "better-passwords": {
          command: bunPath(),
          args: [agentMain, "mcp"],
          env: { BP_AGENT_HOME: dir, BP_AGENT_SOCKET: env.BP_AGENT_SOCKET },
        },
      },
    }),
  );
  const args =
    program === "claude"
      ? [
          "-p",
          ask,
          "--mcp-config",
          config,
          "--strict-mcp-config",
          "--allowedTools",
          "mcp__better-passwords__bp_sign_in",
        ]
      : [
          "exec",
          "--skip-git-repo-check",
          "--dangerously-bypass-approvals-and-sandbox",
          "-c",
          `mcp_servers.better-passwords.command=${JSON.stringify(bunPath())}`,
          "-c",
          `mcp_servers.better-passwords.args=${JSON.stringify([agentMain, "mcp"])}`,
          "-c",
          `mcp_servers.better-passwords.env={BP_AGENT_HOME=${JSON.stringify(dir)},BP_AGENT_SOCKET=${JSON.stringify(env.BP_AGENT_SOCKET)}}`,
          ask,
        ];
  return new Promise((done) => {
    const child = spawn(program, args, { env, cwd: dir });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk) => {
      out += chunk;
    });
    child.on("close", () => done(out));
    child.stdin.end();
  });
}

test("an authorized program signs in on an allowed site without seeing the password", async ({ context }) => {
  if (process.env.BP_E2E_REAL_AGENTS) test.setTimeout(300_000);
  const dir = testDir(context);
  registerHost(
    context,
    AGENT_HOST,
    `#!/bin/sh\nexport BP_AGENT_HOME="${dir}" BP_AGENT_SOCKET="${join(dir, "agent.sock")}"\nexec "${bunPath()}" "${agentMain}" "$@"\n`,
  );
  await context.route(`${SITE}/**`, (route) => route.fulfill({ contentType: "text/html", body: loginPage }));
  const page = await context.newPage();
  await page.goto(`${SITE}/login.html`);

  const { send } = await extensionPage(context);
  await send({ type: "request-code" });
  await send({ type: "verify-code", code: PAIRING_CODE });

  const { token } = (await send({ type: "agent-add-client", name: "E2E" })) as { token: string };
  await send({ type: "agent-set-origins", id: token.split(".")[0], origins: [SITE] });
  await send({ type: "agent-set-enabled", enabled: true });
  await expect
    .poll(async () => ((await send({ type: "agent-view" })) as { host: unknown }).host, { timeout: 15_000 })
    .toBe("connected");
  expect((await cli(dir, ["token", "set"], token)).code).toBe(0);

  // a site the program isn't allowed on: refused, nothing filled
  const refused = await cli(dir, ["sign-in", "--origin", "https://other.example.com"]);
  expect(refused.code).toBe(1);
  await expect(page.locator("#pass")).toHaveValue("");

  const signedIn = await cli(dir, ["sign-in", "--origin", SITE]);
  expect(signedIn.code, signedIn.out).toBe(0);
  expect(JSON.parse(signedIn.out)).toMatchObject({ ok: true, op: "sign_in", origin: SITE, filled: true });
  expect(signedIn.out).not.toContain(PASSWORD);
  await expect(page.locator("#user")).toHaveValue("agent-user");
  await expect(page.locator("#pass")).toHaveValue(PASSWORD);

  // the same sign-in as an MCP tool, the way Claude Code and Codex call it
  await page.reload();
  const viaMcp = await mcpCall(dir, "bp_sign_in", { origin: SITE });
  expect(viaMcp).toContain('\\"filled\\":true');
  expect(viaMcp).not.toContain(PASSWORD);
  await expect(page.locator("#pass")).toHaveValue(PASSWORD);

  // real Claude Code and Codex, on the user's own subscriptions; only when asked (they cost usage)
  for (const program of (process.env.BP_E2E_REAL_AGENTS ?? "").split(",").filter(Boolean) as ("claude" | "codex")[]) {
    await page.reload();
    await expect(page.locator("#pass")).toHaveValue("");
    const said = await realAgent(dir, program);
    expect(said, program).not.toContain(PASSWORD);
    await expect(page.locator("#pass"), `${program}: ${said.slice(-400)}`).toHaveValue(PASSWORD, { timeout: 5_000 });
  }

  // revoked: its token stops working at once
  await send({ type: "agent-remove-client", id: token.split(".")[0] });
  const revoked = await cli(dir, ["status"]);
  expect(revoked.code).toBe(1);
  expect(revoked.out).toContain("unauthorized");

  const view = JSON.stringify(await send({ type: "agent-view" }));
  expect(view).not.toContain(PASSWORD);
  expect(view).not.toContain(token);
});
