// Where bp-agent keeps its socket, token and binary. BP_AGENT_HOME replaces the user's home folder
// and BP_AGENT_SOCKET the socket or pipe, so tests never touch the real ones.

import { createHash, randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
 * they are one, and on Windows it names the pipe: other users can't guess the name to create it first.
 */
export function relayKey(platform: Platform = platformOf(), env: Env = process.env): string {
  const dir = dataDir(platform, env);
  const file = join(dir, "relay-key");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const read = () => {
    try {
      const key = readFileSync(file, "utf8").trim();
      return /^[0-9a-f]{64}$/.test(key) ? key : undefined;
    } catch {
      return undefined;
    }
  };
  const existing = read();
  if (existing) return existing;
  // written whole to a temp file, then linked into place: a host starting at the same moment
  // either sees no file or a complete one, never an empty one
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, randomBytes(32).toString("hex"), { mode: 0o600 });
  try {
    linkSync(tmp, file);
  } catch (e) {
    // EEXIST: another host won the race (keep its key); otherwise a broken file is replaced
    if ((e as NodeJS.ErrnoException).code !== "EEXIST" || !read()) renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  const key = read();
  if (!key) throw new Error("relay key unreadable");
  return key;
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
