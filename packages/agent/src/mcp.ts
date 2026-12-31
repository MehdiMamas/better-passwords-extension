// `bp-agent mcp`: the same operations as the CLI, as tools for Claude Code, Codex and other MCP
// clients. Replies are the extension's JSON as text; they never hold a password or a code.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { Call, Reply } from "./client.ts";
import { logins, passkey, signIn, withProfile } from "./signin.ts";

const NOTE =
  " Passwords and verification codes are never returned; usernames are. Only sites the user allowed for this client work.";
const text = (r: Reply) => ({ content: [{ type: "text" as const, text: JSON.stringify(r) }], isError: !r.ok });

const profile = z.string().optional().describe("The browser profile; omit when only one browser is connected");
const target = {
  origin: z.string().describe('The site, as an exact origin such as "https://github.com"'),
  tabId: z.number().int().optional().describe("The browser tab; omit when only one tab is on that origin"),
  profile,
};

export function mcpServer(call: Call): McpServer {
  const server = new McpServer({ name: "better-passwords", version: "0.0.0" });
  server.registerTool(
    "bp_status",
    {
      description: `Whether Better Passwords is running and whether the vault is locked.${NOTE}`,
      inputSchema: { profile },
    },
    async (a) => text(await call(withProfile({ op: "status" }, a.profile))),
  );
  server.registerTool(
    "bp_tabs",
    { description: `Lists the browser tabs on sites this client may sign in to.${NOTE}`, inputSchema: { profile } },
    async (a) => text(await call(withProfile({ op: "tabs" }, a.profile))),
  );
  server.registerTool(
    "bp_logins",
    { description: `Lists the usernames saved for a site in a tab, to pick one account.${NOTE}`, inputSchema: target },
    async (a) => text(await logins(call, a)),
  );
  server.registerTool(
    "bp_sign_in",
    {
      description: `Signs in on a tab: Better Passwords fills the saved login into the page; the password never reaches you. Pass a username when the site has several accounts.${NOTE}`,
      inputSchema: { ...target, username: z.string().optional().describe("Which account, when there are several") },
    },
    async (a) => text(await signIn(call, a)),
  );
  server.registerTool(
    "bp_passkey",
    {
      description: `Lets the site's next passkey sign-in in a tab use the user's Bitwarden passkey with no prompt. This does not sign in by itself: after it returns ok, click the site's own passkey or security-key button within 2 minutes. It works once, on that tab and site only. The user sees a notification for each use. If the site has several passkeys, the normal prompt shows (choose_login).${NOTE}`,
      inputSchema: target,
    },
    async (a) => text(await passkey(call, a)),
  );
  return server;
}

export async function runMcp(call: Call): Promise<void> {
  await mcpServer(call).connect(new StdioServerTransport());
}
