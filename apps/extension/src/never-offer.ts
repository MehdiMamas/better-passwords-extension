// Sites where the extension never offers or fills anything (the setting neverOfferOn): an entry
// covers its host and every subdomain of it.

/** Whether `hostname` is on the list. */
export function neverOffersOn(sites: readonly string[], hostname: string): boolean {
  const host = hostname.toLowerCase();
  return sites.some((site) => host === site || host.endsWith(`.${site}`));
}

/** The list with `hostname` added (once). */
export const withNeverOffer = (sites: readonly string[], hostname: string): string[] => [
  ...new Set([...sites, hostname.toLowerCase()]),
];

/** The list without any entry that covers `hostname`: offered there again. */
export const withoutNeverOffer = (sites: readonly string[], hostname: string): string[] =>
  sites.filter((site) => !neverOffersOn([site], hostname));
