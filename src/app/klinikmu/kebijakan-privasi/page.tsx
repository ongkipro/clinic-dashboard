// KlinikMu /kebijakan-privasi on SITE_HOST (HYG-AUDIT-93, RES2-28, DEC-219): the application data only, stated as HYG-AUDIT-94
// stores it (its fields, the consent time and SITE_PRIVACY_VERSION, a keyed IP hash for the quota, Pemilik Platform and
// Onboarding as the only readers through the application). Facts, no legal characterisation (DEC-219).
// The period is data_clearing_rules 'demo_application' (0334, q-privacy-8): change both together and raise SITE_PRIVACY_VERSION.
import type { Metadata } from "next";
import { connection } from "next/server";
import { formatPhone } from "../../../lib/phone";
import { SiteShell, siteIdentity } from "../_shell";
import { CARD, H1, SITE_PRIVACY_VERSION, siteMeta } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/kebijakan-privasi",
    "Kebijakan Privasi Data Pengajuan Demo Klinik Kecantikan - KlinikMu",
    "Data apa yang KlinikMu kumpulkan saat klinik Anda mengajukan demo, untuk apa data itu dipakai, siapa yang dapat melihatnya, dan cara menghubungi kami.",
  );
}

// The same version in words; the stored value stays SITE_PRIVACY_VERSION.
const VERSION_DATE = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" }).format(new Date(SITE_PRIVACY_VERSION));

const H2 = "m-0 mt-8 text-[1.25rem] font-semibold leading-snug";
const P = "m-0 mt-3 max-w-[68ch] leading-relaxed text-[var(--label-2)]";
const UL = "m-0 mt-3 grid max-w-[68ch] list-disc grid-cols-1 gap-2 pl-5 leading-relaxed text-[var(--label-2)]";

export default async function KlinikMuPrivacy() {
  await connection();
  const identity = await siteIdentity();
  const turnstile = Boolean(process.env.TURNSTILE_SITE_KEY?.trim());
  return (
    <SiteShell active="kebijakan-privasi" identity={identity}>
      <h1 className={H1}>Kebijakan Privasi Pengajuan Demo</h1>
      <div className={`${CARD} mt-6 max-w-[720px] min-[700px]:px-8 min-[700px]:py-7`}>
        <p className="m-0 max-w-[68ch] leading-relaxed text-[var(--label-2)]">
          Versi {VERSION_DATE}. Kebijakan ini berlaku untuk data yang Anda kirim lewat formulir Ajukan Demo di situs KlinikMu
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
          Lewat aplikasi, hanya tim KlinikMu yang menangani pengajuan di konsol KlinikMu (peran Pemilik Platform dan Onboarding) yang dapat
          melihatnya, dan setiap perubahan status pengajuan tercatat. Klinik lain dan pengguna aplikasi klinik tidak dapat melihatnya.
        </p>

        <h2 className={H2}>Berapa lama data disimpan</h2>
        <p className={P}>
          Data pengajuan disimpan 12 bulan sejak status terakhirnya, lalu dihapus. Kami memberi tahu Anda sebelum dan sesudah penghapusan. Bila
          klinik Anda menjadi pelanggan, data itu mengikuti masa simpan kontrak. Anda dapat meminta data dilihat, diperbaiki, atau dihapus lebih
          awal; kami menjawab paling lambat 3 x 24 jam. Data dapat disimpan lebih lama bila masih ada sengketa yang belum selesai.
        </p>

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
                {formatPhone(identity.phone)}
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
      </div>
    </SiteShell>
  );
}
