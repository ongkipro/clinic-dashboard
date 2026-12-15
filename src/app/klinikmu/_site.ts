// KlinikMu site helpers (HYG-AUDIT-93, DEC-219): origin, metadata and crawl files from configuration only (ARCH-9:
// the domain is SITE_HOST, never written in code). Pure: tests/platform/hosts.test.ts calls them without a server.
import type { Metadata } from "next";
import { SITE_PAGES } from "../../lib/hosts";

// The version of /kebijakan-privasi; HYG-AUDIT-94 stores it with each application's consent. Change it with the text.
export const SITE_PRIVACY_VERSION = "2026-12-15";

// Plain <a> full-document links on purpose (as the tenant site does): every site page is its own per-request response with a
// fresh CSP nonce and no-store, never an RSC prefetch or a client-side navigation through the rewrite.
export const LINKS = { home: "/", keamanan: "/keamanan", privasi: "/kebijakan-privasi", demo: "/ajukan-demo" } as const;

export const PRIMARY =
  "inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--tint)] px-5 text-center text-[1rem] font-semibold text-[var(--on-tint)] no-underline hover:bg-[var(--tint-pressed)]";
export const SECONDARY =
  "inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--surface)] px-5 text-center text-[1rem] font-semibold text-[var(--label)] no-underline hover:bg-[var(--surface-2)]";
export const CARD = "rounded-[var(--radius-group)] border border-[var(--separator)] bg-[var(--surface)] p-5";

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

// Search engines index the site only when DEPLOY_ENV is exactly "production": unset or unknown stays noindex (fails closed).
export const indexable = (env: Env = process.env) => env.DEPLOY_ENV === "production";

// Title (55–70 characters, " - KlinikMu"), description (120–155, a full stop), canonical and Open Graph per page.
export function siteMeta(path: (typeof SITE_PAGES)[number], title: string, description: string, env: Env = process.env): Metadata {
  const origin = siteOrigin(env);
  return {
    title,
    description,
    ...(origin ? { metadataBase: new URL(origin), alternates: { canonical: path } } : {}),
    openGraph: { type: "website", locale: "id_ID", siteName: "KlinikMu", title, description, ...(origin ? { url: path } : {}) },
    ...(indexable(env) ? {} : { robots: { index: false, follow: false } }),
    referrer: "no-referrer",
  };
}

export function robotsTxt(env: Env = process.env): string {
  const origin = siteOrigin(env);
  if (!origin || !indexable(env)) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
}

// SITE_HOST passed the host[:port] check (src/lib/hosts.ts), so the origin needs no XML escaping.
export function sitemapXml(origin: string): string {
  const urls = SITE_PAGES.map((p) => `  <url><loc>${origin}${p}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
