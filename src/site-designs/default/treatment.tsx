import { cn } from "cn";
import type { TreatmentPage } from "../_contract";
import { AskToo, MainWay, Places } from "../_parts/actions";
import { DoctorGrid, TreatmentPlaceRow } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { FactList, PageHead, PriceLine, Section } from "../_parts/section";
import { CARD, longTitle, WITH_BAR, WRAP } from "../_parts/style";

/** Default treatment detail page of the public clinic site. */
export function Treatment(model: TreatmentPage) {
  const { treatment } = model;
  // Little is written about it: one wide card and the text below it instead of a column beside an empty page.
  const short = !treatment.photo && (model.caution ?? "").length + (model.priceDetail ?? "").length < 320;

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
              className={`${CARD} p-[var(--site-card-pad)] ${short ? `grid gap-x-12 ${model.facts.length > 0 ? "min-[700px]:grid-cols-2" : ""}` : "min-[1000px]:sticky min-[1000px]:top-24 min-[1000px]:col-start-2 min-[1000px]:row-start-1"}`}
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

              <div className={cn("mt-5 flex flex-col gap-3 empty:hidden", (model.book || (model.site.whatsapp && !model.site.book)) && WITH_BAR)}>
                <MainWay site={model.site} book={model.book} label={model.site.book ? "Tanyakan jadwal lewat WhatsApp" : undefined} className="w-full justify-center" />
                <AskToo site={model.site} book={model.book} className="w-full justify-center" />
                <Places site={model.site} branches={model.branches} className="border-t border-[var(--separator)] pt-4" />
              </div>
              </div>

              {model.facts.length > 0 ? (
                <FactList
                  facts={model.facts}
                  className={`mt-6 content-start border-t border-[var(--separator)] pt-6 ${short ? "min-[700px]:mt-0 min-[700px]:grid-cols-1 min-[700px]:border-t-0 min-[700px]:pt-0" : "min-[1000px]:grid-cols-1"}`}
                />
              ) : null}
            </aside>

            <div className={short ? "grid min-w-0 gap-6" : "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-10 min-[1000px]:col-start-1 min-[1000px]:row-start-1"}>
              {treatment.photo ? (
                <figure className="m-0">
                  <div className="aspect-[16/10] w-full overflow-hidden rounded-[var(--site-r-photo)] bg-[var(--surface-2)]">
                    <img
                      src={treatment.photo.src}
                      srcSet={treatment.photo.srcSet}
                      sizes="(min-width: 1000px) 700px, 100vw"
                      fetchPriority="high"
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
          <ul className="m-0 list-none border-t border-[var(--separator)] p-0">
            {model.branches.map((branch) => <TreatmentPlaceRow key={branch.slug} branch={branch} />)}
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
