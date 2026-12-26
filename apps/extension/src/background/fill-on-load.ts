// Fill on load (docs/fill-on-load.md): the one login a page may be filled with unasked.

import { isSameHost } from "@app/protocol";
import type { LoginRef } from "../accounts/registry.ts";

/**
 * The login to fill a page of `hostname` with, if there is exactly one and it's saved for this very
 * host: none of a sibling subdomain, a related domain, or a parent or subdomain, and not one among
 * several.
 */
export function loneLogin(logins: readonly LoginRef[], hostname: string): LoginRef | undefined {
  const [only] = logins;
  if (logins.length !== 1 || !only || only.elsewhere) return undefined;
  return only.site === undefined || isSameHost(only.site, hostname) ? only : undefined;
}
