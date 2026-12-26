import type { HomePage } from "../_contract";
import { BranchWays, nextChange } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { EmptyNote, OpenToday, WeekHours } from "../_parts/section";
import { siteButton, TEXT_LINK, WITH_BAR, WRAP } from "../_parts/style";
import styles from "./design.module.css";
import {
  CoverArtwork,
  DoctorIndexList,
  EditorialSection,
  formatIndex,
  TreatmentIndexList,
} from "./pieces";

/** Editorial magazine home page for Contoh Studio. */
export function Home(model: HomePage) {
  const singleBranch = model.branches.length === 1 ? model.branches[0] : null;
  const hidePrice = Boolean(model.priceNote);

  const cover = (
    <section className="bg-white text-[var(--label)]">
      <div className={`${WRAP} pt-8 pb-10 min-[700px]:pt-12 min-[700px]:pb-14 min-[1100px]:pt-16`}>
        {model.site.city ? <p className={`${styles.kicker} mb-3`}>{model.site.city}</p> : null}

        <h1 className={styles.coverTitle}>{model.site.brand}</h1>

        <div className="mt-6 grid gap-6 border-t border-[var(--separator)] pt-6 min-[900px]:mt-8 min-[900px]:grid-cols-12 min-[900px]:items-start min-[900px]:gap-8">
          <div className="flex min-w-0 flex-col gap-5 min-[900px]:col-span-7">
            {singleBranch ? (
              <p className="m-0 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
                <a
                  href={singleBranch.href}
                  className="inline-flex min-h-[44px] items-center font-semibold text-[var(--label)] no-underline transition-colors hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                >
                  {singleBranch.name}
                </a>
                {singleBranch.today ? ` · ${singleBranch.today}` : null}
              </p>
            ) : model.branches.length > 1 ? (
              <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 p-0">
                {model.branches.map((branch) => (
                  <li key={branch.slug}>
                    <a
                      href={branch.href}
                      className="inline-flex min-h-[44px] items-center text-[0.9375rem] font-medium text-[var(--label)] underline decoration-[var(--separator)] underline-offset-4 transition-colors hover:text-tint-ink hover:decoration-[var(--tint)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                    >
                      {branch.name}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="flex flex-wrap items-center gap-4">
              {model.site.book ? (
                <a href={model.site.book} className={siteButton("default", WITH_BAR)}>
                  Buat Janji
                </a>
              ) : null}
              {model.treatmentsHref ? (
                <a href={model.treatmentsHref} className={siteButton("outline")}>
                  Lihat Perawatan
                </a>
              ) : null}
            </div>
          </div>

          {model.site.line ? (
            <p className="m-0 text-[1.0625rem] leading-relaxed text-[var(--label-2)] max-[899px]:order-first min-[900px]:col-span-5 min-[900px]:text-[1.125rem]">
              {model.site.line}
            </p>
          ) : null}
        </div>

        <figure className="m-0 mt-8 min-[900px]:mt-10">
          <div className="aspect-[16/9] w-full overflow-hidden bg-[var(--surface-2)] min-[900px]:aspect-[21/9]">
            {model.cover ? (
              <img
                src={model.cover.src}
                srcSet={model.cover.srcSet}
                sizes="(min-width: 1280px) 1216px, 100vw"
                width={1600}
                height={760}
                fetchPriority="high"
                alt={model.cover.alt}
                className="block h-full w-full object-cover"
              />
            ) : (
              <CoverArtwork />
            )}
          </div>
          {model.cover?.caption ? (
            <figcaption className={`${styles.kicker} mt-3`}>{model.cover.caption}</figcaption>
          ) : null}
        </figure>
      </div>
    </section>
  );

  let visibleIndex = 0;

  return (
    <SiteFrame site={model.site} cover={cover}>
      {model.sections.map((sectionId) => {
        if (sectionId === "perawatan") {
          const idx = visibleIndex++;
          const tone = idx % 2 === 1 ? "ground" : "plain";
          const more = model.treatmentsHref
            ? {
                href: model.treatmentsHref,
                label:
                  model.treatmentCount > model.treatments.length
                    ? `Semua perawatan (${model.treatmentCount})`
                    : "Lihat semua",
              }
            : null;

          return (
            <EditorialSection
              key={sectionId}
              id="perawatan"
              indexLabel={formatIndex(idx)}
              title="Perawatan"
              more={more}
              tone={tone}
            >
              {model.priceNote ? (
                <p className="mb-6 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
                  {model.priceNote}
                </p>
              ) : null}

              {model.treatments.length === 0 ? (
                <EmptyNote>
                  Daftar perawatan sedang disiapkan.
                  {model.site.whatsapp ? (
                    <>
                      {" "}
                      <a
                        href={model.site.whatsapp.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={TEXT_LINK}
                      >
                        {model.site.whatsapp.label}
                      </a>
                    </>
                  ) : null}
                </EmptyNote>
              ) : (
                <TreatmentIndexList treatments={model.treatments} hidePrice={hidePrice} />
              )}
            </EditorialSection>
          );
        }

        if (sectionId === "dokter") {
          if (model.doctors.length === 0) return null;
          const idx = visibleIndex++;
          const tone = idx % 2 === 1 ? "ground" : "plain";

          return (
            <EditorialSection
              key={sectionId}
              id="dokter"
              indexLabel={formatIndex(idx)}
              title="Dokter"
              more={{ href: model.doctorsHref, label: "Semua dokter" }}
              tone={tone}
            >
              <DoctorIndexList doctors={model.doctors} />
            </EditorialSection>
          );
        }

        if (sectionId === "cabang") {
          if (model.branches.length === 0) return null;
          const idx = visibleIndex++;
          const tone = idx % 2 === 1 ? "ground" : "plain";

          return (
            <EditorialSection
              key={sectionId}
              id="cabang"
              indexLabel={formatIndex(idx)}
              title="Cabang"
              more={{
                href: model.branchesHref,
                label: singleBranch ? "Lihat cabang" : "Semua cabang",
              }}
              tone={tone}
            >
              {singleBranch ? (
                <div className="grid gap-8 border-t border-[var(--separator)] pt-6 min-[900px]:grid-cols-12 min-[900px]:gap-12">
                  <div className="min-w-0 min-[900px]:col-span-6">
                    <h3 className={styles.display}>
                      <a
                        href={singleBranch.href}
                        className="inline-flex min-h-[44px] items-center text-inherit no-underline transition-colors hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      >
                        {singleBranch.name}
                      </a>
                    </h3>
                    {singleBranch.address ? (
                      <p className="mt-2 max-w-[46ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
                        {singleBranch.address}
                      </p>
                    ) : null}
                    <OpenToday text={singleBranch.today} className="mt-4" />
                    {singleBranch.changes.length > 0 ? (
                      <p className="mt-1.5 text-[0.9375rem] font-medium text-[var(--warning)]">
                        {nextChange(singleBranch)}
                      </p>
                    ) : null}
                    <BranchWays branch={singleBranch} className="mt-4" />
                  </div>
                  {singleBranch.week.length > 0 ? (
                    <div className="min-w-0 min-[900px]:col-span-6">
                      <WeekHours branch={singleBranch} />
                    </div>
                  ) : null}
                </div>
              ) : (
                <ul className="m-0 grid list-none gap-x-12 gap-y-0 p-0 min-[820px]:grid-cols-2">
                  {model.branches.map((branch, branchIdx) => (
                    <li
                      key={branch.slug}
                      className="min-w-0 border-t border-[var(--separator)] py-6"
                    >
                      <div className="flex items-baseline gap-3">
                        <span
                          aria-hidden="true"
                          className={`${styles.numeral} shrink-0 text-[0.875rem]`}
                        >
                          {formatIndex(branchIdx)}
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
                      <div className="pl-7">
                        {branch.address ? (
                          <p className="mt-1 max-w-[48ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
                            {branch.address}
                          </p>
                        ) : null}
                        <OpenToday text={branch.today} className="mt-3" />
                        {branch.changes.length > 0 ? (
                          <p className="mt-1 text-[0.9375rem] font-medium text-[var(--warning)]">
                            {nextChange(branch)}
                          </p>
                        ) : null}
                        <BranchWays branch={branch} className="mt-3" />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </EditorialSection>
          );
        }

        if (model.steps.length === 0) return null;
        const idx = visibleIndex++;
        const tone = idx % 2 === 1 ? "ground" : "plain";

        return (
          <EditorialSection
            key={sectionId}
            id="cara"
            indexLabel={formatIndex(idx)}
            title="Cara Buat Janji"
            tone={tone}
          >
            <ol className="m-0 grid list-none gap-6 border-t border-[var(--separator)] p-0 pt-8 min-[900px]:grid-cols-3 min-[900px]:gap-0">
              {model.steps.map((step, stepIdx) => (
                <li key={step.title} className={`${styles.stepItem} min-w-0`}>
                  <span
                    aria-hidden="true"
                    className={`${styles.numeral} block text-[2.75rem] min-[900px]:text-[3.5rem]`}
                  >
                    {formatIndex(stepIdx)}
                  </span>
                  <h3 className={`${styles.display} mt-4`}>{step.title}</h3>
                  <p className="mt-2 max-w-[44ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
                    {step.text}
                  </p>
                </li>
              ))}
            </ol>
            {model.site.book ? (
              <div className="mt-10">
                <a href={model.site.book} className={siteButton("outline", WITH_BAR)}>
                  Buat Janji
                </a>
              </div>
            ) : null}
          </EditorialSection>
        );
      })}
    </SiteFrame>
  );
}
