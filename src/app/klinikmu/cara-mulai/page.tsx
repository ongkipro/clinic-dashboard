// KlinikMu /cara-mulai on SITE_HOST: from the demo to the first working day, and moving from an old system. Imports: src/modules/import (a dry run,
// then all rows or none; 2.000 rows a file). The Owner uploads, approves and applies each file (import/executor.ts); KlinikMu's team explains the
// templates and errors, and never prepares or receives patient files. An old allergy warns until a doctor confirms it (DEC-287), old treatments are
// read only (DEC-286), a coming appointment obeys today's book (DEC-290). No importer takes old notes, photos or bills. Catalogue and opening stock have files of their own.
import type { Metadata } from "next";
import { connection } from "next/server";
import { Band, BODY, Closing, crumbs, DemoButton, Exhibit, H2, H3, Ld, Near, PageHead, Waits } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { siteMeta } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/cara-mulai",
    "Cara Pindah ke Sistem Klinik Baru Tanpa Data Tercecer - KlinikMu",
    "Langkah memakai KlinikMu, dari demo, penawaran, dan perjanjian sampai data pasien, paket, saldo, dan stok lama masuk ke sistem yang baru.",
  );
}

const STAGES = [
  { stage: "Demo", you: "Mengisi formulir singkat, lalu mengajak orang yang akan memakainya setiap hari.", we: "Menghubungi Anda, lalu menjalankan alur klinik Anda di klinik contoh." },
  { stage: "Kontrak", you: "Membaca penawaran dan menandatangani kontrak.", we: "Menulis semua biaya, lalu mengirim undangan akun kepada Owner." },
  { stage: "Perjanjian data", you: "Owner membuat akun, lalu mengunggah perjanjian pengolahan data yang sudah ditandatangani. Perjanjian itu disetujui oleh klinik Anda di halaman Kepatuhan.", we: "Memberikan naskahnya. Persiapan baru dimulai setelah perjanjian disetujui. Sebelum itu, sistem menolak data pasien asli." },
  { stage: "Persiapan", you: "Melengkapi data cabang, daftar layanan, harga, staf, dan stok awal. Memutuskan batas diskon dan aturan komisi.", we: "Melatih tim Anda dan menjelaskan cara mengisi templatnya." },
  { stage: "Uji data", you: "Owner menjalankan uji coba sampai tidak ada baris yang salah, memeriksa sisa sesi dan saldo beberapa pasien yang Anda kenal, lalu menyetujui berkasnya.", we: "Menjelaskan arti kesalahan bila Anda menyebut nomor baris dan jenisnya. Kami tidak menerima berkas pasien, jadi jangan kirimkan kepada kami." },
  { stage: "Mulai", you: "Menyetujui SOP dan menunjuk penanggung jawab.", we: "Memeriksa daftar persiapan setiap cabang bersama Anda, lalu membuka klinik di KlinikMu.", last: true },
];
const DATA = [
  { what: "Layanan dan harga", how: "Anda mengisi templat spreadsheet.", after: "Bisa dijadwalkan setelah kategori, durasi, ruang, dan stafnya lengkap di Master Layanan, dan layanannya ditawarkan di cabang." },
  { what: "Stok awal", how: "Anda menghitung per cabang, dengan batch dan kedaluwarsa.", after: "Menjadi baris pertama di Kartu Stok." },
  { what: "Data pasien", how: "Berkas lama dirapikan oleh klinik Anda menurut templat, lalu diunggah oleh Owner.", after: "Pasien lama dikenali saat datang lagi. Alergi dari berkas langsung tampil sebagai peringatan, dengan tanda belum dipastikan sampai dokter memastikannya." },
  { what: "Riwayat perawatan", how: "Tanggal, tindakan, dan pelaksananya disalin ke templat.", after: "Tampil di profil pasien dengan tanda dari sistem lama, hanya untuk dibaca." },
  { what: "Sisa paket dan saldo", how: "Dicocokkan per pasien.", after: "Pasien melanjutkan sesinya tanpa membeli ulang." },
  { what: "Piutang dan DP", how: "Dicatat sebagai angka awal.", after: "Tidak terhitung sebagai penjualan baru." },
  { what: "Janji mendatang", how: "Dicocokkan dengan jam buka, jadwal staf, dan ruang.", after: "Langsung ada di kalender. Pasien tidak menerima pesan apa pun." },
];
const READY = [
  "Satu orang yang boleh memutuskan harga, komisi, dan batas diskon.",
  "Daftar staf dengan peran dan cabangnya. Akun tidak dipakai bersama.",
  "Hitungan stok yang baru di setiap cabang.",
  "Ponsel dengan aplikasi autentikator untuk Owner, dokter, dan staf keuangan.",
];

export default async function KlinikMuStart() {
  await connection();
  const identity = await siteIdentity();
  return (
    <SiteShell active="/cara-mulai" identity={identity} wide>
      <Ld data={crumbs(["Cara Mulai", "/cara-mulai"])} />
      <PageHead title="Data lama diuji dulu, baru dipindahkan" lead="Setiap berkas dicoba lebih dulu. Anda melihat baris yang bermasalah sebelum ada data yang masuk ke KlinikMu."
        aside={
          <Exhibit name="Hasil uji coba berkas pasien">
            <p className="m-0 text-[1.375rem] font-bold leading-snug tracking-tight">412 baris dibaca, 2 perlu diperbaiki</p>
            <p className={`${BODY} mt-1`}>Belum ada data yang masuk.</p>
            <dl className="m-0 mt-4">
              {[["Baris 87", "Tanggal lahir belum benar"], ["Baris 203", "Nomor HP belum benar"]].map(([k, v]) => (
                <div key={k} className="grid grid-cols-1 gap-x-4 border-t border-[var(--border)] py-3 @min-[17em]:grid-cols-[6rem_minmax(0,1fr)] text-[1.0625rem]">
                  <dt className="font-semibold tabular-nums">{k}</dt><dd className="m-0 text-[var(--danger)]">{v}</dd>
                </div>
              ))}
            </dl>
            <p className={`${BODY} border-t border-[var(--border)] pt-3`}>Setelah diperbaiki, ke-412 baris masuk sekaligus. Bila satu baris masih salah, belum ada yang masuk.</p>
          </Exhibit>
        }
      >
        <DemoButton />
      </PageHead>
      <Band labelledBy="h-langkah">
        <h2 id="h-langkah" className={H2}>Siapa mengerjakan apa</h2>
        <div aria-hidden="true" className="mt-8 hidden grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)] gap-x-6 pb-3 text-[1.0625rem] font-semibold text-[var(--tint)] @min-[52em]:grid"><span className="text-right">Klinik Anda</span><span /><span>Tim KlinikMu</span></div>
        <ol className="m-0 mt-8 list-none p-0 @min-[52em]:mt-0">
          {STAGES.map((x, i) => (
            <li key={x.stage} className="relative grid grid-cols-1 gap-x-4 gap-y-2 pb-10 @min-[17em]:grid-cols-[2.75rem_minmax(0,1fr)] last:pb-0 @min-[52em]:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)] @min-[52em]:gap-x-6 @min-[52em]:pb-0">
              {!x.last && <span aria-hidden="true" className="absolute bottom-0 left-[1.3125rem] top-0 hidden w-0.5 bg-[var(--tint-done)] @min-[17em]:block @min-[52em]:left-1/2" />}
              <span aria-hidden="true" className={`relative flex size-11 @min-[17em]:col-start-1 @min-[17em]:row-start-1 items-center justify-center rounded-full text-[1.125rem] font-bold tabular-nums @min-[52em]:hidden ${x.last ? "bg-[var(--tint)] text-[var(--on-tint)]" : "bg-[var(--tint-soft)] text-[var(--tint-ink)]"}`}>{i + 1}</span>
              <h3 className={`relative m-0 @min-[17em]:col-start-2 @min-[17em]:row-start-1 min-w-0 self-center text-[1.375rem] font-bold leading-tight tracking-tight @min-[52em]:self-start @min-[52em]:rounded-full @min-[52em]:px-3 @min-[52em]:py-2 @min-[52em]:text-center @min-[52em]:text-[1.0625rem] ${x.last ? "@min-[52em]:bg-[var(--tint)] @min-[52em]:text-[var(--on-tint)]" : "@min-[52em]:bg-[var(--tint-soft)] @min-[52em]:text-[var(--tint-ink)]"}`}><span aria-hidden="true" className="hidden @min-[52em]:inline">{i + 1} </span>{x.stage}</h3>
              <p className={`${BODY} min-w-0 max-w-[60ch] @min-[17em]:col-start-2 @min-[52em]:col-start-1 @min-[52em]:row-start-1 @min-[52em]:max-w-none @min-[52em]:pb-10 @min-[52em]:pt-1 @min-[52em]:text-right`}><strong className="font-semibold text-[var(--label)] @min-[52em]:sr-only">Klinik Anda: </strong>{x.you}</p>
              <p className={`${BODY} min-w-0 max-w-[60ch] @min-[17em]:col-start-2 @min-[52em]:col-start-3 @min-[52em]:row-start-1 @min-[52em]:max-w-none @min-[52em]:pb-10 @min-[52em]:pt-1`}><strong className="font-semibold text-[var(--label)] @min-[52em]:sr-only">Tim KlinikMu: </strong>{x.we}</p>
            </li>
          ))}
        </ol>
        <p className="m-0 mt-8 max-w-[68ch] border-l-4 border-[var(--tint)] pl-4 text-[1.1875rem] leading-relaxed"><strong className="font-semibold">Berapa lama?</strong> Itu bergantung pada jumlah cabang dan kerapian data lama. Kami tidak menyebut jumlah hari sebelum membahasnya bersama Anda.</p>
      </Band>
      <Band ground="pale" labelledBy="h-data">
        <h2 id="h-data" className={H2}>Data yang bisa ikut pindah</h2>
        <div aria-hidden="true" className="mt-8 hidden grid-cols-[14rem_minmax(0,1fr)_minmax(0,1fr)] gap-x-10 pb-3 text-[1.0625rem] font-semibold text-[var(--tint)] @min-[52em]:grid"><span>Data</span><span>Yang dikerjakan</span><span>Hasilnya di KlinikMu</span></div>
        <dl className="m-0 mt-8 @min-[52em]:mt-0">
          {DATA.map((d) => (
            <div key={d.what} className="grid grid-cols-1 gap-x-10 gap-y-1 border-t border-[var(--border)] py-4 @min-[52em]:grid-cols-[14rem_minmax(0,1fr)_minmax(0,1fr)] @min-[52em]:items-baseline">
              <dt className={H3}>{d.what}</dt>
              <dd className={`${BODY} m-0 max-w-[62ch]`}><strong className="font-semibold text-[var(--label)] @min-[52em]:sr-only">Yang dikerjakan: </strong>{d.how}</dd>
              <dd className="m-0 max-w-[62ch] text-[1.0625rem] leading-relaxed"><strong className="font-semibold @min-[52em]:sr-only">Hasilnya: </strong>{d.after}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-6"><Waits title="Belum bisa ikut pindah">Isi rekam medis, foto, dan tagihan dari sistem lama. Simpan arsipnya sebelum sistem lama ditutup.</Waits></div>
        <p className={`${BODY} mt-4 max-w-[68ch]`}>Satu berkas memuat paling banyak 2.000 baris. Data yang lebih banyak dibagi ke beberapa berkas.</p>
      </Band>
      <Band labelledBy="h-siap">
        <div className="grid grid-cols-1 gap-8 @min-[60em]:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] @min-[60em]:gap-16">
          <h2 id="h-siap" className={H2}>Empat hal yang mempercepat minggu pertama</h2>
          <ul className="m-0 min-w-0 list-none p-0">
            {READY.map((x) => <li key={x} className="border-t border-[var(--border)] py-4 text-[1.1875rem] leading-relaxed first:border-t-0 first:pt-0">{x}</li>)}
          </ul>
        </div>
        <div className="mt-12">
          <Near items={[{ href: "/biaya", label: "Biaya", why: "Yang menentukan besarnya penawaran." }, { href: "/keamanan", label: "Keamanan", why: "Bagaimana data yang dipindahkan dijaga." }]} />
        </div>
      </Band>
      <Closing title="Mulai dari demo" text="Beri tahu kami sistem yang dipakai sekarang. Pembahasan pindah data dimulai dari sana." />
    </SiteShell>
  );
}
