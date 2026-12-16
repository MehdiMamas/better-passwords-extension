import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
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

test("an authorized program signs in on an allowed site without seeing the password", async ({ context }) => {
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

  // revoked: its token stops working at once
  await send({ type: "agent-remove-client", id: token.split(".")[0] });
  const revoked = await cli(dir, ["status"]);
  expect(revoked.code).toBe(1);
  expect(revoked.out).toContain("unauthorized");

  const view = JSON.stringify(await send({ type: "agent-view" }));
  expect(view).not.toContain(PASSWORD);
  expect(view).not.toContain(token);
});
