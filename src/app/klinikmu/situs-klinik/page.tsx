// KlinikMu /situs-klinik on SITE_HOST: a clinic's own public site in its three moods, and the way that fits a clinic. Checked against the code on
// 25 Dec 2026: address and lock after the first publication (public-site/hosts, 0425), a published snapshot (0430: changes need a new publication),
// moods and preview (look.ts, situs/tampilan), own domain not open (SITE_DOMAIN_ADAPTER is off in deploy/production/compose.yaml; "atas permintaan" may
// return when it is on), custom design (0429, on request, the Owner can go back), link and button (situs/tautan, only after publication), API (0431,
// flag public_api: reads published data only, but takes a booking). Promos stay off the public site. Online booking needs the WhatsApp sender (WHATSAPP_* settings):
// the code goes out from KlinikMu's own number, never the clinic's.
import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import type { StaticImageData } from "next/image";
import { connection } from "next/server";
import type { ReactNode } from "react";
import hangatPonsel from "../gambar/situs-hangat-ponsel.webp";
import hangat from "../gambar/situs-hangat.webp";
import tegasPonsel from "../gambar/situs-tegas-ponsel.webp";
import tegas from "../gambar/situs-tegas.webp";
import tenangPonsel from "../gambar/situs-tenang-ponsel.webp";
import tenang from "../gambar/situs-tenang.webp";
import { Band, BODY, Closing, crumbs, DemoButton, H2, H3, Ld, Near, Pick, Waits } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { LINKS, MEASURE, siteMeta } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/situs-klinik",
    "Situs Klinik Kecantikan yang Terhubung ke Data Klinik Anda - KlinikMu",
    "Setiap klinik mendapat situs dengan alamat dan pilihan tampilan sendiri. Booking online dibuka setelah akun WhatsApp resmi KlinikMu terhubung.",
  );
}

const Browser = ({ pic, phone, mood, eager = false }: { pic: StaticImageData; phone: StaticImageData; mood: string; eager?: boolean }) => (
  <figure className="@container m-0 min-w-0">
    <div className="overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)]">
      <div className="flex min-w-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5">
        <span aria-hidden="true" className="hidden shrink-0 gap-1.5 @min-[18em]:flex">{[0, 1, 2].map((i) => <span key={i} className="size-2.5 rounded-full bg-[var(--border)]" />)}</span>
        <span className="min-w-0 rounded-[var(--radius-field)] bg-[var(--surface)] px-3 py-1 text-[1rem] ">namaklinik<wbr />.klinikmu.id</span>
      </div>
      <picture>
        <source media="(max-width: 699px)" srcSet={phone.src} width={phone.width} height={phone.height} />
        <img src={pic.src} width={pic.width} height={pic.height} alt={`Beranda situs sebuah klinik dalam suasana ${mood}, dengan nama klinik, dua cabang, dan perawatan`} loading={eager ? undefined : "lazy"} fetchPriority={eager ? "high" : undefined} className="block h-auto w-full" />
      </picture>
    </div>
    <figcaption className="m-0 mt-3 text-[0.9375rem] leading-relaxed text-[var(--label-2)]">Contoh tampilan dengan data contoh.<span className="hidden min-[700px]:inline"> Tombol Buat Janji bekerja setelah booking online dibuka.</span></figcaption>
  </figure>
);

const Address = ({ children, open = true }: { children: ReactNode; open?: boolean }) => (
  <span className={`inline-block max-w-full rounded-[var(--radius-field)] border-2 bg-[var(--surface)] px-4 py-2 text-[1.0625rem] font-semibold [overflow-wrap:anywhere] ${open ? "border-[var(--tint)] text-[var(--tint-ink)]" : "border-dashed border-[var(--control-border)] text-[var(--label-2)]"}`}>{children}</span>
);
const WAYS: readonly { ask: string; sign: ReactNode; take: string; when: string; text: string; waits?: string }[] = [
  { ask: "Belum punya situs?", sign: <Address>namaklinik<wbr />.klinikmu.id</Address>, take: "Alamat dari KlinikMu", when: "Tersedia untuk setiap klinik", text: "Alamatnya memakai nama klinik Anda. Nama itu bisa diganti sampai situs pertama kali terbit. Setelah itu tetap, supaya kode QR di brosur tidak pernah salah alamat." },
  { ask: "Situs lama masih bagus?", sign: <span className="inline-block rounded-[var(--radius-field)] bg-[var(--tint)] px-5 py-2.5 text-[1.0625rem] font-semibold text-[var(--on-tint)]">Buat Janji</span>, take: "Tombol di situs yang sudah ada", when: "Menunggu booking online", text: "Tombol itu membuka halaman booking klinik Anda di KlinikMu, setelah situsnya terbit dan booking online dibuka. Tim pengembang Anda juga bisa memakai API, yang dibuka atas permintaan. Lewat API, situs lama Anda menampilkan isi yang sudah terbit: perawatan, cabang, dokter, dan jam kosong. Data pasien tidak bisa dibaca dari sana.", waits: "Booking online memakai kode verifikasi lewat WhatsApp, dan belum bisa dibuka sebelum akun WhatsApp resmi KlinikMu terhubung. Situsnya sendiri sudah bisa ditayangkan." },
  { ask: "Ingin tampil lain dari yang lain?", sign: <span aria-hidden="true" className="flex h-12 w-[12.5rem] max-w-full gap-1.5">{["f1", "f2", "f3", "f4"].map((f, i) => <span key={f} className={`${f} block rounded-[6px] bg-[var(--c)] ${i === 0 ? "flex-[2]" : "flex-1"}`} />)}</span>, take: "Desain dibuat khusus", when: "Dibuka atas permintaan", text: "Tim kami membuat desainnya dengan biaya yang ditulis di penawaran. Anda melihat pratinjaunya sebelum pasien. Halaman booking dan kebijakan tetap memakai bentuk standar, dan Owner bisa kembali ke tampilan standar kapan saja." },
  { ask: "Sudah membeli domain?", sign: <Address open={false}>domain klinik Anda</Address>, take: "Domain klinik sebagai alamat situs", when: "Belum dibuka", text: "Domain Anda belum bisa dipasang. Sampai pemasangannya dibuka, situs memakai alamat di klinikmu.id." },
];
const GATES = [
  { who: "Tim menulis", text: "Perawatan, cabang dengan jam bukanya, dan foto." },
  { who: "Penanggung jawab klinis membaca", text: "Penjelasan medis yang berubah harus ditinjau lagi. Yang belum ditinjau tidak bisa terbit." },
  { who: "Dokter setuju", text: "Profil dokter hanya tampil bila orangnya mengizinkan." },
  { who: "Owner mengaktifkan isi situs", text: "Setelah itu Owner, Admin Pusat, atau Marketing bisa menerbitkannya." },
];
/** One door on a street: three are shut, the last stands open. */
const Door = ({ open }: { open: boolean }) => (
  <svg viewBox="0 0 48 72" aria-hidden="true" focusable="false" className="relative block h-auto w-11 shrink-0 @min-[56em]:w-14">
    <rect x="2" y="2" width="44" height="70" rx="4" fill="var(--art-soft)" stroke="var(--art-main)" strokeWidth="3" />
    {open ? <><rect x="5" y="5" width="38" height="67" fill="var(--warning-soft)" /><path d="M5 5 24 12v60H5Z" fill="var(--art-main)" /><circle cx="19" cy="42" r="2.5" fill="var(--surface)" /></> : <circle cx="38" cy="40" r="3" fill="var(--art-main)" />}
  </svg>
);

export default async function KlinikMuClinicSite() {
  await connection();
  const identity = await siteIdentity();
  return (
    <SiteShell active="/situs-klinik" identity={identity} wide>
      <Ld data={crumbs(["Fitur", "/fitur"], ["Situs Klinik", "/situs-klinik"])} />
      {/* PageHead with a third part: what can be set stands under the title on a wide page, and after the picture on a phone. */}
      <section aria-labelledby="h-halaman" className="border-b border-[var(--border)] bg-[image:var(--glow)] py-9 min-[700px]:py-14">
        <div className={`${MEASURE} @container`}>
          <div className="grid grid-cols-1 items-start gap-y-8 @min-[56em]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @min-[56em]:grid-rows-[auto_1fr] @min-[56em]:gap-x-14 @min-[56em]:gap-y-12">
            <div className="min-w-0">
              <nav aria-label="Lokasi halaman" className="-mt-2 mb-1 flex flex-wrap items-center gap-x-1.5 text-[1rem]">
                <a href={LINKS.fitur} className="inline-flex min-h-[var(--target)] min-w-[var(--target)] items-center font-medium text-[var(--tint-ink)] underline-offset-4 hover:underline">Fitur</a>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--label-2)]" /><span aria-current="page" className="font-semibold">Situs klinik</span>
              </nav>
              <h1 id="h-halaman" className="m-0 max-w-[22ch] text-[clamp(min(1.625rem,13vw),8vw,2.125rem)] font-bold leading-[1.12] tracking-tight text-balance min-[700px]:text-[2.875rem]">Situs klinik dari data yang sudah Anda isi</h1>
              <p className="m-0 mb-6 mt-4 max-w-[56ch] text-[1.1875rem] leading-relaxed text-[var(--label-2)]">Situs ini memakai daftar perawatan, cabang, dan dokter dari aplikasi. Setelah ada perubahan, tim Anda menerbitkannya lagi tanpa mengetik ulang.</p>
              <DemoButton />
            </div>
            <div className="min-w-0 @min-[56em]:col-start-2 @min-[56em]:row-span-2 @min-[56em]:row-start-1">
              <Pick
                id="suasana"
                legend="Satu klinik, tiga suasana"
                options={[
                  { label: "Tenang", view: <Browser eager pic={tenang} phone={tenangPonsel} mood="Tenang" /> },
                  { label: "Hangat", view: <Browser pic={hangat} phone={hangatPonsel} mood="Hangat" /> },
                  { label: "Tegas", view: <Browser pic={tegas} phone={tegasPonsel} mood="Tegas" /> },
                ]}
              />
            </div>
            <div className="min-w-0 max-w-[62ch]">
              <h2 className="m-0 text-[1.5rem] font-bold leading-tight tracking-tight text-balance">Warna klinik Anda, tanpa menyewa desainer</h2>
              <p className={`${BODY} mt-3`}>Pilih suasana, warna utama, gambar pembuka, dan urutan bagian. Anda mencobanya di pratinjau. Pasien baru melihatnya setelah disimpan.</p>
              <h3 className={`${H3} mt-6`}>Tulisan tetap terbaca</h3>
              <p className={`${BODY} mt-1`}>Warna yang terlalu muda untuk tombol dan tautan digelapkan sedikit secara otomatis.</p>
              <h3 className={`${H3} mt-6`}>Harga boleh disembunyikan</h3>
              <p className={`${BODY} mt-1`}>Setiap perawatan punya halaman dengan penjelasan dan durasi. Harganya tampil hanya bila Anda mau.</p>
            </div>
          </div>
        </div>
      </section>
      <Band ground="pale" labelledBy="h-jalan">
        <h2 id="h-jalan" className={H2}>Mana yang sesuai dengan klinik Anda?</h2>
        <dl className="m-0 mt-10 grid grid-cols-1 gap-x-16 gap-y-12 @min-[52em]:grid-cols-2">
          {WAYS.map((w) => (
            <div key={w.ask} className="min-w-0">
              <dt className="text-[1.5rem] font-bold leading-tight tracking-tight">{w.ask}</dt>
              <dd className="m-0 mt-4 min-w-0">
                <div className="flex min-h-12 items-center">{w.sign}</div>
                <p className="m-0 mt-4 text-[1.1875rem] font-semibold leading-snug">{w.take} <span className="block text-[1.0625rem] font-medium text-[var(--tint)]">{w.when}</span></p>
                <p className={`${BODY} mt-2 max-w-[62ch]`}>{w.text}</p>
                {w.waits && <div className="mt-4"><Waits>{w.waits}</Waits></div>}
              </dd>
            </div>
          ))}
        </dl>
      </Band>
      <Band labelledBy="h-tayang">
        <h2 id="h-tayang" className={H2}>Empat pemeriksaan sebelum situs tayang</h2>
        <ol className="km-room f1 m-0 mt-10 grid list-none grid-cols-1 p-0 @min-[56em]:grid-cols-4">
          {GATES.map((g, i) => (
            <li key={g.who} className="relative min-w-0 pb-8 last:pb-0 @min-[17em]:flex @min-[17em]:gap-5 @min-[56em]:block @min-[56em]:pb-0">
              {i < 3 && <span aria-hidden="true" className="absolute bottom-0 left-[1.3125rem] top-0 hidden w-[3px] bg-[var(--art-mid)] @min-[17em]:block @min-[56em]:hidden" />}
              <div className="shrink-0 @min-[56em]:border-b-[3px] @min-[56em]:border-[var(--art-mid)]"><Door open={i === 3} /></div>
              <div className="min-w-0 pt-3 @min-[17em]:pt-0 @min-[56em]:pr-7 @min-[56em]:pt-4">
                <h3 className={H3}>{g.who}</h3>
                <p className={`${BODY} mt-1.5 max-w-[60ch]`}>{g.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-12">
          <Near items={[{ href: "/fitur/jadwal-booking", label: "Jadwal dan booking", why: "Tempat setiap janji masuk." }, { href: "/fitur/pesan-pasien", label: "Pasien kembali", why: "Dari pertanyaan pertama sampai kunjungan kedua." }]} />
        </div>
      </Band>
      <Closing title="Lihat situs contoh dengan warna klinik Anda" text="Bawa logo dan kode warnanya, lalu lihat hasilnya di pratinjau situs saat demo." />
    </SiteShell>
  );
}
