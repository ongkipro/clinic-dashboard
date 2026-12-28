import { cn } from "cn";
import type { TreatmentPage } from "../_contract";
import { DoctorGrid } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { FactList, OpenToday, PageHead, PriceLine, Section } from "../_parts/section";
import { CARD, longTitle, siteButton, WITH_BAR, WRAP } from "../_parts/style";

/** Default treatment detail page of the public clinic site. */
export function Treatment(model: TreatmentPage) {
  const { treatment } = model;
  const branchSlugSet = new Set(model.branches.map((branch) => branch.slug));
  const fallbackBranches = (
    branchSlugSet.size > 0
      ? model.site.branches.filter((branch) => branchSlugSet.has(branch.slug))
      : model.site.branches
  ).filter((branch) => Boolean(branch.address));

  const place = new Map(model.site.branches.map((b) => [b.slug, b]));

  // Little is written about it: one wide card instead of a column beside an empty page.
  const short = !treatment.photo && !model.caution && !model.priceDetail;

  const head = (
    <PageHead trail={[{ href: model.site.home, label: "Beranda" }, model.back]} name={treatment.name}>
      {treatment.category ? (
        <p className="text-[0.875rem] font-medium text-tint-ink">{treatment.category}</p>
      ) : null}
      <h1 className={cn(treatment.category && "mt-1.5", longTitle(treatment.name))}>{treatment.name}</h1>
      <p className="mt-4 max-w-[68ch] text-[1.0625rem] leading-relaxed text-[var(--label-2)]">
        {treatment.purpose}
      </p>
    </PageHead>
  );

  return (
    <SiteFrame site={model.site} cover={head}>
      <div className="bg-white">
        <div className={`${WRAP} py-[calc(var(--site-gap)/2)]`}>
          <div className={short ? "grid gap-6" : "grid gap-10 min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(0,360px)] min-[1000px]:items-start min-[1000px]:gap-12"}>
            {/* Placed first in DOM so phone readers see price, actions, and facts right after purpose; pinned beside text from 1000 px. */}
            <aside
              aria-labelledby="ringkasan-perawatan"
              className={`${CARD} p-[var(--site-card-pad)] ${short ? "grid gap-x-12 min-[700px]:grid-cols-2" : "min-[1000px]:sticky min-[1000px]:top-24 min-[1000px]:col-start-2 min-[1000px]:row-start-1"}`}
            >
              <div className="min-w-0">
              <h2 id="ringkasan-perawatan" className="text-[length:var(--site-h3)]">
                Ringkasan Perawatan
              </h2>

              <div className="mt-3">
                <PriceLine
                  price={treatment.price}
                  priced={treatment.priced}
                  className="block text-[1.25rem]"
                />
              </div>

              {model.book || model.site.whatsapp || fallbackBranches.length > 0 ? (
                <div className={cn("mt-5 flex flex-col gap-3", model.book && WITH_BAR)}>
                  {model.book ? (
                    <>
                      <a
                        href={model.book}
                        className={siteButton("default", `w-full justify-center ${WITH_BAR}`)}
                      >
                        Buat Janji
                      </a>
                      {model.site.whatsapp ? (
                        <a
                          href={model.site.whatsapp.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={siteButton("outline", `w-full justify-center ${WITH_BAR}`)}
                        >
                          {model.site.whatsapp.label}
                        </a>
                      ) : null}
                    </>
                  ) : model.site.whatsapp ? (
                    <a
                      href={model.site.whatsapp.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={siteButton("outline", "w-full justify-center rounded-[min(var(--site-r-button),1.75rem)] px-3 text-center [overflow-wrap:normal]")}
                    >
                      Tanyakan jadwal lewat WhatsApp
                    </a>
                  ) : (
                    <div className="space-y-2 border-t border-[var(--separator)] pt-4 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
                      {fallbackBranches.map((branch) => (
                        <p key={branch.slug} className="[overflow-wrap:anywhere]">
                          <span className="font-semibold text-[var(--label)]">{branch.name}:</span>{" "}
                          {branch.address}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
              </div>

              {model.facts.length > 0 ? (
                <FactList
                  facts={model.facts}
                  className={`mt-6 content-start border-t border-[var(--separator)] pt-6 ${short ? "min-[700px]:mt-0 min-[700px]:grid-cols-1 min-[700px]:border-t-0 min-[700px]:pt-0" : "min-[1000px]:grid-cols-1"}`}
                />
              ) : null}
            </aside>

            <div className={short ? "min-w-0" : "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-10 min-[1000px]:col-start-1 min-[1000px]:row-start-1"}>
              {treatment.photo ? (
                <figure className="m-0">
                  <div className="aspect-[16/10] w-full overflow-hidden rounded-[var(--site-r-photo)] bg-[var(--surface-2)]">
                    <img
                      src={treatment.photo.src}
                      srcSet={treatment.photo.srcSet}
                      sizes="(min-width: 1000px) 700px, 100vw"
                      alt={treatment.photo.alt}
                      className="block h-full w-full object-cover"
                    />
                  </div>
                  {treatment.photo.caption ? (
                    <figcaption className="mt-2.5 max-w-[68ch] text-[0.875rem] leading-relaxed text-[var(--label-2)]">
                      {treatment.photo.caption}
                    </figcaption>
                  ) : null}
                </figure>
              ) : null}

              {model.caution ? (
                <section
                  aria-labelledby="perhatian-kontraindikasi"
                  className="rounded-[var(--site-r-card)] border border-[var(--separator)] bg-[var(--site-ground)] p-[min(1.5rem,6.5vw)]"
                >
                  <h2 id="perhatian-kontraindikasi" className="text-[length:var(--site-h3)]">Perhatian &amp; Kontraindikasi</h2>
                  <p className="mt-3 max-w-[68ch] whitespace-pre-line text-[1rem] leading-relaxed text-[var(--label)]">
                    {model.caution}
                  </p>
                  <p className="mt-4 max-w-[68ch] text-[0.9375rem] font-medium leading-relaxed text-[var(--label-2)]">
                    {model.result}
                  </p>
                </section>
              ) : (
                <p className="max-w-[68ch] text-[0.9375rem] font-medium leading-relaxed text-[var(--label-2)]">
                  {model.result}
                </p>
              )}

              {/* the price itself stands beside; here only what it includes */}
              {model.priceDetail ? (
                <section aria-labelledby="tarif">
                  <h2 id="tarif">Tarif</h2>
                  <p className="mt-3 max-w-[68ch] whitespace-pre-line text-[1rem] leading-relaxed text-[var(--label-2)]">{model.priceDetail}</p>
                </section>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {model.branches.length > 0 ? (
        <Section id="tersedia-di-cabang" title="Tersedia di Cabang" tone="ground">
          <ul className="m-0 list-none border-b border-[var(--separator)] p-0">
            {model.branches.map((branch) => (
              <li
                key={branch.slug}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-[var(--separator)] py-5"
              >
                <div className="min-w-0">
                  <a
                    href={branch.href}
                    className="inline-flex min-h-[44px] items-center text-[1.0625rem] font-semibold text-[var(--label)] no-underline transition-colors hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] [overflow-wrap:anywhere]"
                  >
                    {branch.name}
                  </a>
                  {place.get(branch.slug)?.address ? (
                    <p className="max-w-[52ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">{place.get(branch.slug)?.address}</p>
                  ) : null}
                  <OpenToday text={place.get(branch.slug)?.today ?? null} />
                  {branch.price ? (
                    <p className="mt-1 tabular-nums text-[0.9375rem] font-medium text-[var(--label)]">
                      {branch.price}
                    </p>
                  ) : null}
                </div>
                {branch.book ? (
                  <a
                    href={branch.book}
                    aria-label={`Buat Janji di ${branch.name}`}
                    className={siteButton("outline", "shrink-0")}
                  >
                    Buat Janji
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {model.doctors.length > 0 ? (
        <Section
          id="dokter"
          title="Dokter"
          tone={model.branches.length > 0 ? "plain" : "ground"}
        >
          <p className="mb-6 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
            Praktik di cabang yang menyediakan perawatan ini.
          </p>
          <DoctorGrid doctors={model.doctors} />
        </Section>
      ) : null}
    </SiteFrame>
  );
}
