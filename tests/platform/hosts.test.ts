// T-005: host resolver unit tests (ARCH-3, SEC-21, API-1); the optional site host (HYG-AUDIT-93, DEC-219).
import { describe, expect, it, vi } from "vitest";
import { indexable, robotsTxt, SITE_PRIVACY_VERSION, siteMeta, siteOrigin, sitemapXml } from "../../src/app/klinikmu/_site";
import {
  canonicalPath,
  clinicRoute,
  hostConfigFromEnv,
  isPublicSitePath,
  RESERVED_SEGMENTS,
  resolveRequest,
  SITE_API,
  SITE_PAGES,
  siteHostnameError,
  siteRoute,
} from "../../src/lib/hosts";

const cfg = { app: "app.example.test", booking: "booking.example.test", vendor: "vendor.example.test" };
const allowed = (host: string, path: string) => resolveRequest(cfg, host, path).allow;

// Host-routing probes: paths need not exist. "/api/v1/staff/visits" is synthetic (no such route, DEC-137); it stands for any staff API path.
const STAFF = ["/", "/saya", "/persetujuan", "/pasien/123", "/kasir", "/api/v1/staff/visits", "/api/v1/webhooks/meta", "/api/v1/activity",
  "/masuk", "/verifikasi", "/aktifkan-2fa", "/terkunci", "/api/auth/sign-in/email", "/api/auth/two-factor/verify-totp"];
// What the booking host still serves (spec/08-DOMAIN-ROUTING.md DOM-3), and the pages that left it for the clinics' own addresses.
const PUBLIC = ["/aftercare/abc", "/aftercare/abc/kalender/0193a000-0000-7000-8000-000000000042", "/api/v1/public/aftercare", "/api/v1/webhooks/payment", "/api/v1/webhooks/payment/mock"];
const CLINIC = ["/klinik-a", "/klinik-a/perawatan", "/klinik-a/perawatan/facial-dasar", "/klinik-a/booking", "/api/v1/public/booking/otp", "/api/v1/public/booking/verify", "/api/v1/public/booking/kalender",
  "/api/v1/public/pixel-consent", "/api/v1/public/doctor-photo/klinik-a/dr-sinta", `/media/public/klinik-a/${"a".repeat(64)}.webp`];
const VENDOR = ["/vendor", "/vendor/tenant", "/api/v1/vendor/tenants"];

describe("host resolver", () => {
  it("app host serves staff routes and refuses public and vendor routes", () => {
    for (const p of STAFF) expect(allowed(cfg.app, p), p).toBe(true);
    for (const p of [...PUBLIC, ...CLINIC, ...VENDOR]) expect(allowed(cfg.app, p), p).toBe(false);
  });

  it("booking host serves public routes and refuses staff and vendor routes", () => {
    for (const p of PUBLIC) expect(allowed(cfg.booking, p), p).toBe(true);
    for (const p of [...STAFF, ...CLINIC, ...VENDOR]) expect(allowed(cfg.booking, p), p).toBe(false);
  });

  it("vendor host serves vendor routes only; vendor routes are refused on every other host", () => {
    for (const p of VENDOR) expect(allowed(cfg.vendor, p), p).toBe(true);
    for (const p of [...STAFF, ...PUBLIC, ...CLINIC]) expect(allowed(cfg.vendor, p), p).toBe(false);
    for (const h of [cfg.app, cfg.booking, "evil.test"]) {
      for (const p of VENDOR) expect(allowed(h, p), `${h}${p}`).toBe(false);
    }
  });

  it("refuses unknown and missing hosts, and matches hosts case-insensitively", () => {
    expect(resolveRequest(cfg, "evil.test", "/saya")).toEqual({ allow: false, reason: "unknown host" });
    expect(resolveRequest(cfg, null, "/")).toEqual({ allow: false, reason: "unknown host" });
    expect(allowed("APP.Example.Test", "/saya")).toBe(true);
  });

  it("prefixes match whole segments only", () => {
    expect(allowed(cfg.vendor, "/vendorx")).toBe(false); // not the vendor prefix
    expect(allowed(cfg.app, "/pasien-baru/x/y")).toBe(true); // not a public-site shape
    expect(allowed(cfg.booking, "/aftercare")).toBe(false); // reserved slug, no index page
    expect(allowed(cfg.booking, "/aftercare/")).toBe(false);
    expect(allowed(cfg.booking, "/aftercare/abc")).toBe(true);
    expect(allowed(cfg.booking, "/api/v1/publicx")).toBe(false);
    for (const h of [cfg.app, cfg.booking, cfg.vendor]) expect(allowed(h, "/.well-known/security.txt"), h).toBe(false); // only a clinic's own address asks there
    expect(allowed(cfg.app, `/media/public/klinik-a/${"a".repeat(64)}.png`)).toBe(false);
  });

  it("serves static framework assets on every host, nothing else under /_next", () => {
    for (const h of Object.values(cfg)) expect(allowed(h, "/_next/static/chunks/a.js")).toBe(true);
    expect(allowed(cfg.booking, "/_next/image")).toBe(false);
    expect(allowed(cfg.booking, "/_next/data/x/saya.json")).toBe(false);
  });

  it("decodes once before deciding: encoded forms of other hosts' routes are refused", () => {
    for (const p of ["/%76endor", "/%76endor/tenant", "/api/v1/%76endor/tenants", "/kl%69nik-a", "/%61ftercare/x"]) {
      expect(allowed(cfg.app, p), p).toBe(false);
    }
    expect(allowed(cfg.vendor, "/%76endor")).toBe(true); // same route, right host
    expect(allowed(cfg.booking, "/%73aya")).toBe(false);
  });

  it("refuses non-canonical paths on every host", () => {
    const bad = ["//vendor", "/vendor%2Ftenant", "/x%5cvendor", "/%2576endor", "/./vendor",
      "/x/../vendor", "/%E0%A4%A", "/a%00b", "/a\\b", "x"];
    for (const p of bad) {
      expect(canonicalPath(p), p).toBeUndefined();
      for (const h of Object.values(cfg)) expect(allowed(h, p), `${h}${p}`).toBe(false);
    }
    expect(canonicalPath("/saya/")).toBe("/saya/");
  });

  it("treats case variants of another host's route as that route; ids keep their case", () => {
    for (const p of ["/Vendor", "/API/v1/vendor/x", "/Klinik-A", "/AFTERCARE/x"]) {
      expect(allowed(cfg.app, p), p).toBe(false);
    }
    expect(allowed(cfg.booking, "/SAYA")).toBe(false);
    expect(allowed(cfg.app, "/pasien/ABC123")).toBe(true);
    expect(allowed(cfg.booking, "/aftercare/Tok3nXYZ")).toBe(true);
  });

  it("public-site paths: slug rules, listed pages only, reserved slugs refused", () => {
    expect(isPublicSitePath("/klinik-a/")).toBe(true);
    expect(isPublicSitePath("/klinik-a/dokter/dr-sinta")).toBe(true);
    expect(isPublicSitePath("/klinik-a/booking/x")).toBe(false);
    expect(isPublicSitePath("/klinik-a/kasir")).toBe(false);
    expect(isPublicSitePath("/Klinik-A")).toBe(false);
    expect(isPublicSitePath("/-a")).toBe(false);
    expect(isPublicSitePath("/a/perawatan/x/y")).toBe(false);
    for (const r of RESERVED_SEGMENTS) expect(isPublicSitePath(`/${r}`), r).toBe(false);
  });

  it("every clinic-app and auth route folder (TASKS.md and src/app) is reserved", async () => {
    const { readFileSync, readdirSync, existsSync } = await import("node:fs");
    const text = readFileSync(new URL("../../TASKS.md", import.meta.url), "utf8");
    const folders = new Set([...text.matchAll(/src\/app\/\((?:app|auth)\)\/([a-z0-9-]+)\//g)].map((m) => m[1]));
    for (const group of ["(app)", "(auth)"]) {
      const dir = new URL(`../../src/app/${group}/`, import.meta.url);
      if (!existsSync(dir)) continue;
      for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith("_")) folders.add(e.name); // "_x" is a Next private folder, never a route
    }
    folders.delete("layout"); // layout file, not a segment
    // Top-level app routes outside the groups (the paired queue display, T-048) are staff-host pages too.
    for (const e of readdirSync(new URL("../../src/app/", import.meta.url), { withFileTypes: true })) {
      if (e.isDirectory() && !/^\(|\./.test(e.name) && !["api", "vendor"].includes(e.name)) folders.add(e.name);
    }
    expect(folders.has("layar-antrean")).toBe(true);
    expect([...folders].filter((f) => !RESERVED_SEGMENTS.has(f))).toEqual([]);
  });

  // HYG-AUDIT-97: Next matches routes exactly, so a first segment that is no slug can only reach the public /{slug} routes.
  it("app host refuses the crawl files of a clinic's site like its pages", () => {
    for (const path of ["/klinik-sehat/robots.txt", "/klinik-sehat/sitemap.xml", "/Klinik-Sehat/robots.txt"]) {
      expect(resolveRequest(cfg, cfg.app, path), path).toEqual({ allow: false, reason: "route belongs to another host" });
    }
    for (const p of ["/klinik-sehat/robots.txt/", "/klinik-sehat/ROBOTS.TXT/", "/klinik-sehat/sitemap.xml/"]) expect(resolveRequest(cfg, cfg.app, p).allow, p).toBe(false);
    expect(resolveRequest(cfg, cfg.app, "/situs/robots.txt").allow).toBe(true); // a staff route is not a clinic's address
  });

  it("app host: a first segment without the slug shape is refused; staff paths and static assets are not", () => {
    for (const p of ["/ads.txt", "/.env", "/wp_login", "/wp_login/x", "/Masuk", "/masuk.php", "/a.b/perawatan", "/klinik\u00e9",
      "/klinik%C3%A9", "/-a", "/a-", `/${"a".repeat(65)}`, "/_next/image", "/_next/data/x/saya.json", "/favicon.ico"]) {
      expect(resolveRequest(cfg, cfg.app, p), p).toEqual({ allow: false, reason: "not an app-host route" });
    }
    for (const p of [...STAFF, "/masuk/", "/_next/static/chunks/a.js", "/pasien/ABC_123.x", `/${"a".repeat(64)}/x`]) expect(allowed(cfg.app, p), p).toBe(true);
    for (const s of RESERVED_SEGMENTS) expect(s).toMatch(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/); // every route folder is reserved (above)
  });

  it("no host serves /favicon.ico while the build has no icon (HYG-AUDIT-97)", () => {
    for (const h of Object.values(cfg)) expect(allowed(h, "/favicon.ico"), h).toBe(false);
  });

  it("the manifest of the home screen is served on the app host alone", () => {
    expect(allowed(cfg.app, "/manifest.webmanifest")).toBe(true);
    for (const h of [cfg.booking, cfg.vendor]) expect(allowed(h, "/manifest.webmanifest")).toBe(false);
    expect(allowed(cfg.app, "/manifest.webmanifest/x")).toBe(false);
  });

  it("development-only /dev pages are refused in production on every host", () => {
    for (const h of Object.values(cfg)) {
      for (const p of ["/dev", "/dev/galeri", "/DEV/galeri"]) {
        expect(resolveRequest(cfg, h, p, true).allow, `${h}${p}`).toBe(false);
      }
    }
    expect(resolveRequest(cfg, cfg.app, "/dev/galeri", false).allow).toBe(true);
    expect(resolveRequest(cfg, cfg.booking, "/dev/galeri", false).allow).toBe(false);
  });

  it("config: required, distinct, well-formed", () => {
    expect(hostConfigFromEnv({ APP_HOST: "a.test", BOOKING_HOST: "b.test", VENDOR_HOST: "c.test:8443" })).toEqual({
      app: "a.test",
      booking: "b.test",
      vendor: "c.test:8443",
    });
    expect(() => hostConfigFromEnv({ APP_HOST: "a.test", BOOKING_HOST: "b.test" })).toThrow("VENDOR_HOST");
    expect(() => hostConfigFromEnv({ APP_HOST: "a.test", BOOKING_HOST: "a.test", VENDOR_HOST: "c.test" })).toThrow("must differ");
    expect(() => hostConfigFromEnv({ APP_HOST: "A.test", BOOKING_HOST: "b.test", VENDOR_HOST: "c.test" })).toThrow("lower-case");
  });

  it("config: SITE_HOST is optional; when set it is well-formed and distinct (DEC-219)", () => {
    const three = { APP_HOST: "a.test", BOOKING_HOST: "b.test", VENDOR_HOST: "c.test" };
    // Unset or empty: no site key at all, so nothing can resolve to the site host (existing environments unchanged).
    for (const env of [three, { ...three, SITE_HOST: "" }]) expect(Object.keys(hostConfigFromEnv(env)).sort()).toEqual(["app", "booking", "vendor"]);
    expect(hostConfigFromEnv({ ...three, SITE_HOST: "d.test:8443" })).toEqual({ app: "a.test", booking: "b.test", vendor: "c.test", site: "d.test:8443" });
    for (const bad of ["D.test", "d.test/x", "https://d.test", "d.test:123456", " d.test", "d.test:99999", "d.test:0", "d.test:65536"]) {
      expect(() => hostConfigFromEnv({ ...three, SITE_HOST: bad }), bad).toThrow("SITE_HOST must be a lower-case host[:port]");
    }
    expect(hostConfigFromEnv({ ...three, SITE_HOST: "d.test:65535" }).site).toBe("d.test:65535");
    // Distinct by name: a port does not make the same name another host (a browser never sends the default port).
    for (const same of ["a.test", "b.test", "c.test", "a.test:443", "c.test:8443"]) {
      expect(() => hostConfigFromEnv({ ...three, SITE_HOST: same }), same).toThrow("must differ");
    }
  });

  it("startup: a loopback-IP HOSTNAME is always refused, because clinics are served through a rewrite; 0.0.0.0, localhost and names are fine", () => {
    for (const h of ["127.0.0.1", "127.1.2.3", "::1", "[::1]"]) {
      for (const env of [{ SITE_HOST: "site.test", HOSTNAME: h }, { HOSTNAME: h }]) expect(siteHostnameError(env), h).toContain(`HOSTNAME=${h}: serve on`);
    }
    for (const h of ["0.0.0.0", "localhost", "app.internal", "10.0.0.5", "", undefined]) expect(siteHostnameError({ HOSTNAME: h }), String(h)).toBeUndefined();
  });

  it("indexing: only DEPLOY_ENV=production lets search engines in; unset or unknown stays noindex", () => {
    expect(indexable({ DEPLOY_ENV: "production" })).toBe(true);
    for (const env of [{}, { DEPLOY_ENV: "" }, { DEPLOY_ENV: "staging" }, { DEPLOY_ENV: "local" }, { DEPLOY_ENV: "Production" }]) {
      expect(indexable(env), JSON.stringify(env)).toBe(false);
    }
  });
});

// HYG-AUDIT-93 (DEC-219): KlinikMu's own site on SITE_HOST. Exact paths only; the internal route folder /klinikmu and the
// crawl files are served by no other host, and configuring the site leaves the other hosts' decisions exactly as they were.
const siteCfg = { ...cfg, site: "site.example.test" };
const onSite = (path: string) => resolveRequest(siteCfg, siteCfg.site, path).allow;
const INTERNAL = ["/klinikmu", "/klinikmu/", "/klinikmu/keamanan", "/klinikmu/kebijakan-privasi", "/klinikmu/robots.txt",
  "/klinikmu/sitemap.xml", "/klinikmu/x", "/KlinikMu", "/%6blinikmu", "/KLINIKMU/keamanan"];

describe("site host (HYG-AUDIT-93, DEC-219)", () => {
  it("serves only its pages, its crawl files, the Ajukan Demo endpoint and the shared static assets", () => {
    for (const p of ["/", "/keamanan", "/kebijakan-privasi", "/keamanan/", "/ajukan-demo", "/ajukan-demo/", "/robots.txt", "/sitemap.xml", SITE_API,
      "/_next/static/chunks/a.js"]) {
      expect(onSite(p), p).toBe(true);
    }
    // No icon on the site host: /favicon.ico would otherwise fall through to the /{slug} route (two slug lookups).
    const refused = [...CLINIC, ...INTERNAL, "/favicon.ico", "/_next/static/", "/Keamanan", "/KEBIJAKAN-PRIVASI", "/keamanan/x", "/keamanan//", "/kebijakan", "/privasi",
      "/Ajukan-Demo", "/ajukan-demo/x", "/ajukan-demo//", "/klinikmu/ajukan-demo", "/api/v1/site/pengajuan", "/api/v1/site", "/api/v1/site/", `${SITE_API}/`,
      `${SITE_API}/x`, "/API/v1/site/ajukan-demo", "/api/v1/site/Ajukan-Demo", "/index.html", "/_next/image", "/_next/data/x/keamanan.json",
      "/api/auth/sign-in/email", ...STAFF.filter((p) => p !== "/"), ...PUBLIC, ...VENDOR];
    for (const p of refused) expect(onSite(p), p).toBe(false);
    expect(resolveRequest(siteCfg, "SITE.example.test", "/").allow).toBe(true); // hosts match case-insensitively
    expect(resolveRequest(siteCfg, siteCfg.site, "/dev/galeri", false).allow).toBe(false);
  });

  it("the site's internal route and its crawl files are refused on every other host, with or without SITE_HOST", () => {
    for (const c of [cfg, siteCfg]) {
      for (const h of [c.app, c.booking, c.vendor]) {
        for (const p of [...INTERNAL, "/robots.txt", "/sitemap.xml", "/Sitemap.xml"]) expect(resolveRequest(c, h, p).allow, `${h}${p}`).toBe(false);
      }
    }
    // On the app host they were allowed through to the /{slug} route, which answered a 200 error page (the site spec found it).
    expect(resolveRequest(cfg, cfg.app, "/sitemap.xml")).toEqual({ allow: false, reason: "route belongs to another host" });
    expect(RESERVED_SEGMENTS.has("klinikmu")).toBe(true); // never a tenant /{slug} on the booking host either
  });

  // HYG-AUDIT-94: the form page and its endpoint belong to the site alone. The app host refuses both explicitly (it would otherwise
  // serve /ajukan-demo as a staff path), the booking host refuses them as a reserved slug and a non-public API, the vendor host as
  // everything outside /vendor.
  it("the Ajukan Demo form and its endpoint are refused on the app, booking and vendor hosts, with or without SITE_HOST", () => {
    for (const c of [cfg, siteCfg]) {
      for (const h of [c.app, c.booking, c.vendor]) {
        for (const p of ["/ajukan-demo", "/ajukan-demo/", "/Ajukan-Demo", SITE_API, `${SITE_API}/`, "/api/v1/site", "/api/v1/site/x"]) {
          expect(resolveRequest(c, h, p).allow, `${h}${p}`).toBe(false);
        }
      }
    }
    expect(resolveRequest(cfg, cfg.app, "/ajukan-demo")).toEqual({ allow: false, reason: "route belongs to another host" });
    expect(resolveRequest(cfg, cfg.app, SITE_API)).toEqual({ allow: false, reason: "route belongs to another host" });
    expect(RESERVED_SEGMENTS.has("ajukan-demo")).toBe(true); // never a tenant /{slug} on the booking host
    expect(isPublicSitePath("/ajukan-demo")).toBe(false);
  });

  it("configuring SITE_HOST changes no decision on the other hosts", () => {
    const probes = [...STAFF, ...PUBLIC, ...VENDOR, ...INTERNAL, "/keamanan", "/kebijakan-privasi", "/robots.txt", "/sitemap.xml", "/ajukan-demo"];
    for (const h of ["app", "booking", "vendor"] as const) {
      for (const p of probes) {
        expect(resolveRequest(siteCfg, siteCfg[h], p).allow, `${h}${p}`).toBe(resolveRequest(cfg, cfg[h], p).allow);
      }
    }
  });

  it("without SITE_HOST nothing resolves to the site host", () => {
    expect(resolveRequest(cfg, "site.example.test", "/")).toEqual({ allow: false, reason: "unknown host" });
    expect(resolveRequest({ ...cfg, site: undefined }, "site.example.test", "/keamanan")).toEqual({ allow: false, reason: "unknown host" });
  });

  it("siteRoute maps each site path to its route under /klinikmu and nothing else", () => {
    expect(siteRoute("/")).toBe("/klinikmu");
    expect(siteRoute("/keamanan")).toBe("/klinikmu/keamanan");
    expect(siteRoute("/keamanan/")).toBe("/klinikmu/keamanan");
    expect(siteRoute("/kebijakan-privasi")).toBe("/klinikmu/kebijakan-privasi");
    expect(siteRoute("/ajukan-demo")).toBe("/klinikmu/ajukan-demo");
    expect(siteRoute("/robots.txt")).toBe("/klinikmu/robots.txt");
    expect(siteRoute("/sitemap.xml")).toBe("/klinikmu/sitemap.xml");
    // The endpoint is served as itself, never rewritten.
    for (const p of SITE_PAGES) expect(siteRoute(p), p).toBe(p === "/" ? "/klinikmu" : `/klinikmu${p}`);
    for (const p of ["", "//", "/klinikmu", "/fitur/x", "/fitur/rekam-medis/x", "/Fitur", "/Keamanan", "/keamanan//", "/x", SITE_API]) expect(siteRoute(p), p).toBeUndefined();
  });

  it("origin, metadata and crawl files come from SITE_HOST and DEPLOY_ENV only", () => {
    expect(siteOrigin({})).toBeUndefined();
    expect(siteOrigin({ SITE_HOST: "site.example.test" })).toBe("https://site.example.test");
    expect(siteOrigin({ SITE_HOST: "site.localhost:3000" })).toBe("http://site.localhost:3000");
    const prod = { SITE_HOST: "site.example.test", DEPLOY_ENV: "production" };
    const staging = { SITE_HOST: "site.example.test", DEPLOY_ENV: "staging" };
    expect(robotsTxt(prod)).toBe("User-agent: *\nAllow: /\n\nSitemap: https://site.example.test/sitemap.xml\n");
    for (const env of [staging, { SITE_HOST: "site.localhost:3000", DEPLOY_ENV: "local" }, { DEPLOY_ENV: "production" }]) {
      expect(robotsTxt(env)).toBe("User-agent: *\nDisallow: /\n");
    }
    const xml = sitemapXml("https://site.example.test");
    expect([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual(SITE_PAGES.map((p) => `https://site.example.test${p}`));
    // A date only where the page itself carries one.
    expect([...xml.matchAll(/<loc>[^<]*?(\/[a-z-]*)<\/loc><lastmod>([^<]+)</g)].map((m) => [m[1], m[2]])).toEqual([["/kebijakan-privasi", SITE_PRIVACY_VERSION]]);
    expect(xml.match(/<lastmod>/g)).toHaveLength(1);
    const meta = siteMeta("/keamanan", "T", "D", prod);
    expect(meta.metadataBase?.toString()).toBe("https://site.example.test/");
    expect(meta.alternates?.canonical).toBe("/keamanan");
    expect(meta.robots).toBeUndefined();
    expect(siteMeta("/", "T", "D", staging).robots).toEqual({ index: false, follow: false });
    expect(siteMeta("/", "T", "D", {}).metadataBase).toBeUndefined();
  });
});

describe("what a clinic's own host serves (DOM-3)", () => {
  const media = `/media/public/klinik-a/${"a".repeat(64)}.webp`;
  it("its pages without the slug, its crawl files, its pictures, the three public writes and static files", () => {
    for (const [p, kind, to] of [["/", "page", "/klinik-a"], ["/booking", "page", "/klinik-a/booking"], ["/dokter/dr-sinta", "page", "/klinik-a/dokter/dr-sinta"],
      ["/robots.txt", "file", "/klinik-a/robots.txt"], ["/sitemap.xml", "file", "/klinik-a/sitemap.xml"], [media, "media", media],
      ["/api/v1/public/booking/otp", "api", "/api/v1/public/booking/otp"],
      ["/api/v1/public/booking/kalender", "api", "/api/v1/public/booking/kalender"],
      ["/_next/static/chunks/a.js", "asset", "/_next/static/chunks/a.js"]]) {
      expect(clinicRoute(p, "klinik-a"), p).toEqual({ kind, path: p, to });
    }
  });
  it("nothing else: every app, vendor, site and booking-host route, another clinic's path or picture, other spellings", () => {
    for (const p of [...STAFF.filter((x) => x !== "/"), ...PUBLIC, ...VENDOR, "/klinikmu", "/ajukan-demo", SITE_API, "/api/health", "/manifest.webmanifest", "/favicon.ico", "/dev/galeri",
      "/klinik-a", "/klinik-b/booking", "/klinik-b", media.replace("klinik-a", "klinik-b"), "/api/v1/public/doctor-photo/klinik-b/dr-sinta", "/media/public/klinik-a/x.png",
      "/Booking", "/booking/x", "/dokter/..", "/%2e%2e/masuk", "//booking", "/_next/image", "/_next/data/x.json", "/.well-known/security.txt"]) {
      expect(clinicRoute(p, "klinik-a"), p).toBeUndefined();
    }
  });
});

describe("proxy: the bare root per host (G-23, HYG-AUDIT-2)", () => {
  it("vendor host / redirects 308 to /vendor; booking host / stays a refused 404", async () => {
    Object.assign(process.env, { APP_HOST: "app.test", BOOKING_HOST: "booking.test", VENDOR_HOST: "vendor.test", SITE_HOST: "site.test" });
    const { proxy } = await import("../../src/proxy");
    const { NextRequest } = await import("next/server");
    const req = (host: string) => new NextRequest(new URL(`http://${host}/`), { headers: { host } });
    const vendor = await proxy(req("vendor.test"));
    expect(vendor.status).toBe(308);
    expect(new URL(vendor.headers.get("location") ?? "").pathname).toBe("/vendor");
    const booking = await proxy(req("booking.test"));
    expect(booking.status).toBe(404);
    expect(booking.headers.get("location")).toBeNull();
  });
});

describe("proxy: files somebody sent (HYG-AUDIT-43)", () => {
  // Next keeps the header of the proxy over the one of the route, so the proxy itself has to say it for each of these addresses.
  it.each(["keuangan/biaya/bukti", "keuangan/kas-kecil/slip", "privasi/bukti", "kepatuhan/berkas", "kepatuhan/dokumen/berkas", "logbook/alat/berkas", "pasien/foto", "pasien/hasil/gambar", "cek-online/foto",
    "keluhan/foto", "pesan/foto", "pembelian/aturan-obat/berkas", "pembelian/transfer/berkas", "pembelian/utang/berkas", "situs/pratinjau/berkas", "staf/berkas", "staf/bukti", "stok/item/berkas", "saya/foto"])("/%s runs nothing", async (path) => {
    Object.assign(process.env, { APP_HOST: "app.test", BOOKING_HOST: "booking.test", VENDOR_HOST: "vendor.test", SITE_HOST: "site.test" });
    const { proxy } = await import("../../src/proxy");
    const { NextRequest } = await import("next/server");
    const r = await proxy(new NextRequest(new URL(`http://app.test/${path}/00000000-0000-0000-0000-000000000000`), { headers: { host: "app.test" } }));
    expect(r.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  });
});

describe("proxy: the site host (HYG-AUDIT-93, DEC-219)", () => {
  const req = (host: string, path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    new NextRequestCtor(new URL(`http://${host}${path}`), { method: init.method ?? "GET", headers: { host, ...init.headers } });
  let NextRequestCtor: typeof import("next/server").NextRequest;

  it("rewrites each site page to its /klinikmu route with a fresh nonce CSP and no-store", async () => {
    ({ NextRequest: NextRequestCtor } = await import("next/server"));
    const { proxy } = await import("../../src/proxy"); // SITE_HOST=site.test from the describe above
    const nonces = new Set<string>();
    for (const [path, route] of [["/", "/klinikmu"], ["/keamanan", "/klinikmu/keamanan"], ["/kebijakan-privasi", "/klinikmu/kebijakan-privasi"],
      ["/ajukan-demo", "/klinikmu/ajukan-demo"], ["/robots.txt", "/klinikmu/robots.txt"], ["/sitemap.xml", "/klinikmu/sitemap.xml"]] as const) {
      const res = await proxy(req("site.test", path));
      expect(res.status, path).toBe(200);
      const target = new URL(res.headers.get("x-middleware-rewrite") ?? "");
      // The target keeps the request's origin. Whether Next then serves it internally depends on the server's HOSTNAME,
      // which this unit test cannot see: tests/platform/hosts.spec.ts proves it over HTTP with production's 0.0.0.0.
      expect(target.host, path).toBe("site.test");
      expect(target.pathname, path).toBe(route);
      const nonce = res.headers.get("x-middleware-request-x-nonce") ?? "";
      expect(nonce.length, path).toBeGreaterThanOrEqual(24);
      nonces.add(nonce);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).toContain(`script-src 'self' 'nonce-${nonce}'`);
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp, path).not.toContain("challenges.cloudflare.com"); // no site key here: no third party on any page
      expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("strict-transport-security")).toBe("max-age=31536000");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
    expect(nonces.size).toBe(6);
    const head = await proxy(req("site.test", "/keamanan", { method: "HEAD" }));
    expect(new URL(head.headers.get("x-middleware-rewrite") ?? "").pathname).toBe("/klinikmu/keamanan");
    vi.stubEnv("DEPLOY_ENV", "production");
    try {
      expect((await proxy(req("site.test", "/"))).headers.get("x-robots-tag")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses the internal route, unlisted paths, writes and Server Actions on the site host", async () => {
    const { proxy } = await import("../../src/proxy");
    const refusedRes = async (r: import("next/server").NextRequest) => {
      const res = await proxy(r);
      expect(res.status).toBe(404);
      expect(res.headers.get("x-host-policy")).toBe("refused");
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    };
    for (const p of ["/klinikmu", "/klinikmu/keamanan", "/klinikmu/ajukan-demo", "/masuk", "/vendor", "/klinik-a", "/Keamanan", "/api/v1/site/pengajuan"]) {
      await refusedRes(req("site.test", p));
    }
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) await refusedRes(req("site.test", "/", { method }));
    await refusedRes(req("site.test", "/", { headers: { "next-action": "abc" } }));
    // HYG-AUDIT-94: the form page takes no write and no Server Action either; its endpoint takes POST alone, never a Server Action.
    await refusedRes(req("site.test", "/ajukan-demo", { method: "POST" }));
    await refusedRes(req("site.test", "/ajukan-demo", { headers: { "next-action": "abc" } }));
    for (const method of ["GET", "HEAD", "PUT", "DELETE", "PATCH", "OPTIONS"]) await refusedRes(req("site.test", "/api/v1/site/ajukan-demo", { method }));
    await refusedRes(req("site.test", "/api/v1/site/ajukan-demo", { method: "POST", headers: { "next-action": "abc" } }));
    for (const h of ["app.test", "booking.test", "vendor.test"]) {
      await refusedRes(req(h, "/ajukan-demo"));
      await refusedRes(req(h, "/api/v1/site/ajukan-demo", { method: "POST" }));
    }
    for (const h of ["app.test", "booking.test", "vendor.test"]) await refusedRes(req(h, "/klinikmu"));
    const asset = await proxy(req("site.test", "/_next/static/chunks/a.js"));
    expect(asset.status).toBe(200);
    expect(asset.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("passes a POST to the Ajukan Demo endpoint through unrewritten, with no-store, no-referrer, nosniff and HSTS", async () => {
    const { proxy } = await import("../../src/proxy");
    const res = await proxy(req("site.test", "/api/v1/site/ajukan-demo", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("strict-transport-security")).toBe("max-age=31536000");
  });

  it("admits Turnstile's loader and frame on /ajukan-demo alone, and only with a site key", async () => {
    const { proxy } = await import("../../src/proxy");
    const prev = process.env.TURNSTILE_SITE_KEY;
    // Cloudflare's documented always-pass test site key (public by design); no secret and no network call here.
    process.env.TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
    try {
      const form = (await proxy(req("site.test", "/ajukan-demo"))).headers.get("content-security-policy") ?? "";
      expect(form).toMatch(/script-src 'self' 'nonce-[^']+' https:\/\/challenges\.cloudflare\.com(;|$)/);
      expect(form).toContain("frame-src https://challenges.cloudflare.com");
      expect(form).toContain("frame-ancestors 'none'");
      expect(form).toContain("form-action 'self'");
      expect(form).toContain("connect-src 'self'");
      for (const p of ["/", "/keamanan", "/kebijakan-privasi"]) {
        expect((await proxy(req("site.test", p))).headers.get("content-security-policy") ?? "", p).not.toContain("challenges.cloudflare.com");
      }
      process.env.TURNSTILE_SITE_KEY = "   ";
      expect((await proxy(req("site.test", "/ajukan-demo"))).headers.get("content-security-policy") ?? "").not.toContain("challenges.cloudflare.com");
    } finally {
      if (prev === undefined) delete process.env.TURNSTILE_SITE_KEY;
      else process.env.TURNSTILE_SITE_KEY = prev;
    }
  });

  it("with SITE_HOST unset the site host is unknown and the other hosts are unchanged", async () => {
    vi.resetModules();
    delete process.env.SITE_HOST;
    const { proxy } = await import("../../src/proxy");
    const site = await proxy(req("site.test", "/"));
    expect(site.status).toBe(404);
    expect(site.headers.get("x-host-policy")).toBe("refused");
    expect((await proxy(req("app.test", "/klinikmu"))).status).toBe(404);
    expect((await proxy(req("vendor.test", "/"))).status).toBe(308);
    expect((await proxy(req("booking.test", "/"))).status).toBe(404);
  });
});

describe("proxy: the page of a refused address (ACCOUNT-FLOWS G1 to G5)", () => {
  const HOSTS = { app: "app.test", booking: "booking.test", vendor: "vendor.test", site: "site.test" };
  const load = async () => {
    vi.resetModules();
    Object.assign(process.env, { APP_HOST: HOSTS.app, BOOKING_HOST: HOSTS.booking, VENDOR_HOST: HOSTS.vendor, SITE_HOST: HOSTS.site });
    const { proxy } = await import("../../src/proxy");
    const { NextRequest } = await import("next/server");
    return (host: string, path: string, init: { method?: string; accept?: string; headers?: Record<string, string> } = {}) =>
      proxy(new NextRequest(new URL(`http://${host}${path}`), { method: init.method ?? "GET", headers: { host, accept: init.accept ?? "text/html,*/*;q=0.8", ...init.headers } }));
  };
  const page = async (r: Response) => {
    const nonce = /style-src 'nonce-([^']+)'/.exec(r.headers.get("content-security-policy") ?? "")?.[1];
    const body = await r.text();
    expect(nonce).toBeTruthy();
    expect(body).toContain(`<style nonce="${nonce}">`);
    return body.replaceAll(nonce!, "NONCE");
  };

  it("a browser gets one page per host, the same bytes for every reason, never the address", async () => {
    const open = await load();
    const refused = {
      app: ["/klinik-a", "/vendor", "/vendor/tenant", "/%76endor", "/klinik-a/booking", "/ads.txt", "/x%2Fy", "/klinikmu"],
      vendor: ["/masuk", "/saya", "/tidak-ada", "/klinik-a", "/x%2Fy"],
      booking: ["/", "/masuk", "/vendor", "/klinik-a/xyz", "/login", "/x%2Fy"],
      site: ["/masuk", "/vendor", "/xyz", "/klinikmu"],
    };
    for (const [kind, paths] of Object.entries(refused)) {
      const seen = new Set<string>();
      for (const p of paths) {
        const r = await open(HOSTS[kind as keyof typeof HOSTS], p);
        expect([r.status, r.headers.get("x-host-policy"), r.headers.get("cache-control"), r.headers.get("x-robots-tag")], `${kind}${p}`).toEqual([404, "refused", "no-store", "noindex, nofollow"]);
        seen.add(await page(r));
      }
      expect(seen.size, kind).toBe(1);
      const html = [...seen][0];
      expect(html).toContain("<h1>Halaman tidak ditemukan</h1>");
      expect(html).not.toMatch(/<script|\sstyle="|https?:|url\(/);
      if (kind === "booking") expect(html).not.toMatch(/klinikmu/i);
    }
  });

  it("everything a browser does not open stays a 404 without a body: API, asset, write, Server Action; an unknown host gets the patients' page", async () => {
    const open = await load();
    const bare = [
      await open(HOSTS.app, "/api/v1/vendor/x", { accept: "application/json" }),
      await open(HOSTS.app, "/favicon.ico", { accept: "image/avif,image/webp,*/*" }),
      await open(HOSTS.vendor, "/vendor/tenant", { method: "POST" }),
      await open(HOSTS.site, "/", { headers: { "next-action": "abc" } }),
      await open(HOSTS.app, "/klinik-a", { method: "HEAD" }),
    ];
    for (const r of bare) {
      expect([r.status, r.headers.get("x-host-policy")]).toEqual([404, "refused"]);
      expect(await r.text()).toBe("");
    }
    // The same page as a clinic that is not there (h-routing), so it names nobody.
    const unknown = await open("unknown.test", "/");
    expect([unknown.status, unknown.headers.get("x-host-policy")]).toEqual([404, "refused"]);
    expect(await unknown.text()).not.toMatch(/KlinikMu|href=/);
  });

  it("only navigation opens the vendor console from its bare host", async () => {
    const open = await load();
    for (const init of [{ method: "POST" }, { method: "PUT" }, { headers: { "next-action": "test" } }]) {
      const r = await open(HOSTS.vendor, "/", init);
      expect([r.status, r.headers.get("location"), await r.text()]).toEqual([404, null, ""]);
    }
    expect((await open(HOSTS.vendor, "/", { method: "HEAD" })).status).toBe(308);
  });

  it("keeps sign-in redirects private, including the response before the destination loads", async () => {
    const open = await load();
    for (const [host, path, to] of [[HOSTS.app, "/login", "/masuk"], [HOSTS.app, "/lupa-password", "/masuk/bantuan"], [HOSTS.vendor, "/", "/vendor"]]) {
      const r = await open(host, path + "?email=example@example.test");
      expect([r.status, r.headers.get("location")]).toEqual([308, `http://${host}${to}`]);
      expect(r.headers.get("cache-control")).toBe("private, no-store");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
      expect(r.headers.get("strict-transport-security")).toBe("max-age=31536000; includeSubDomains");
    }
  });

  it("the words people type for the sign-in lead there on the app host alone, and no clinic can own them", async () => {
    const open = await load();
    for (const [path, to] of [["/login", "/masuk"], ["/Login/", "/masuk"], ["/signin", "/masuk"], ["/lupa-password", "/masuk/bantuan"], ["/reset-password", "/masuk/bantuan"], ["/daftar", "/masuk/bantuan"], ["/register", "/masuk/bantuan"]]) {
      const r = await open(HOSTS.app, `${path}?email=a@b.id`);
      expect([r.status, r.headers.get("location")], path).toEqual([308, `http://app.test${to}`]);
      const word = path.replaceAll("/", "").toLowerCase();
      expect(RESERVED_SEGMENTS.has(word), word).toBe(true);
      for (const h of [HOSTS.booking, HOSTS.vendor, HOSTS.site]) expect((await open(h, `/${word}`)).status, `${h}/${word}`).toBe(404);
    }
    for (const p of ["/daftar/x", "/constructor", "/masuk"]) expect((await open(HOSTS.app, p)).headers.get("location"), p).toBeNull();
  });
});
