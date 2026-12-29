import type { HomePage } from "../_contract";
import { AskToo, MainWay } from "../_parts/actions";
import { BranchRow, DoctorGrid, OneBranch, TreatmentCard } from "../_parts/cards";
import { Cover } from "../_parts/cover";
import { SiteFrame } from "../_parts/frame";
import { HowToBook, Section } from "../_parts/section";
import { siteButton } from "../_parts/style";

/** Default home page of the public clinic site. */
export function Home(model: HomePage) {
  const singleBranch = model.branches.length === 1 ? model.branches[0] : null;
  const hideCardPrice = Boolean(model.priceNote);

  const cover = (
    <Cover
      mood={model.site.mood}
      title={model.site.brand}
      line={model.site.line}
      picture={model.cover}
      scene="resepsi"
      facts={(tone) => {
        const place = singleBranch ? singleBranch.address : model.site.city; // where it is, before anything else is read
        const said = place ? <p className={`mt-1 max-w-[52ch] text-[0.9375rem] leading-relaxed [overflow-wrap:anywhere] ${tone === "tint" ? "text-white/90" : "text-[var(--label-2)]"}`}>{place}</p> : null;
        if (model.branches.length === 0) return said;
        if (singleBranch) {
          const name = singleBranch.name === model.site.brand ? null : singleBranch.name; // the title says it already
          if (!name && !singleBranch.today) return said;
          return (
            <>
            <p
              className={`text-[0.9375rem] leading-relaxed ${
                tone === "tint" ? "text-white/90" : "text-[var(--label-2)]"
              }`}
            >
              <span className={tone === "tint" ? "font-semibold text-white" : "font-semibold text-[var(--label)]"}>
                {name}
              </span>
              {name && singleBranch.today ? " · " : null}
              {singleBranch.today}
            </p>
            {said}
            </>
          );
        }
        return (
          <>
          {said}
          <ul className={`flex flex-wrap gap-2 ${said ? "mt-3" : ""}`}>
            {model.branches.map((branch) => (
              <li key={branch.slug}>
                <a
                  href={branch.href}
                  className={
                    tone === "tint"
                      ? "inline-flex min-h-[44px] items-center rounded-[min(var(--site-r-button),1.5rem)] border border-white/45 bg-white/10 px-4 py-1.5 text-[0.875rem] font-medium text-white no-underline transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      : "inline-flex min-h-[44px] items-center rounded-[min(var(--site-r-button),1.5rem)] border border-[var(--separator)] bg-white px-4 py-1.5 text-[0.875rem] font-medium text-[var(--label)] no-underline transition-colors hover:border-[var(--tint)] hover:text-tint-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                  }
                >
                  {branch.name}
                </a>
              </li>
            ))}
          </ul>
          </>
        );
      }}
      actions={(tone) => (
        <>
          <MainWay site={model.site} tone={tone} />
          {model.treatmentsHref ? (
            <a
              href={model.treatmentsHref}
              className={siteButton(tone === "tint" ? "inverseOutline" : "outline")}
            >
              Lihat Perawatan
            </a>
          ) : null}
          <AskToo site={model.site} tone={tone} as="link" className="px-2" />
        </>
      )}
    />
  );

  return (
    <SiteFrame site={model.site} cover={cover}>
      {model.sections.map((sectionId, index) => {
        const tone = index % 2 === 1 ? "ground" : "plain"; // the cover stands on ground

        if (sectionId === "perawatan") {
          const more = model.treatmentsHref
            ? {
                href: model.treatmentsHref,
                label:
                  model.treatmentCount > model.treatments.length
                    ? `Semua perawatan (${model.treatmentCount})`
                    : "Lihat semua",
              }
            : null;
          const gridClass =
            model.treatments.length === 2 || model.treatments.length === 4
              ? "grid gap-6 min-[700px]:grid-cols-2"
              : "grid gap-6 min-[700px]:grid-cols-2 min-[1024px]:grid-cols-3";

          return (
            <Section key={sectionId} id="perawatan" title="Perawatan" more={more} tone={tone}>
              {model.priceNote ? (
                <p className="-mt-3 mb-6 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] min-[700px]:-mt-5">
                  {model.priceNote}
                </p>
              ) : null}
              {model.treatments.length === 1 ? (
                <TreatmentCard treatment={model.treatments[0]} wide hidePrice={hideCardPrice} />
              ) : (
                <div className={gridClass}>
                  {model.treatments.map((treatment) => (
                    <TreatmentCard
                      key={treatment.slug}
                      treatment={treatment}
                      hidePrice={hideCardPrice}
                    />
                  ))}
                </div>
              )}
            </Section>
          );
        }

        if (sectionId === "dokter") {
          return (
            <Section
              key={sectionId}
              id="dokter"
              title="Dokter"
              more={{ href: model.doctorsHref, label: "Semua dokter" }}
              tone={tone}
            >
              <DoctorGrid doctors={model.doctors} />
            </Section>
          );
        }

        if (sectionId === "cabang") {
          return (
            <Section
              key={sectionId}
              id="cabang"
              title="Cabang"
              more={{
                href: model.branchesHref,
                label: singleBranch ? "Lihat cabang" : "Semua cabang",
              }}
              tone={tone}
            >
              {singleBranch ? (
                <OneBranch branch={singleBranch} />
              ) : (
                <ul className="m-0 list-none border-b border-[var(--separator)] p-0">
                  {model.branches.map((branch) => (
                    <BranchRow key={branch.slug} branch={branch} />
                  ))}
                </ul>
              )}
            </Section>
          );
        }

        return (
          <Section key={sectionId} id="cara" title="Cara Buat Janji" tone={tone}>
            <HowToBook steps={model.steps} />
            <div className="mt-8"><MainWay site={model.site} /></div>
          </Section>
        );
      })}
    </SiteFrame>
  );
}
