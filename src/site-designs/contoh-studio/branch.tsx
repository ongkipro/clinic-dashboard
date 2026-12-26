import type { BranchPage } from "../_contract";
import { BranchWays } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { Changes, OpenToday, WeekHours } from "../_parts/section";
import { siteButton, TEXT_LINK, WITH_BAR, WRAP } from "../_parts/style";
import styles from "./design.module.css";
import { DoctorIndexList, EditorialSection, SimpleTreatmentIndexList } from "./pieces";

/** Editorial branch detail page for Contoh Studio. */
export function Branch(model: BranchPage) {
  const { branch } = model;
  const bookHref = model.site.book ?? branch.book;

  return (
    <SiteFrame site={model.site}>
      <section className="bg-white text-[var(--label)]">
        <div className={`${WRAP} pt-6 pb-10 min-[700px]:pt-10 min-[700px]:pb-14`}>
          <a href={model.back.href} className={`${TEXT_LINK} mb-4 text-[0.9375rem]`}>
            {model.back.label}
          </a>

          <h1 className={styles.coverTitle}>{branch.name}</h1>

          <div className="mt-8 grid gap-10 border-t border-[var(--separator)] pt-8 min-[900px]:grid-cols-12 min-[900px]:items-start min-[900px]:gap-12">
            <div className="grid min-w-0 content-start gap-5 min-[900px]:col-span-6">
              {branch.address ? (
                <p className="m-0 max-w-[52ch] text-[1.0625rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
                  {branch.address}
                </p>
              ) : null}

              <OpenToday text={branch.today} />

              <BranchWays branch={branch} />

              {bookHref ? (
                <div className="pt-2">
                  <a href={bookHref} className={siteButton("default", WITH_BAR)}>
                    Buat Janji
                  </a>
                </div>
              ) : null}

              {branch.licence ? (
                <dl className="m-0 border-t border-[var(--separator)] pt-5">
                  <dt className={styles.kicker}>Nomor Izin</dt>
                  <dd className="m-0 mt-1.5 text-[0.9375rem] text-[var(--label)] [overflow-wrap:anywhere]">
                    {branch.licence}
                  </dd>
                </dl>
              ) : null}
            </div>

            {branch.changes.length > 0 || branch.week.length > 0 ? (
              <div className="grid min-w-0 content-start gap-6 min-[900px]:col-span-6">
                <Changes branch={branch} />
                <WeekHours branch={branch} />
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {model.treatments.length > 0 ? (
        <EditorialSection id="perawatan-cabang" indexLabel="01" title="Perawatan" tone="ground">
          {model.priceNote ? (
            <p className="mb-6 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
              {model.priceNote}
            </p>
          ) : null}
          <SimpleTreatmentIndexList
            treatments={model.treatments}
            hidePrice={Boolean(model.priceNote)}
          />
        </EditorialSection>
      ) : null}

      {model.doctors.length > 0 ? (
        <EditorialSection
          id="dokter-cabang"
          indexLabel={model.treatments.length > 0 ? "02" : "01"}
          title="Dokter"
          tone={model.treatments.length > 0 ? "plain" : "ground"}
        >
          <DoctorIndexList doctors={model.doctors} />
        </EditorialSection>
      ) : null}
    </SiteFrame>
  );
}
