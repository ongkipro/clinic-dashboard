import type { TreatmentPage } from "../_contract";
import { SiteFrame } from "../_parts/frame";
import { PriceLine } from "../_parts/section";
import { siteButton, TEXT_LINK, WITH_BAR, WRAP } from "../_parts/style";
import styles from "./design.module.css";
import { DoctorIndexList, formatIndex } from "./pieces";

/** Editorial treatment detail page for Contoh Studio. */
export function Treatment(model: TreatmentPage) {
  const { treatment } = model;
  const bookHref = model.book;

  return (
    <SiteFrame site={model.site}>
      <article className="bg-white text-[var(--label)]">
        <header className={`${WRAP} pt-6 pb-8 min-[700px]:pt-10 min-[700px]:pb-12`}>
          <a href={model.back.href} className={`${TEXT_LINK} mb-4 text-[0.9375rem]`}>
            {model.back.label}
          </a>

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

              <div className="flex flex-wrap items-center gap-4 pt-2">
                {bookHref ? (
                  <a href={bookHref} className={siteButton("default", WITH_BAR)}>
                    Buat Janji
                  </a>
                ) : null}
                {model.site.whatsapp ? (
                  <a
                    href={model.site.whatsapp.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={TEXT_LINK}
                  >
                    {model.site.whatsapp.label}
                  </a>
                ) : null}
              </div>
            </aside>

            {/* Editorial main column */}
            <div className="grid min-w-0 gap-12 min-[900px]:col-span-8">
              {model.caution ? (
                <section aria-labelledby="perhatian" className={styles.cautionBand}>
                  <h2 id="perhatian">Perhatian</h2>
                  <p className="mt-4 max-w-[68ch] text-[1rem] leading-relaxed text-[var(--label)] [overflow-wrap:anywhere]">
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
                      <li
                        key={branch.slug}
                        className="grid min-w-0 gap-x-6 gap-y-2 border-b border-[var(--separator)] py-5 min-[700px]:grid-cols-12 min-[700px]:items-center"
                      >
                        <div className="flex min-w-0 items-baseline gap-3 min-[700px]:col-span-6">
                          <span
                            aria-hidden="true"
                            className={`${styles.numeral} shrink-0 text-[0.875rem]`}
                          >
                            {formatIndex(idx)}
                          </span>
                          <h3 className={`${styles.display} m-0`}>
                            <a
                              href={branch.href}
                              className="inline-flex min-h-[44px] items-center text-inherit no-underline transition-colors hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                            >
                              {branch.name}
                            </a>
                          </h3>
                        </div>

                        <div className="pl-7 text-[0.9375rem] tabular-nums text-[var(--label-2)] [overflow-wrap:anywhere] min-[700px]:col-span-3 min-[700px]:pl-0 min-[700px]:text-right">
                          {branch.price ?? null}
                        </div>

                        {branch.book ? (
                          <div className="pl-7 min-[700px]:col-span-3 min-[700px]:flex min-[700px]:justify-end min-[700px]:pl-0">
                            <a href={branch.book} className={TEXT_LINK}>
                              Buat Janji
                            </a>
                          </div>
                        ) : null}
                      </li>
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
