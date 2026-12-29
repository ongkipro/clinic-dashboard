import type { DoctorsPage } from "../_contract";
import { Portrait } from "../_parts/cards";
import { SiteFrame } from "../_parts/frame";
import { EmptyNote, INTRO, PageHead } from "../_parts/section";
import { CARD_LINK, WRAP } from "../_parts/style";

/** Default doctor list page of the public clinic site. */
export function Doctors(model: DoctorsPage) {
  const head = (
    <PageHead>
      <h1>Dokter</h1>
      {model.intro ? (
        <p className={INTRO}>
          {model.intro}
        </p>
      ) : null}
    </PageHead>
  );

  return (
    <SiteFrame site={model.site} cover={head}>
      <section aria-label="Daftar dokter" className="bg-white">
        <div className={`${WRAP} py-[calc(var(--site-gap)/2)]`}>
          {model.doctors.length === 0 ? (
            <EmptyNote>Belum ada profil dokter yang ditampilkan.</EmptyNote>
          ) : (
            <ul className="m-0 list-none space-y-4 p-0">
              {model.doctors.map((doctor) => {
                const focusPreview = doctor.focus.slice(0, 3);
                return (
                  <li key={doctor.slug}>
                    <a
                      href={doctor.href}
                      className={`${CARD_LINK} flex flex-col gap-5 p-[var(--site-card-pad)] min-[700px]:flex-row min-[700px]:items-center min-[700px]:gap-7`}
                    >
                      <Portrait doctor={doctor} size="sm" />
                      <div className="min-w-0 flex-1">
                        <h2 className="text-[length:var(--site-h3)]">{doctor.name}</h2>
                        {doctor.title ? (
                          <p className="mt-1 text-[0.9375rem] font-medium text-tint-ink [overflow-wrap:anywhere]">
                            {doctor.title}
                          </p>
                        ) : null}
                        {doctor.practice ? (
                          <p className="mt-1.5 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
                            {doctor.practice}
                          </p>
                        ) : null}
                        {focusPreview.length > 0 ? (
                          <p className="mt-2 max-w-[68ch] text-[0.875rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
                            {focusPreview.join(" · ")}
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0 text-[0.9375rem] font-semibold text-tint-ink">{doctor.schedule ? "Lihat jadwal" : "Lihat profil"} <span aria-hidden="true">›</span></span>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </SiteFrame>
  );
}
