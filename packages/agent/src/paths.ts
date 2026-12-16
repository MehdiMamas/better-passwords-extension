// Where bp-agent keeps its socket, token and binary. BP_AGENT_HOME replaces the user's home folder
// and BP_AGENT_SOCKET the socket or pipe, so tests never touch the real ones.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Platform = "darwin" | "win32" | "linux";

export interface Env {
  [name: string]: string | undefined;
}

export const platformOf = (): Platform =>
  process.platform === "win32" || process.platform === "linux" ? process.platform : "darwin";

export const homeOf = (env: Env = process.env): string => env.BP_AGENT_HOME || homedir();

/** The folder for the token and (on macOS and Linux) the socket. */
export function dataDir(platform: Platform = platformOf(), env: Env = process.env): string {
  const home = homeOf(env);
  if (platform === "win32") return join(env.APPDATA || join(home, "AppData", "Roaming"), "Better Passwords");
  if (platform === "linux") return join(home, ".config", "better-passwords");
  return join(home, "Library", "Application Support", "Better Passwords");
}

/**
 * A random key in a file only this user can read, made on first use. Peer hosts prove with it that
 * they are one, and on Windows it names the pipe, so other users can neither find nor squat it.
 */
export function relayKey(platform: Platform = platformOf(), env: Env = process.env): string {
  const dir = dataDir(platform, env);
  const file = join(dir, "relay-key");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  return readFileSync(file, "utf8").trim();
}

export function socketPath(platform: Platform = platformOf(), env: Env = process.env): string {
  if (env.BP_AGENT_SOCKET) return env.BP_AGENT_SOCKET;
  if (platform === "win32") {
    const name = createHash("sha256").update(relayKey(platform, env)).digest("hex").slice(0, 32);
    return `\\\\.\\pipe\\better-passwords-agent-${name}`;
  }
  if (platform === "linux" && env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, "better-passwords", "agent.sock");
  return join(dataDir(platform, env), "agent.sock");
}

/** BP_AGENT_TOKEN_FILE gives each program its own token (and so its own sites and revocation). */
export const tokenPath = (platform: Platform = platformOf(), env: Env = process.env): string =>
  env.BP_AGENT_TOKEN_FILE || join(dataDir(platform, env), "agent-token");
