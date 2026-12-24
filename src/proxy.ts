// Host isolation (ARCH-3, SEC-21): every request is checked against the host resolver
// before any route renders. A refusal is a 404, the same for every reason, so a host never
// reveals routes that belong to another host: a browser that opens the address gets the host's
// fixed "Halaman tidak ditemukan" (src/lib/not-found-page.ts), every other request no body.
//
// Vendor console (SEC-21): every response on the vendor host carries a strict CSP with a
// fresh nonce (no inline script or style runs without it; Next.js reads the nonce from the
// request's CSP header and stamps its own scripts), no framing, no plugins, and same-origin
// forms only. Server Actions resolve by action id regardless of path — as a Next-Action
// fetch or as a progressive-enhancement multipart/urlencoded form POST — so the vendor
// host accepts no state-changing request except to its own auth API, and never a
// Next-Action or form-encoded body there either. Console writes (T-023) go to the JSON
// routes under /vendor/api/console/: POST with application/json only (a cross-site form
// cannot send it without a CORS preflight, which is never answered), and the route
// checks Origin again.
import type pg from "pg";
import { NextResponse, type NextRequest } from "next/server";
import {
  bookingTurnstileCsp,
  eligibleTargetFromPath,
  normalizeActivePixelConfig,
  publicBaseCsp,
  resolveBookingHostCsp,
} from "./app/(public)/_pixel-policy";
import { APP_GROUP_ROLE } from "./db/rls/context";
import { openAppPool } from "./db/rls/pool";
import { appAlias, type HostConfig, hostConfigFromEnv, hostKind, resolveRequest, SITE_API, SITE_ROUTE, siteRoute } from "./lib/hosts";
import { notFoundDocument } from "./lib/not-found-page";
import { PAGE_HEADER } from "./lib/return-to";
import { resolvePublicSiteBySlug } from "./modules/public-site";

let cachedProxyPoolUrl: string | undefined;
let cachedProxyPool: Promise<pg.Pool> | undefined;
function proxyAppPool(url: string): Promise<pg.Pool> {
  if (cachedProxyPool && cachedProxyPoolUrl === url) return cachedProxyPool;
  const previous = cachedProxyPool;
  cachedProxyPoolUrl = url;
  const next = openAppPool({ connectionString: url, max: 2 }, APP_GROUP_ROLE, "proxy").catch((err) => {
    if (cachedProxyPool === next) {
      cachedProxyPool = undefined;
      cachedProxyPoolUrl = undefined;
    }
    throw err;
  });
  cachedProxyPool = next;
  if (previous) void previous.then((p) => p.end()).catch(() => {});
  return next;
}

// Read once per process. Outside production the three hosts default to loopback names
// (browsers resolve *.localhost to 127.0.0.1); production must configure all three
// (ARCH-9) and a bad configuration fails every request closed (500) until fixed. The site
// host exists only when SITE_HOST is set, there too (DEC-219).
let cached: HostConfig | undefined;
function config(): HostConfig {
  if (cached) return cached;
  const env = process.env;
  if (env.NODE_ENV !== "production" && !env.APP_HOST && !env.BOOKING_HOST && !env.VENDOR_HOST) {
    const port = env.PORT ?? "3000";
    cached = hostConfigFromEnv({
      APP_HOST: `localhost:${port}`,
      BOOKING_HOST: `booking.localhost:${port}`,
      VENDOR_HOST: `vendor.localhost:${port}`,
      SITE_HOST: env.SITE_HOST,
    });
  } else {
    cached = hostConfigFromEnv(env);
  }
  return cached;
}

const SANDBOXED_APP_PREFIXES = [
  "/keuangan/biaya/bukti/",
  "/privasi/bukti/",
  "/kepatuhan/berkas/",
  "/pasien/foto/", // HYG-AUDIT-43: clinical photos and documents (per-load audited)
];

// Exactly the image the media route serves (src/modules/public-site/media.ts SLUG and FILE rules): any deeper, shorter or malformed
// /media/public/ path is a 404 page and keeps the normal booking headers, CSP included.
const PUBLIC_MEDIA_PATH = /^\/media\/public\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\/[0-9a-f]{64}\.(?:jpg|jpeg|png|webp)$/;

export function appCsp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function vendorCsp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function refuse(request: NextRequest) {
  const headers = new Headers({ "cache-control": "no-store", "x-host-policy": "refused" });
  const host = hostKind(config(), request.headers.get("host"));
  const opened = (request.method === "GET" || request.method === "HEAD") && (request.headers.get("accept") ?? "").includes("text/html");
  if (!host || !opened || request.headers.has("next-action")) return new NextResponse(null, { status: 404, headers });
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("content-security-policy", `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  return new NextResponse(request.method === "HEAD" ? null : notFoundDocument(host, nonce), { status: 404, headers });
}

function mediaTypeOf(contentType: string | null): string {
  return (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

export async function proxy(request: NextRequest) {
  const refused = () => refuse(request);
  // G-23: the vendor host's bare root opens the console instead of an empty 404 (the booking host's root stays refused).
  if (request.nextUrl.pathname === "/" && hostKind(config(), request.headers.get("host")) === "vendor") {
    return NextResponse.redirect(new URL("/vendor", request.url), 308);
  }
  // Words people type for the sign-in (/login, /lupa-password): the app host leads them to the real page.
  const alias = request.method === "GET" && hostKind(config(), request.headers.get("host")) === "app" ? appAlias(request.nextUrl.pathname) : undefined;
  if (alias) return NextResponse.redirect(new URL(alias, request.url), 308);
  const decision = resolveRequest(config(), request.headers.get("host"), request.nextUrl.pathname);
  if (!decision.allow) return refused();
  const method = request.method.toUpperCase();
  const mediaType = mediaTypeOf(request.headers.get("content-type"));
  if (decision.host === "booking") {
    // DEC-117 Row 1 P1: BOOKING_HOST never dispatches Next.js Server Actions (neither Next-Action
    // fetch nor progressive-enhancement form POST to page routes). Legitimate public writes live
    // exclusively on explicit route handlers under /api/v1/public/ and /api/v1/webhooks/payment.
    const pathname = request.nextUrl.pathname;
    const isBookingWriteApi =
      pathname.startsWith("/api/v1/public/") ||
      pathname === "/api/v1/webhooks/payment" ||
      pathname.startsWith("/api/v1/webhooks/payment/");
    if (request.headers.has("next-action")) return refused();
    if (method !== "GET" && method !== "HEAD" && !isBookingWriteApi) return refused();
    // HYG-AUDIT-10: the public hero photo / logo route sets its own headers (content-hash name → immutable cache, a sandbox CSP,
    // no-store on 404). It reads no cookie and renders no HTML, so the page CSP / no-store / Vary below must not overwrite them
    // (Next keeps a header the proxy already set). GET/HEAD only (above).
    if (PUBLIC_MEDIA_PATH.test(pathname)) {
      const response = NextResponse.next();
      response.headers.set("referrer-policy", "no-referrer");
      return response;
    }
    // H-02c / SEC-4 / ARCH-3 / PR-39 (T-123 Finding #3, T-127 r2 Finding #3):
    // Single final CSP + strict no-store + security headers on every BOOKING_HOST response.
    // Non-eligible routes (/{slug}/cabang directory, /perawatan, /dokter, /booking, /aftercare, /kebijakan-*)
    // ALWAYS receive strict 'self'-only CSP with zero DB lookup.
    // Eligible routes (/{slug} home and /{slug}/cabang/{branch} detail) with a valid signed "terima" cookie
    // re-verify the live pixelConfigFingerprint before unlocking provider origins — failing closed to strict CSP
    // on pixel ID rotation, unpublish, suspension, or missing DB.
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
    const cookieHeader = request.headers.get("cookie");
    const pre = resolveBookingHostCsp({
      pathname: request.nextUrl.pathname,
      cookieHeader,
      nonce,
    });
    let csp = pre.csp;
    if (pre.consentedProviders) {
      const target = eligibleTargetFromPath(request.nextUrl.pathname);
      if (!target || !process.env.APP_DATABASE_URL) {
        csp = publicBaseCsp(nonce);
      } else {
        try {
          const site = await resolvePublicSiteBySlug(
            target.slug,
            await proxyAppPool(process.env.APP_DATABASE_URL),
          );
          const routeVisible =
            site.state === "published" &&
            (target.kind === "home" ||
              (site.dto.sections.branches && site.dto.branches.some((b) => b.slug === target.branchSlug)));
          const liveConfig = routeVisible
            ? normalizeActivePixelConfig({
                metaPixelId: site.metaPixelId,
                gaMeasurementId: site.gaMeasurementId,
                revision: site.pixelConfigRevision,
              })
            : null;
          csp = resolveBookingHostCsp({
            pathname: request.nextUrl.pathname,
            cookieHeader,
            nonce,
            liveConfig,
          }).csp;
        } catch {
          csp = publicBaseCsp(nonce);
        }
      }
    }
    const forwarded = new Headers(request.headers);
    forwarded.set("content-security-policy", csp);
    forwarded.set("x-nonce", nonce);
    const response = NextResponse.next({ request: { headers: forwarded } });
    response.headers.set("content-security-policy", csp);
    response.headers.set("cache-control", "private, no-store");
    response.headers.set("cdn-cache-control", "no-store");
    response.headers.set("vary", "Cookie");
    response.headers.set("x-content-type-options", "nosniff");
    response.headers.set("referrer-policy", "no-referrer");
    return response;
  }
  if (decision.host === "site") {
    // HYG-AUDIT-93 (DEC-219): KlinikMu's own site. Pages: no Server Action and no write, so a form can never post to a page
    // (the one write is the Ajukan Demo endpoint below). Each page is rewritten to its route under src/app/klinikmu (same
    // origin, so Next serves it internally) with a fresh nonce CSP; no-store, because the nonce is per response and must
    // never be cached.
    // Internal only while the server's HOSTNAME is one Next does not rename (0.0.0.0, localhost): with a loopback IP
    // such as 127.0.0.1 Next sends the rewrite out as a request to the app host, which refuses /klinikmu (DEC-219), so
    // the startup check refuses that pair: every request answers 500 (src/lib/hosts.ts siteHostnameError).
    const pathname = request.nextUrl.pathname;
    if (pathname.startsWith("/_next/static/")) {
      const response = NextResponse.next();
      response.headers.set("x-content-type-options", "nosniff");
      return response;
    }
    // HYG-AUDIT-94: the Ajukan Demo endpoint is the site's one write: POST only, never a Server Action, served as is (its route
    // handler checks the origin, the media type and the size, and answers JSON or a 303 back to the form; it renders no HTML).
    if (pathname === SITE_API) {
      if (request.headers.has("next-action") || method !== "POST") return refused();
      const response = NextResponse.next();
      response.headers.set("cache-control", "private, no-store");
      response.headers.set("x-content-type-options", "nosniff");
      response.headers.set("referrer-policy", "no-referrer");
      response.headers.set("strict-transport-security", "max-age=31536000");
      return response;
    }
    const route = siteRoute(pathname);
    if (!route || request.headers.has("next-action") || (method !== "GET" && method !== "HEAD")) return refused();
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
    // HYG-AUDIT-94: the form page alone admits Turnstile's loader and challenge frame, and only with a site key (as the booking
    // page, DEC-138 (5)); every other site page keeps the strict policy.
    const turnstile = route === `${SITE_ROUTE}/ajukan-demo` && Boolean(process.env.TURNSTILE_SITE_KEY?.trim());
    const csp = turnstile ? bookingTurnstileCsp(nonce) : publicBaseCsp(nonce);
    const forwarded = new Headers(request.headers);
    forwarded.set("content-security-policy", csp);
    forwarded.set("x-nonce", nonce);
    const target = request.nextUrl.clone();
    target.pathname = route;
    const response = NextResponse.rewrite(target, { request: { headers: forwarded } });
    response.headers.set("content-security-policy", csp);
    response.headers.set("cache-control", "private, no-store");
    response.headers.set("cdn-cache-control", "no-store");
    response.headers.set("x-content-type-options", "nosniff");
    response.headers.set("referrer-policy", "no-referrer");
    // No includeSubDomains: the site may sit on the apex domain, whose other names are not this app's to pin.
    response.headers.set("strict-transport-security", "max-age=31536000");
    response.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    return response;
  }
  if (decision.host === "app") {
    const pathname = request.nextUrl.pathname;
    if (pathname.startsWith("/_next/static/")) {
      const response = NextResponse.next();
      response.headers.set("x-content-type-options", "nosniff");
      return response;
    }
    const lowerPath = pathname.toLowerCase();
    const sandboxed = SANDBOXED_APP_PREFIXES.some((p) => lowerPath.startsWith(p));
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
    const csp = sandboxed ? "default-src 'none'; sandbox" : appCsp(nonce);
    const forwarded = new Headers(request.headers);
    forwarded.set("content-security-policy", csp);
    if (!sandboxed) forwarded.set("x-nonce", nonce);
    // The address of this page for the way back after a sign-in (lib/return-to.ts signInFor). Always set here, never taken from the browser.
    const page = request.nextUrl.clone();
    page.searchParams.delete("_rsc");
    forwarded.set(PAGE_HEADER, page.pathname + page.search);
    const response = NextResponse.next({ request: { headers: forwarded } });
    response.headers.set("content-security-policy", csp);
    response.headers.set("x-content-type-options", "nosniff");
    response.headers.set("referrer-policy", "no-referrer");
    response.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
    response.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    response.headers.set("cache-control", "private, no-store");
    return response;
  }
  if (decision.host !== "vendor") return NextResponse.next();
  const authApi = request.nextUrl.pathname.startsWith("/vendor/api/auth/");
  const consoleApi = request.nextUrl.pathname.startsWith("/vendor/api/console/");
  if (request.headers.has("next-action")) return refused();
  if (method !== "GET" && method !== "HEAD" && !authApi && !(consoleApi && method === "POST")) return refused();
  if (authApi && (mediaType === "multipart/form-data" || mediaType === "application/x-www-form-urlencoded")) return refused();
  if (consoleApi && mediaType !== "application/json") return refused();
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const csp = vendorCsp(nonce);
  const forwarded = new Headers(request.headers);
  forwarded.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers: forwarded } });
  response.headers.set("content-security-policy", csp);
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  response.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  response.headers.set("cache-control", "no-store");
  return response;
}
