// KlinikMu Beranda on SITE_HOST / (HYG-AUDIT-93, RES2 §3.3.3 sections 1–9, DEC-219). Every claim matches shipped code:
// liabilities until performance (0121/0123 sub-ledgers), stock out once at consume or hand-over (0079), commission from paid
// amounts and counted treatments with a monthly batch (0102), Ringkasan Owner per branch and consolidated, TOTP roles
// (src/auth/policy.ts), append-only chained audit, support sessions (0092), tenant export (PR-52), imports (0141, 0177).
// Written for clinic staff: the plain words say no more than the technical ones they replace (RLS, chained log, manifest checksums).
// Gated out (DEC-219): Indonesian hosting, Permenkes or PSE claims, WhatsApp integration, client counts, testimonials, a price.
import type { Metadata } from "next";
import { connection } from "next/server";
import { safeJsonLd } from "../(public)/[slug]/_shared";
import { Check } from "lucide-react";
import { Disclosure } from "../../components/ui/disclosure";
import kasir from "./contoh-kasir.webp";
import ringkasan from "./contoh-ringkasan.webp";
import { SiteShell, siteIdentity } from "./_shell";
import { CARD, LINKS, PAPER, PRIMARY, ROW, ROWS, SECONDARY, siteMeta, siteOrigin } from "./_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/",
    "Sistem Klinik Kecantikan: RME, Kasir dan Reservasi - KlinikMu",
    "Satu sistem untuk klinik kecantikan 1-5 cabang: reservasi, rekam medis elektronik, kasir, paket dan saldo, stok, komisi, serta laporan owner.",
  );
}

// One visit through the system, in the words of PAIRS and ROLES below: no fact that is not there too.
const VISIT = [
  { step: "Reservasi", text: "Janji tercatat di jadwal cabang." },
  { step: "Check-in", text: "Pasien datang dan masuk antrean." },
  { step: "Tindakan", text: "Rekam medis diisi. Stok berkurang saat bahan dipakai." },
  { step: "Pembayaran", text: "Tunai, EDC, transfer, QRIS atau saldo pasien." },
  { step: "Laporan", text: "Angkanya tampil di Ringkasan Owner." },
];

const PAIRS = [
  {
    problem: "Uang paket dan saldo tercampur dengan pendapatan",
    answer:
      "Pembayaran paket, saldo dan DP dicatat sebagai titipan pasien, dan baru menjadi pendapatan saat tindakan dilakukan atau produk diserahkan.",
  },
  {
    problem: "Stok terpotong dua kali, atau sebelum bahan dipakai",
    answer:
      "Stok berkurang sekali, saat bahan dipakai untuk tindakan atau produk diserahkan ke pasien. Rekomendasi dan pilihan perawatan tidak mengubah stok.",
  },
  {
    problem: "Komisi dihitung manual dari rekap yang berbeda-beda",
    answer:
      "Komisi dihitung dari pembayaran yang benar-benar masuk dan tindakan yang benar-benar dikerjakan, lalu disetujui per bulan.",
  },
  {
    problem: "Owner menunggu rekap dari tiap cabang",
    answer: "Ringkasan Owner menampilkan angka tiap cabang dan gabungannya langsung dari transaksi, tanpa rekap manual.",
  },
];

const ROLES = [
  { role: "Resepsionis", line: "Jadwal, reservasi, antrean, check-in dan check-out pasien; layar terkunci sendiri setelah 2 menit tidak dipakai." },
  {
    role: "Dokter & Perawat",
    line: "Rekam medis elektronik dengan riwayat kunjungan, foto klinis dan rencana perawatan. Catatan yang sudah ditandatangani tidak bisa diubah; koreksi dicatat tanpa menghapus aslinya.",
  },
  { role: "Kasir", line: "Tagihan memakai harga yang berlaku di cabang; tunai, EDC, transfer, QRIS dan saldo pasien bisa digabung dalam satu pembayaran." },
  { role: "Owner & Keuangan", line: "Ringkasan per cabang, piutang dan kewajiban layanan, rekonsiliasi, serta pratinjau jurnal dan buku besar." },
  { role: "Marketing", line: "Calon pasien (lead) dan tahapannya, tugas tindak lanjut, survei kepuasan, sumber pasien dan kode promo." },
];

const SECURITY = [
  "Verifikasi dua langkah wajib untuk Owner, dokter, keuangan dan peran penting lainnya.",
  "Catatan siapa melakukan apa (log audit) tidak bisa diubah atau dihapus lewat aplikasi.",
  "Lewat aplikasi, tim KlinikMu hanya bisa membuka data pribadi dalam sesi dukungan yang disetujui Owner, dan setiap catatan yang dibaca tercatat. Rekam medis, foto, dan chat pasien tidak dapat dibuka.",
  "Owner membuat ekspor data klinik sendiri, tanpa menunggu tim kami.",
];

const STEPS = [
  { title: "Ajukan demo", text: "Isi formulir singkat tentang klinik Anda. Tim kami menghubungi Anda untuk menjadwalkan demo." },
  { title: "Demo dengan data contoh", text: "Kami tunjukkan alur klinik Anda di klinik contoh, tanpa data pasien asli." },
  { title: "Penawaran dan kontrak", text: "Termasuk perjanjian pengolahan data dan perjanjian kerahasiaan (NDA), ditandatangani sebelum data pasien asli masuk." },
  { title: "Persiapan", text: "Data cabang, katalog layanan, staf dan pengaturan kasir, lalu impor pasien, paket, saldo dan stok awal." },
  { title: "Mulai dipakai", text: "Setelah persiapan tiap cabang selesai dan klinik menyetujui SOP serta penunjukan penanggung jawabnya." },
];

const FAQ = [
  {
    q: "Apakah tim KlinikMu bisa melihat data pasien?",
    a: "Tidak secara bebas. Lewat aplikasi, data pribadi dan data klinis hanya bisa dibuka dalam sesi dukungan yang disetujui Owner. Sesi berlaku paling lama 2 jam dan bisa diperpanjang sekali dengan alasan. Setiap catatan yang dibaca tercatat dan bisa dilihat Owner.",
  },
  {
    q: "Apakah data klinik kami terpisah dari klinik lain?",
    a: "Ya. Pemisahannya dijaga di tempat data disimpan, bukan hanya di tampilan. Setiap halaman yang memuat data klinik diuji agar tidak bisa membaca data klinik lain.",
  },
  {
    q: "Bisakah pindah dari sistem lama?",
    a: "Bisa. Katalog dengan harga dan stok awal diisi di lembar kerja lalu diimpor sebagai berkas CSV. Data pasien, paket, saldo, piutang dan DP diimpor dari data yang disiapkan tim KlinikMu. Setiap impor menampilkan hasil uji coba dulu, sebelum data benar-benar masuk.",
  },
  {
    q: "Bagaimana jika kami berhenti?",
    a: "Owner membuat ekspor data klinik sendiri: rekam medis dalam PDF dan FHIR (format standar data kesehatan), data keuangan dan CRM dalam berkas CSV yang bisa dibuka di lembar kerja. Daftar berkas disertakan untuk memeriksa keutuhannya. Ekspor tetap bisa dibuat selama masa keluar dari layanan.",
  },
  {
    q: "Apakah bisa untuk beberapa cabang?",
    a: "Bisa. KlinikMu dirancang untuk 1–5 cabang dalam satu badan usaha: stok, jadwal dan harga per cabang, dengan ringkasan per cabang dan gabungan.",
  },
];

// Real screens of the demo clinic (made-up people and amounts), taken again when a screen changes much.
const SCREENS = [
  { pic: ringkasan, name: "Ringkasan Owner", alt: "Halaman Ringkasan Owner dengan uang masuk, layanan selesai, piutang dan komisi hari ini" },
  { pic: kasir, name: "Kasir", alt: "Halaman Kasir dengan kunjungan yang siap ditagih dan daftar tagihan lunas" },
];

// What the offer depends on, never an amount (DEC-219 (4)): the factors must match how the offer is really made.
const FEE_FACTORS = [
  "jumlah cabang",
  "banyaknya data lama yang perlu dipindahkan",
  "kebutuhan pelatihan dan persiapan",
  "permintaan khusus di luar fitur yang ada",
];

const H2 = "m-0 text-[1.5rem] font-bold leading-tight tracking-tight min-[700px]:text-[1.75rem]";
const H3 = "m-0 text-[1.0625rem] font-semibold leading-snug";
const BODY = "m-0 leading-relaxed text-[var(--label-2)]";
const SECTION = "mt-14 scroll-mt-4";

export default async function KlinikMuHome() {
  await connection();
  const identity = await siteIdentity();
  const origin = siteOrigin();
  const org = {
    "@type": "Organization",
    ...(origin ? { "@id": `${origin}/#organization`, url: `${origin}/` } : {}),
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
  const ld = safeJsonLd({ "@context": "https://schema.org", "@graph": [org, site] });

  return (
    <SiteShell active="home" identity={identity}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld }} />

      <section
        aria-labelledby="h-hero"
        className="@container rounded-[var(--radius-sheet)] bg-[var(--support-soft)] px-[16px] py-8 min-[700px]:px-10 min-[700px]:py-12"
      >
        {/* Side by side by the panel's own width in em: at 200 % text the headline keeps the whole row. */}
        <div className="grid grid-cols-1 items-center gap-8 @min-[54em]:grid-cols-[minmax(0,1fr)_22.5em] @min-[54em]:gap-12">
          <div className="min-w-0">
            <h1 id="h-hero" className="m-0 text-[clamp(1.5rem,8.2vw,2rem)] font-bold leading-[1.15] tracking-tight min-[700px]:text-[2.75rem]">
              Sistem klinik kecantikan untuk <span className="whitespace-nowrap">1–5 cabang</span>
            </h1>
            <p className={`${BODY} mt-4 max-w-[48ch] text-[1.125rem]`}>
              Reservasi, rekam medis elektronik, kasir, paket dan saldo, stok, komisi, serta laporan owner dalam satu sistem berbahasa
              Indonesia.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a href={LINKS.demo} className={PRIMARY}>
                Ajukan Demo
              </a>
              <a href="#fitur" className={SECONDARY}>
                Lihat cara kerjanya
              </a>
            </div>
          </div>
          <div className={`${CARD} min-w-0`}>
            <h2 className={H3}>Perjalanan satu kunjungan</h2>
            <ol className="m-0 mt-4 list-none p-0">
              {VISIT.map((v) => (
                <li
                  key={v.step}
                  className="relative pb-4 pl-[28px] before:absolute before:top-1.5 before:left-0 before:size-[12px] before:rounded-full before:bg-[var(--support-mark)] after:absolute after:top-5 after:-bottom-1 after:left-[5px] after:w-0.5 after:bg-[var(--support-border)] last:pb-0 last:after:hidden"
                >
                  <p className="m-0 font-semibold leading-snug">{v.step}</p>
                  <p className={`${BODY} text-[0.9375rem]`}>{v.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section id="fitur" aria-labelledby="h-fitur" className={SECTION}>
        <h2 id="h-fitur" className={H2}>
          Dari masalah harian ke cara kerja KlinikMu
        </h2>
        <ul className="m-0 mt-5 grid list-none grid-cols-1 gap-3 p-0 min-[700px]:grid-cols-2">
          {PAIRS.map((p) => (
            <li key={p.problem} className={CARD}>
              <h3 className={H3}>{p.problem}</h3>
              <p className={`${BODY} mt-2`}>{p.answer}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="h-tampilan" className={SECTION}>
        <h2 id="h-tampilan" className={H2}>
          Seperti apa tampilannya
        </h2>
        <div className="mt-5 grid grid-cols-1 gap-5 min-[1000px]:grid-cols-2">
          {SCREENS.map((s) => (
            <figure key={s.name} className="m-0 min-w-0">
              {/* eslint-disable-next-line @next/next/no-img-element -- a first-party static file; the site host serves no /_next/image */}
              <img src={s.pic.src} width={s.pic.width} height={s.pic.height} alt={s.alt} loading="lazy" className="block h-auto w-full rounded-[var(--radius-group)] border border-[var(--border)]" />
              <figcaption className={`${BODY} mt-2 text-[0.9375rem]`}>{s.name}. Contoh tampilan dengan data contoh.</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section aria-labelledby="h-peran" className={SECTION}>
        <h2 id="h-peran" className={H2}>
          Untuk setiap peran di klinik
        </h2>
        <ul className={`${ROWS} mt-5`}>
          {ROLES.map((r) => (
            <li key={r.role} className={ROW}>
              <h3 className={H3}>{r.role}</h3>
              <p className={BODY}>{r.line}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="h-keamanan" className={`${SECTION} grid grid-cols-1 gap-5 min-[1000px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] min-[1000px]:grid-rows-[auto_1fr] min-[1000px]:gap-x-12`}>
        <h2 id="h-keamanan" className={H2}>
          Keamanan dan kendali akses
        </h2>
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 min-[1000px]:col-start-2 min-[1000px]:row-span-2 min-[1000px]:row-start-1">
          {SECURITY.map((s) => (
            <li key={s} className="flex min-w-0 gap-3">
              <Check aria-hidden="true" className="mt-1 size-5 shrink-0 text-[var(--support)]" />
              <span className={`${BODY} min-w-0`}>{s}</span>
            </li>
          ))}
        </ul>
        <a href={LINKS.keamanan} className={`${SECONDARY} self-start justify-self-start`}>
          Lihat rincian keamanan
        </a>
      </section>

      <section id="cara-mulai" aria-labelledby="h-mulai" className={SECTION}>
        <h2 id="h-mulai" className={H2}>
          Cara mulai
        </h2>
        <ol className={`${ROWS} mt-5`}>
          {STEPS.map((s, i) => (
            <li key={s.title} className={ROW}>
              <h3 className={`${H3} flex min-w-0 gap-2`}>
                <span className="text-[var(--support)] tabular-nums">{i + 1}.</span>
                <span className="min-w-0">{s.title}</span>
              </h3>
              <p className={BODY}>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="biaya" aria-labelledby="h-biaya" className={SECTION}>
        <h2 id="h-biaya" className={H2}>
          Biaya
        </h2>
        <div className={`${CARD} mt-5 grid grid-cols-1 gap-5 min-[1000px]:grid-cols-2 min-[1000px]:gap-12`}>
          <div className="grid min-w-0 content-start gap-3">
            <p className={`${BODY} text-[1.125rem]`}>Biaya dihitung per bulan untuk setiap klinik dan ditulis lengkap di penawaran sebelum Anda setuju.</p>
            <p className={BODY}>Tagihan dimulai saat klinik mulai beroperasi dengan KlinikMu. Bulan pertama dihitung per hari. Tidak ada penarikan otomatis.</p>
            <p className={BODY}>PPN, jika berlaku, ditulis terpisah.</p>
          </div>
          <div className="min-w-0">
            <h3 className={H3}>Yang memengaruhi biaya</h3>
            <ul className={`${BODY} mt-2 grid list-disc gap-1 pl-5`}>
              {FEE_FACTORS.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section id="tanya-jawab" aria-labelledby="h-tanya" className={SECTION}>
        <h2 id="h-tanya" className={H2}>
          Tanya jawab
        </h2>
        <div className={`${PAPER} mt-5 divide-y divide-[var(--border)]`}>
          {FAQ.map((f, i) => (
            <Disclosure key={f.q} summary={f.q} tone="heading" open={i === 0} className="px-[16px] py-2 min-[700px]:px-5">
              <p className={`${BODY} max-w-[72ch] pt-2 pb-3 min-[700px]:pl-[1.375rem]`}>{f.a}</p>
            </Disclosure>
          ))}
        </div>
      </section>

      <section aria-labelledby="h-penutup" className="mt-14 rounded-[var(--radius-sheet)] bg-[var(--support-soft)] px-[16px] py-8 min-[700px]:px-10">
        <h2 id="h-penutup" className={H2}>
          Lihat KlinikMu di alur klinik Anda
        </h2>
        <p className={`${BODY} mt-2 max-w-[72ch]`}>Ajukan demo, lalu tim kami menghubungi Anda untuk menjadwalkannya.</p>
        <a href={LINKS.demo} className={`${PRIMARY} mt-5`}>
          Ajukan Demo
        </a>
      </section>
    </SiteShell>
  );
}
