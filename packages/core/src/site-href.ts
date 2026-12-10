const SITE_ORIGIN = "https://site.invalid";

/** A path from the current site's root, with an optional query and fragment. */
export function isSiteRootedHref(href: string): boolean {
  if (!href.startsWith("/") || href.startsWith("//") || /[\\\s\p{Cc}]/u.test(href)) return false;
  return URL.parse(href, SITE_ORIGIN)?.origin === SITE_ORIGIN;
}
