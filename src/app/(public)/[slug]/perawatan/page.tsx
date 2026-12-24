// Public treatments list page (/{slug}/perawatan; PR-64, PR-65, UX-51; T-123).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { CATEGORY_LABEL } from "../../../../modules/catalog/service/labels";
import { toTreatmentCard } from "../../../../modules/public-site";
import { loadPublicSite, NEUTRAL_NOT_FOUND_META, PublicShell } from "../_shared";

// Blocking dynamic route so unknown/unpublished/revoked tenants return a real HTTP 404 (not streamed 200).
export const instant = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const resolved = await loadPublicSite(slug);
  if (resolved.state !== "published" || !resolved.dto.sections.treatments) return NEUTRAL_NOT_FOUND_META;
  return {
    title: `Perawatan · ${resolved.dto.brand}`,
    description: `Informasi perawatan klinis yang tersedia di ${resolved.dto.brand}.`,
    referrer: "no-referrer",
  };
}

export default async function TreatmentsListPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const { slug } = await params;
  const resolved = await loadPublicSite(slug);
  if (resolved.state !== "published" || !resolved.dto.sections.treatments) notFound();

  const { dto } = resolved;
  const base = `/${dto.slug}`;
  // 19 §4 "filter kategori": server-rendered links (?kategori=), no JavaScript. Only categories that occur are offered;
  // an unknown value falls back to all treatments. ("filter keluhan" has no field in the DTO yet.)
  const categories = [...new Set(dto.treatments.map((t) => t.category).filter((c): c is string => c !== null))].sort((a, b) =>
    (CATEGORY_LABEL[a] ?? a).localeCompare(CATEGORY_LABEL[b] ?? b, "id"),
  );
  const raw = (await searchParams).kategori;
  const chosen = typeof raw === "string" && categories.includes(raw) ? raw : null;
  const cards = dto.treatments.filter((t) => chosen === null || t.category === chosen).map(toTreatmentCard);
  const chip = (active: boolean) =>
    active
      ? "inline-flex min-h-[var(--target)] items-center rounded-full border border-[var(--tint)] bg-tint-select px-3.5 text-[0.875rem] font-semibold text-tint-active no-underline"
      : "inline-flex min-h-[var(--target)] items-center rounded-full border border-[var(--separator)] bg-[var(--surface)] px-3.5 text-[0.875rem] font-medium text-[var(--label)] no-underline hover:border-[var(--tint)]";

  return (
    <PublicShell site={dto} active="perawatan" cta={{ page: "perawatan" }}>
      <div className="grid gap-6">
        <header className="grid gap-2">
          <h1 className="m-0 text-[2rem] font-bold tracking-tight">Perawatan</h1>
          <p className="m-0 text-[1rem] text-[var(--label-2)]">
            Perawatan yang tersedia di {dto.brand}. Dokter memeriksa dulu apakah perawatannya cocok untuk Anda.
          </p>
        </header>

        {categories.length > 1 && (
          <nav aria-label="Kategori perawatan" className="flex flex-wrap gap-2">
            <a href={`${base}/perawatan`} aria-current={chosen === null ? "page" : undefined} className={chip(chosen === null)}>
              Semua
            </a>
            {categories.map((c) => (
              <a
                key={c}
                href={`${base}/perawatan?kategori=${encodeURIComponent(c)}`}
                aria-current={chosen === c ? "page" : undefined}
                className={chip(chosen === c)}
              >
                {CATEGORY_LABEL[c] ?? c}
              </a>
            ))}
          </nav>
        )}

        {cards.length === 0 ? (
          <p className="m-0 rounded-[var(--radius-group)] bg-[var(--bg-grouped)] p-5 text-[0.9375rem] text-[var(--label-2)]">
            Belum ada perawatan yang dipublikasikan.
          </p>
        ) : (
          <div className="grid min-w-0 gap-4 min-[700px]:grid-cols-2 min-[1024px]:grid-cols-3">
            {cards.map((t) => (
              <a
                key={t.slug}
                href={`${base}/perawatan/${t.slug}`}
                className="grid min-w-0 content-between gap-3 rounded-[var(--radius-group)] border border-[var(--separator)] bg-[var(--surface)] p-5 text-[var(--label)] no-underline transition hover:border-[var(--tint)]"
              >
                {t.heroPhoto && (
                  // Decorative thumbnail (UX-51 card image 1:1): the heading names the link.
                  // eslint-disable-next-line @next/next/no-img-element -- first-party /media/public ref (CSP img-src 'self')
                  <img src={t.heroPhoto} alt="" className="aspect-square w-full rounded-[var(--radius-field)] bg-[var(--surface-2)] object-cover" />
                )}
                <div className="grid min-w-0 gap-1.5">
                  <h2 className="m-0 text-[1.0625rem] font-semibold leading-snug [overflow-wrap:anywhere]">{t.name}</h2>
                  <p className="m-0 text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">{t.purpose}</p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator)] pt-3 text-[0.875rem]">
                  <span className="font-medium text-[var(--label)]">{t.tariffText}</span>
                  {t.duration && <span className="text-[var(--label-2)]">{t.duration}</span>}
                </div>
              </a>
            ))}
          </div>
        )}
      </div>
    </PublicShell>
  );
}
