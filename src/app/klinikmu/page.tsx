// KlinikMu Beranda on SITE_HOST / (HYG-AUDIT-93, DEC-219). The clinic itself is the picture and the way in: six rooms, each leads to its area.
// Every claim matches shipped code: liabilities until performance (0121/0123 sub-ledgers), stock out once at consume or hand-over (0079),
// commission from paid amounts and finished treatments with a monthly batch (0102), Ringkasan Owner per branch and consolidated, support
// sessions (0092), tenant export (PR-52), imports with a dry run (0141, 0177), no double reservation (0061).
// Gated out (DEC-219): hosting location, Permenkes or PSE claims, WhatsApp, client counts, testimonials, a price.
import type { Metadata } from "next";
import { connection } from "next/server";
import { MANIFEST_ICONS } from "../../lib/icons";
import ringkasanHp from "./gambar/ringkasan-hp.webp";
import ringkasan from "./gambar/ringkasan.webp";
import { House } from "./_house";
import { Band, BODY, Closing, Exhibit, H2, H3, Ld, MoreLink, Pick, Shot } from "./_parts";
import { SiteShell, siteIdentity } from "./_shell";
import { LINKS, MEASURE, PRIMARY, SECONDARY, siteMeta, siteOrigin } from "./_site";

const DESCRIPTION = "Satu sistem untuk klinik kecantikan 1-5 cabang: reservasi, rekam medis elektronik, kasir, paket dan saldo, stok, komisi, serta laporan owner.";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta("/", "Sistem Klinik Kecantikan: RME, Kasir dan Reservasi - KlinikMu", DESCRIPTION);
}

const OWNER = [
  { title: "Uang paket tidak tercampur", text: "Pembayaran di muka dicatat sebagai titipan pasien. Uang itu menjadi pendapatan saat tindakannya dilakukan.", href: LINKS.kasir, link: "Kasir dan paket" },
  { title: "Komisi punya dasar hitung", text: "Dihitung dari pembayaran yang diterima dan tindakan yang selesai, lalu disetujui per bulan.", href: LINKS.komisi, link: "Komisi dan keuangan" },
  { title: "Stok berkurang satu kali", text: "Stok berkurang saat bahan dipakai atau produk diserahkan. Memilih layanan saja belum mengubah stok.", href: LINKS.stok, link: "Stok dan apotek" },
];

// One made-up visit. `fills` is the line its person adds to the sheet; everything above it was there before.
const VISIT = [
  { step: "Janji", who: "Resepsionis", title: "Janji dibuat satu kali", text: "Resepsionis memilih layanan, petugas, ruang, dan jam. Jam yang bentrok ditolak.", fills: "Laser dan facial, 10.00, dr. Maya" },
  { step: "Datang", who: "Resepsionis", title: "Kedatangan cukup ditandai", text: "Nama, layanan, dan petugasnya sudah ada dari janji. Resepsionis hanya menandai bahwa pasien datang.", fills: "Datang 09.52, antrean nomor 4" },
  { step: "Periksa", who: "Dokter", title: "Dokter mulai dari lembar yang sudah terisi", text: "Identitas, riwayat, dan peringatan alergi pasien sudah ada. Dokter menambahkan hasil pemeriksaan dan tanda tangannya.", fills: "Laser sesi ketiga, sudah diperiksa" },
  { step: "Bayar", who: "Kasir", title: "Kasir tidak mengetik ulang layanan", text: "Tagihan berisi layanan yang dipilih pasien. Sesi laser memakai paketnya, dan facial dibayar hari itu.", fills: "Facial lunas, laser dari paket" },
  { step: "Tindakan", who: "Perawat", title: "Perawat melihat siapa yang sudah siap", text: "Pemeriksaan, persetujuan, dan pembayaran terlihat di satu tempat. Perawat mencatat hasil serta bahan dan batch yang dipakai.", fills: "Selesai 11.10, satu ampul serum" },
  { step: "Laporan", who: "Owner", title: "Laporan ikut berubah hari itu juga", text: "Layanan selesai, sisa paket, komisi, dan stok sudah berubah karena kunjungan ini. Tidak ada rekap yang dikumpulkan malam hari.", fills: "Pendapatan, komisi, dan stok berubah" },
];

function VisitSheet({ at }: { at: number }) {
  return (
    <Exhibit name="Satu catatan kunjungan">
      <p className="m-0 text-[1.375rem] font-bold tracking-tight">Kunjungan Ibu Ratna</p>
      <ol className="m-0 mt-3 list-none p-0">
        {VISIT.map((v, i) => (
          <li key={v.step} className={`grid min-h-[3.75rem] grid-cols-1 content-center gap-x-4 border-t border-[var(--border)] px-1 py-2 text-[1.0625rem] @min-[18em]:px-3 leading-snug @min-[26em]:grid-cols-[7.5em_minmax(0,1fr)] @min-[26em]:items-center ${i === at ? "bg-[var(--tint-soft)] text-[var(--tint-ink)]" : ""}`}>
            <span className={i === at ? "font-semibold" : "text-[var(--label-2)]"}>{v.who}</span>
            {i <= at ? <span className="font-semibold">{v.fills}</span> : <span className="text-[var(--label-2)]">Belum diisi</span>}
          </li>
        ))}
      </ol>
    </Exhibit>
  );
}

const ASKED = [
  { q: "Berapa biayanya?", a: "Biayanya per bulan. Besarnya mengikuti jumlah cabang, data lama yang dipindahkan, pelatihan, dan permintaan khusus. Angkanya Anda terima dalam penawaran setelah demo.", href: LINKS.biaya, link: "Yang memengaruhi biaya" },
  { q: "Bagaimana dengan data lama kami?", a: "Data pasien, riwayat perawatan, sisa paket, saldo, dan janji mendatang bisa ikut pindah. Semuanya diuji coba dulu, dan Anda melihat hasilnya sebelum data benar-benar masuk.", href: LINKS.mulai, link: "Langkah pindah sistem" },
  { q: "Siapa yang bisa membuka data pasien?", a: "Setiap staf membuka data sesuai perannya. Untuk tim KlinikMu, rekam medis, foto, dan chat pasien tetap tertutup di aplikasi.", href: LINKS.keamanan, link: "Rincian keamanan" },
  { q: "Bagaimana kalau kami berhenti?", a: "Owner membuat ekspor data klinik sendiri, dalam format yang bisa dibuka tanpa KlinikMu.", href: LINKS.tanya, link: "Tanya jawab lengkap" },
];

export default async function KlinikMuHome() {
  await connection();
  const identity = await siteIdentity();
  const origin = siteOrigin();
  const org = {
    "@type": "Organization",
    ...(origin ? { "@id": `${origin}/#organization`, url: `${origin}/`, logo: `${origin}${MANIFEST_ICONS[1].src}` } : {}),
    name: "KlinikMu",
    ...(identity.legalName ? { legalName: identity.legalName } : {}),
    ...(identity.email || identity.phone
      ? {
          contactPoint: {
            "@type": "ContactPoint",
            contactType: "customer support",
            availableLanguage: "id",
            ...(identity.email ? { email: identity.email } : {}),
            ...(identity.phone ? { telephone: identity.phone } : {}),
          },
        }
      : {}),
  };
  const site = {
    "@type": "WebSite",
    ...(origin ? { "@id": `${origin}/#website`, url: `${origin}/`, publisher: { "@id": `${origin}/#organization` } } : {}),
    name: "KlinikMu",
    inLanguage: "id-ID",
  };
  // No price, rating or review: none is published.
  const app = {
    "@type": "SoftwareApplication",
    ...(origin ? { "@id": `${origin}/#app`, url: `${origin}/`, publisher: { "@id": `${origin}/#organization` } } : {}),
    name: "KlinikMu",
    description: DESCRIPTION,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    inLanguage: "id-ID",
  };

  return (
    <SiteShell active="/" identity={identity} wide>
      <Ld data={[org, site, app]} />

      <section aria-labelledby="h-hero" className="bg-[image:var(--glow)] pt-10 min-[700px]:pt-16">
        <div className={`${MEASURE} @container`}>
          <div className="grid grid-cols-1 gap-x-14 gap-y-5 @min-[56em]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] @min-[56em]:items-end">
            <h1 id="h-hero" className="m-0 text-[clamp(1.75rem,8.6vw,2.375rem)] font-bold leading-[1.08] tracking-tight text-balance min-[700px]:text-[3.375rem]">
              Satu sistem untuk setiap ruang di klinik kecantikan Anda
            </h1>
            <div className="min-w-0">
              <p className={`${BODY} text-[1.125rem]`}>
                Janji pasien, rekam medis, kasir, stok, komisi, dan laporan owner memakai catatan yang sama. Untuk klinik dengan 1 sampai 5 cabang.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <a href={LINKS.demo} className={PRIMARY}>Ajukan Demo</a>
                <a href={LINKS.fitur} className={SECONDARY}>Lihat semua fitur</a>
              </div>
            </div>
          </div>
          <div className="mt-10 min-[700px]:mt-14">
            <House />
          </div>
        </div>
      </section>

      <Band labelledBy="h-owner">
        <div className="grid grid-cols-1 gap-10 @min-[56em]:grid-cols-2 @min-[56em]:items-center @min-[56em]:gap-14">
          <div className="min-w-0">
            <h2 id="h-owner" className={H2}>Keadaan klinik terbaca tanpa menunggu rekap</h2>
            <p className={`${BODY} mt-4 max-w-[60ch]`}>Owner membuka satu halaman untuk melihat uang masuk, layanan selesai, piutang, dan hal yang perlu diputuskan. Pilih hari, minggu, atau bulan, untuk satu cabang atau gabungan.</p>
          </div>
          <Shot pic={ringkasan} phone={ringkasanHp} name="Ringkasan Owner untuk satu bulan" alt="Ringkasan Owner: uang masuk, layanan selesai, kunjungan pasien, rata-rata per tagihan, piutang, dan kewajiban prabayar" />
        </div>
        <dl className="m-0 mt-12 grid grid-cols-1 gap-x-10 gap-y-8 border-t border-[var(--border)] pt-10 @min-[50em]:grid-cols-3">
          {OWNER.map((o) => (
            <div key={o.title} className="min-w-0">
              <dt className={H3}>{o.title}</dt>
              <dd className={`${BODY} mt-2`}>{o.text}</dd>
              <dd className="m-0 mt-1"><MoreLink href={o.href}>{o.link}</MoreLink></dd>
            </div>
          ))}
        </dl>
      </Band>

      <Band ground="pale" labelledBy="h-kunjungan">
        <h2 id="h-kunjungan" className={`${H2} max-w-[22ch]`}>Satu kunjungan, tidak ada yang diketik dua kali</h2>
        <p className={`${BODY} mb-8 mt-4 max-w-[60ch]`}>Setiap orang mengisi satu bagian di lembar yang sama. Pilih langkahnya, dan lihat apa yang sudah ada saat orang itu mulai.</p>
        <Pick
          id="kunjungan"
          legend="Langkah kunjungan"
          start={5}
          options={VISIT.map((v, i) => ({
            label: `${i + 1}. ${v.step}`,
            view: (
              <div className="grid grid-cols-1 gap-8 @min-[56em]:grid-cols-2 @min-[56em]:gap-14">
                <div className="min-w-0 @min-[56em]:pt-8">
                  <h3 className="m-0 text-[1.625rem] font-bold leading-tight tracking-tight">{v.title}</h3>
                  <p className={`${BODY} mt-3 max-w-[58ch] text-[1.1875rem]`}>{v.text}</p>
                  <div className="mt-3"><MoreLink href={LINKS.fitur}>Lihat layar di setiap langkah</MoreLink></div>
                </div>
                <VisitSheet at={i} />
              </div>
            ),
          }))}
        />
      </Band>

      <Band labelledBy="h-tanya">
        <div className="grid grid-cols-1 gap-8 @min-[60em]:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] @min-[60em]:gap-16">
          <h2 id="h-tanya" className={H2}>Yang biasanya ditanyakan owner lebih dulu</h2>
          <div className="min-w-0 divide-y divide-[var(--border)]">
            {ASKED.map((a) => (
              <div key={a.q} className="py-6 first:pt-0 last:pb-0">
                <h3 className={H3}>{a.q}</h3>
                <p className={`${BODY} mt-2 max-w-[62ch]`}>{a.a}</p>
                <MoreLink href={a.href}>{a.link}</MoreLink>
              </div>
            ))}
          </div>
        </div>
      </Band>

      <Closing title="Lihat KlinikMu dengan alur klinik Anda" text="Ceritakan klinik Anda lewat formulir singkat. Tim kami menghubungi Anda untuk mengatur jadwal, dan demo memakai data contoh." />
    </SiteShell>
  );
}
