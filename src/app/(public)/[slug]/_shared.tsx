// Shared Apple-style light-only chrome and safe metadata/JSON-LD helpers for BOOKING_HOST public pages (UX-51, PR-64, PR-65; T-123).
// Finding #4: reads ONLY PublicSiteDto (zero tenantId, zero raw UUIDs, zero hidden prices/priceNote, zero third-party URLs).
// Finding #8: neutralNotFoundMeta() is byte-identical across unknown, unpublished, suspended, revoked-counsel, and expired-branch states.
import type { Metadata } from "next";
import { cn } from "cn";
import type { CSSProperties, ReactNode } from "react";
import { buttonVariants } from "../../../components/ui/button";
import { TabRow } from "../../../components/ui/tab-row";
import { formatPhone } from "../../../lib/phone";
import { appPool } from "../../../modules/org/context/store";
import {
  DEFAULT_LEGAL_TEMPLATES,
  type LegalTemplateKind,
  resolvePublicSiteBySlug,
  type PublicSiteDto,
  type ResolvedPublicSite,
} from "../../../modules/public-site";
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

// Where a doctor practises, as a sentence: "Praktik di Cabang BSD dan Cabang Senopati" (a branch name already says that it is a
// branch). Doctors are read live, branches from the published copy: a branch opened since then is left out, never shown by its code.
const names = new Intl.ListFormat("id", { type: "conjunction" });
export function practiceAt(site: PublicSiteDto, branchSlugs: string[]): string | null {
  const known = site.branches.filter((b) => branchSlugs.includes(b.slug)).map((b) => b.name);
  return known.length > 0 ? `Praktik di ${names.format(known)}` : null;
}

// A link that looks like a button: the app's own button states in the site's round shape.
export const siteButton = (variant: "default" | "secondary" | "outline", className?: string) =>
  cn(buttonVariants({ variant }), "rounded-full px-5 text-[0.9375rem] font-semibold no-underline [overflow-wrap:anywhere]", className);
// For the page's own Buat Janji and WhatsApp: on a phone the sticky bar shows the same two, so they hide there, except while the
// pixel consent banner hides that bar.
export const WITH_BAR = "max-[699px]:group-not-has-[#persetujuan-pixel-judul]/site:hidden";
export const siteCard =
  "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--surface)] p-5";
// Rows of links in a card. Each row brings its own padding, so the list takes it back at both ends.
export const siteRows = "-my-2 grid list-none divide-y divide-[var(--separator)] p-0";
// In the sticky bar: the two stay equally high when large text wraps one of them, and a wrapped label is no circle.
const barButton = "h-auto min-w-min flex-1 rounded-[22px] px-2 [overflow-wrap:normal]";

export function Crumbs({ href, parent, name }: { href: string; parent: string; name: string }) {
  return (
    <nav aria-label="Breadcrumb" className="text-[0.875rem] text-[var(--label-2)] [overflow-wrap:anywhere]">
      <a href={href} className="inline-flex min-h-[var(--target)] items-center text-[var(--tint)] no-underline hover:underline">
        {parent}
      </a>
      <span aria-hidden="true"> / </span>
      <span>{name}</span>
    </nav>
  );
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
  hideMenu = false,
  children,
}: {
  site: PublicSiteDto;
  active: "home" | "perawatan" | "cabang" | "dokter" | "legal" | "booking";
  cta: ShellCta | null;
  hideMenu?: boolean; // the clinic's name stays as the way home (a step-by-step page such as booking)
  children: ReactNode;
}) {
  // The tenant accent replaces --tint (D-16); tokens.css derives every other colour again on the element that carries it.
  const accent = site.accent && /^#[0-9A-Fa-f]{6}$/.test(site.accent) ? site.accent : null;
  const accentStyle: CSSProperties | undefined = accent ? ({ "--tint": accent } as CSSProperties) : undefined;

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

  // Compact: room inside the footer for the fixed bar (the sticky bar, or the booking form's own action bar). rem, so
  // the room grows with a larger text size.
  const bottomBar = cta !== null || active === "booking";

  return (
    <div
      className="group/site flex min-h-dvh flex-col bg-[var(--bg)] text-[var(--label)] antialiased"
      style={accentStyle}
    >
      <header className="sticky top-0 z-20 border-b border-[var(--separator)] bg-[var(--bg)]/92 backdrop-blur-[8px]">
        <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 min-[700px]:px-6 min-[700px]:py-3.5">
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
          {!hideMenu && (
            <TabRow aria-label="Navigasi situs klinik" current={active} className="flex flex-wrap items-center gap-1 min-[700px]:gap-1.5">
              {nav.map((item) => (
                <a
                  key={item.id}
                  href={item.href}
                  aria-current={active === item.id ? "page" : undefined}
                  className={cn(
                    "inline-flex min-h-[var(--target)] items-center rounded-full px-3 text-[0.9375rem] no-underline focus-visible:-outline-offset-2 min-[700px]:px-3.5", // the scrolling row cuts an outer ring
                    active === item.id
                      ? "bg-tint-select font-semibold text-tint-active"
                      : "font-medium text-[var(--label-2)] hover:bg-[var(--surface-2)] active:bg-pressed",
                  )}
                >
                  {item.label}
                </a>
              ))}
              {/* PR-67 "every public page offers booking" (HYG-AUDIT-48): at regular widths the sticky bar is hidden, so the header
                  carries Buat Janji (outline: a page's own inline action stays the prominent one, and the pale fill beside it means "here"). */}
              {ctaBook && (
                <a href={ctaBook} className={siteButton("outline", "hidden px-4 min-[700px]:inline-flex")}>
                  Buat Janji
                </a>
              )}
            </TabRow>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1040px] flex-1 px-4 py-8 min-[700px]:px-6 min-[700px]:py-12">
        {children}
      </main>

      <footer
        className={cn(
          "mt-8 border-t border-[var(--separator)] bg-[var(--bg-grouped)]",
          bottomBar && "pb-[calc(env(safe-area-inset-bottom)+4rem)] min-[700px]:pb-0",
        )}
      >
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
            className={siteButton("default", barButton)}
          >
            Buat Janji
          </a>
          {ctaWa && (
            <a
              href={ctaWa.href}
              target="_blank"
              rel="noopener noreferrer"
              className={siteButton("outline", barButton)}
            >
              WhatsApp
            </a>
          )}
        </nav>
      )}
    </div>
  );
}

// A published policy page (stored text, shown as it is). The text opens with its own title line; the heading above already says it,
// so that one line is left out when it is exactly the standard one. A phone number opens the dialler.
const LEGAL_DATE = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "Asia/Jakarta" });
export function LegalPage({ site, kind, title }: { site: PublicSiteDto; kind: LegalTemplateKind; title: string }) {
  const heading = DEFAULT_LEGAL_TEMPLATES[kind].split("\n", 1)[0].replaceAll("{{klinik.nama}}", site.brand);
  const { body, version } = site.legalPages[kind];
  const text = body.startsWith(`${heading}\n`) ? body.slice(heading.length).trimStart() : body;
  return (
    <PublicShell site={site} active="legal" cta={{ page: null }}>
      <article className="grid max-w-[720px] gap-4">
        <h1 className="m-0 text-[2rem] font-bold tracking-tight">{title}</h1>
        {/* the text is frozen in the published site version, so its date is the date that version went live (q-privacy-1) */}
        <p className="m-0 text-sm text-[var(--label-2)]">{`Versi ${version}, berlaku sejak ${LEGAL_DATE.format(new Date(site.builtAt))}`}</p>
        <div className="whitespace-pre-line text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
          {text.split(/(\+62\d{8,12})(?!\d)/).map((part, i) =>
            i % 2 === 1 ? (
              <a key={i} href={`tel:${part}`} className="whitespace-nowrap font-medium text-[var(--tint)] underline underline-offset-4">
                {formatPhone(part)}
              </a>
            ) : (
              part
            ),
          )}
        </div>
      </article>
    </PublicShell>
  );
}
