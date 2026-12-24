// KlinikMu /keamanan on SITE_HOST (HYG-AUDIT-93, RES2 §3.3.3, DEC-219): the checkable list, each line as the code does it
// today: IAM-1 / TOTP_ROLES and the password rules (src/auth/policy.ts), RATE-2 lock-out, IAM-7 idle lock and SET-35, absolute
// sessions (src/auth/server.ts), SEC-5 audit (append-only, chained per tenant), TEN-14 support sessions (0092: 5–120 min, one
// extension, Owner approval for personal or clinical kinds, every read listed), RLS isolation, TEN-12 agreement gate (0051),
// PR-52 export (step-up, 24 h link). Left out until true (DEC-219): data location, backups, PSE, certifications, breach notice.
import type { Metadata } from "next";
import { connection } from "next/server";
import { SiteShell, siteIdentity } from "../_shell";
import { H1, LINKS, PRIMARY, ROW, ROWS, siteMeta } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/keamanan",
    "Keamanan Data Pasien dan Akses KlinikMu yang Tercatat - KlinikMu",
    "Cara KlinikMu menjaga data pasien: verifikasi dua langkah, log audit atas akses rekam medis, dan akses tim kami lewat sesi yang disetujui Owner.",
  );
}

const GROUPS = [
  {
    title: "Masuk dan verifikasi dua langkah",
    items: [
      "Staf masuk dengan email dan kata sandi minimal 15 karakter; kata sandi yang terlalu umum atau memuat alamat email ditolak.",
      "Verifikasi dua langkah dengan aplikasi autentikator wajib untuk Owner, Admin Pusat, manajer, dokter, keuangan, Penanggung Jawab Klinik, perekam medis, auditor dan CS pusat, serta untuk setiap akun tim KlinikMu.",
      "Akun staf hanya dibuat lewat undangan.",
    ],
  },
  {
    title: "Penguncian dan sesi",
    items: [
      "Setelah 5 kali salah kata sandi dalam 15 menit, akun tidak bisa dicoba lagi sampai jeda itu lewat.",
      "Layar resepsionis dan kasir terkunci setelah 2 menit tidak dipakai. Peran lain terkunci setelah 15 menit; Owner bisa mengaturnya antara 5 dan 60 menit.",
      "Sesi masuk berakhir paling lama 12 jam untuk staf klinik dan 8 jam untuk tim KlinikMu, lalu perlu masuk lagi.",
    ],
  },
  {
    title: "Log audit",
    items: [
      "Log audit mencatat siapa melakukan apa: akses rekam medis, tampilan dan unduhan foto, ekspor, tanda tangan, persetujuan, koreksi keuangan, perubahan pengaturan dan sesi dukungan.",
      "Lewat aplikasi, log audit hanya bisa ditambah, tidak bisa diubah atau dihapus. Di setiap klinik, tiap catatan terhubung dengan catatan sebelumnya, dan hubungan itu diperiksa setiap kali Log Audit dibuka.",
    ],
  },
  {
    title: "Akses tim KlinikMu",
    items: [
      "Halaman kerja tim KlinikMu tidak membuka tabel data klinik. Yang tampil hanya data pendaftaran klinik, status dan jumlah, bukan data pasien.",
      "Lewat aplikasi, tim KlinikMu hanya bisa membuka data pribadi dalam sesi dukungan yang disetujui Owner. Rekam medis, foto, dan chat pasien tidak dapat dibuka. Sesi berlaku paling lama 2 jam dan bisa diperpanjang sekali dengan alasan.",
      "Owner melihat setiap sesi dukungan beserta catatan yang dibaca di dalamnya.",
    ],
  },
  {
    title: "Pemisahan data antar klinik",
    items: [
      "Pemisahan data antar klinik dijaga di tempat data disimpan, bukan hanya di tampilan. Setiap halaman yang memuat data klinik diuji agar tidak bisa membaca data klinik lain.",
    ],
  },
  {
    title: "Perjanjian sebelum data asli",
    items: [
      "Data pasien asli baru bisa masuk setelah perjanjian pengolahan data yang ditandatangani disetujui; sistem menolak sebelum itu.",
    ],
  },
  {
    title: "Ekspor dan berhenti",
    items: [
      "Owner membuat ekspor data klinik sendiri: rekam medis dalam PDF dan FHIR (format standar data kesehatan), data keuangan dan CRM dalam berkas CSV yang bisa dibuka di spreadsheet. Daftar berkas disertakan untuk memeriksa keutuhannya.",
      "Ekspor meminta kode autentikator yang baru dimasukkan, dan tautan unduhannya berlaku 24 jam. Ekspor tetap bisa dibuat selama masa keluar dari layanan.",
    ],
  },
];

export default async function KlinikMuSecurity() {
  await connection();
  const identity = await siteIdentity();
  return (
    <SiteShell active="keamanan" identity={identity}>
      <h1 className={H1}>Keamanan data klinik Anda</h1>
      <p className="m-0 mt-4 max-w-[62ch] text-[1.125rem] leading-relaxed text-[var(--label-2)]">
        Daftar ini menjelaskan cara kerja KlinikMu hari ini. Setiap poin bisa Anda minta buktinya saat demo.
      </p>
      <div className={`${ROWS} mt-8`}>
        {GROUPS.map((g) => (
          <section key={g.title} aria-label={g.title} className={ROW}>
            <h2 className="m-0 text-[1.125rem] font-semibold leading-snug">{g.title}</h2>
            <ul className="m-0 grid min-w-0 list-disc grid-cols-1 gap-2 pl-5 leading-relaxed text-[var(--label-2)]">
              {g.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="mt-8">
        <a href={LINKS.demo} className={PRIMARY}>
          Ajukan Demo
        </a>
      </div>
    </SiteShell>
  );
}
