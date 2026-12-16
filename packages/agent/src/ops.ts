// What only the extension may ask of bp-agent on its own stdio, never a local client: unpack a
// personal release next to the folder Chrome loads and swap it in (docs/personal.md), and on
// Windows read the pairing code iCloud shows (for the "unlock without typing the code" setting).

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, type Env, type Platform, platformOf } from "./paths.ts";
import { READ_PAIR_CODE } from "./read-pair-code.ts";

export const PERSONAL_REPO = "MehdiMamas/better-passwords-extension";
const ASSET = "better-passwords-personal-chrome.zip";
const MAX_ZIP = 50 * 1024 * 1024;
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
  readPin?: () => string | undefined | Promise<string | undefined>;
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

// Windows' own bsdtar by full path: a GNU tar earlier in PATH can't read ZIPs
const tar = () =>
  process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const defaultUnzip = (zip: string, into: string) => spawnSync(tar(), ["-xf", zip, "-C", into]).status === 0;

const versionIn = (dir: string): string | undefined => {
  try {
    const { version } = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { version?: unknown };
    return typeof version === "string" ? version : undefined;
  } catch {
    return undefined;
  }
};

/** One stage or apply at a time: each native message starts its own bp-agent. */
async function locked(dir: string, work: () => Promise<OpReply>): Promise<OpReply> {
  const lock = `${dir}.lock`;
  try {
    // a lock left by a crashed run expires
    if (Date.now() - statSync(lock).mtimeMs > 10 * 60_000) rmSync(lock, { force: true });
  } catch {
    // no lock
  }
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch {
    return { ok: false, error: "busy" };
  }
  try {
    return await work();
  } finally {
    rmSync(lock, { force: true });
  }
}

// by full path, and without blocking: the host keeps relaying while the reader waits for the window
let reading: Promise<string | undefined> | undefined;
// one reader at a time: each click on "send code" would otherwise start another 15-second scan
const defaultReadPin = () => {
  reading ??= scanForPin().finally(() => {
    reading = undefined;
  });
  return reading;
};
const scanForPin = () =>
  new Promise<string | undefined>((done) => {
    const ps = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(ps, ["-NoProfile", "-NonInteractive", "-Command", "-"], { windowsHide: true, timeout: 20_000 });
    let out = "";
    child.stdout.on("data", (c) => {
      out += c;
    });
    child.on("error", () => done(undefined));
    child.on("close", (code) => done(code === 0 ? out.trim() : undefined));
    child.stdin.end(READ_PAIR_CODE);
  });

export async function runOp(message: Obj, deps: OpsDeps = {}): Promise<OpReply | undefined> {
  const platform = deps.platform ?? platformOf();
  const env = deps.env ?? process.env;
  if (message.type === "read_pin") {
    if (platform !== "win32") return { ok: false, error: "windows_only" };
    const pin = await (deps.readPin ?? defaultReadPin)();
    return pin && /^\d{6}$/.test(pin) ? { ok: true, pin } : { ok: false, error: "no_code" };
  }
  if (message.type !== "stage" && message.type !== "apply") return undefined;
  const dir = extensionDir(platform, env);
  if (!dir) return { ok: false, error: "not_installed" };
  const staged = `${dir}.staged`;
  if (message.type === "apply") {
    const want = message.version;
    return locked(dir, async () => {
      const version = versionIn(staged);
      if (!version) return { ok: false, error: "nothing_staged" };
      if (typeof want === "string" && want !== version) return { ok: false, error: "nothing_staged" };
      // the build before stays as .old until the next update: a way back by hand
      const old = `${dir}.old`;
      try {
        rmSync(old, { recursive: true, force: true });
        if (existsSync(dir)) renameSync(dir, old);
        renameSync(staged, dir);
      } catch {
        // put the loaded build back, so the browser never starts without one
        if (existsSync(old) && !existsSync(dir)) renameSync(old, dir);
        return { ok: false, error: "swap_failed" };
      }
      return { ok: true };
    });
  }
  const tag = message.tag;
  if (typeof tag !== "string" || !TAG.test(tag)) return { ok: false, error: "bad_request" };
  return locked(dir, () => stage(tag, staged, deps));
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
  const res = await get(url);
  if (!res.ok || Number(res.headers.get("content-length") ?? 0) > MAX_ZIP) return { ok: false, error: "no_asset" };
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_ZIP) return { ok: false, error: "no_asset" };
  if (createHash("sha256").update(bytes).digest("hex") !== digest) return { ok: false, error: "digest_mismatch" };

  // unpacked beside, and only a complete package becomes .staged: apply never sees half of one
  const unpacking = `${staged}.part`;
  rmSync(unpacking, { recursive: true, force: true });
  mkdirSync(unpacking, { recursive: true });
  const zip = `${unpacking}.zip`;
  writeFileSync(zip, bytes);
  try {
    if (!(deps.unzip ?? defaultUnzip)(zip, unpacking)) {
      rmSync(unpacking, { recursive: true, force: true });
      return { ok: false, error: "unzip_failed" };
    }
  } finally {
    rmSync(zip, { force: true });
  }
  const version = versionIn(unpacking);
  if (!version) {
    rmSync(unpacking, { recursive: true, force: true });
    return { ok: false, error: "bad_package" };
  }
  rmSync(staged, { recursive: true, force: true });
  renameSync(unpacking, staged);
  return { ok: true, version };
}
