import type { TreatmentPage } from "../_contract";
import { AskToo, MainWay } from "../_parts/actions";
import { TreatmentPlaceRow } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { PriceLine, Trail } from "../_parts/section";
import { WRAP } from "../_parts/style";
import styles from "./design.module.css";
import { DoctorIndexList, formatIndex } from "./pieces";

/** Editorial treatment detail page for Contoh Studio. */
export function Treatment(model: TreatmentPage) {
  const { treatment } = model;

  return (
    <SiteFrame site={model.site}>
      <article className="bg-white text-[var(--label)]">
        <header className={`${WRAP} pt-6 pb-8 min-[700px]:pt-10 min-[700px]:pb-12`}>
          <Trail trail={[{ href: model.site.home, label: "Beranda" }, model.back]} name={treatment.name} />

          {treatment.category ? (
            <p className={`${styles.kicker} mb-3`}>{treatment.category}</p>
          ) : null}

          <h1 className={styles.coverTitle}>{treatment.name}</h1>

          <p className="mt-6 max-w-[60ch] text-[1.125rem] leading-relaxed text-[var(--label-2)] min-[700px]:text-[1.25rem]">
            {treatment.purpose}
          </p>

          {treatment.photo ? (
            <figure className="m-0 mt-8 min-[900px]:mt-10">
              <div className="aspect-[16/9] w-full overflow-hidden bg-[var(--surface-2)]">
                <img
                  src={treatment.photo.src}
                  srcSet={treatment.photo.srcSet}
                  sizes="(min-width: 1280px) 1216px, 100vw"
                  fetchPriority="high"
                  alt={treatment.photo.alt}
                  className="block h-full w-full object-cover"
                />
              </div>
              {treatment.photo.caption ? (
                <figcaption className={`${styles.kicker} mt-3`}>
                  {treatment.photo.caption}
                </figcaption>
              ) : null}
            </figure>
          ) : null}
        </header>

        <div className="border-t border-[var(--separator)]">
          <div
            className={`${WRAP} grid gap-10 py-[calc(var(--site-gap)/2)] min-[900px]:grid-cols-12 min-[900px]:items-start min-[900px]:gap-12`}
          >
            {/* Narrow facts and booking column */}
            <aside className="grid min-w-0 gap-6 min-[900px]:col-span-4">
              <div className="border-t border-[var(--separator)] pt-5">
                <p className={`${styles.kicker} m-0 mb-2`}>Biaya</p>
                <p className="m-0 text-[1.25rem] leading-snug">
                  <PriceLine price={treatment.price} priced={treatment.priced} />
                </p>
                {model.priceDetail ? (
                  <p className="mt-2 text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
                    {model.priceDetail}
                  </p>
                ) : null}
              </div>

              {model.facts.length > 0 ? (
                <dl className="m-0 border-t border-[var(--separator)]">
                  {model.facts.map((fact) => (
                    <div
                      key={fact.label}
                      className="border-b border-[var(--separator)] py-4"
                    >
                      <dt className={`${styles.kicker} m-0`}>{fact.label}</dt>
                      <dd className="m-0 mt-1.5 text-[1rem] font-medium text-[var(--label)] [overflow-wrap:anywhere]">
                        {fact.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}

              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-2 empty:hidden">
                <MainWay site={model.site} book={model.book} />
                <AskToo site={model.site} book={model.book} as="link" />
              </div>
            </aside>

            {/* Editorial main column */}
            <div className="grid min-w-0 gap-12 min-[900px]:col-span-8">
              {model.caution ? (
                <section aria-labelledby="perhatian" className={styles.cautionBand}>
                  <h2 id="perhatian">Perhatian</h2>
                  <p className="mt-4 max-w-[68ch] whitespace-pre-line text-[1rem] leading-relaxed text-[var(--label)] [overflow-wrap:anywhere]">
                    {model.caution}
                  </p>
                </section>
              ) : null}

              <p className="m-0 border-t border-[var(--separator)] pt-6 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
                {model.result}
              </p>

              {model.branches.length > 0 ? (
                <section aria-labelledby="cabang-perawatan" className="border-t border-[var(--separator)] pt-8">
                  <h2 id="cabang-perawatan">Cabang</h2>
                  <ul className="m-0 mt-6 list-none border-t border-[var(--separator)] p-0">
                    {model.branches.map((branch, idx) => (
                      <TreatmentPlaceRow key={branch.slug} branch={branch} mark={model.branches.length > 1 ? <span aria-hidden="true" className={`${styles.numeral} shrink-0 text-[0.875rem]`}>{formatIndex(idx)}</span> : null} />
                    ))}
                  </ul>
                </section>
              ) : null}

              {model.doctors.length > 0 ? (
                <section aria-labelledby="dokter-perawatan" className="border-t border-[var(--separator)] pt-8">
                  <h2 id="dokter-perawatan" className="mb-6">
                    Dokter
                  </h2>
                  <DoctorIndexList doctors={model.doctors} />
                </section>
              ) : null}
            </div>
          </div>
        </div>
      </article>
    </SiteFrame>
  );
}
