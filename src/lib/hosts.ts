// Host resolver (ARCH-3, ARCH-11, ARCH-12, SEC-21, API-1). Each environment has three
// hostnames from configuration (ARCH-9): APP_HOST (staff, clinical, staff API, Meta
// webhooks; DNS-only), BOOKING_HOST (public site, booking, OTP, payment webhooks;
// Cloudflare-proxied) and VENDOR_HOST (vendor console), plus the optional SITE_HOST
// (KlinikMu's own site, HYG-AUDIT-93, DEC-219; unset = no site). Every host serves only the
// path prefixes listed for it; any other path, and any unknown host, is refused. Allow-lists
// fail closed: a new staff page is never reachable on the booking host by accident.

export type HostKind = "app" | "booking" | "vendor" | "site";
export type HostConfig = { app: string; booking: string; vendor: string; site?: string };

// Framework assets every host needs. Nothing tenant-specific is served here. No /favicon.ico: the icons (src/lib/icons) are assets
// under /_next/static, and the bare path would fall through to the /{slug} route (HYG-AUDIT-97).
const SHARED = ["/_next/static/"];

// Clinic pages are served at the app host root with no URL prefix (15 §3), so the app
// host refuses the other hosts' paths and allows the rest whose first segment has the slug shape (every route folder
// has it). Any other first segment (/ads.txt, /.env, /wp_login, /Masuk) can only reach the public /{slug} routes, so it is
// refused (HYG-AUDIT-97): a root-level file needs its own entry in APP_FILES (the app host's manifest) or SHARED.
// "/media/public/": the public site's hero photo and logo (HYG-AUDIT-10, 0173), content-addressed images only.
const APP_FILES: readonly string[] = ["/manifest.webmanifest"];
const BOOKING_PREFIXES = ["/aftercare/", "/api/v1/public/", "/api/v1/webhooks/payment", "/media/public/"];
const VENDOR_PREFIXES = ["/vendor", "/api/v1/vendor/"];

// KlinikMu's own site on SITE_HOST (HYG-AUDIT-93, DEC-219): its pages and crawl files, exact paths only. The proxy
// rewrites each to its route under SITE_ROUTE (src/app/klinikmu), which no host serves directly: the segment is a
// reserved slug (so never a tenant's /{slug} on the booking host) and the app host refuses it, and the crawl files too.
export const SITE_ROUTE = "/klinikmu";
export const SITE_PAGES = ["/", "/keamanan", "/kebijakan-privasi", "/ajukan-demo"] as const;
const SITE_FILES: readonly string[] = ["/robots.txt", "/sitemap.xml"];
const SITE_PATHS: readonly string[] = [...SITE_PAGES, ...SITE_FILES];
// HYG-AUDIT-94: the Ajukan Demo form's endpoint, the site host's only write (src/proxy.ts: POST only, served as is, no rewrite).
// The form page and this endpoint belong to the site alone: "ajukan-demo" is a reserved slug (so the booking host refuses it as
// a /{slug}), and the app host refuses both explicitly (SITE_ONLY), with or without SITE_HOST.
export const SITE_API = "/api/v1/site/ajukan-demo";
const SITE_ONLY = ["/ajukan-demo", "/api/v1/site"];

// The internal route that renders a site path (one trailing slash allowed after a page name), or undefined.
export function siteRoute(path: string): string | undefined {
  const p = /^\/[^/]+\/$/.test(path) ? path.slice(0, -1) : path;
  if (!SITE_PATHS.includes(p)) return undefined;
  return p === "/" ? SITE_ROUTE : `${SITE_ROUTE}${p}`;
}

// Public site pages live at /{slug}/... on the booking host (17 §UX-51 route map). A slug
// is lower-case letters, digits and hyphens; only the listed public pages follow it.
const PUBLIC_PAGES = [
  "perawatan",
  "cabang",
  "dokter",
  "booking",
  "kebijakan-privasi",
  "syarat-ketentuan",
  "kebijakan-pembatalan",
];
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const DETAIL = /^[a-z0-9][a-z0-9-]{0,127}$/;
const DETAIL_PAGES = new Set(["perawatan", "cabang", "dokter"]);

// Clinic-app top-level segments (19 §2 menu tree and TASKS route folders). A tenant slug
// may never equal one of them, so /{slug} on the booking host cannot shadow a staff page.
export const RESERVED_SEGMENTS = new Set([
  "aftercare", "antrean", "api", "apotek", "audit", "ekspor", "hari-ini", "jadwal",
  "jadwal-staf", "kampanye", "kasir", "katalog", "keluhan", "kepatuhan", "keuangan",
  "komisi", "laporan", "layanan", "lead", "logbook", "masuk", "otomasi", "pasien",
  "pasienku", "pembelian", "pemeriksaan", "pendampingan", "pengaturan", "pengguna-akses",
  "pelimpahan", // 0231: Pelimpahan Tindakan
  "salinan-rekam-medis", // 0228: copies of a record that patients asked for
  "permintaan", "persetujuan", "persetujuan-tindakan", "pesan", "piutang", "privasi",
  "ringkasan", "ruang", "satusehat", "saya", "simulasi", "situs", "staf", "stok",
  "templat", "vendor", "verifikasi", "terkunci", "aktifkan-2fa", "dev", "undangan", "layar-antrean",
  "media", // HYG-AUDIT-10: /media/public/ (booking prefix) never sits beside a tenant slug
  "klinikmu", // HYG-AUDIT-93: the site's internal route folder (SITE_ROUTE), never a tenant slug
  "login", "signin", "sign-in", "lupa-password", "lupa-kata-sandi", "forgot-password", "reset-password", "daftar", "register", "signup", "sign-up", // ALIASES
  "ajukan-demo", // HYG-AUDIT-94: the site's application form, never a tenant /{slug} on the booking host
]);

// Words people type when they look for the sign-in. The app host sends them on (src/proxy.ts); every one is a reserved segment above, so no clinic can
// take it as its own address and catch people who mean the sign-in.
const ALIASES: Record<string, string> = {
  login: "/masuk", signin: "/masuk", "sign-in": "/masuk",
  "lupa-password": "/masuk/bantuan", "lupa-kata-sandi": "/masuk/bantuan", "forgot-password": "/masuk/bantuan", "reset-password": "/masuk/bantuan",
  daftar: "/masuk/bantuan", register: "/masuk/bantuan", signup: "/masuk/bantuan", "sign-up": "/masuk/bantuan",
};
export function appAlias(path: string): string | undefined {
  const word = /^\/([a-z-]+)\/?$/i.exec(path)?.[1]?.toLowerCase();
  return word !== undefined && Object.hasOwn(ALIASES, word) ? ALIASES[word] : undefined;
}

export function isPublicSitePath(path: string): boolean {
  const seg = path.split("/").slice(1);
  if (seg.at(-1) === "") seg.pop(); // trailing slash
  const [slug, page, detail, ...rest] = seg;
  if (!slug || !SLUG.test(slug) || RESERVED_SEGMENTS.has(slug) || rest.length > 0) return false;
  if (page === undefined) return true;
  if (!PUBLIC_PAGES.includes(page)) return false;
  if (detail === undefined) return true;
  return DETAIL_PAGES.has(page) && DETAIL.test(detail);
}

export type Decision = { allow: true; host: HostKind } | { allow: false; reason: string };

// "/x" matches /x and /x/...; "/x/" matches only /x/... (a subtree with no index page).
function matches(path: string, prefix: string): boolean {
  if (prefix.endsWith("/")) return path.startsWith(prefix) && path.length > prefix.length;
  return path === prefix || path.startsWith(`${prefix}/`);
}

const any = (path: string, prefixes: readonly string[]) => prefixes.some((p) => matches(path, p));

export type HostEnv = { APP_HOST?: string; BOOKING_HOST?: string; VENDOR_HOST?: string; SITE_HOST?: string };

export function hostConfigFromEnv(env: HostEnv | NodeJS.ProcessEnv): HostConfig {
  const cfg: Record<string, string | undefined> = { app: env.APP_HOST, booking: env.BOOKING_HOST, vendor: env.VENDOR_HOST };
  // SITE_HOST is optional (DEC-219): unset or empty leaves the site off; set, it follows the same rules.
  if (env.SITE_HOST) cfg.site = env.SITE_HOST;
  for (const [k, v] of Object.entries(cfg)) {
    const port = v?.split(":")[1];
    if (!v || !/^[a-z0-9.-]+(:[0-9]{1,5})?$/.test(v) || (port !== undefined && (Number(port) < 1 || Number(port) > 65535))) {
      throw new Error(`${k.toUpperCase()}_HOST must be a lower-case host[:port]`);
    }
  }
  // By name: "app.x" and "app.x:443" are one host to a browser (the default port is never sent).
  const names = Object.values(cfg).map((v) => v!.split(":")[0]);
  if (new Set(names).size !== names.length) throw new Error("app, booking, vendor and site hosts must differ");
  return cfg as HostConfig;
}

// HYG-AUDIT-93 (DEC-219): Next renames a loopback IP to "localhost" in the URL the proxy sees but not in the server's own
// starting URL, so with such a HOSTNAME every site rewrite leaves as an outside request the app host refuses. With SITE_HOST
// set the startup check fails instead (src/instrumentation.ts): Next 16 keeps the process up but answers every request 500,
// the health check included. 0.0.0.0 (production), localhost or a DNS name are fine.
// lazy: the literal forms Next's NextURL renames (127.x.x.x, ::1); other spellings of loopback are not checked.
export function siteHostnameError(env: { SITE_HOST?: string; HOSTNAME?: string } | NodeJS.ProcessEnv): string | undefined {
  const h = (env.HOSTNAME ?? "").toLowerCase();
  if (!env.SITE_HOST || !(/^127(\.\d{1,3}){3}$/.test(h) || h === "::1" || h === "[::1]")) return undefined;
  return `HOSTNAME=${env.HOSTNAME} with SITE_HOST set: serve on 0.0.0.0 or localhost (Next renames a loopback IP, so the site would refuse every page)`;
}

export function hostKind(cfg: HostConfig, host: string | null): HostKind | undefined {
  if (!host) return undefined;
  const h = host.toLowerCase();
  return (Object.keys(cfg) as HostKind[]).find((k) => cfg[k] === h);
}

// Next.js matches routes against the percent-decoded path, so the policy must see the
// same path. Decodes once and refuses anything that is not canonical afterwards: encoded
// separators or a second encoding layer, empty or dot segments, backslashes and control
// characters. Case is handled in resolveRequest.
export function canonicalPath(raw: string): string | undefined {
  if (!raw.startsWith("/") || /%2f|%5c|%00/i.test(raw)) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  if (path.includes("%") || path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) return undefined;
  const segments = path.split("/").slice(1);
  if (segments.at(-1) === "") segments.pop(); // one trailing slash is fine
  if (segments.some((s) => s === "" || s === "." || s === "..")) return undefined;
  return path;
}

// `rawPath` is the request pathname as received (Next.js `nextUrl.pathname`).
// Development-only pages (component gallery, T-012) under /dev are refused in production.
export function isDevOnlyPath(path: string): boolean {
  return path === "/dev" || path.startsWith("/dev/");
}

export function resolveRequest(
  cfg: HostConfig,
  host: string | null,
  rawPath: string,
  production = process.env.NODE_ENV === "production",
): Decision {
  const kind = hostKind(cfg, host);
  if (!kind) return { allow: false, reason: "unknown host" };
  const path = canonicalPath(rawPath);
  if (path === undefined) return { allow: false, reason: "non-canonical path" };
  if (production && isDevOnlyPath(path.toLowerCase())) return { allow: false, reason: "development only" };
  // Route folders are lower-case but ids may not be: a path is allowed only if its
  // lower-cased form is allowed too, so /Vendor is treated like /vendor.
  const lower = path.toLowerCase();
  if (lower !== path && !decide(kind, lower).allow) {
    return { allow: false, reason: "route belongs to another host" };
  }
  return decide(kind, path);
}

function decide(kind: HostKind, path: string): Decision {
  if (kind === "site") {
    return siteRoute(path) || path === SITE_API || matches(path, "/_next/static/")
      ? { allow: true, host: kind }
      : { allow: false, reason: "not a site-host route" };
  }
  if (any(path, SHARED)) return { allow: true, host: kind };
  switch (kind) {
    case "booking":
      return any(path, BOOKING_PREFIXES) || isPublicSitePath(path)
        ? { allow: true, host: kind }
        : { allow: false, reason: "not a booking-host route" };
    case "vendor":
      return any(path, VENDOR_PREFIXES)
        ? { allow: true, host: kind }
        : { allow: false, reason: "not a vendor-host route" };
    case "app":
      return any(path, BOOKING_PREFIXES) || any(path, VENDOR_PREFIXES) || matches(path, SITE_ROUTE) || SITE_FILES.includes(path) || any(path, SITE_ONLY) ||
        isPublicSitePath(path)
        ? { allow: false, reason: "route belongs to another host" }
        : path === "/" || APP_FILES.includes(path) || SLUG.test(path.split("/")[1])
          ? { allow: true, host: kind }
          : { allow: false, reason: "not an app-host route" };
  }
}
