// KlinikMu site helpers (HYG-AUDIT-93, DEC-219): origin, metadata and crawl files from configuration only (ARCH-9:
// the domain is SITE_HOST, never written in code). Pure: tests/platform/hosts.test.ts calls them without a server.
import type { Metadata } from "next";
import { SITE_PAGES } from "../../lib/hosts";
import { SHARE, SHARE_SIZE } from "./_share";

export type SitePath = (typeof SITE_PAGES)[number];

// The version of /kebijakan-privasi; HYG-AUDIT-94 stores it with each application's consent. Change it with the text.
export const SITE_PRIVACY_VERSION = "2026-12-25";

// Plain <a> full-document links on purpose (as the tenant site does): every site page is its own per-request response with a
// fresh CSP nonce and no-store, never an RSC prefetch or a client-side navigation through the rewrite.
export const LINKS = {
  home: "/", fitur: "/fitur", jadwal: "/fitur/jadwal-booking", rekam: "/fitur/rekam-medis", kasir: "/fitur/kasir-paket", stok: "/fitur/stok-apotek",
  komisi: "/fitur/komisi-keuangan", pesan: "/fitur/pesan-pasien", siapa: "/untuk-siapa", situs: "/situs-klinik", keamanan: "/keamanan", biaya: "/biaya",
  mulai: "/cara-mulai", tentang: "/tentang", tanya: "/tanya-jawab", kontak: "/kontak", privasi: "/kebijakan-privasi", demo: "/ajukan-demo",
} as const satisfies Record<string, SitePath>;

// Who builds KlinikMu: only what stands on teman.asia (read 25 Dec 2026). The contracting party is another matter: Profil Vendor (_shell.tsx).
export const MAKER = { name: "TEMAN", legalName: "CV Teknologi Memakmurkan Negeri", place: "Malang, Jawa Timur", url: "https://teman.asia" } as const;

// The DESIGN.md button states as plain classes: Button (src/components/ui) would send its client code to pages that need none.
const BUTTON =
  "inline-flex min-h-11 max-w-full items-center justify-center rounded-[var(--radius-field)] border px-[20px] py-2 text-center text-[1rem] font-semibold no-underline transition-colors duration-[var(--dur-press)] active:duration-0";
export const PRIMARY = `${BUTTON} border-transparent bg-[var(--tint)] text-[var(--on-tint)] hover:bg-[var(--tint-pressed)] active:bg-[var(--tint-active)] aria-busy:bg-[var(--tint-active)]`;
export const SECONDARY = `${BUTTON} border-[var(--support-border)] bg-[var(--surface)] text-[var(--label)] hover:bg-[var(--sidebar-hover)] active:bg-[var(--pressed)]`;
// A page title follows the phone's width, so a long word is not cut in two at 200 % text.
export const H1 = "m-0 text-[clamp(1.5rem,8.2vw,2rem)] font-bold leading-tight tracking-tight min-[700px]:text-[2.5rem]";
export const PAPER = "rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--surface)]";
export const CARD = `${PAPER} p-[16px] min-[700px]:p-5`;
export const MEASURE = "mx-auto w-full max-w-[1200px] px-4 min-[700px]:px-6";

type Env = Partial<Record<string, string>>;

// https://SITE_HOST (http for a loopback name in local runs), or undefined when the site is off.
export function siteOrigin(env: Env = process.env): string | undefined {
  const host = env.SITE_HOST?.trim();
  if (!host) return undefined;
  const name = host.replace(/:\d+$/, "");
  const loopback = name === "localhost" || name.endsWith(".localhost") || name === "127.0.0.1";
  return `${loopback ? "http" : "https"}://${host}`;
}

// The staff sign-in page on APP_URL; undefined (no Masuk link) when APP_URL is not an http(s) origin.
export function signInUrl(env: Env = process.env): string | undefined {
  try {
    const u = new URL("/masuk", env.APP_URL);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

// The demo request form, for a person at the staff sign-in whose clinic has no account; undefined while the site is off.
export const demoUrl = (env: Env = process.env): string | undefined => {
  const origin = siteOrigin(env);
  return origin && `${origin}${LINKS.demo}`;
};

// Search engines index the site only when DEPLOY_ENV is exactly "production": unset or unknown stays noindex (fails closed).
export const indexable = (env: Env = process.env) => env.DEPLOY_ENV === "production";

// Title (55–70 characters, " - KlinikMu"), description (120–155, a full stop), canonical, Open Graph and the share picture per page.
export function siteMeta(path: SitePath, title: string, description: string, env: Env = process.env): Metadata {
  const origin = siteOrigin(env);
  const images = [{ url: SHARE[path].pic.src, ...SHARE_SIZE, alt: SHARE[path].title }];
  return {
    title,
    description,
    ...(origin ? { metadataBase: new URL(origin), alternates: { canonical: path } } : {}),
    openGraph: { type: "website", locale: "id_ID", siteName: "KlinikMu", title, description, ...(origin ? { url: path, images } : {}) },
    ...(origin ? { twitter: { card: "summary_large_image", title, description, images } } : {}),
    ...(indexable(env) ? {} : { robots: { index: false, follow: false } }),
    referrer: "no-referrer",
  };
}

export function robotsTxt(env: Env = process.env): string {
  const origin = siteOrigin(env);
  if (!origin || !indexable(env)) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
}

// The one page whose text carries its own date. No other page has a true one (a build date is none), so the others say nothing.
const CHANGED: Partial<Record<SitePath, string>> = { "/kebijakan-privasi": SITE_PRIVACY_VERSION };

// SITE_HOST passed the host[:port] check (src/lib/hosts.ts), so the origin needs no XML escaping.
export function sitemapXml(origin: string): string {
  const urls = SITE_PAGES.map((p) => `  <url><loc>${origin}${p}</loc>${CHANGED[p] ? `<lastmod>${CHANGED[p]}</lastmod>` : ""}</url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
