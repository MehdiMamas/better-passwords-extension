// Talking to the host from the CLI and the MCP server, and the token file. The token is read
// from a 0600 file only: never from argv or the environment, and never echoed in any error.

import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { dirname } from "node:path";
import { LineDecoder, line, MAX_FROM_EXTENSION } from "./framing.ts";

export type Reply = Record<string, unknown> & { ok: boolean };
export type Call = (request: Record<string, unknown>) => Promise<Reply>;

export const readToken = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
};

export function writeToken(path: string, token: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
  chmodSync(path, 0o600); // the mode above only applies to a new file
}

export const clearToken = (path: string): void => rmSync(path, { force: true });

/** One request, one reply. Host errors come back in the same shape as the extension's. */
export function send(endpoint: string, request: Record<string, unknown>, timeoutMs = 95_000): Promise<Reply> {
  return new Promise((resolve) => {
    const dec = new LineDecoder(MAX_FROM_EXTENSION);
    const sock = net.connect(endpoint);
    const finish = (r: Reply) => {
      clearTimeout(timer);
      sock.destroy();
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, error: "timeout" }), timeoutMs);
    sock.once("connect", () => sock.write(line({ ...request, id: 1 })));
    sock.once("error", () => finish({ ok: false, error: "not_running" }));
    sock.on("close", () => finish({ ok: false, error: "not_running" }));
    sock.on("data", (chunk: Buffer) => {
      try {
        const [first] = dec.push(chunk);
        if (first === undefined) return;
        const { id: _id, ...reply } = JSON.parse(first);
        finish(typeof reply.ok === "boolean" ? reply : { ok: false, error: "bad_reply" });
      } catch {
        finish({ ok: false, error: "bad_reply" });
      }
    });
  });
}

/** A `Call` that adds the stored token to every request. */
export const caller =
  (endpoint: string, tokenFile: string): Call =>
  async (request) => {
    const token = readToken(tokenFile);
    if (!token) return { ok: false, error: "no_token" };
    return send(endpoint, { ...request, token });
  };
