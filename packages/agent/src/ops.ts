// What only the extension may ask of bp-agent on its own stdio, never a local client: unpack a
// personal release next to the folder Chrome loads and swap it in (docs/personal.md), and on
// Windows read the pairing code iCloud shows (for the "unlock without typing the code" setting).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, type Env, type Platform, platformOf } from "./paths.ts";
import { READ_PAIR_CODE } from "./read-pair-code.ts";

export const PERSONAL_REPO = "MehdiMamas/better-passwords-extension";
const ASSET = "better-passwords-personal-chrome.zip";
const TAG = /^personal-v\d+(\.\d+){3}$/;

type Obj = Record<string, unknown>;
export type OpReply = { ok: true; version?: string; pin?: string } | { ok: false; error: string };

export interface OpsDeps {
  platform?: Platform;
  env?: Env;
  fetch?: typeof fetch;
  /** Unpacks a ZIP into an empty folder (tar reads ZIPs on macOS and Windows 10+). */
  unzip?: (zip: string, into: string) => boolean;
  /** Runs the pairing-code reader; its output. */
  readPin?: () => string | undefined;
}

/** The folder Chrome loads the personal build from, as the install script wrote it. */
export function extensionDir(platform: Platform = platformOf(), env: Env = process.env): string | undefined {
  try {
    const dir = readFileSync(join(dataDir(platform, env), "extension-dir"), "utf8").trim();
    return dir || undefined;
  } catch {
    return undefined;
  }
}

const defaultUnzip = (zip: string, into: string) => spawnSync("tar", ["-xf", zip, "-C", into]).status === 0;

const defaultReadPin = () => {
  const run = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", "-"], {
    input: READ_PAIR_CODE,
    encoding: "utf8",
    timeout: 20_000,
    windowsHide: true,
  });
  return run.status === 0 ? run.stdout.trim() : undefined;
};

export async function runOp(message: Obj, deps: OpsDeps = {}): Promise<OpReply | undefined> {
  const platform = deps.platform ?? platformOf();
  const env = deps.env ?? process.env;
  if (message.type === "read_pin") {
    if (platform !== "win32") return { ok: false, error: "windows_only" };
    const pin = (deps.readPin ?? defaultReadPin)();
    return pin && /^\d{6}$/.test(pin) ? { ok: true, pin } : { ok: false, error: "no_code" };
  }
  if (message.type !== "stage" && message.type !== "apply") return undefined;
  const dir = extensionDir(platform, env);
  if (!dir) return { ok: false, error: "not_installed" };
  const staged = `${dir}.staged`;
  if (message.type === "apply") {
    if (!existsSync(join(staged, "manifest.json"))) return { ok: false, error: "nothing_staged" };
    rmSync(`${dir}.old`, { recursive: true, force: true });
    if (existsSync(dir)) renameSync(dir, `${dir}.old`);
    renameSync(staged, dir);
    rmSync(`${dir}.old`, { recursive: true, force: true });
    return { ok: true };
  }
  const tag = message.tag;
  if (typeof tag !== "string" || !TAG.test(tag)) return { ok: false, error: "bad_request" };
  return stage(tag, staged, deps);
}

async function stage(tag: string, staged: string, deps: OpsDeps): Promise<OpReply> {
  const get = deps.fetch ?? fetch;
  const release = (await (
    await get(`https://api.github.com/repos/${PERSONAL_REPO}/releases/tags/${tag}`)
  ).json()) as Obj;
  const asset = (Array.isArray(release.assets) ? (release.assets as Obj[]) : []).find((a) => a.name === ASSET);
  const url = asset?.browser_download_url;
  const digest = typeof asset?.digest === "string" ? /^sha256:([0-9a-f]{64})$/.exec(asset.digest)?.[1] : undefined;
  // only this repo's own download, and only one GitHub vouches for with a digest
  if (typeof url !== "string" || !url.startsWith(`https://github.com/${PERSONAL_REPO}/releases/download/${tag}/`)) {
    return { ok: false, error: "no_asset" };
  }
  if (!digest) return { ok: false, error: "no_digest" };
  const bytes = new Uint8Array(await (await get(url)).arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== digest) return { ok: false, error: "digest_mismatch" };

  rmSync(staged, { recursive: true, force: true });
  mkdirSync(staged, { recursive: true });
  const zip = `${staged}.zip`;
  writeFileSync(zip, bytes);
  try {
    if (!(deps.unzip ?? defaultUnzip)(zip, staged)) return { ok: false, error: "unzip_failed" };
  } finally {
    rmSync(zip, { force: true });
  }
  try {
    const manifest = JSON.parse(readFileSync(join(staged, "manifest.json"), "utf8")) as { version?: unknown };
    if (typeof manifest.version !== "string") throw new Error("no version");
    return { ok: true, version: manifest.version };
  } catch {
    rmSync(staged, { recursive: true, force: true });
    return { ok: false, error: "bad_package" };
  }
}
