// The picture a shared link of each KlinikMu page shows: its title beside our own drawing of the clinic, 1200 x 630. Static files, so they are served under
// /_next/static, which SITE_HOST already allows. tests/public/site-share.test.ts draws them (SITE_SHARE_WRITE=1) and fails when a title, a room or a
// colour has changed since.
import type { StaticImageData } from "next/image";
import type { SITE_PAGES } from "../../lib/hosts";
import beranda from "./bagikan/beranda.png";
import fitur from "./bagikan/fitur.png";
import jadwal from "./bagikan/jadwal.png";
import rekam from "./bagikan/rekam.png";
import kasir from "./bagikan/kasir.png";
import stok from "./bagikan/stok.png";
import komisi from "./bagikan/komisi.png";
import pesan from "./bagikan/pesan.png";
import siapa from "./bagikan/siapa.png";
import situs from "./bagikan/situs.png";
import keamanan from "./bagikan/keamanan.png";
import biaya from "./bagikan/biaya.png";
import mulai from "./bagikan/mulai.png";
import tentang from "./bagikan/tentang.png";
import tanya from "./bagikan/tanya.png";
import kontak from "./bagikan/kontak.png";
import privasi from "./bagikan/privasi.png";
import ajukan from "./bagikan/ajukan.png";

export const SHARE_SIZE = { width: 1200, height: 630 } as const;

/** `title` is the page's own h1. */
export const SHARE: Record<(typeof SITE_PAGES)[number], { pic: StaticImageData; title: string }> = {
  "/": { pic: beranda, title: "Satu sistem untuk setiap ruang di klinik kecantikan Anda" },
  "/fitur": { pic: fitur, title: "Mulai dari bagian yang paling merepotkan" },
  "/fitur/jadwal-booking": { pic: jadwal, title: "Jadwal terisi, tanpa janji yang bertabrakan" },
  "/fitur/rekam-medis": { pic: rekam, title: "Dokter tahu riwayat pasien sebelum mulai bertanya" },
  "/fitur/kasir-paket": { pic: kasir, title: "Sisa sesi jelas, uang paket tidak tercampur" },
  "/fitur/stok-apotek": { pic: stok, title: "Tahu bahan mana yang habis, dan siapa yang memakainya" },
  "/fitur/komisi-keuangan": { pic: komisi, title: "Setiap angka komisi bisa ditelusuri" },
  "/fitur/pesan-pasien": { pic: pesan, title: "Tim tahu siapa yang perlu dihubungi hari ini" },
  "/untuk-siapa": { pic: siapa, title: "Setiap peran punya halaman awalnya sendiri" },
  "/situs-klinik": { pic: situs, title: "Situs klinik dari data yang sudah Anda isi" },
  "/keamanan": { pic: keamanan, title: "Anda tahu siapa yang membuka data pasien" },
  "/biaya": { pic: biaya, title: "Biaya tertulis lengkap sebelum Anda setuju" },
  "/cara-mulai": { pic: mulai, title: "Data lama diuji dulu, baru dipindahkan" },
  "/tentang": { pic: tentang, title: "Dibuat khusus untuk klinik kecantikan" },
  "/tanya-jawab": { pic: tanya, title: "Pertanyaan sebelum memilih sistem klinik" },
  "/kontak": { pic: kontak, title: "Hubungi KlinikMu" },
  "/kebijakan-privasi": { pic: privasi, title: "Kebijakan Privasi Pengajuan Demo" },
  "/ajukan-demo": { pic: ajukan, title: "Ajukan demo KlinikMu" },
};
