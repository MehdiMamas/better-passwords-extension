// The extension's own errands: unpacking a personal release (only this repo's, only with GitHub's
// digest matching), swapping it in, and reading the Windows pairing code. Made-up releases.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PERSONAL_REPO, runOp } from "../../src/ops.ts";
import { dataDir } from "../../src/paths.ts";
import { READ_PAIR_CODE } from "../../src/read-pair-code.ts";

const TAG = "personal-v2.10.3.7";
const ZIP = new TextEncoder().encode("pretend zip bytes");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function setup(asset: Record<string, unknown> = {}) {
  const home = mkdtempSync(join(tmpdir(), "bpa-ops-"));
  const env = { BP_AGENT_HOME: home };
  const dir = join(home, "ext", "chrome");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: "2.10.3.6" }));
  mkdirSync(dataDir("darwin", env), { recursive: true });
  writeFileSync(join(dataDir("darwin", env), "extension-dir"), dir);
  const url = `https://github.com/${PERSONAL_REPO}/releases/download/${TAG}/better-passwords-personal-chrome.zip`;
  const fetched: string[] = [];
  const fakeFetch = (async (input: string) => {
    fetched.push(input);
    if (input.includes("/releases/tags/")) {
      return Response.json({
        assets: [
          {
            name: "better-passwords-personal-chrome.zip",
            browser_download_url: url,
            digest: `sha256:${sha(ZIP)}`,
            ...asset,
          },
        ],
      });
    }
    return new Response(ZIP);
  }) as unknown as typeof fetch;
  const unzip = (zip: string, into: string) => {
    expect(readFileSync(zip)).toEqual(Buffer.from(ZIP));
    writeFileSync(join(into, "manifest.json"), JSON.stringify({ version: "2.10.3.7" }));
    return true;
  };
  const deps = { platform: "darwin" as const, env, fetch: fakeFetch, unzip };
  return { dir, deps, fetched };
}

describe("personal updates", () => {
  it("unpacks the release next to the loaded folder, then swaps it in", async () => {
    const { dir, deps } = setup();
    expect(await runOp({ type: "apply" }, deps)).toEqual({ ok: false, error: "nothing_staged" });
    expect(await runOp({ type: "stage", tag: TAG }, deps)).toEqual({ ok: true, version: "2.10.3.7" });
    expect(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).version).toBe("2.10.3.6");
    // only the version the extension expects
    expect(await runOp({ type: "apply", version: "2.10.3.8" }, deps)).toEqual({ ok: false, error: "nothing_staged" });
    expect(await runOp({ type: "apply", version: "2.10.3.7" }, deps)).toEqual({ ok: true });
    expect(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).version).toBe("2.10.3.7");
    expect(existsSync(`${dir}.staged`)).toBe(false);
    // the build before is kept as a way back
    expect(JSON.parse(readFileSync(join(`${dir}.old`, "manifest.json"), "utf8")).version).toBe("2.10.3.6");
  });

  it("keeps a half-unpacked release out of reach, and runs one update at a time", async () => {
    const { dir, deps } = setup();
    const broken = {
      ...deps,
      unzip: (_zip: string, into: string) => {
        writeFileSync(join(into, "x"), "");
        return false;
      },
    };
    expect(await runOp({ type: "stage", tag: TAG }, broken)).toEqual({ ok: false, error: "unzip_failed" });
    expect(existsSync(`${dir}.staged`)).toBe(false);
    expect(existsSync(`${dir}.staged.part`)).toBe(false);
    writeFileSync(`${dir}.lock`, "1");
    expect(await runOp({ type: "stage", tag: TAG }, deps)).toEqual({ ok: false, error: "busy" });
  });

  it("refuses a download from anywhere else, one without a digest, and one that doesn't match it", async () => {
    const other = `https://github.com/someone/else/releases/download/${TAG}/better-passwords-personal-chrome.zip`;
    expect(await runOp({ type: "stage", tag: TAG }, setup({ browser_download_url: other }).deps)).toEqual({
      ok: false,
      error: "no_asset",
    });
    expect(await runOp({ type: "stage", tag: TAG }, setup({ digest: undefined }).deps)).toEqual({
      ok: false,
      error: "no_digest",
    });
    const { dir, deps } = setup({ digest: `sha256:${"0".repeat(64)}` });
    expect(await runOp({ type: "stage", tag: TAG }, deps)).toEqual({ ok: false, error: "digest_mismatch" });
    expect(existsSync(`${dir}.staged`)).toBe(false);
  });

  it("refuses a tag that isn't a personal release, and works only once installed", async () => {
    const { deps, fetched } = setup();
    for (const tag of ["extension-v2.10.3", "personal-v1.2.3", "personal-v1.2.3.4/../x", 7]) {
      expect(await runOp({ type: "stage", tag }, deps)).toEqual({ ok: false, error: "bad_request" });
    }
    expect(fetched).toEqual([]);
    const home = mkdtempSync(join(tmpdir(), "bpa-ops-"));
    expect(await runOp({ type: "stage", tag: TAG }, { ...deps, env: { BP_AGENT_HOME: home } })).toEqual({
      ok: false,
      error: "not_installed",
    });
  });
});

describe("pairing code", () => {
  it("is read on Windows only, and only six digits count", async () => {
    expect(await runOp({ type: "read_pin" }, { platform: "darwin" })).toEqual({ ok: false, error: "windows_only" });
    expect(await runOp({ type: "read_pin" }, { platform: "win32", readPin: () => "123456" })).toEqual({
      ok: true,
      pin: "123456",
    });
    for (const out of [undefined, "12345", "1234567", "abc123"]) {
      expect(await runOp({ type: "read_pin" }, { platform: "win32", readPin: () => out })).toEqual({
        ok: false,
        error: "no_code",
      });
    }
  });

  it("the pairing-code reader's pattern finds six digits, split or not, and nothing else", () => {
    const pattern = /\[regex\]::Match\(\$text, '([^']+)'\)/.exec(READ_PAIR_CODE)?.[1] ?? "";
    const code = (t: string) => {
      const m = new RegExp(pattern).exec(t);
      return m ? `${m[1]}${m[2]}` : undefined;
    };
    expect(code("Enter this code 123 456 in your browser")).toBe("123456");
    expect(code("Code 654321")).toBe("654321");
    expect(code("ddd ddd")).toBeUndefined();
    expect(code("1234567")).toBeUndefined();
  });

  it("ignores anything else", async () => {
    expect(await runOp({ type: "something" })).toBeUndefined();
  });
});
