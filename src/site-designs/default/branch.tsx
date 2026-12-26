import type { BranchPage } from "../_contract";
import { DoctorGrid } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { Changes, EmptyNote, OpenToday, PageHead, Section, WeekHours } from "../_parts/section";
import { longTitle, siteButton, TEXT_LINK, WITH_BAR } from "../_parts/style";

/** Default branch detail page of the public clinic site. */
export function Branch(model: BranchPage) {
  const { branch } = model;
  const whatsapp = branch.whatsapp ?? model.site.whatsapp;

  const head = (
    <PageHead trail={[{ href: model.site.home, label: "Beranda" }, model.back]} name={branch.name}>
      <h1 className={longTitle(branch.name)}>{branch.name}</h1>
      {branch.address ? (
        <p className="mt-3 max-w-[60ch] text-[1.0625rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
          {branch.address}
        </p>
      ) : null}
      <OpenToday text={branch.today} className="mt-3" />

      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <a href={branch.book} className={siteButton("default", WITH_BAR)}>
          Buat Janji
        </a>
        {whatsapp ? (
          <a
            href={whatsapp.href}
            target="_blank"
            rel="noopener noreferrer"
            className={siteButton("outline", WITH_BAR)}
          >
            {whatsapp.label}
          </a>
        ) : null}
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
      <Section id="jam-buka" title={`Jam Buka (${branch.zone})`} tone="plain">
        <div className={`grid gap-8 min-[900px]:items-start min-[900px]:gap-12 ${branch.changes.length > 0 || branch.licence ? "min-[900px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" : "max-w-[68ch]"}`}>
          {branch.week.length > 0 ? (
            <WeekHours branch={branch} zone={false} />
          ) : (
            <EmptyNote>
              Jam buka belum tersedia. Hubungi cabang ini untuk menanyakannya.
            </EmptyNote>
          )}
          {branch.changes.length > 0 || branch.licence ? <div className="grid min-w-0 gap-6">
          <Changes branch={branch} />
          {branch.licence ? (
            <p className="text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
              Nomor izin klinik: {branch.licence}
            </p>
          ) : null}
          </div> : null}
        </div>
      </Section>

      {model.treatments.length > 0 ? (
        <Section id="perawatan-cabang" title="Perawatan di Cabang Ini" tone="ground">
          {model.priceNote ? (
            <p className="mb-6 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
              {model.priceNote}
            </p>
          ) : null}
          <ul className="m-0 list-none border-b border-[var(--separator)] p-0">
            {model.treatments.map((item) => (
              <li key={item.slug} className="border-t border-[var(--separator)]">
                <a
                  href={item.href}
                  className="flex min-h-[44px] flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-4 text-[var(--label)] no-underline transition-colors hover:text-tint-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                >
                  <span className="font-semibold [overflow-wrap:anywhere]">{item.name}</span>
                  {!model.priceNote && item.price ? (
                    <span className="tabular-nums text-[0.9375rem] text-[var(--label-2)]">
                      {item.price}
                    </span>
                  ) : (
                    <span aria-hidden="true" className="text-[var(--label-2)]">›</span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {model.doctors.length > 0 ? (
        <Section
          id="dokter-cabang"
          title="Dokter di Cabang Ini"
          tone={model.treatments.length > 0 ? "plain" : "ground"}
        >
          <DoctorGrid doctors={model.doctors} />
        </Section>
      ) : null}
    </SiteFrame>
  );
}
