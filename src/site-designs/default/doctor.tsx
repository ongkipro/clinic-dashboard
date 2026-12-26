import type { DoctorPage } from "../_contract";
import { Portrait } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { EmptyNote, PageHead, Section } from "../_parts/section";
import { longTitle, siteButton, WITH_BAR } from "../_parts/style";

/** Default doctor profile page of the public clinic site. */
export function Doctor(model: DoctorPage) {
  const { doctor } = model;

  const head = (
    <PageHead trail={[{ href: model.site.home, label: "Beranda" }, model.back]} name={doctor.name}>
      <div className={`grid gap-6 min-[700px]:items-center min-[700px]:gap-10 ${doctor.photo ? "min-[700px]:grid-cols-[220px_minmax(0,1fr)]" : "min-[700px]:grid-cols-[auto_minmax(0,1fr)]"}`}>
        <div className="w-40 shrink-0 min-[700px]:w-full">
          <Portrait doctor={doctor} size="lg" />
        </div>
        <div className="min-w-0">
          <h1 className={longTitle(doctor.name)}>{doctor.name}</h1>
          {doctor.title ? (
            <p className="mt-2 text-[1.0625rem] font-medium text-tint-ink [overflow-wrap:anywhere]">
              {doctor.title}
            </p>
          ) : null}
          {doctor.practice ? (
            <p className="mt-2 max-w-[60ch] text-[1rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
              {doctor.practice}
            </p>
          ) : null}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <a href={doctor.book} className={siteButton("default", WITH_BAR)}>
              Buat Janji
            </a>
            {model.site.whatsapp ? (
              <a
                href={model.site.whatsapp.href}
                target="_blank"
                rel="noopener noreferrer"
                className={siteButton("outline", WITH_BAR)}
              >
                {model.site.whatsapp.label}
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </PageHead>
  );

  return (
    <SiteFrame site={model.site} cover={head}>
      <Section id="jadwal-praktik" title="Jadwal Praktik" tone="plain">
        {doctor.schedule ? (
          <p className="max-w-[68ch] whitespace-pre-line text-[1rem] leading-relaxed text-[var(--label)]">
            {doctor.schedule}
          </p>
        ) : (
          <EmptyNote>Jadwal praktik belum tersedia. Hubungi klinik untuk menanyakannya.</EmptyNote>
        )}
      </Section>

      {doctor.focus.length > 0 ? (
        <Section id="fokus-layanan" title="Fokus Layanan" tone="ground">
          <ul className="m-0 max-w-[68ch] list-disc space-y-2 pl-5 text-[1rem] leading-relaxed text-[var(--label)]">
            {doctor.focus.map((item) => (
              <li key={item} className="[overflow-wrap:anywhere]">
                {item}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {doctor.sip.length > 0 ? (
        <Section
          id="nomor-sip"
          title="Nomor SIP Aktif"
          tone={doctor.focus.length > 0 ? "plain" : "ground"}
        >
          <dl className="m-0 max-w-[68ch] divide-y divide-[var(--separator)] border-y border-[var(--separator)]">
            {doctor.sip.map((item) => (
              <div
                key={`${item.branch}-${item.number}`}
                className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3.5"
              >
                <dt className="font-medium text-[var(--label)] [overflow-wrap:anywhere]">
                  {item.branch}
                </dt>
                <dd className="m-0 tabular-nums text-[0.9375rem] text-[var(--label-2)] [overflow-wrap:anywhere]">
                  {item.number}
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      ) : null}
    </SiteFrame>
  );
}
