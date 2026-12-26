// The six areas of the product: one room of the clinic drawing (_rooms.tsx) and one page each (/fitur/[area], written in fitur/_*.tsx). A room means
// the same area wherever it stands. Every sentence is what the code does today (REPORT.md of this work names the sources).
import type { ComponentType } from "react";
import { KantorOwner, MejaDepan, MejaKasir, RakApotek, RuangPeriksa, RuangTunggu } from "./_rooms";
import type { SitePath } from "./_site";

export type Area = {
  slug: string;
  href: SitePath;
  name: string;
  tone: "f1" | "f2" | "f3" | "f4";
  Art: ComponentType;
  gain: string; // one line under the room
  meta: { title: string; description: string };
  holds: string; // what is inside, on /fitur
};

export const AREAS: readonly Area[] = [
  {
    slug: "jadwal-booking",
    href: "/fitur/jadwal-booking",
    name: "Jadwal dan booking",
    tone: "f1",
    Art: MejaDepan,
    gain: "Janji, kedatangan, dan antrean tanpa jam yang bentrok.",
    meta: {
      title: "Jadwal dan Booking Klinik Kecantikan Tanpa Bentrok - KlinikMu",
      description: "Atur janji pasien, jadwal dokter, ruang, dan antrean klinik kecantikan di satu kalender. Janji yang bentrok ditolak sebelum tersimpan.",
    },
    holds: "Kalender per hari dan minggu, daftar tunggu, janji yang terdampak cuti, kedatangan, nomor antrean, dan jadwal kerja staf.",
  },
  {
    slug: "rekam-medis",
    href: "/fitur/rekam-medis",
    name: "Rekam medis",
    tone: "f3",
    Art: RuangPeriksa,
    gain: "Alergi, foto, rencana, dan persetujuan di satu lembar.",
    meta: {
      title: "Rekam Medis Elektronik untuk Klinik Kecantikan - KlinikMu",
      description: "Pemeriksaan, alergi, foto klinis, rencana perawatan, dan persetujuan tindakan dalam satu lembar rekam medis elektronik klinik kecantikan.",
    },
    holds: "Lembar pemeriksaan, alergi, peta wajah, foto klinis, resep, persetujuan tindakan, dan catatan di ruang tindakan.",
  },
  {
    slug: "kasir-paket",
    href: "/fitur/kasir-paket",
    name: "Kasir dan paket",
    tone: "f2",
    Art: MejaKasir,
    gain: "Tagihan, sisa sesi, saldo, dan DP atas nama pasien.",
    meta: {
      title: "Aplikasi Kasir dan Paket untuk Klinik Kecantikan - KlinikMu",
      description: "Kasir klinik kecantikan dengan paket perawatan, sisa sesi, saldo pasien, DP, dan pembayaran campuran. Setiap shift ditutup dengan hitungan kas.",
    },
    holds: "Tagihan kunjungan, paket dan sisa sesi, saldo, DP, diskon dengan batas, piutang, refund, dan tutup shift.",
  },
  {
    slug: "stok-apotek",
    href: "/fitur/stok-apotek",
    name: "Stok dan apotek",
    tone: "f4",
    Art: RakApotek,
    gain: "Bahan, obat, batch, dan kedaluwarsa per cabang.",
    meta: {
      title: "Stok Bahan dan Apotek untuk Klinik Kecantikan - KlinikMu",
      description: "Pantau stok bahan tindakan, obat, dan produk klinik kecantikan per cabang, batch, dan tanggal kedaluwarsa. Stok berkurang sekali saat dipakai.",
    },
    holds: "Penerimaan, batch dan kedaluwarsa, kartu stok, kiriman antar cabang, hitung stok, serta penyiapan dan penyerahan obat.",
  },
  {
    slug: "komisi-keuangan",
    href: "/fitur/komisi-keuangan",
    name: "Komisi dan keuangan",
    tone: "f1",
    Art: KantorOwner,
    gain: "Komisi, biaya, dan laporan dari transaksi yang sama.",
    meta: {
      title: "Komisi dan Laporan Keuangan Klinik Kecantikan - KlinikMu",
      description: "Hitung komisi dokter dan terapis dari pembayaran yang diterima, lalu lihat uang masuk, piutang, biaya, dan laporan setiap cabang klinik.",
    },
    holds: "Aturan dan rekap komisi, biaya, kas kecil, utang pemasok, laporan cabang, dan penutupan bulan.",
  },
  {
    slug: "pesan-pasien",
    href: "/fitur/pesan-pasien",
    name: "Pasien kembali",
    tone: "f3",
    Art: RuangTunggu,
    gain: "Calon pasien, tindak lanjut, dan sumber kunjungan.",
    meta: {
      title: "Tindak Lanjut Pasien dan Lead Klinik Kecantikan - KlinikMu",
      description: "Catat calon pasien, lihat paket yang belum dijadwalkan, dan tahu siapa yang perlu dihubungi hari ini di klinik kecantikan Anda.",
    },
    holds: "Lead dan tahapnya, tindak lanjut, paket yang belum dijadwalkan, survei, keluhan, kampanye, dan kode promo.",
  },
];
