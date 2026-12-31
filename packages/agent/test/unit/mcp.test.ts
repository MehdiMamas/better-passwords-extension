import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { Call } from "../../src/client.ts";
import { mcpServer } from "../../src/mcp.ts";

describe("mcp", () => {
  it("offers the five tools, says no password is returned, and signs in with the shared logic", async () => {
    const calls: Record<string, unknown>[] = [];
    const call: Call = async (r) => {
      calls.push(r);
      if (r.op === "tabs") return { ok: true, tabs: [{ tabId: 3, origin: "https://github.com" }] };
      if (r.op === "logins") return { ok: true, logins: [{ choice: "c", username: "me" }] };
      return { ok: true, op: "sign_in", filled: true };
    };
    const [a, b] = InMemoryTransport.createLinkedPair();
    await mcpServer(call).connect(a);
    const client = new Client({ name: "t", version: "0" });
    await client.connect(b);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["bp_logins", "bp_passkey", "bp_sign_in", "bp_status", "bp_tabs"]);
    for (const t of tools) expect(t.description).toMatch(/never returned/);

    const r = await client.callTool({
      name: "bp_sign_in",
      arguments: { origin: "https://github.com", username: "me" },
    });
    expect(JSON.parse((r.content as { text: string }[])[0]?.text ?? "")).toEqual({
      ok: true,
      op: "sign_in",
      filled: true,
    });
    expect(calls.at(-1)).toEqual({ op: "sign_in", origin: "https://github.com", tabId: 3, choice: "c" });

    await client.callTool({ name: "bp_passkey", arguments: { origin: "https://github.com" } });
    expect(calls.at(-1)).toEqual({ op: "passkey", origin: "https://github.com", tabId: 3 });
    const passkey = tools.find((t) => t.name === "bp_passkey");
    expect(passkey?.description).toMatch(/click the site's own passkey/);
  });
});
