// KlinikMu /fitur on SITE_HOST: every area with what it gives, so an owner finds the page about the own problem. The lines come from _areas.ts.
import type { Metadata } from "next";
import { connection } from "next/server";
import { AREAS } from "../_areas";
import catatanHp from "../gambar/catatan-hp.webp";
import catatan from "../gambar/catatan.webp";
import datangHp from "../gambar/datang-hp.webp";
import datang from "../gambar/datang.webp";
import jadwalHp from "../gambar/jadwal-hp.webp";
import jadwal from "../gambar/jadwal.webp";
import ruangHp from "../gambar/ruang-hp.webp";
import ruang from "../gambar/ruang.webp";
import situs from "../gambar/situs-tenang.webp";
import tagihanHp from "../gambar/tagihan-hp.webp";
import tagihan from "../gambar/tagihan.webp";
import uangHp from "../gambar/uang-masuk-hp.webp";
import uang from "../gambar/uang-masuk.webp";
import { Band, BODY, Closing, crumbs, DemoButton, H2, Ld, MoreLink, PageHead, Pick, Shot, Waits } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { LINKS, siteMeta } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/fitur",
    "Fitur Sistem Klinik Kecantikan dari Booking sampai Laporan - KlinikMu",
    "Semua fitur KlinikMu untuk klinik kecantikan: jadwal, rekam medis, kasir dan paket, stok dan apotek, komisi, keuangan, serta tindak lanjut.",
  );
}

const PROBLEMS = [
  ["“Dua pasien datang di jam yang sama.”", "jadwal-booking"],
  ["“Alergi pasien tertulis di kartu yang lain.”", "rekam-medis"],
  ["“Paketnya tinggal berapa sesi, ya?”", "kasir-paket"],
  ["“Serumnya habis, siapa yang terakhir pakai?”", "stok-apotek"],
  ["“Komisi saya bulan ini kok segini?”", "komisi-keuangan"],
  ["“Pasien itu kenapa tidak pernah kembali?”", "pesan-pasien"],
] as const;

const VISIT = [
  { step: "Janji", title: "Jamnya aman sebelum pasien berangkat", text: "Resepsionis memilih layanan, petugas, dan jam. Bila bentrok, ia langsung melihatnya.", passes: "nama pasien, layanan, dan petugasnya.", href: LINKS.jadwal, link: "Jadwal dan booking", pic: jadwal, phone: jadwalHp, name: "Jadwal", alt: "Tiga janji di halaman Jadwal dengan jam, pasien, layanan, petugas, dan status" },
  { step: "Datang", title: "Kedatangan dicatat satu kali", text: "Hari Ini menunjukkan siapa yang berikutnya. Satu tombol mencatat bahwa pasiennya sudah datang.", passes: "waktu datang, supaya dokter tahu siapa yang siap.", href: LINKS.jadwal, link: "Jadwal dan booking", pic: datang, phone: datangHp, name: "Hari Ini", alt: "Dua janji berikutnya di halaman Hari Ini, masing-masing dengan tombol Pasien Datang" },
  { step: "Periksa", title: "Dokter membuka lembar yang sudah terisi", text: "Keluhan, alergi, dan obat pasien sudah ditulis beauty consultant. Yang sudah siap berada paling atas di antrean dokter.", passes: "rencana perawatan yang sudah ditandatangani.", href: LINKS.rekam, link: "Rekam medis", pic: catatan, phone: catatanHp, name: "Catatan beauty consultant di lembar pemeriksaan", alt: "Keluhan, alergi klindamisin, obat yang sedang dipakai, dan kehamilan, masing-masing ditandai Benar" },
  { step: "Bayar", title: "Tagihan sudah terisi", text: "Kasir membuka kunjungan yang siap ditagih. Layanan dan produk yang dipilih pasien sudah ada di dalamnya.", passes: "keterangan lunas, supaya perawat tahu pembayarannya sudah beres.", href: LINKS.kasir, link: "Kasir dan paket", pic: tagihan, phone: tagihanHp, name: "Buat Tagihan", alt: "Dua item yang akan ditagih, satu tindakan dan satu produk, dengan jumlah dan harganya" },
  { step: "Tindakan", title: "Perawat tahu apa yang masih kurang", text: "Layar ini menunjukkan sepuluh langkah kunjungan. Tindakan ini belum siap karena pembayarannya belum selesai.", passes: "hasil tindakan, bahan, dan batch yang dipakai.", href: LINKS.stok, link: "Stok dan apotek", pic: ruang, phone: ruangHp, name: "Ruang Tindakan", alt: "Langkah kunjungan yang berhenti di Bayar, dan tindakan yang belum siap karena pembayaran belum selesai" },
  { step: "Laporan", title: "Owner membaca hasilnya sore itu juga", text: "Uang masuk dan layanan selesai berubah karena kunjungan tadi, tanpa rekap tambahan.", passes: "persetujuan dan selisih yang menunggu keputusan Anda.", href: LINKS.komisi, link: "Komisi dan keuangan", pic: uang, phone: uangHp, name: "Ringkasan Owner", alt: "Uang masuk, layanan selesai, pasien datang, dan rata-rata per tagihan hari ini" },
];

export default async function KlinikMuFeatures() {
  await connection();
  const identity = await siteIdentity();
  return (
    <SiteShell active="/fitur" identity={identity} wide>
      <Ld data={crumbs(["Fitur", "/fitur"])} />
      <PageHead
        title="Mulai dari bagian yang paling merepotkan"
        lead="Enam bagian memakai data pasien, layanan, dan transaksi yang sama. Pilih keluhan yang paling sering Anda dengar di klinik."
        aside={
          <nav aria-label="Pilih menurut masalah">
            <ul className="m-0 list-none overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-0 shadow-[var(--shadow-panel)]">
              {PROBLEMS.map(([says, slug]) => {
                const a = AREAS.find((x) => x.slug === slug)!;
                return (
                  <li key={slug} className="border-t border-[var(--border)] first:border-t-0">
                    <a href={a.href} className={`${a.tone} grid min-h-14 grid-cols-[minmax(0,1fr)] gap-x-4 border-l-8 border-[var(--c)] px-4 py-3 text-[var(--label)] no-underline hover:bg-[var(--surface-2)] focus-visible:-outline-offset-4 active:bg-[var(--pressed)] @min-[30em]:grid-cols-[minmax(0,1fr)_auto] @min-[30em]:items-center`}>
                      <span className="text-[1.125rem] font-medium leading-snug">{says}</span>
                      <span className="font-semibold text-[var(--tint)]">{a.name}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        }
      >
        <DemoButton />
      </PageHead>
      <Band labelledBy="h-ikuti">
        <h2 id="h-ikuti" className={H2}>Satu kunjungan, enam layar</h2>
        <p className={`${BODY} mb-8 mt-4 max-w-[66ch]`}>Pilih satu langkah. Anda melihat potongan layar yang dibuka staf di langkah itu.</p>
        <Pick
          id="langkah"
          legend="Langkah kunjungan"
          options={VISIT.map((v, i) => ({
            label: `${i + 1}. ${v.step}`,
            view: (
              <div className="grid grid-cols-1 items-start gap-x-14 gap-y-4 @min-[56em]:min-h-[26rem] @min-[56em]:grid-cols-2 @min-[56em]:grid-rows-[auto_1fr]">
                <h3 className="m-0 text-[1.625rem] font-bold leading-tight tracking-tight @min-[56em]:pt-4">{v.title}</h3>
                <div className="min-w-0 @min-[56em]:col-start-2 @min-[56em]:row-span-2 @min-[56em]:row-start-1"><Shot pic={v.pic} phone={v.phone} name={v.name} alt={v.alt} /></div>
                <div className="min-w-0">
                  <p className={`${BODY} max-w-[58ch]`}>{v.text}</p>
                  <p className="m-0 mt-5 max-w-[58ch] border-l-4 border-[var(--tint)] pl-4 text-[1.0625rem] leading-relaxed"><strong className="font-semibold">Diteruskan:</strong> {v.passes}</p>
                  <div className="mt-3"><MoreLink href={v.href}>{v.link}</MoreLink></div>
                </div>
              </div>
            ),
          }))}
        />
      </Band>
      <Band ground="pale" labelledBy="h-bagian">
        <h2 id="h-bagian" className={H2}>Isi setiap bagian</h2>
        <div className="mt-10 grid grid-cols-1 gap-x-14 gap-y-10 @min-[56em]:grid-cols-2">
          {AREAS.map((a) => (
            <section key={a.href} aria-labelledby={`f-${a.slug}`} className="grid min-w-0 grid-cols-1 items-start gap-x-5 gap-y-3 @min-[20em]:grid-cols-[6rem_minmax(0,1fr)] @min-[34em]:grid-cols-[9rem_minmax(0,1fr)]">
              <div className={`km-room ${a.tone} max-w-[9rem] overflow-hidden rounded-[var(--radius-field)]`}><a.Art /></div>
              <div className="min-w-0">
                <h3 id={`f-${a.slug}`} className="m-0 text-[1.375rem] font-bold leading-tight tracking-tight">{a.name}</h3>
                <p className={`${BODY} mt-1.5`}>{a.holds}</p>
                <MoreLink href={a.href}>Buka {a.name.toLowerCase()}</MoreLink>
              </div>
            </section>
          ))}
        </div>
        <section aria-labelledby="f-situs" className="mt-12 grid grid-cols-1 items-center gap-x-14 gap-y-5 rounded-[var(--radius-panel)] bg-[var(--surface)] p-5 @min-[44em]:grid-cols-2 @min-[44em]:p-8">
          <div className="min-w-0">
            <h3 id="f-situs" className="m-0 text-[1.375rem] font-bold leading-tight tracking-tight">Situs klinik, untuk calon pasien</h3>
            <p className={`${BODY} mt-2 max-w-[60ch]`}>Halaman publik dengan perawatan, cabang, dan dokter yang Anda pilih untuk ditampilkan.</p>
            <MoreLink href={LINKS.situs}>Lihat situs klinik</MoreLink>
          </div>
          {/* 36 : 29 ends the picture where the first part of the clinic's page ends, so nothing is cut through. */}
          <div aria-hidden="true" className="hidden aspect-[36/29] min-h-0 min-w-0 @min-[44em]:block overflow-hidden rounded-[var(--radius-field)] border border-[var(--border)]">
            {/* eslint-disable-next-line @next/next/no-img-element -- a first-party static file; the site host serves no /_next/image */}
            <img src={situs.src} width={situs.width} height={situs.height} alt="" loading="lazy" className="block h-auto w-full" />
          </div>
        </section>
        <div className="mt-6"><Waits>WhatsApp otomatis masih menunggu akun WhatsApp resmi. Sambungan ke SATUSEHAT dan pembayaran online belum selesai dibuat. Daftarnya ada di <a href={LINKS.tanya} className="font-semibold text-[var(--tint)] underline underline-offset-4">Tanya Jawab</a>.</Waits></div>
      </Band>
      <Closing title="Pilih satu masalah, kami tunjukkan alurnya" text="Tulis masalah itu di catatan formulir. Demo dimulai dari sana, memakai data contoh." />
    </SiteShell>
  );
}
