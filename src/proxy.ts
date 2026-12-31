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
//
// Clinic hosts (DOM-1 to DOM-6): any host that is none of ours is asked for in the database by its
// name alone. Only a clinic's main address answers; its other addresses lead there, and everything
// else gets the one neutral 404 (clinicSite below).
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
import { cameraPolicy } from "./lib/camera-test";
import { appAlias, clinicRoute, type HostConfig, hostConfigFromEnv, hostKind, isPublicSitePath, resolveRequest, SITE_API, SITE_ROUTE, siteRoute } from "./lib/hosts";
import { notFoundDocument, type Page } from "./lib/not-found-page";
import { PAGE_HEADER } from "./lib/return-to";
import { resolvePublicSiteBySlug, type ResolvedPublicSite } from "./modules/public-site";
import { type ClinicHost, clinicHostName, clinicSiteConfig, finalDot, mainOrigin, PROBE_NONCE, PROBE_PATH, probeAnswer, resolveHostName } from "./modules/public-site/hosts";
import { sitePageShown } from "./modules/public-site/shown";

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
  "/saya/foto/", // 0636: photos of staff and products
  "/saya/uji-kamera/foto/", // DEC-436: the camera test (staging and local)
  "/masuk/klinik/", // 0647: logo and icons of a clinic on its sign-in pages
  "/pasien/foto/", // HYG-AUDIT-43: clinical photos and documents (per-load audited)
  // Next keeps the header set here over the one of the route, so every address that serves a file somebody sent stands in this list.
  "/pasien/hasil/gambar/",
  "/cek-online/foto/",
  "/keluhan/foto/",
  "/pesan/foto/",
  "/keuangan/kas-kecil/slip/",
  "/kepatuhan/dokumen/berkas/",
  "/logbook/alat/berkas/",
  "/pembelian/aturan-obat/berkas/",
  "/pembelian/transfer/berkas/",
  "/pembelian/utang/berkas/",
  "/situs/pratinjau/berkas/",
  "/staf/berkas/",
  "/staf/bukti/",
  "/stok/item/berkas/",
];

// The preview of the clinic's own site stands in a frame of Situs Klinik > Tampilan; no other page of the app may be framed, and that one only by us.
const FRAMED = "/situs/pratinjau";
const framed = (path: string) => path === FRAMED || path.startsWith(`${FRAMED}/`);

export function appCsp(nonce: string, ownFrame = false): string {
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
    `frame-ancestors ${ownFrame ? "'self'" : "'none'"}`,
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

// `as`: whose page. An unknown name gets the patients' page, so it looks the same as a clinic that is not there.
function refuse(request: NextRequest, as?: Page) {
  const status = as === "busy" ? 503 : 404;
  const headers = new Headers({ "cache-control": "no-store", ...(status === 503 ? { "retry-after": "60" } : { "x-host-policy": "refused" }) });
  const host = as ?? hostKind(config(), request.headers.get("host")) ?? "booking";
  const opened = (request.method === "GET" || request.method === "HEAD") && (request.headers.get("accept") ?? "").includes("text/html");
  if (!opened || request.headers.has("next-action")) return new NextResponse(null, { status, headers });
  const nonce = newNonce();
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("content-security-policy", `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  return new NextResponse(request.method === "HEAD" ? null : notFoundDocument(host, nonce), { status, headers });
}

function mediaTypeOf(contentType: string | null): string {
  return (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

const newNonce = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
function withCsp(request: NextRequest, csp: string, nonce: string): Headers {
  const forwarded = new Headers(request.headers);
  forwarded.set("content-security-policy", csp);
  forwarded.set("x-nonce", nonce);
  return forwarded;
}
// H-02c / SEC-4 / ARCH-3: one final CSP, strict no-store and the security headers on every page a patient opens.
function publicHeaders(response: NextResponse, csp: string): NextResponse {
  response.headers.set("content-security-policy", csp);
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("cdn-cache-control", "no-store");
  response.headers.set("vary", "Cookie");
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "no-referrer");
  return response;
}

const isRead = (request: NextRequest) => request.method === "GET" || request.method === "HEAD";
// Sign-in shortcuts can arrive with a private query. Drop it and keep the redirect itself out of caches.
const entryRedirect = (request: NextRequest, path: string) =>
  NextResponse.redirect(new URL(path, request.url), {
    status: 308,
    headers: {
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "strict-transport-security": "max-age=31536000; includeSubDomains",
    },
  });

const askDatabase = () => {
  const url = process.env.APP_DATABASE_URL;
  if (!url) throw new Error("APP_DATABASE_URL is not set");
  return proxyAppPool(url);
};
// Never stored by a browser (DOM-6): one that kept a 308 would go on to a broken domain after the subdomain serves again. The target host comes from the
// table and `path` is one clinicRoute accepted (decoded, so it is encoded again), so this leads nowhere else.
const lead = (clinic: ClinicHost, path: string, search: string) =>
  new NextResponse(null, {
    status: clinic.broken ? 307 : 308,
    headers: { location: mainOrigin(clinic.main) + path.split("/").map(encodeURIComponent).join("/") + search, "cache-control": "no-store", "cdn-cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" },
  });
// The database did not answer: never a clinic by default, and nothing a cache may keep.
const unavailable = (request: NextRequest) => refuse(request, "busy");

// The old address of a clinic's page on the booking host, /{slug}/...: printed QR codes and links already sent keep working (DOM-6).
async function oldAddress(request: NextRequest, path: string): Promise<NextResponse> {
  if (!isRead(request) || request.headers.has("next-action")) return refuse(request);
  const slug = path.split("/")[1];
  let clinic: ClinicHost | null;
  try {
    clinic = await resolveHostName({ kind: "sub", name: slug }, await askDatabase());
  } catch {
    return unavailable(request);
  }
  const route = clinic?.serves ? clinicRoute(path.slice(slug.length + 1) || "/", clinic.slug) : undefined;
  return clinic && route ? lead(clinic, route.path, request.nextUrl.search) : refuse(request);
}

async function clinicSite(request: NextRequest): Promise<NextResponse> {
  const refused = () => refuse(request, "booking");
  const at = clinicHostName(request.headers.get("host"), clinicSiteConfig());
  if (!at) return refused();
  let clinic: ClinicHost | null;
  try {
    clinic = await resolveHostName(at, await askDatabase());
  } catch {
    return unavailable(request);
  }
  if (!clinic) return refused();
  const { pathname, search, searchParams } = request.nextUrl;
  // The probe reads no clinic data and answers before the name serves: it is what lets a name become active (DOM-5).
  if (pathname === PROBE_PATH) {
    const secret = clinicSiteConfig().probeSecret;
    const nonce = searchParams.get("n") ?? "";
    if (!secret || request.method !== "GET" || clinic.kind !== "own" || clinic.hostState === "waiting" || !PROBE_NONCE.test(nonce)) return refused();
    return new NextResponse(probeAnswer(secret, nonce, clinic.name, clinic.row), {
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  }
  if ((!clinic.serves && !clinic.broken) || request.headers.has("next-action")) return refused();
  const slug = clinic.slug;
  let resolvedSite: ResolvedPublicSite | undefined;
  const getSite = async () => (resolvedSite ??= await resolvePublicSiteBySlug(slug, await askDatabase()));
  // A wrong path of a published clinic leads back to its home; any other clinic looks like one that is not there. Only a page someone opens is worth the read.
  const missing = async () => {
    if (!isRead(request) || !(request.headers.get("accept") ?? "").includes("text/html")) return refused();
    try {
      return refuse(request, (await getSite()).state === "published" ? "clinic" : "booking");
    } catch {
      return unavailable(request);
    }
  };
  const route = clinicRoute(pathname, clinic.slug);
  if (!route) return missing();
  if ((!isRead(request) && !(route.kind === "api" && request.method === "POST"))) return refused();
  if (!clinic.isMain || finalDot(request.headers.get("host"))) return isRead(request) && route.kind !== "api" ? lead(clinic, route.path, search) : refused();
  const strict = clinic.kind === "sub" ? "max-age=31536000" : "max-age=604800"; // a clinic that takes its domain elsewhere is not locked in for a year
  if (route.kind === "asset") {
    const response = NextResponse.next();
    response.headers.set("x-content-type-options", "nosniff");
    return response;
  }
  // HYG-AUDIT-10: the photo routes set their own headers (content-hash name -> immutable cache, a sandbox CSP, no-store on 404). They read no cookie and
  // render no HTML, so the page headers must not overwrite them (Next keeps a header the proxy already set).
  if (route.kind === "media") {
    const response = NextResponse.next();
    response.headers.set("referrer-policy", "no-referrer");
    return response;
  }
  // A treatment, doctor, branch or section this clinic does not show: a real 404, which a streamed page can no longer send.
  if (route.kind === "page") {
    const [, area] = route.path.split("/");
    try {
      if ((area === "perawatan" || area === "dokter" || area === "cabang") && !(await sitePageShown(clinic.slug, route.path, await askDatabase(), await getSite()))) {
        return missing();
      }
    } catch {
      return unavailable(request);
    }
  }
  // PR-39 (T-123 Finding #3, T-127 r2 Finding #3): the CSP is decided from the clinic of the host and the page, never from what the address claims.
  // Only the home and a branch page with a valid signed "terima" cookie may widen it, and only after the live pixel settings are read again: failing
  // closed to the strict policy on a changed pixel id, an unpublished or suspended clinic, or a database error.
  const nonce = newNonce();
  const cookieHeader = request.headers.get("cookie");
  const pre = resolveBookingHostCsp({ pathname: route.to, cookieHeader, nonce });
  let csp = pre.csp;
  if (pre.consentedProviders) {
    const target = eligibleTargetFromPath(route.to);
    try {
      const site = await getSite();
      const routeVisible =
        target !== null &&
        site.state === "published" &&
        (target.kind === "home" || (site.dto.sections.branches && site.dto.branches.some((b) => b.slug === target.branchSlug)));
      const liveConfig = routeVisible
        ? normalizeActivePixelConfig({ metaPixelId: site.metaPixelId, gaMeasurementId: site.gaMeasurementId, revision: site.pixelConfigRevision })
        : null;
      csp = resolveBookingHostCsp({ pathname: route.to, cookieHeader, nonce, liveConfig }).csp;
    } catch {
      csp = publicBaseCsp(nonce);
    }
  }
  const headers = withCsp(request, csp, nonce);
  let response: NextResponse;
  if (route.to === route.path) {
    response = NextResponse.next({ request: { headers } });
  } else {
    // Internal rewrite, as the site's below: the route folders keep /{slug}, the visitor never sees it.
    const to = request.nextUrl.clone();
    to.pathname = route.to;
    response = NextResponse.rewrite(to, { request: { headers } });
  }
  publicHeaders(response, csp);
  response.headers.set("strict-transport-security", strict);
  if (process.env.DEPLOY_ENV !== "production") response.headers.set("x-robots-tag", "noindex, nofollow");
  return response;
}

export async function proxy(request: NextRequest) {
  const refused = () => refuse(request);
  const own = hostKind(config(), request.headers.get("host"));
  if (!own) return clinicSite(request);
  if (own === "booking" && isPublicSitePath(request.nextUrl.pathname)) return oldAddress(request, request.nextUrl.pathname);
  // G-23: the vendor host's bare root opens the console instead of an empty 404 (the booking host's root stays refused).
  if (request.nextUrl.pathname === "/" && own === "vendor") {
    if (!isRead(request) || request.headers.has("next-action")) return refused();
    return entryRedirect(request, "/vendor");
  }
  // Words people type for the sign-in (/login, /lupa-password): the app host leads them to the real page.
  const alias = request.method === "GET" && own === "app" ? appAlias(request.nextUrl.pathname) : undefined;
  if (alias) return entryRedirect(request, alias);
  const decision = resolveRequest(config(), request.headers.get("host"), request.nextUrl.pathname);
  if (!decision.allow) return refused();
  const method = request.method.toUpperCase();
  const mediaType = mediaTypeOf(request.headers.get("content-type"));
  if (decision.host === "booking") {
    // DEC-117 Row 1 P1: BOOKING_HOST never dispatches Next.js Server Actions (neither Next-Action
    // fetch nor progressive-enhancement form POST to page routes). Its writes live exclusively on
    // explicit route handlers under /api/v1/public/aftercare and /api/v1/webhooks/payment.
    const pathname = request.nextUrl.pathname;
    if (request.headers.has("next-action")) return refused();
    if (method !== "GET" && method !== "HEAD" && !pathname.startsWith("/api/v1/")) return refused();
    if (pathname.startsWith("/_next/static/")) {
      const response = NextResponse.next();
      response.headers.set("x-content-type-options", "nosniff");
      return response;
    }
    const nonce = newNonce();
    const csp = publicBaseCsp(nonce);
    return publicHeaders(NextResponse.next({ request: { headers: withCsp(request, csp, nonce) } }), csp);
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
    const nonce = newNonce();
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
    if (process.env.DEPLOY_ENV !== "production") response.headers.set("x-robots-tag", "noindex, nofollow");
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
    const nonce = newNonce();
    const csp = sandboxed ? "default-src 'none'; sandbox" : appCsp(nonce, framed(pathname));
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
    response.headers.set("permissions-policy", `${cameraPolicy(pathname, process.env.DEPLOY_ENV)}, microphone=(), geolocation=(), payment=(), usb=()`);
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
  const nonce = newNonce();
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
