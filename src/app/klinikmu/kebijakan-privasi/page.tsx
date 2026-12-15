// KlinikMu /kebijakan-privasi on SITE_HOST (HYG-AUDIT-93, RES2-28, DEC-219): the application data only, stated as HYG-AUDIT-94
// stores it (its fields, the consent time and SITE_PRIVACY_VERSION, a keyed IP hash for the quota, Pemilik Platform and
// Onboarding as the only readers through the application). Facts, no legal characterisation: counsel reviews the text before production (DEC-219),
// and the retention period is an open owner decision, so the page says it is not set rather than inventing one.
import type { Metadata } from "next";
import { connection } from "next/server";
import { SiteShell, siteIdentity } from "../_shell";
import { SITE_PRIVACY_VERSION, siteMeta } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/kebijakan-privasi",
    "Kebijakan Privasi Data Pengajuan Demo Klinik Kecantikan - KlinikMu",
    "Data apa yang KlinikMu kumpulkan saat klinik Anda mengajukan demo, untuk apa data itu dipakai, siapa yang dapat melihatnya, dan cara menghubungi kami.",
  );
}

const H2 = "m-0 mt-10 text-[1.25rem] font-semibold leading-snug";
const P = "m-0 mt-3 max-w-[68ch] leading-relaxed text-[var(--label-2)]";
const UL = "m-0 mt-3 grid max-w-[68ch] list-disc grid-cols-1 gap-2 pl-5 leading-relaxed text-[var(--label-2)]";

export default async function KlinikMuPrivacy() {
  await connection();
  const identity = await siteIdentity();
  const turnstile = Boolean(process.env.TURNSTILE_SITE_KEY?.trim());
  return (
    <SiteShell active="kebijakan-privasi" identity={identity}>
      <h1 className="m-0 text-[2rem] font-bold leading-tight tracking-tight min-[700px]:text-[2.5rem]">Kebijakan Privasi Pengajuan Demo</h1>
      <p className={P}>
        Versi {SITE_PRIVACY_VERSION}. Kebijakan ini berlaku untuk data yang Anda kirim lewat formulir Ajukan Demo di situs KlinikMu
        {identity.legalName ? `, yang dikelola oleh ${identity.legalName}` : ""}.
      </p>

      <h2 className={H2}>Data yang kami kumpulkan</h2>
      <ul className={UL}>
        <li>Nama Anda dan peran Anda di klinik (Owner, manajer, dokter atau lainnya).</li>
        <li>Nama klinik, kota dan jumlah cabang.</li>
        <li>Nomor WhatsApp, dan email bila Anda mengisinya.</li>
        <li>Sistem yang dipakai klinik sekarang dan catatan Anda, bila Anda mengisinya.</li>
        <li>Waktu Anda menyetujui untuk dihubungi, dan versi kebijakan ini.</li>
        <li>Kode satu arah dari alamat IP Anda, untuk membatasi pengajuan berulang. Alamat IP itu sendiri tidak disimpan bersama pengajuan Anda.</li>
      </ul>
      <p className={P}>Formulir tidak menerima unggahan berkas.</p>
      {turnstile && (
        <p className={P}>
          Formulir memakai Cloudflare Turnstile untuk memastikan pengirimnya manusia. Untuk pemeriksaan itu Cloudflare memproses data
          perangkat dan jaringan Anda.
        </p>
      )}

      <h2 className={H2}>Jangan kirim data pasien</h2>
      <p className={P}>
        Formulir ini bukan tempat untuk data pasien. Jangan menulis nama, nomor telepon atau kondisi pasien di kolom mana pun.
      </p>

      <h2 className={H2}>Untuk apa data dipakai</h2>
      <p className={P}>
        Hanya untuk menghubungi Anda tentang demo KlinikMu dan penawaran untuk klinik Anda, lewat nomor WhatsApp atau email yang
        Anda berikan.
      </p>

      <h2 className={H2}>Siapa yang dapat melihatnya</h2>
      <p className={P}>
        Lewat aplikasi, hanya tim KlinikMu yang menangani pengajuan di konsol vendor (peran Pemilik Platform dan Onboarding) yang dapat
        melihatnya, dan setiap perubahan status pengajuan tercatat. Klinik lain dan pengguna aplikasi klinik tidak dapat melihatnya.
      </p>

      <h2 className={H2}>Berapa lama data disimpan</h2>
      <p className={P}>Masa simpan data pengajuan belum ditetapkan. Sampai ditetapkan, data tidak dihapus otomatis.</p>

      <h2 className={H2}>Analitik dan cookie</h2>
      <p className={P}>Situs ini tidak memasang analitik, piksel iklan atau cookie pelacak.</p>

      <h2 className={H2}>Kontak</h2>
      {identity.email || identity.phone ? (
        <p className={P}>
          Untuk pertanyaan atau permintaan tentang data pengajuan Anda, hubungi kami di{" "}
          {identity.email && (
            <a href={`mailto:${identity.email}`} className="text-[var(--tint)] underline underline-offset-4 [overflow-wrap:anywhere]">
              {identity.email}
            </a>
          )}
          {identity.email && identity.phone ? " atau " : ""}
          {identity.phone && (
            <a href={`tel:${identity.phone.replace(/[^+\d]/g, "")}`} className="text-[var(--tint)] underline underline-offset-4">
              {identity.phone}
            </a>
          )}
          .
        </p>
      ) : (
        <p className={P}>
          Untuk pertanyaan atau permintaan tentang data pengajuan Anda, hubungi tim KlinikMu yang menghubungi Anda tentang pengajuan
          ini.
        </p>
      )}

      <h2 className={H2}>Perubahan kebijakan</h2>
      <p className={P}>
        Kami menyimpan versi kebijakan yang Anda setujui bersama pengajuan Anda. Bila kebijakan berubah, versi barunya tampil di
        halaman ini dengan nomor versi yang baru.
      </p>
    </SiteShell>
  );
}
