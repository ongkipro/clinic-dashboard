import type { BranchPage } from "../_contract";
import { AskToo, MainWay } from "../_parts/actions";
import { BranchTreatments, DoctorGrid } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { Changes, OpenToday, PageHead, Section, WeekHours } from "../_parts/section";
import { longTitle, TEXT_LINK } from "../_parts/style";

/** Default branch detail page of the public clinic site. */
export function Branch(model: BranchPage) {
  const { branch } = model;
  const beside = branch.changes.length > 0 || branch.licence;
  const facts = branch.week.length > 0 || Boolean(beside);

  const head = (
    <PageHead trail={[{ href: model.site.home, label: "Beranda" }, model.back]} name={branch.name}>
      <h1 className={longTitle(branch.name)}>{branch.name}</h1>
      {branch.address ? (
        <p className="mt-3 max-w-[60ch] text-[1.0625rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
          {branch.address}
        </p>
      ) : null}
      <OpenToday text={branch.today} className="mt-3" />

      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 empty:hidden">
        <MainWay site={model.site} book={branch.book} />
        <AskToo site={model.site} book={branch.book} />
        {branch.map ? (
          <a
            href={branch.map}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Peta ${branch.name}`}
            className={TEXT_LINK}
          >
            Peta
          </a>
        ) : null}
      </div>
    </PageHead>
  );

  return (
    <SiteFrame site={model.site} cover={head}>
      {facts ? (
        <Section id="jam-buka" title={branch.week.length > 0 ? `Jam Buka (${branch.zone})` : "Informasi Cabang"} tone="plain">
          <div className={`grid gap-8 min-[900px]:items-start min-[900px]:gap-12 ${branch.week.length > 0 && beside ? "min-[900px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" : "max-w-[68ch]"}`}>
            <WeekHours branch={branch} zone={false} />
            {beside ? (
              <div className="grid min-w-0 gap-6">
                <Changes branch={branch} />
                {branch.licence ? <p className="text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">Nomor izin klinik: {branch.licence}</p> : null}
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}

      {model.treatments.length > 0 ? (
        <Section id="perawatan-cabang" title="Perawatan di Cabang Ini" tone={facts ? "ground" : "plain"}>
          {model.priceNote ? (
            <p className="mb-6 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
              {model.priceNote}
            </p>
          ) : null}
          <BranchTreatments treatments={model.treatments} hidePrice={Boolean(model.priceNote)} />
        </Section>
      ) : null}

      {model.doctors.length > 0 ? (
        <Section
          id="dokter-cabang"
          title="Dokter di Cabang Ini"
          tone={facts === (model.treatments.length > 0) ? "plain" : "ground"}
        >
          <DoctorGrid doctors={model.doctors} />
        </Section>
      ) : null}
    </SiteFrame>
  );
}
