// Public branch detail page (/{slug}/cabang/{branch}; PR-2, PR-64, UX-51; T-123).
// Finding #5: displays live reason-free branch_closures overlaid at serve time.
import { cn } from "cn";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import {
  Crumbs,
  loadPublicSite,
  NEUTRAL_NOT_FOUND_META,
  PublicShell,
  safeJsonLd,
  siteButton,
  siteCard,
  siteRows,
  weekdayLabel,
  WITH_BAR,
} from "../../_shared";
import { PublicPixelGate } from "../../_pixel-gate";
import { bookingHref, clockLabel, whatsappLink, zoneLabel } from "../../booking/model";

// Blocking dynamic route so unknown/unpublished/revoked tenants return a real HTTP 404 (not streamed 200).
export const instant = false;

// schema.org day names by EXTRACT(DOW) weekday (0 = Minggu), for MedicalClinic.openingHoursSpecification (UX-51).
const SCHEMA_DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
// A closure date (YYYY-MM-DD, a calendar day at the branch) in the house format "25 Des 2026"; formatted in UTC so the
// calendar day never shifts.
const dayFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
const closureDay = (date: string) => dayFmt.format(new Date(`${date}T00:00:00Z`));

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; branch: string }>;
}): Promise<Metadata> {
  await connection();
  const { slug, branch } = await params;
  const resolved = await loadPublicSite(slug);
  if (resolved.state !== "published" || !resolved.dto.sections.branches) return NEUTRAL_NOT_FOUND_META;
  const item = resolved.dto.branches.find((b) => b.slug === branch);
  if (!item) return NEUTRAL_NOT_FOUND_META;
  return {
    title: `${item.name} · ${resolved.dto.brand}`,
    description: item.address ?? `Informasi jam operasional dan lokasi ${item.name}.`,
    referrer: "no-referrer",
  };
}

export default async function BranchDetailPage({
  params,
}: {
  params: Promise<{ slug: string; branch: string }>;
}) {
  await connection();
  const { slug, branch } = await params;
  const resolved = await loadPublicSite(slug);
  if (resolved.state !== "published" || !resolved.dto.sections.branches) notFound();

  const item = resolved.dto.branches.find((b) => b.slug === branch);
  if (!item) notFound();

  const { dto } = resolved;
  const base = `/${dto.slug}`;
  const treatments = dto.treatments.filter((t) => t.branchSlugs.includes(item.slug));
  // Without any published price one sentence says it for the whole list, not every row.
  const priced = treatments.some((t) => (t.branchTariffs.find((x) => x.branchSlug === item.slug)?.tariff ?? t.tariff).kind === "amount");
  const branchWa = whatsappLink(item.whatsapp, { brand: dto.brand, page: "cabang" });
  const ld = {
    "@context": "https://schema.org",
    "@type": "MedicalClinic",
    name: `${dto.brand}, ${item.name}`,
    address: item.address ?? undefined,
    openingHoursSpecification:
      item.hours.length > 0
        ? item.hours.map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: SCHEMA_DAY[h.weekday], opens: h.opens, closes: h.closes }))
        : undefined,
  };

  return (
    <PublicShell site={dto} active="cabang" cta={{ page: "cabang", branch: item.slug, whatsapp: item.whatsapp }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(ld) }}
      />

      <article className="grid gap-6 min-[1000px]:grid-cols-2 min-[1000px]:items-start">
        <header className="grid gap-2 min-[1000px]:col-span-2">
          <Crumbs href={`${base}/cabang`} parent="Cabang" name={item.name} />
          <h1 className="m-0 text-[2rem] font-bold tracking-tight [overflow-wrap:anywhere]">{item.name}</h1>
          {item.address && <p className="m-0 text-[1rem] text-[var(--label-2)]">{item.address}</p>}
          <div className={cn("flex flex-wrap gap-3 pt-2", !item.mapUrl && WITH_BAR)}>
            <a
              href={bookingHref(dto.slug, { page: "cabang", branch: item.slug })}
              className={siteButton("default", WITH_BAR)}
            >
              Buat Janji di Cabang Ini
            </a>
            {item.mapUrl && (
              <a
                href={item.mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={siteButton("secondary")}
              >
                Buka Peta
              </a>
            )}
            {branchWa && (
              <a
                href={branchWa.href}
                target="_blank"
                rel="noopener noreferrer"
                className={siteButton("outline", WITH_BAR)}
              >
                {branchWa.label}
              </a>
            )}
          </div>
        </header>

        <div className="grid min-w-0 gap-6">
          <section className={siteCard}>
            <h2 className="m-0 text-[1.125rem] font-semibold">Jam Operasional ({zoneLabel(item.timezone)})</h2>
            {item.hours.length === 0 ? (
              <p className="m-0 text-[0.9375rem] text-[var(--label-2)]">Jam buka belum tersedia. Hubungi cabang ini untuk menanyakannya.</p>
            ) : (
              <ul className="m-0 grid list-none gap-1.5 p-0 text-[0.9375rem]">
                {item.hours.map((h) => (
                  <li key={`${h.weekday}-${h.opens}`} className="flex flex-wrap justify-between gap-x-4 border-b border-[var(--separator)] py-1.5 last:border-none">
                    <span className="font-medium">{weekdayLabel(h.weekday)}</span>
                    <span className="whitespace-nowrap tabular-nums text-[var(--label-2)]">{clockLabel(h.opens)}–{clockLabel(h.closes)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {item.closures.length > 0 && (
            <section className="grid gap-2.5 rounded-[var(--radius-group)] bg-[var(--warning-soft)] p-5 text-[var(--warning)]">
              <h2 className="m-0 text-[1.0625rem] font-semibold">Penyesuaian Jadwal Operasional</h2>
              <ul className="m-0 grid list-none gap-1.5 p-0 text-[0.9375rem]">
                {item.closures.map((c, idx) => (
                  <li key={`${c.date}-${idx}`} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5">
                    <span className="font-medium tabular-nums">{closureDay(c.date)}</span>
                    <span className="tabular-nums">
                      {c.opens && c.closes
                        ? `Tutup sementara ${clockLabel(c.opens)}–${clockLabel(c.closes)} ${zoneLabel(item.timezone)}`
                        : "Tutup sepanjang hari"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {treatments.length > 0 && (
          <section className={siteCard}>
            <h2 className="m-0 text-[1.125rem] font-semibold">Perawatan di Cabang Ini</h2>
            {!priced && <p className="m-0 text-[0.9375rem] text-[var(--label-2)]">Harga dijelaskan saat konsultasi.</p>}
            <ul className={siteRows}>
              {treatments.map((t) => {
                const bt = t.branchTariffs.find((x) => x.branchSlug === item.slug);
                return (
                  <li
                    key={t.slug}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-[0.9375rem]"
                  >
                    <a
                      href={`${base}/perawatan/${t.slug}`}
                      className="inline-flex min-h-[var(--target)] min-w-0 items-center font-semibold text-[var(--tint)] no-underline [overflow-wrap:anywhere] hover:underline"
                    >
                      {t.name}
                    </a>
                    {priced && <span className="text-[var(--label-2)]">{bt?.tariff.text ?? t.tariff.text}</span>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </article>

      <PublicPixelGate
        slug={dto.slug}
        pathname={`${base}/cabang/${item.slug}`}
        clinicName={dto.brand}
        metaPixelId={resolved.metaPixelId}
        gaMeasurementId={resolved.gaMeasurementId}
        pixelConfigRevision={resolved.pixelConfigRevision}
      />
    </PublicShell>
  );
}
