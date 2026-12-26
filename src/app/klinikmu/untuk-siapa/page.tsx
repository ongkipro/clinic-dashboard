// KlinikMu /untuk-siapa on SITE_HOST: choose who you are and see the page the app opens for you in the morning (_roles.tsx).
import type { Metadata } from "next";
import { connection } from "next/server";
import { Band, BODY, Closing, crumbs, DemoButton, H2, Ld, MoreLink, PageHead, Pick, Waits } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { siteMeta } from "../_site";
import { CoatRack, ROLES } from "./_roles";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/untuk-siapa",
    "Sistem Klinik untuk Owner, Dokter, Kasir, dan Apoteker - KlinikMu",
    "Lihat apa yang dibuka owner, resepsionis, dokter, perawat, apoteker, dan staf keuangan di KlinikMu setiap hari, sesuai tugas masing-masing.",
  );
}

export default async function KlinikMuPeople() {
  await connection();
  const identity = await siteIdentity();
  return (
    <SiteShell active="/untuk-siapa" identity={identity} wide>
      <Ld data={crumbs(["Untuk Siapa", "/untuk-siapa"])} />
      <PageHead
        title="Setiap peran punya halaman awalnya sendiri"
        lead="Dokter membuka antreannya, apoteker membuka daftar yang harus disiapkan, dan Anda membuka ringkasan klinik. Menu setiap orang hanya berisi pekerjaannya."
        aside={<CoatRack />}
      >
        <DemoButton />
      </PageHead>
      <Band labelledBy="h-peran">
        <h2 id="h-peran" className={`${H2} mb-8`}>Pilih peran, lihat halaman pertamanya</h2>
        <Pick
          id="peran"
          legend="Anda bekerja sebagai apa?"
          options={ROLES.map((r) => ({
            label: r.who,
            view: (
              <div className={`${r.tone} grid grid-cols-1 items-start gap-6 @min-[44em]:grid-cols-[minmax(0,1fr)_24rem] @min-[44em]:grid-rows-[auto_1fr] @min-[44em]:gap-x-10 @min-[56em]:grid-cols-[minmax(0,1fr)_28rem] @min-[56em]:gap-x-20`}>
                <h3 className="m-0 max-w-[20ch] text-[min(1.875rem,15vw)] font-bold leading-tight tracking-tight text-[var(--c)] @min-[44em]:pt-4">{r.asks}</h3>
                <div className="w-full min-w-0 max-w-[28rem] @min-[44em]:col-start-2 @min-[44em]:row-span-2 @min-[44em]:row-start-1">{r.view}</div>
                <div className="min-w-0">
                  <ul className="m-0 max-w-[36rem] list-none p-0">
                    {r.lines.map((l) => <li key={l} className="border-t border-[var(--border)] py-4 text-[1.1875rem] leading-relaxed">{l}</li>)}
                  </ul>
                  <MoreLink href={r.href}>{r.link}</MoreLink>
                </div>
              </div>
            ),
          }))}
        />
        <p className={`${BODY} mt-10 max-w-[68ch]`}>Manajer, beauty consultant, CS, staf pembelian, dan marketing juga punya halaman awal masing-masing.</p>
      </Band>
      <Band ground="pale" labelledBy="h-cocok">
        <div className="grid grid-cols-1 gap-10 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-cocok" className={H2}>Cocok bila klinik Anda seperti ini</h2>
            <ul className="m-0 mt-5 grid list-disc grid-cols-1 gap-3 pl-5 text-[1.125rem] leading-relaxed">
              <li>Klinik kecantikan dengan 1 sampai 5 cabang dalam satu badan usaha.</li>
              <li>Menjual paket, menerima DP, atau menyimpan saldo pasien.</li>
              <li>Membagi komisi ke dokter, perawat, terapis, atau beauty consultant.</li>
            </ul>
          </div>
          <div className="min-w-0 @min-[56em]:pt-2">
            <p className={`${BODY} max-w-[58ch]`}>Orang yang bertugas di dua cabang tetap memakai satu akun, dan memilih cabangnya saat bekerja.</p>
            <div className="mt-6"><Waits title="Bukan untuk rumah sakit">KlinikMu tidak dibuat untuk rawat inap.</Waits></div>
          </div>
        </div>
      </Band>
      <Closing title="Ajak tim Anda melihat demo" text="Resepsionis, dokter, dan staf keuangan bisa bertanya langsung tentang pekerjaannya masing-masing." />
    </SiteShell>
  );
}
