// System document slots (ADR-0016; Analytics spec §2): platform-owned
// injection points into the THEME-OWNED public HTML document. The injection
// mechanics are generic (`injectAfterOpeningTag`); what rides in them is the
// analytics render plan. Applied only to public surfaces (live route, public
// 404, public search) — never to previews, Admin, API or maintenance.
import type { SystemDocumentInjection } from "@pcms/analytics";
import type { ApplicationServices } from "@pcms/api";
import { analyticsInjectionFor } from "@pcms/api";
import { injectAfterOpeningTag, type PublicCspMode } from "@pcms/core";
import { publicSecurityHeaders, type ThemeCspDeclaration } from "./public-headers.js";

export interface AnalyticsPageSurface {
  readonly pageId: string;
  readonly pageType: string;
  readonly locale: string;
  readonly isSearch?: boolean;
  readonly isNotFound?: boolean;
}

/** Null when analytics is disabled/failing — zero traces (spec §13). */
export function analyticsPageInjection(
  application: ApplicationServices,
  page: AnalyticsPageSurface,
): SystemDocumentInjection | null {
  try {
    return analyticsInjectionFor(application, {
      siteKey: application.defaultSiteKey,
      pageId: page.pageId,
      pageType: page.pageType,
      locale: page.locale,
      isSearch: page.isSearch === true,
      isNotFound: page.isNotFound === true,
    });
  } catch {
    return null;
  }
}

/** Guards on real documents: fragments never enter non-HTML payloads. */
export function applySystemSlots(html: string, injection: SystemDocumentInjection | null): string {
  if (injection === null || !html.includes("<html")) return html;
  let out = injectAfterOpeningTag(html, "head", injection.headEarlyHtml);
  out = injectAfterOpeningTag(out, "body", injection.bodyStartHtml);
  return out;
}

// Public dispatch also serves guest-specific documents (orders, carts, accounts).
// Require explicit indexing and exclude URLs that could carry access credentials.
// Never pass the request URL or the view model to the analytics planner.
export function extensionViewDocument(
  application: ApplicationServices,
  html: string,
  view: {
    pageId: string;
    locale: string;
    publicRead: boolean;
    robots: string | null;
    url: string;
    csp: ThemeCspDeclaration | undefined;
    styleHash: string;
    mode: PublicCspMode | undefined;
  },
) {
  const robots = typeof view.robots === "string" ? view.robots.toLowerCase().split(/[\s,]+/) : [];
  const params = new URL(view.url, "http://local").searchParams;
  const eligible =
    view.publicRead &&
    robots.includes("index") &&
    !robots.includes("noindex") &&
    !robots.includes("none") &&
    [...params.keys()].every((key) =>
      /^(?:utm_(?:source|medium|campaign|term|content)|yclid|gclid)$/i.test(key),
    );
  const injection = eligible
    ? analyticsPageInjection(application, {
        pageId: view.pageId,
        pageType: "extension_view",
        locale: view.locale,
      })
    : null;
  return {
    html: applySystemSlots(html, injection),
    headers: publicSecurityHeaders(view.csp, [view.styleHash], injection ?? undefined, view.mode),
  };
}
