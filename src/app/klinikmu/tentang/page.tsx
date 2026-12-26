// KlinikMu /tentang on SITE_HOST: what KlinikMu is for and who makes it. Company facts stand on teman.asia/company (read 25 Dec 2026), no others.
import type { Metadata } from "next";
import { connection } from "next/server";
import { Band, BODY, Closing, crumbs, H2, Ld, MoreLink, PageHead, TEXT_LINK } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { MAKER, siteMeta, siteOrigin } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/tentang",
    "Tentang KlinikMu dan TEMAN, Pengembang Sistem Klinik Ini - KlinikMu",
    "KlinikMu adalah sistem untuk klinik kecantikan Indonesia, dikembangkan oleh TEMAN, merek CV Teknologi Memakmurkan Negeri di Malang, Jawa Timur.",
  );
}

const RULES = [
  { title: "Catatan tidak dihapus", text: "Yang keliru dikoreksi dengan catatan baru. Dua tahun kemudian Anda masih bisa membaca apa yang terjadi." },
  { title: "Uang pasien tetap uang pasien", text: "Paket yang belum dipakai bukan keuntungan klinik. Kami menulisnya begitu, walau angkanya jadi lebih kecil." },
  { title: "Yang belum jadi kami sebut belum", text: "Batasnya tertulis di halaman fiturnya, supaya Anda tahu sebelum menandatangani kontrak." },
  { title: "Bahasa yang dipakai di klinik", text: "Menu memakai kata yang diucapkan resepsionis, perawat, dan dokter di Indonesia." },
];

// What one visit touches, kept apart and kept together. Drawn in HTML: no other product is meant.
const APART = [
  { name: "Catatan dokter", tone: "f3", has: ["Rekam medis", "Alergi", "Foto"] },
  { name: "Catatan kasir", tone: "f2", has: ["Tagihan", "Sisa paket", "Saldo"] },
];
function OneRecord() {
  return (
    <figure className="@container m-0 min-w-0">
      <div className="grid grid-cols-1 gap-3 @min-[20em]:grid-cols-2 @min-[20em]:gap-4">
        {APART.map((a) => (
          <div key={a.name} className={`${a.tone} min-w-0 rounded-[var(--radius-panel)] border-2 border-dashed border-[var(--c)] px-4 py-4 @min-[30em]:px-5`}>
            <p className="m-0 text-[1.125rem] font-semibold">{a.name}</p>
            <ul className="m-0 mt-2 list-none p-0 text-[1.0625rem] leading-relaxed text-[var(--label-2)]">{a.has.map((h) => <li key={h}>{h}</li>)}</ul>
          </div>
        ))}
      </div>
      <svg viewBox="0 0 400 44" preserveAspectRatio="none" fill="none" aria-hidden="true" className="hidden h-11 w-full text-[var(--tint)] @min-[20em]:block">
        <path d="M98 0c0 28 102 14 102 44M302 0c0 28-102 14-102 44" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-3 rounded-[var(--radius-panel)] bg-[var(--tint)] px-5 py-5 text-[var(--on-tint)] shadow-[var(--shadow-panel)] @min-[20em]:mt-0 @min-[30em]:px-6">
        <p className="m-0 text-[1.375rem] font-bold tracking-tight">Satu pasien di KlinikMu</p>
        <p className="m-0 mt-1.5 text-[1.0625rem] leading-relaxed">Rekam medis, alergi, foto, tagihan, sisa paket, dan saldo berada di bawah nama yang sama. Bahan yang dipakai dan komisinya ikut tercatat.</p>
      </div>
    </figure>
  );
}

export default async function KlinikMuAbout() {
  await connection();
  const identity = await siteIdentity();
  const origin = siteOrigin();
  const facts = [
    ["Pengembang", `${MAKER.name} (Teknologi Memakmurkan Negeri)`],
    ["Badan usaha", MAKER.legalName],
    ["Terdaftar", "2026"],
    ["Domisili", `${MAKER.place}, Indonesia`],
    ...(identity.legalName ? [["Penyedia layanan KlinikMu", identity.legalName]] : []),
  ];
  return (
    <SiteShell active="/tentang" identity={identity} wide>
      <Ld
        data={[
          ...crumbs(["Tentang", "/tentang"]),
          { "@type": "AboutPage", name: "Tentang KlinikMu", inLanguage: "id-ID", ...(origin ? { url: `${origin}/tentang`, isPartOf: { "@id": `${origin}/#website` } } : {}) },
          { "@type": "Organization", name: MAKER.name, legalName: MAKER.legalName, url: MAKER.url, foundingDate: "2026", address: { "@type": "PostalAddress", addressLocality: "Malang", addressRegion: "Jawa Timur", addressCountry: "ID" } },
        ]}
      />
      <PageHead
        title="Dibuat khusus untuk klinik kecantikan"
        lead="Satu kunjungan di klinik kecantikan menyentuh rekam medis, sesi paket, saldo, bahan, dan komisi. Bila semuanya dicatat terpisah, staf mengetik hal yang sama berkali-kali. KlinikMu menyimpannya dalam satu sistem."
        aside={<OneRecord />}
      />
      <Band labelledBy="h-cara">
        <h2 id="h-cara" className={H2}>Empat aturan yang kami pegang</h2>
        <dl className="m-0 mt-10 grid grid-cols-1 gap-x-14 gap-y-10 @min-[50em]:grid-cols-2">
          {RULES.map((r) => (
            <div key={r.title} className="min-w-0">
              <dt className="text-[1.5rem] font-bold leading-tight tracking-tight">{r.title}</dt>
              <dd className={`${BODY} m-0 mt-2 max-w-[56ch]`}>{r.text}</dd>
            </div>
          ))}
        </dl>
      </Band>
      <Band ground="pale" labelledBy="h-pembuat">
        <div className="grid grid-cols-1 gap-8 @min-[60em]:grid-cols-2 @min-[60em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-pembuat" className={H2}>TEMAN, pengembang KlinikMu</h2>
            <p className={`${BODY} mt-4`}>TEMAN adalah perusahaan teknologi Indonesia yang membuat perangkat lunak dan sistem bisnis. KlinikMu salah satunya.</p>
            <div className="mt-2 flex flex-wrap gap-x-8">
              <a href={MAKER.url} className={TEXT_LINK}>Kunjungi teman.asia</a>
              <MoreLink href="/kontak">Hubungi kami</MoreLink>
            </div>
          </div>
          <dl className="m-0 min-w-0 divide-y divide-[var(--border)] text-[1.0625rem]">
            {facts.map(([k, v]) => (
              <div key={k} className="grid grid-cols-1 gap-1 py-3 first:pt-0 @min-[34em]:grid-cols-[12em_minmax(0,1fr)]">
                <dt className="text-[var(--label-2)]">{k}</dt>
                <dd className="m-0 font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Band>
      <Closing title="Kenalan lewat demo" text="Tanyakan apa saja, termasuk hal yang belum bisa dilakukan KlinikMu." />
    </SiteShell>
  );
}
