// KlinikMu /kontak on SITE_HOST: which way to take for which question. Support address and phone come from Profil Vendor and stay hidden while they
// are placeholders; the ways that always work are the form and TEMAN's own contact page, so those lead.
import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { formatPhone } from "../../../lib/phone";
import { Band, BODY, crumbs, DemoButton, H3, Ld, MoreLink, PageHead, TEXT_LINK } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { LINKS, MAKER, siteMeta, siteOrigin } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/kontak",
    "Kontak KlinikMu untuk Demo dan Pertanyaan Sistem Klinik - KlinikMu",
    "Hubungi KlinikMu untuk meminta demo, bertanya tentang sistem klinik kecantikan, atau menanyakan data yang Anda kirim lewat formulir di situs ini.",
  );
}

const Way = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <div className="border-t border-[var(--border)] px-[16px] py-5 first:border-t-0 min-[400px]:px-5 min-[700px]:px-7 min-[700px]:py-6">
    <dt className="m-0 text-[clamp(1.125rem,5.6vw,1.375rem)] font-bold leading-tight tracking-tight">{title}</dt>
    <dd className={`${BODY} m-0 mt-1.5`}>{text}</dd>
    <dd className="m-0 mt-3">{children}</dd>
  </div>
);

export default async function KlinikMuContact() {
  await connection();
  const identity = await siteIdentity();
  const origin = siteOrigin();
  return (
    <SiteShell active="/kontak" identity={identity} wide>
      <Ld data={[...crumbs(["Kontak", "/kontak"]), { "@type": "ContactPage", name: "Kontak KlinikMu", inLanguage: "id-ID", ...(origin ? { url: `${origin}/kontak`, isPartOf: { "@id": `${origin}/#website` } } : {}) }]} />
      <PageHead title="Hubungi KlinikMu" lead="Pilih jalur yang sesuai dengan pertanyaan Anda. Untuk owner klinik, formulir singkat adalah cara paling mudah."
        aside={
          <dl className="m-0 overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)]">
            <Way title="Minta demo atau bertanya" text="Tulis pertanyaan Anda di kolom Catatan. Tim kami membacanya, lalu menghubungi Anda.">
              <DemoButton />
            </Way>
            {(identity.email || identity.phone) && (
              <Way title="Dukungan" text="Untuk klinik yang sudah memakai KlinikMu, dan untuk pertanyaan tentang data pengajuan Anda.">
                <span className="flex flex-wrap gap-x-6">
                  {identity.email && <a href={`mailto:${identity.email}`} className={`${TEXT_LINK} min-w-0 text-[1.125rem] [overflow-wrap:anywhere]`}>{identity.email}</a>}
                  {identity.phone && <a href={`tel:${identity.phone.replace(/[^+\d]/g, "")}`} className={`${TEXT_LINK} text-[1.125rem]`}>{formatPhone(identity.phone)}</a>}
                </span>
              </Way>
            )}
            <Way title="Urusan perusahaan" text={`Untuk kerja sama dan urusan lain dengan ${MAKER.name}, merek ${MAKER.legalName} di ${MAKER.place}.`}>
              <MoreLink href={`${MAKER.url}/contact/`}>Kontak {MAKER.name} di teman.asia</MoreLink>
            </Way>
          </dl>
        }
      />
      <Band>
        <div className="grid grid-cols-1 gap-x-10 gap-y-8 @min-[50em]:grid-cols-3">
          <section className="min-w-0">
            <h2 className={H3}>Anda staf klinik</h2>
            <p className={`${BODY} mt-2`}>Akun dibuat lewat undangan dari klinik Anda. Bila tidak bisa masuk, hubungi Owner atau admin klinik lebih dulu.</p>
          </section>
          <section className="min-w-0">
            <h2 className={H3}>Anda pasien</h2>
            <p className={`${BODY} mt-2`}>Untuk janji, hasil perawatan, atau data Anda, hubungi klinik tempat Anda dirawat. Tim KlinikMu tidak bisa membuka rekam medis Anda lewat aplikasi.</p>
          </section>
          <section className="min-w-0">
            <h2 className={H3}>Jangan kirim data pasien</h2>
            <p className={`${BODY} mt-2`}>Nama, foto, dan kondisi pasien tidak boleh dikirim lewat jalur mana pun di halaman ini.</p>
            <MoreLink href={LINKS.privasi}>Baca Kebijakan Privasi</MoreLink>
          </section>
        </div>
      </Band>
    </SiteShell>
  );
}
