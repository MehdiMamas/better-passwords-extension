// `bp-agent install` / `uninstall`: copies the binary to a stable place and registers it as the
// native-messaging host app.betterpasswords.agent. The plan is built first (so --dry-run can print
// it) and then run. Browser folders and the Chromium id mirror scripts/setup-mac.sh and
// scripts/setup-windows.ps1; keep them in sync.

import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type Env, homeOf, type Platform } from "./paths.ts";

export const HOST_NAME = "app.betterpasswords.agent";
export const CHROMIUM_ID = "ocongmkplhijgajnipnhhggfcjfdilgj";
export const FIREFOX_ID = "better-passwords@fanckush.github.io";

/** [data folder under Application Support, name, whose NativeMessagingHosts it reads, "own" if it falls back to its own]. */
const BROWSERS: [string, string, string?, string?][] = [
  ["Google/Chrome", "Google Chrome"],
  ["Google/Chrome Beta", "Google Chrome Beta"],
  ["Google/Chrome Dev", "Google Chrome Dev"],
  ["Google/Chrome Canary", "Google Chrome Canary"],
  ["Chromium", "Chromium"],
  ["BraveSoftware/Brave-Browser", "Brave", "Google/Chrome", "own"],
  ["BraveSoftware/Brave-Browser-Beta", "Brave Beta", "Google/Chrome", "own"],
  ["BraveSoftware/Brave-Origin", "Brave Origin", "Google/Chrome", "own"],
  ["Microsoft Edge", "Microsoft Edge"],
  ["Vivaldi", "Vivaldi"],
  ["Arc/User Data", "Arc", "Google/Chrome", "own"],
  ["Dia/User Data", "Dia", "Google/Chrome", "own"],
  ["net.imput.helium", "Helium"],
  ["Crest/Chromium", "Crest"],
  ["com.ardia.browser/Chromium", "Ardia"],
  ["Yab/Chromium", "Yab"],
  ["Stedding", "Stedding"],
  ["Cra/Chromium", "Cra"],
  ["Citro Labs/ego lite", "ego lite", "Google/Chrome", "own"],
  ["com.phibrowser.Mac", "Phi"],
  ["com.phibrowser.canary.Mac", "Phi Canary"],
  ["Comet", "Comet", "Google/Chrome"],
  ["Aside", "Aside"],
  ["Codex", "ChatGPT", "OpenAI/Codex"],
  ["Search", "Search", "Chromium"],
  ["Orion", "Orion", "Google/Chrome"],
];

const WINDOWS_KEYS = [
  ["Google\\Chrome", "chromium"],
  ["Microsoft\\Edge", "chromium"],
  ["Chromium", "chromium"],
  ["BraveSoftware\\Brave-Browser", "chromium"],
  ["Mozilla", "firefox"],
] as const;

export type Step =
  | { do: "copy"; from: string; to: string }
  | { do: "write"; path: string; content: string }
  | { do: "regset"; key: string; value: string };

export const manifest = (path: string, kind: "chromium" | "firefox") =>
  `${JSON.stringify(
    {
      name: HOST_NAME,
      description: "Better Passwords: lets a local AI agent ask the extension to sign in",
      path,
      type: "stdio",
      ...(kind === "chromium"
        ? { allowed_origins: [`chrome-extension://${CHROMIUM_ID}/`] }
        : { allowed_extensions: [FIREFOX_ID] }),
    },
    null,
    2,
  )}\n`;

export interface InstallEnv {
  platform: Platform;
  env: Env;
  /** The binary to copy. */
  from: string;
}

export function binPath({ platform, env }: Pick<InstallEnv, "platform" | "env">): string {
  const home = homeOf(env);
  return platform === "win32"
    ? join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "Better Passwords", "bin", "bp-agent.exe")
    : join(home, "Library", "Application Support", "Better Passwords", "bin", "bp-agent");
}

/** Every file and registry key install writes, and so what uninstall removes. */
export function plan(e: InstallEnv): Step[] {
  const bin = binPath(e);
  const steps: Step[] = [{ do: "copy", from: e.from, to: bin }];
  if (e.platform === "win32") {
    const chromium = join(dirname(bin), `${HOST_NAME}.json`);
    const firefox = join(dirname(bin), `${HOST_NAME}.firefox.json`);
    steps.push({ do: "write", path: chromium, content: manifest(bin, "chromium") });
    steps.push({ do: "write", path: firefox, content: manifest(bin, "firefox") });
    for (const [key, kind] of WINDOWS_KEYS)
      steps.push({
        do: "regset",
        key: `HKCU\\Software\\${key}\\NativeMessagingHosts\\${HOST_NAME}`,
        value: kind === "chromium" ? chromium : firefox,
      });
    return steps;
  }
  const support = join(homeOf(e.env), "Library", "Application Support");
  const seen = new Set<string>();
  const add = (dir: string, kind: "chromium" | "firefox") => {
    if (seen.has(dir)) return;
    seen.add(dir);
    steps.push({
      do: "write",
      path: join(dir, "NativeMessagingHosts", `${HOST_NAME}.json`),
      content: manifest(bin, kind),
    });
  };
  for (const [data, , reads] of BROWSERS)
    if (browserInstalled(join(support, data))) add(join(support, reads ?? data), "chromium");
  if (existsSync(join(support, "Firefox")) || existsSync(join(support, "zen")))
    add(join(support, "Mozilla"), "firefox");
  return steps;
}

/** A data folder that holds more than a NativeMessagingHosts folder (one with only that was made for manifests). */
function browserInstalled(dir: string): boolean {
  try {
    return readdirSync(dir).some((n) => n !== "NativeMessagingHosts" && n !== ".DS_Store");
  } catch {
    return false;
  }
}

export function describe(step: Step, verb: "would" | "did", remove = false): string {
  const v = verb === "would" ? "would " : "";
  if (step.do === "regset")
    return `${v}${remove ? "remove" : "register"} ${step.key}${remove ? "" : ` -> ${step.value}`}`;
  if (step.do === "copy") return `${v}${remove ? "remove" : "copy to"} ${step.to}`;
  return `${v}${remove ? "remove" : "write"} ${step.path}`;
}

/** Runs the plan; `reg` is how a Windows registry value is set or removed. Returns what was done, one line each. */
export function install(steps: Step[], dry: boolean, reg = regSet): string[] {
  const out: string[] = [];
  for (const s of steps) {
    out.push(describe(s, dry ? "would" : "did"));
    if (dry) continue;
    if (s.do === "copy") {
      mkdirSync(dirname(s.to), { recursive: true });
      copyFileSync(s.from, s.to);
      chmodSync(s.to, 0o755);
    } else if (s.do === "write") {
      mkdirSync(dirname(s.path), { recursive: true });
      writeFileSync(s.path, s.content);
    } else reg("add", s.key, s.value);
  }
  return out;
}

export function uninstall(steps: Step[], dry: boolean, reg = regSet): string[] {
  const out: string[] = [];
  for (const s of steps) {
    const file = s.do === "copy" ? s.to : s.do === "write" ? s.path : undefined;
    if (file !== undefined && !existsSync(file)) continue;
    out.push(describe(s, dry ? "would" : "did", true));
    if (dry) continue;
    if (file !== undefined) {
      rmSync(file, { force: true });
      try {
        rmdirSync(dirname(file)); // only if now empty
      } catch {}
    } else if (s.do === "regset") reg("delete", s.key);
  }
  return out;
}

function regSet(action: "add" | "delete", key: string, value?: string): void {
  const args = action === "add" ? ["add", key, "/ve", "/t", "REG_SZ", "/d", value ?? "", "/f"] : ["delete", key, "/f"];
  try {
    execFileSync("reg", args, { stdio: "ignore" });
  } catch {
    if (action === "add") throw new Error(`could not write ${key}`);
  }
}

/** The program to copy: the compiled binary, never the interpreter running a script. */
export const isInterpreter = (path: string): boolean => /^(bun|node)(\.exe)?$/i.test(basename(path));
