// KlinikMu /kebijakan-privasi on SITE_HOST (HYG-AUDIT-93, RES2-28, DEC-219): the application data only, stated as HYG-AUDIT-94
// stores it (its fields, the consent time and SITE_PRIVACY_VERSION, a keyed IP hash for the quota, Pemilik Platform and
// Onboarding as the only readers through the application). Facts, no legal characterisation (DEC-219).
// The period is data_clearing_rules 'demo_application' (0334, q-privacy-8): change both together and raise SITE_PRIVACY_VERSION.
import type { Metadata } from "next";
import { connection } from "next/server";
import { formatPhone } from "../../../lib/phone";
import { MoreLink } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { H1, LINKS, MAKER, SITE_PRIVACY_VERSION, siteMeta } from "../_site";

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

const SECTIONS = [
  ["data", "Data yang kami kumpulkan"],
  ["pasien", "Jangan kirim data pasien"],
  ["tujuan", "Untuk apa data dipakai"],
  ["akses", "Siapa yang dapat melihatnya"],
  ["simpan", "Berapa lama data disimpan"],
  ["cookie", "Analitik dan cookie"],
  ["kontak", "Kontak"],
  ["perubahan", "Perubahan kebijakan"],
] as const;
const Head = ({ id }: { id: (typeof SECTIONS)[number][0] }) => (
  <h2 id={id} className="m-0 mt-11 scroll-mt-24 text-[1.5rem] font-bold leading-tight tracking-tight">{SECTIONS.find(([k]) => k === id)![1]}</h2>
);
const P = "m-0 mt-3 leading-relaxed text-[var(--label-2)]";
const UL = "m-0 mt-3 grid list-disc grid-cols-1 gap-2 pl-5 leading-relaxed text-[var(--label-2)]";
const INLINE = "text-[var(--tint)] underline underline-offset-4 [overflow-wrap:anywhere]";

export default async function KlinikMuPrivacy() {
  await connection();
  const identity = await siteIdentity();
  const turnstile = Boolean(process.env.TURNSTILE_SITE_KEY?.trim());
  return (
    <SiteShell active="/kebijakan-privasi" identity={identity}>
      <h1 className={H1}>Kebijakan Privasi Pengajuan Demo</h1>
      <div className="mt-6 grid grid-cols-1 gap-x-16 min-[1000px]:grid-cols-[minmax(0,1fr)_17rem]">
        <nav aria-label="Isi kebijakan" className="hidden min-[1000px]:order-2 min-[1000px]:block">
          <div className="sticky top-24">
            <p className="m-0 font-semibold">Isi kebijakan</p>
            <ul className="m-0 mt-2 list-none p-0">
              {SECTIONS.map(([id, title]) => <li key={id}><a href={`#${id}`} className="flex min-h-10 items-center leading-snug text-[var(--label-2)] no-underline underline-offset-4 hover:text-[var(--label)] hover:underline">{title}</a></li>)}
            </ul>
          </div>
        </nav>
        <div className="max-w-[68ch] min-w-0 text-[1.0625rem]">
        <p className="m-0 leading-relaxed text-[var(--label-2)]">
          Versi {VERSION_DATE}. Kebijakan ini berlaku untuk data yang Anda kirim lewat formulir Ajukan Demo di situs KlinikMu
          {identity.legalName ? `, yang dikelola oleh ${identity.legalName}` : ""}.
        </p>

        <Head id="data" />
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

        <Head id="pasien" />
        <p className={P}>
          Formulir ini bukan tempat untuk data pasien. Jangan menulis nama, nomor telepon atau kondisi pasien di kolom mana pun.
        </p>

        <Head id="tujuan" />
        <p className={P}>
          Hanya untuk menghubungi Anda tentang demo KlinikMu dan penawaran untuk klinik Anda, lewat nomor WhatsApp atau email yang
          Anda berikan.
        </p>

        <Head id="akses" />
        <p className={P}>
          Lewat aplikasi, hanya anggota tim KlinikMu yang menangani pengajuan demo yang dapat melihatnya, dan setiap perubahan status
          pengajuan tercatat. Klinik lain dan pengguna aplikasi klinik tidak dapat melihatnya.
        </p>

        <Head id="simpan" />
        <p className={P}>
          Data pengajuan disimpan 12 bulan sejak status terakhirnya. Setelah itu nama, kontak, nama klinik, kota, dan catatan Anda dihapus. Kami memberi tahu Anda sebelum dan sesudah penghapusan. Bila
          klinik Anda menjadi pelanggan, data itu mengikuti masa simpan kontrak. Anda dapat meminta data dilihat, diperbaiki, atau dihapus lebih
          awal; kami menjawab paling lambat 3 x 24 jam. Data dapat disimpan lebih lama bila masih ada sengketa yang belum selesai.
        </p>

        <Head id="cookie" />
        <p className={P}>Situs ini tidak memasang analitik, piksel iklan atau cookie pelacak.</p>

        <Head id="kontak" />
        {identity.email || identity.phone ? (
          <p className={P}>
            Untuk pertanyaan atau permintaan tentang data pengajuan Anda, hubungi kami di{" "}
            {identity.email && (
              <a href={`mailto:${identity.email}`} className={INLINE}>
                {identity.email}
              </a>
            )}
            {identity.email && identity.phone ? " atau " : ""}
            {identity.phone && (
              <a href={`tel:${identity.phone.replace(/[^+\d]/g, "")}`} className={INLINE}>
                {formatPhone(identity.phone)}
              </a>
            )}
            .
          </p>
        ) : (
          <p className={P}>
            Untuk pertanyaan atau permintaan tentang data pengajuan Anda, hubungi {MAKER.name}, pengembang KlinikMu, lewat{" "}
            <a href={`${MAKER.url}/contact/`} className={INLINE}>halaman kontak di teman.asia</a>. Sebutkan nama klinik dan nomor yang Anda
            tulis di formulir, supaya kami menemukan pengajuan Anda.
          </p>
        )}

        <Head id="perubahan" />
        <p className={P}>
          Kami menyimpan versi kebijakan yang Anda setujui bersama pengajuan Anda. Bila kebijakan berubah, versi barunya tampil di
          halaman ini dengan nomor versi yang baru.
        </p>
        <div className="mt-8"><MoreLink href={LINKS.demo}>Kembali ke formulir Ajukan Demo</MoreLink></div>
        </div>
      </div>
    </SiteShell>
  );
}
