// Public treatment detail page (/{slug}/perawatan/{treatment}; PR-64, PR-65, UX-51; T-123).
// Finding #1 & #4: HTML, <meta>, and JSON-LD derive strictly from PublicTreatmentDto via single-DTO serializers.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { appPool } from "../../../../../modules/org/context/store";
import {
  type PublicSiteDto,
  type PublicTreatmentDto,
  resolvePublicDoctorsBySlug,
  toTreatmentJsonLd,
  toTreatmentMeta,
} from "../../../../../modules/public-site";
import { loadPublicSite, NEUTRAL_NOT_FOUND_META, PublicShell, safeJsonLd } from "../../_shared";
import { bookingHref, whatsappLink } from "../../booking/model";

// UX-51 <title> "{Perawatan} — {Klinik} {Kota}": the city only when every branch offering the treatment shares one. The
// snapshot falls back to the branch name when the address has no city part (0136 public_site), so such a value is no city.
function cityOf(dto: PublicSiteDto, item: PublicTreatmentDto): string | null {
  const offering = dto.branches.filter((b) => item.branchSlugs.includes(b.slug));
  if (offering.length === 0 || offering.some((b) => !b.city || b.city === b.name)) return null;
  const cities = new Set(offering.map((b) => b.city));
  return cities.size === 1 ? [...cities][0] : null;
}

// Blocking dynamic route so unknown/unpublished/revoked tenants return a real HTTP 404 (not streamed 200).
export const instant = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; treatment: string }>;
}): Promise<Metadata> {
  await connection();
  const { slug, treatment } = await params;
  const resolved = await loadPublicSite(slug);
  if (resolved.state !== "published" || !resolved.dto.sections.treatments) return NEUTRAL_NOT_FOUND_META;
  const item = resolved.dto.treatments.find((t) => t.slug === treatment);
  if (!item) return NEUTRAL_NOT_FOUND_META;
  const meta = toTreatmentMeta(item, resolved.dto.brand);
  const city = cityOf(resolved.dto, item);
  return {
    title: city ? `${meta.title} ${city}` : meta.title,
    description: meta.description,
    referrer: "no-referrer",
  };
}

export default async function TreatmentDetailPage({
  params,
}: {
  params: Promise<{ slug: string; treatment: string }>;
}) {
  await connection();
  const { slug, treatment } = await params;
  const resolved = await loadPublicSite(slug);
  if (resolved.state !== "published" || !resolved.dto.sections.treatments) notFound();

  const item = resolved.dto.treatments.find((t) => t.slug === treatment);
  if (!item) notFound();

  const { dto } = resolved;
  const base = `/${dto.slug}`;
  const branchNameBySlug = new Map(dto.branches.map((b) => [b.slug, b.name]));
  const defaultBranchSlug = item.branchSlugs.length === 1 ? item.branchSlugs[0] : null;
  const waNumber =
    dto.branches.find((b) => item.branchSlugs.includes(b.slug) && b.whatsapp)?.whatsapp ??
    dto.branches.find((b) => b.whatsapp)?.whatsapp ??
    null;
  const treatmentWa = whatsappLink(waNumber, { brand: dto.brand, page: "perawatan" });
  const ld = toTreatmentJsonLd(item, dto.brand, `${base}/perawatan/${item.slug}`);
  // UX-51 "doctors (with consent)": doctors who practise at a branch offering this treatment (the DTO has no
  // doctor-per-treatment link, so the copy says where they practise, not that they perform it).
  const doctors = dto.sections.doctors
    ? (await resolvePublicDoctorsBySlug(dto.slug, await appPool())).filter((d) => d.branchSlugs.some((bs) => item.branchSlugs.includes(bs)))
    : [];

  return (
    <PublicShell
      site={dto}
      active="perawatan"
      // PR-67: booking is offered on every page; a treatment that is not bookable online opens the booking without it.
      cta={{ page: "perawatan", treatment: item.bookable ? item.slug : null, branch: defaultBranchSlug, whatsapp: waNumber }}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(ld) }}
      />

      <article className="grid max-w-[760px] gap-6">
        <nav aria-label="Breadcrumb" className="text-[0.875rem] text-[var(--label-2)]">
          <a href={`${base}/perawatan`} className="inline-flex min-h-[var(--target)] items-center text-[var(--tint)] no-underline hover:underline">
            Perawatan
          </a>
          <span aria-hidden="true"> / </span>
          <span>{item.name}</span>
        </nav>

        <header className="grid gap-3">
          <h1 className="m-0 text-[2rem] font-bold tracking-tight">{item.name}</h1>
          <p className="m-0 text-[1.0625rem] leading-relaxed text-[var(--label-2)]">{item.purpose}</p>
          <div className="flex flex-wrap gap-3 pt-1">
            {item.bookable && (
              <a
                href={bookingHref(dto.slug, {
                  page: "perawatan",
                  treatment: item.slug,
                  branch: defaultBranchSlug,
                })}
                className="inline-flex min-h-[var(--target)] items-center rounded-full bg-[var(--tint)] px-5 text-[0.9375rem] font-semibold text-white no-underline"
              >
                Buat Janji
              </a>
            )}
            {treatmentWa && (
              <a
                href={treatmentWa.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[var(--target)] items-center rounded-full border border-[var(--separator)] bg-[var(--surface)] px-5 text-[0.9375rem] font-semibold text-[var(--label)] no-underline"
              >
                {treatmentWa.label}
              </a>
            )}
          </div>
        </header>

        {item.heroPhoto && (
          <figure className="m-0 grid gap-2">
            <div className="overflow-hidden rounded-[var(--radius-group)] bg-[var(--surface-2)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.heroPhoto}
                alt={item.heroAlt ?? item.name}
                className="aspect-[3/2] w-full object-cover"
              />
            </div>
            {item.caption && (
              <figcaption className="text-[0.875rem] text-[var(--label-2)]">{item.caption}</figcaption>
            )}
          </figure>
        )}

        {/* UX-51 order: who performs it, duration, downtime, sessions and interval, contraindications, then the tariff. */}
        <section className="grid gap-3 rounded-[var(--radius-group)] bg-[var(--bg-grouped)] p-5">
          <h2 className="m-0 text-[1.125rem] font-semibold">Ringkasan Tindakan</h2>
          <dl className="m-0 grid gap-3 text-[0.9375rem] min-[700px]:grid-cols-2">
            <div>
              <dt className="text-[0.8125rem] text-[var(--label-2)]">Dilakukan oleh</dt>
              <dd className="m-0 font-medium">{item.performedBy}</dd>
            </div>
            {item.duration && (
              <div>
                <dt className="text-[0.8125rem] text-[var(--label-2)]">Estimasi durasi</dt>
                <dd className="m-0 font-medium">{item.duration}</dd>
              </div>
            )}
            {item.downtime && (
              <div>
                <dt className="text-[0.8125rem] text-[var(--label-2)]">Masa pemulihan</dt>
                <dd className="m-0 font-medium">{item.downtime}</dd>
              </div>
            )}
            {item.sessions && (
              <div>
                <dt className="text-[0.8125rem] text-[var(--label-2)]">Rangkaian sesi</dt>
                <dd className="m-0 font-medium">{item.sessions}</dd>
              </div>
            )}
          </dl>
        </section>

        {item.contraindications && (
          <section className="grid gap-2 rounded-[var(--radius-group)] border border-[var(--separator)] bg-[var(--surface)] p-5">
            <h2 className="m-0 text-[1.125rem] font-semibold">Perhatian &amp; Kontraindikasi</h2>
            <p className="m-0 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">{item.contraindications}</p>
          </section>
        )}

        <section className="grid gap-1 rounded-[var(--radius-group)] bg-[var(--bg-grouped)] p-5 text-[0.9375rem]">
          <h2 className="m-0 text-[1.125rem] font-semibold">Tarif</h2>
          <p className="m-0 font-medium">{item.tariff.text}</p>
          {item.tariff.kind === "amount" && item.tariff.note && (
            <p className="m-0 text-[0.8125rem] text-[var(--label-2)]">{item.tariff.note}</p>
          )}
        </section>

        {item.branchTariffs.length > 0 && (
          <section className="grid gap-3">
            <h2 className="m-0 text-[1.125rem] font-semibold">Tersedia di Cabang</h2>
            <ul className="m-0 grid list-none gap-2.5 p-0">
              {item.branchTariffs.map((bt) => (
                <li
                  key={bt.branchSlug}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-group)] border border-[var(--separator)] bg-[var(--surface)] px-4 py-3 text-[0.9375rem]"
                >
                  <a
                    href={`${base}/cabang/${bt.branchSlug}`}
                    className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)] no-underline hover:underline"
                  >
                    {branchNameBySlug.get(bt.branchSlug) ?? bt.branchSlug}
                  </a>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-[var(--label-2)]">{bt.tariff.text}</span>
                    {item.bookable && (
                      <a
                        href={bookingHref(dto.slug, {
                          page: "perawatan",
                          treatment: item.slug,
                          branch: bt.branchSlug,
                        })}
                        className="inline-flex min-h-[var(--target)] items-center rounded-full bg-[var(--surface-2)] px-3.5 text-[0.875rem] font-semibold text-[var(--label)] no-underline"
                      >
                        Buat Janji
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {doctors.length > 0 && (
          <section className="grid gap-3">
            <h2 className="m-0 text-[1.125rem] font-semibold">Dokter</h2>
            <p className="m-0 text-[0.9375rem] text-[var(--label-2)]">Praktik di cabang yang menyediakan perawatan ini.</p>
            <ul className="m-0 grid list-none gap-2.5 p-0">
              {doctors.map((d) => (
                <li
                  key={d.slug}
                  className="grid gap-0.5 rounded-[var(--radius-group)] border border-[var(--separator)] bg-[var(--surface)] px-4 py-3 text-[0.9375rem]"
                >
                  <a href={`${base}/dokter/${d.slug}`} className="font-semibold text-[var(--tint)] no-underline hover:underline">
                    {d.name}
                  </a>
                  {d.title && <span className="text-[0.875rem] text-[var(--label-2)]">{d.title}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </PublicShell>
  );
}
