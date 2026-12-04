// Shared Apple-style light-only chrome and safe metadata/JSON-LD helpers for BOOKING_HOST public pages (UX-51, PR-64, PR-65; T-123).
// Finding #4: reads ONLY PublicSiteDto (zero tenantId, zero raw UUIDs, zero hidden prices/priceNote, zero third-party URLs).
// Finding #8: neutralNotFoundMeta() is byte-identical across unknown, unpublished, suspended, revoked-counsel, and expired-branch states.
import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import { appPool } from "../../../modules/org/context/store";
import { resolvePublicSiteBySlug, type PublicSiteDto, type ResolvedPublicSite } from "../../../modules/public-site";
import { pressedOf, softOf } from "../../../styles/tokens";
import { bookingHref, type Page, whatsappLink } from "./booking/model";

export const NEUTRAL_NOT_FOUND_META: Metadata = {
  title: "Halaman Tidak Ditemukan",
  description: "Halaman yang Anda cari tidak tersedia.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export async function loadPublicSite(slug: string): Promise<ResolvedPublicSite> {
  return resolvePublicSiteBySlug(slug, await appPool());
}

export function safeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

const WEEKDAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;
export function weekdayLabel(w: number): string {
  return WEEKDAYS[w] ?? "";
}

// What the sticky "Buat Janji" + "WhatsApp" bar (UI-16, UX-51, PR-67) prefills for this page. null on the booking page.
export type ShellCta = {
  page: Page | null;
  treatment?: string | null;
  branch?: string | null;
  doctor?: string | null;
  whatsapp?: string | null; // the page's own number; default: the first branch with one
};

export function PublicShell({
  site,
  active,
  cta,
  children,
}: {
  site: PublicSiteDto;
  active: "home" | "perawatan" | "cabang" | "dokter" | "legal" | "booking";
  cta: ShellCta | null;
  children: ReactNode;
}) {
  // The tenant accent replaces --tint and the two tokens derived from it (D-16); --tint-pressed and --tint-soft are
  // computed on :root from the default tint, so they must be overridden here too.
  const accent = site.accent && /^#[0-9A-Fa-f]{6}$/.test(site.accent) ? site.accent : null;
  const accentStyle: CSSProperties | undefined = accent
    ? ({ "--tint": accent, "--tint-pressed": pressedOf(accent), "--tint-soft": softOf(accent) } as CSSProperties)
    : undefined;

  const base = `/${site.slug}`;
  const ctaBook = cta
    ? bookingHref(site.slug, { page: cta.page, treatment: cta.treatment, branch: cta.branch, doctor: cta.doctor })
    : null;
  const ctaWa = cta
    ? whatsappLink(cta.whatsapp ?? site.branches.find((b) => b.whatsapp)?.whatsapp ?? null, { brand: site.brand, page: cta.page })
    : null;
  const nav = [
    { id: "home", label: "Beranda", href: base, show: true },
    { id: "perawatan", label: "Perawatan", href: `${base}/perawatan`, show: site.sections.treatments },
    { id: "cabang", label: "Cabang", href: `${base}/cabang`, show: site.sections.branches },
    { id: "dokter", label: "Dokter", href: `${base}/dokter`, show: site.sections.doctors },
  ].filter((n) => n.show);

  // Compact: room under the footer for the fixed bar (the sticky bar, or the booking form's own action bar). rem, so
  // the room grows with a larger text size.
  const bottomBar = cta !== null || active === "booking";

  return (
    <div
      className={`group/site min-h-dvh bg-[var(--bg)] text-[var(--label)] antialiased${
        bottomBar ? " pb-[calc(env(safe-area-inset-bottom)+5rem)] min-[700px]:pb-0" : ""
      }`}
      style={accentStyle}
    >
      <header className="sticky top-0 z-20 border-b border-[var(--separator)] bg-[var(--bg)]/92 backdrop-blur-[8px]">
        <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 min-[700px]:px-6">
          {/* Plain <a> full-document links across public pages so T-127 marketing pixels never survive SPA nav onto health routes. */}
          <a
            href={base}
            className="inline-flex min-h-[var(--target)] min-w-0 items-center gap-2.5 text-[1.125rem] font-semibold tracking-tight text-[var(--label)] no-underline [overflow-wrap:anywhere]"
          >
            {site.logo && (
              // eslint-disable-next-line @next/next/no-img-element -- first-party /media/public ref (CSP img-src 'self'); decorative next to the name
              <img src={site.logo} alt="" className="h-8 w-auto max-w-[120px] shrink-0 object-contain" />
            )}
            {site.brand}
          </a>
          <nav aria-label="Navigasi situs klinik" className="flex flex-wrap items-center gap-1.5">
            {nav.map((item) => (
              <a
                key={item.id}
                href={item.href}
                aria-current={active === item.id ? "page" : undefined}
                className={
                  active === item.id
                    ? "inline-flex min-h-[var(--target)] items-center rounded-full bg-[var(--surface-2)] px-3.5 text-[0.9375rem] font-semibold text-[var(--tint)] no-underline"
                    : "inline-flex min-h-[var(--target)] items-center rounded-full px-3.5 text-[0.9375rem] font-medium text-[var(--label-2)] no-underline hover:bg-[var(--surface-2)]"
                }
              >
                {item.label}
              </a>
            ))}
            {/* PR-67 "every public page offers booking" (HYG-AUDIT-48): at regular widths the sticky bar is hidden, so the header
                carries Buat Janji (soft, so a page's own inline action stays the prominent one). */}
            {ctaBook && (
              <a
                href={ctaBook}
                className="hidden min-h-[var(--target)] items-center rounded-full bg-[var(--tint-soft)] px-4 text-[0.9375rem] font-semibold text-[var(--tint)] no-underline hover:bg-[var(--surface-2)] min-[700px]:inline-flex"
              >
                Buat Janji
              </a>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1040px] px-4 py-8 min-[700px]:px-6 min-[700px]:py-12">
        {children}
      </main>

      <footer className="mt-16 border-t border-[var(--separator)] bg-[var(--bg-grouped)]">
        <div className="mx-auto flex max-w-[1040px] flex-col gap-4 px-4 py-8 text-[0.875rem] text-[var(--label-2)] min-[700px]:flex-row min-[700px]:items-center min-[700px]:justify-between min-[700px]:px-6">
          <p className="m-0 font-medium text-[var(--label)]">{site.brand}</p>
          <nav aria-label="Informasi kebijakan" className="flex flex-wrap gap-x-5 gap-y-2">
            <a href={`${base}/kebijakan-privasi`} className="text-[var(--label-2)] underline-offset-4 hover:underline">
              Kebijakan Privasi
            </a>
            <a href={`${base}/syarat-ketentuan`} className="text-[var(--label-2)] underline-offset-4 hover:underline">
              Syarat &amp; Ketentuan
            </a>
            <a href={`${base}/kebijakan-pembatalan`} className="text-[var(--label-2)] underline-offset-4 hover:underline">
              Kebijakan Pembatalan
            </a>
          </nav>
        </div>
      </footer>

      {/* UI-16 / UX-51: compact-only sticky bar with two labelled actions; plain links, no JavaScript. Hidden while the
          pixel consent banner (also fixed to the bottom) waits for a choice, so the bar never covers Tolak / Terima. */}
      {ctaBook && (
        <nav
          aria-label="Buat janji atau hubungi klinik"
          className="bar-glass fixed inset-x-0 bottom-0 z-20 flex gap-3 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 group-has-[#persetujuan-pixel-judul]/site:hidden min-[700px]:hidden"
        >
          <a
            href={ctaBook}
            className="inline-flex min-h-[var(--target)] min-w-0 flex-1 items-center justify-center rounded-full bg-[var(--tint)] px-4 text-center text-[0.9375rem] font-semibold text-[var(--on-tint)] no-underline [overflow-wrap:anywhere] hover:bg-[var(--tint-pressed)]"
          >
            Buat Janji
          </a>
          {ctaWa && (
            <a
              href={ctaWa.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[var(--target)] min-w-0 flex-1 items-center justify-center rounded-full border border-[var(--separator)] bg-[var(--surface)] px-4 text-center text-[0.9375rem] font-semibold text-[var(--label)] no-underline [overflow-wrap:anywhere]"
            >
              WhatsApp
            </a>
          )}
        </nav>
      )}
    </div>
  );
}
