import type { BranchPage } from "../_contract";
import { MainWay } from "../_parts/actions";
import { BranchTreatments, BranchWays } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { Changes, OpenToday, Trail, WeekHours } from "../_parts/section";
import { WRAP } from "../_parts/style";
import styles from "./design.module.css";
import { DoctorIndexList, EditorialSection } from "./pieces";

/** Editorial branch detail page for Contoh Studio. */
export function Branch(model: BranchPage) {
  const { branch } = model;
  const hours = branch.changes.length > 0 || branch.week.length > 0;
  const facts = Boolean(branch.address || branch.today || branch.map || branch.licence || branch.book || model.site.whatsapp);

  return (
    <SiteFrame site={model.site}>
      <section className="bg-white text-[var(--label)]">
        <div className={`${WRAP} pt-6 pb-10 min-[700px]:pt-10 min-[700px]:pb-14`}>
          <Trail trail={[{ href: model.site.home, label: "Beranda" }, model.back]} name={branch.name} />

          <h1 className={styles.coverTitle}>{branch.name}</h1>

          {facts || hours ? <div className={`mt-8 grid gap-10 border-t border-[var(--separator)] pt-8 min-[900px]:items-start min-[900px]:gap-12 ${facts && hours ? "min-[900px]:grid-cols-2" : ""}`}>
            {facts ? <div className="grid min-w-0 content-start gap-5">
              {branch.address ? (
                <p className="m-0 max-w-[52ch] text-[1.0625rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
                  {branch.address}
                </p>
              ) : null}

              <OpenToday text={branch.today} />

              <BranchWays branch={branch} />

              <div className="pt-2 empty:hidden"><MainWay site={model.site} book={branch.book} /></div>

              {branch.licence ? (
                <dl className="m-0 border-t border-[var(--separator)] pt-5">
                  <dt className={styles.kicker}>Nomor Izin</dt>
                  <dd className="m-0 mt-1.5 text-[0.9375rem] text-[var(--label)] [overflow-wrap:anywhere]">
                    {branch.licence}
                  </dd>
                </dl>
              ) : null}
            </div> : null}

            {hours ? (
              <div className="grid min-w-0 content-start gap-6">
                <Changes branch={branch} />
                <WeekHours branch={branch} />
              </div>
            ) : null}
          </div> : null}
        </div>
      </section>

      {model.treatments.length > 0 ? (
        <EditorialSection id="perawatan-cabang" indexLabel="01" title="Perawatan" tone="ground">
          {model.priceNote ? (
            <p className="mb-6 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
              {model.priceNote}
            </p>
          ) : null}
          <BranchTreatments treatments={model.treatments} hidePrice={Boolean(model.priceNote)} />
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
