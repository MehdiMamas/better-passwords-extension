// The convenience the CLI and the MCP server share: find the tab and the login by what the caller
// knows (an origin, maybe a username), and say what is missing when it is ambiguous. The extension
// still checks everything; this only fills in the arguments a person would not want to look up.

import type { Call, Reply } from "./client.ts";

export interface Target {
  origin: string;
  profile?: string | undefined;
  tabId?: number | undefined;
}

export const withProfile = (r: Record<string, unknown>, profile?: string) =>
  profile === undefined ? r : { ...r, profile };
const list = (r: Reply, key: string): Record<string, unknown>[] =>
  Array.isArray(r[key]) ? r[key].filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null) : [];

/** The tab to use: the one given, or the only tab on `origin`. */
export async function resolveTab(call: Call, t: Target): Promise<number | Reply> {
  if (t.tabId !== undefined) return t.tabId;
  const r = await call(withProfile({ op: "tabs" }, t.profile));
  if (!r.ok) return r;
  const tabs = list(r, "tabs").filter((tab) => tab.origin === t.origin);
  const [only] = tabs;
  if (only === undefined) return { ok: false, error: "no_tab" };
  if (tabs.length > 1) return { ok: false, error: "choose_tab", tabs };
  return typeof only.tabId === "number" ? only.tabId : { ok: false, error: "bad_reply" };
}

export async function logins(call: Call, t: Target): Promise<Reply> {
  const tabId = await resolveTab(call, t);
  if (typeof tabId !== "number") return tabId;
  return call(withProfile({ op: "logins", origin: t.origin, tabId }, t.profile));
}

/** Arms the tab for one passkey sign-in: the caller then clicks the site's own passkey button. */
export async function passkey(call: Call, t: Target): Promise<Reply> {
  const tabId = await resolveTab(call, t);
  if (typeof tabId !== "number") return tabId;
  return call(withProfile({ op: "passkey", origin: t.origin, tabId }, t.profile));
}

export async function signIn(
  call: Call,
  t: Target & { username?: string | undefined; choice?: string | undefined },
): Promise<Reply> {
  const tabId = await resolveTab(call, t);
  if (typeof tabId !== "number") return tabId;
  let choice = t.choice;
  if (choice === undefined) {
    const r = await call(withProfile({ op: "logins", origin: t.origin, tabId }, t.profile));
    if (!r.ok) return r;
    const all = list(r, "logins");
    const matches = t.username === undefined ? all : all.filter((l) => l.username === t.username);
    const [one] = matches;
    if (one === undefined) return { ok: false, error: "no_login" };
    if (matches.length > 1) return { ok: false, error: "choose_login", usernames: matches.map((l) => l.username) };
    if (typeof one.choice !== "string") return { ok: false, error: "bad_reply" };
    choice = one.choice;
  }
  return call(withProfile({ op: "sign_in", origin: t.origin, tabId, choice }, t.profile));
}
