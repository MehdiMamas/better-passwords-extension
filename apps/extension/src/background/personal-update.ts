// Updates for the personal build (docs/personal.md), which no store updates: the fork's newest
// `personal-v*` release. The agent program (packages/agent) downloads it from that repo only, checks
// it against the digest GitHub reports, and unpacks it beside the folder Chrome loads; it's swapped
// in only at restart, which PendingUpdate times so nothing is lost (src/updates.ts).
// shortcut: the digest proves the download is the release's own file, not who made the release;
// sign releases if this build is ever shared.

export const PERSONAL_REPO = "MehdiMamas/better-passwords-extension";
export const PERSONAL_CHECK_MINUTES = 6 * 60;

/** Whether this is a personal build: its version_name says so (see wxt.config.ts). */
export const isPersonal = (manifest: { version_name?: string | undefined }) =>
  /-personal\.\d+$/.test(manifest.version_name ?? "");

/** Whether dotted version `a` is newer than `b` (2.10.3.12 > 2.10.3.9 > 2.10.3). */
export function newer(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** The newest published personal release in a GitHub releases list. */
export function newestPersonal(releases: unknown): { tag: string; version: string } | undefined {
  if (!Array.isArray(releases)) return undefined;
  let best: { tag: string; version: string } | undefined;
  for (const r of releases as { tag_name?: unknown; draft?: unknown; prerelease?: unknown }[]) {
    if (r.draft || r.prerelease || typeof r.tag_name !== "string") continue;
    const match = /^personal-v(\d+(?:\.\d+){3})$/.exec(r.tag_name);
    if (match && (!best || newer(match[1] as string, best.version)))
      best = { tag: r.tag_name, version: match[1] as string };
  }
  return best;
}

export interface PersonalUpdateDeps {
  current: string;
  releases(): Promise<unknown>;
  /** One message to the agent program, its answer back. */
  native(message: { type: "stage"; tag: string } | { type: "apply"; version: string }): Promise<unknown>;
}

export class PersonalUpdates {
  #staged: string | undefined;

  constructor(private readonly deps: PersonalUpdateDeps) {}

  /** The version waiting to be swapped in, if any. */
  get staged(): string | undefined {
    return this.#staged;
  }

  /** Looks for a newer release and has it unpacked; its version once it's ready to swap in. */
  async check(): Promise<string | undefined> {
    const newest = newestPersonal(await this.deps.releases());
    if (!newest || !newer(newest.version, this.#staged ?? this.deps.current)) return undefined;
    const reply = (await this.deps.native({ type: "stage", tag: newest.tag })) as { ok?: unknown; version?: unknown };
    if (reply?.ok !== true || reply.version !== newest.version) return undefined;
    this.#staged = newest.version;
    return newest.version;
  }

  /** Swaps the unpacked version in; the caller reloads the extension after. */
  async apply(): Promise<boolean> {
    if (!this.#staged) return false;
    const reply = (await this.deps.native({ type: "apply", version: this.#staged })) as { ok?: unknown };
    return reply?.ok === true;
  }
}
