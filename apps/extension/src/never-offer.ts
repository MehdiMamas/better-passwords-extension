// Sites where the extension never offers or fills anything (the setting neverOfferOn): an entry
// covers its host and every subdomain of it.

/** The most entries the list keeps: it follows the profile, whose storage allows 8 KB a setting. */
export const MAX_NEVER_OFFER = 200;

/** A host as the list keeps it: lower case, without a trailing dot (`example.com.` is `example.com`). */
export const normalizeHost = (host: string): string => host.trim().toLowerCase().replace(/\.$/, "");

/** Whether `hostname` is on the list. */
export function neverOffersOn(sites: readonly string[], hostname: string): boolean {
  const host = normalizeHost(hostname);
  return sites.some((entry) => {
    const site = normalizeHost(entry);
    return site !== "" && (host === site || host.endsWith(`.${site}`));
  });
}

/** The list with `hostname` added (once). */
export const withNeverOffer = (sites: readonly string[], hostname: string): string[] => [
  ...new Set([...sites.map(normalizeHost), normalizeHost(hostname)].filter(Boolean)),
];

/** The list without any entry that covers `hostname`: offered there again. */
export const withoutNeverOffer = (sites: readonly string[], hostname: string): string[] =>
  sites.filter((site) => !neverOffersOn([site], hostname));
