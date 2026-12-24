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
import { CARD, LINKS, MEASURE, PAPER, PRIMARY, SECONDARY, siteMeta, siteOrigin } from "./_site";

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
    a: "Tidak secara bebas. Lewat aplikasi, data pribadi hanya bisa dibuka dalam sesi dukungan yang disetujui Owner. Rekam medis, foto, dan chat pasien tidak dapat dibuka. Sesi berlaku paling lama 2 jam dan bisa diperpanjang sekali dengan alasan. Setiap catatan yang dibaca tercatat dan bisa dilihat Owner.",
  },
  {
    q: "Apakah data klinik kami terpisah dari klinik lain?",
    a: "Ya. Pemisahannya dijaga di tempat data disimpan, bukan hanya di tampilan. Setiap halaman yang memuat data klinik diuji agar tidak bisa membaca data klinik lain.",
  },
  {
    q: "Bisakah pindah dari sistem lama?",
    a: "Bisa. Katalog dengan harga dan stok awal diisi di spreadsheet lalu diimpor sebagai berkas CSV. Data pasien, paket, saldo, piutang dan DP diimpor dari data yang disiapkan tim KlinikMu. Setiap impor menampilkan hasil uji coba dulu, sebelum data benar-benar masuk.",
  },
  {
    q: "Bagaimana jika kami berhenti?",
    a: "Owner membuat ekspor data klinik sendiri: rekam medis dalam PDF dan FHIR (format standar data kesehatan), data keuangan dan CRM dalam berkas CSV yang bisa dibuka di spreadsheet. Daftar berkas disertakan untuk memeriksa keutuhannya. Ekspor tetap bisa dibuat selama masa keluar dari layanan.",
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
] as const;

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
const BAND = "scroll-mt-20 py-12 min-[700px]:py-16";
const FRAME = "overflow-hidden rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--shadow-panel)] min-[700px]:p-3";
const WHITE_BTN =
  "inline-flex min-h-11 max-w-full shrink-0 items-center justify-center rounded-[var(--radius-field)] border border-transparent bg-[var(--surface)] px-[20px] py-2 text-center text-[1rem] font-semibold text-[var(--tint-ink)] no-underline transition-colors duration-[var(--dur-press)] hover:bg-[var(--tint-soft)] active:bg-[var(--tint-select-hover)] active:duration-0";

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
  const [heroScreen, kasirScreen] = SCREENS;

  return (
    <SiteShell active="home" identity={identity} wide>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld }} />

      <section aria-labelledby="h-hero" className="border-b border-[var(--border)] bg-[image:var(--glow)] py-10 min-[700px]:py-14 min-[1000px]:py-16">
        {/* Side by side by the panel's own width in em: at 200 % text the headline and picture stack cleanly. */}
        <div className={`${MEASURE} @container`}>
          <div className="grid grid-cols-1 items-center gap-8 @min-[59em]:grid-cols-[minmax(0,45fr)_minmax(0,55fr)] @min-[59em]:gap-12">
            <div className="min-w-0">
              <h1 id="h-hero" className="m-0 text-[clamp(1.5rem,8.2vw,2rem)] font-bold leading-[1.15] tracking-tight min-[700px]:text-[2.75rem]">
                Sistem klinik kecantikan untuk <span className="whitespace-nowrap">1–5 cabang</span>
              </h1>
              <p className={`${BODY} mt-4 max-w-[46ch] text-[1.125rem]`}>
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
            <figure className="m-0 min-w-0">
              <div className={FRAME}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a first-party static file; the site host serves no /_next/image */}
                <img
                  src={heroScreen.pic.src}
                  width={heroScreen.pic.width}
                  height={heroScreen.pic.height}
                  alt={heroScreen.alt}
                  className="block h-auto w-full rounded-[var(--radius-field)] border border-[var(--border)]"
                />
              </div>
              <figcaption className={`${BODY} mt-3 text-[0.9375rem]`}>{heroScreen.name}. Contoh tampilan dengan data contoh.</figcaption>
            </figure>
          </div>
        </div>
      </section>

      <section aria-labelledby="h-kunjungan" className={`${BAND} bg-[var(--bg-grouped)]`}>
        <div className={`${MEASURE} @container`}>
          <h2 id="h-kunjungan" className={H2}>
            Perjalanan satu kunjungan
          </h2>
          <ol className="m-0 mt-8 grid list-none grid-cols-1 p-0 @min-[59em]:grid-cols-5 @min-[59em]:gap-6">
            {VISIT.map((v, i) => (
              <li
                key={v.step}
                className="group relative grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] gap-x-4 pb-6 last:pb-0 @min-[59em]:block @min-[59em]:pb-0"
              >
                <div className="flex flex-col items-center @min-[59em]:flex-row @min-[59em]:gap-3">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-[var(--support-border)] bg-[var(--tint-soft)] text-[0.875rem] font-semibold tabular-nums text-[var(--tint-ink)]"
                  >
                    {i + 1}
                  </span>
                  <span
                    aria-hidden="true"
                    className="mt-2 w-0.5 flex-1 bg-[var(--support-border)] group-last:hidden @min-[59em]:mt-0 @min-[59em]:h-0.5 @min-[59em]:w-auto @min-[59em]:flex-1"
                  />
                </div>
                <div className="min-w-0 pt-1 @min-[59em]:mt-4 @min-[59em]:pt-0">
                  <p className="m-0 font-semibold leading-snug">{v.step}</p>
                  <p className={`${BODY} mt-1 text-[0.9375rem]`}>{v.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="fitur" aria-labelledby="h-fitur" className={`${BAND} bg-[var(--bg)]`}>
        <div className={`${MEASURE} @container`}>
          <h2 id="h-fitur" className={H2}>
            Dari masalah harian ke cara kerja KlinikMu
          </h2>
          <ul className="m-0 mt-8 grid list-none grid-cols-1 gap-x-12 gap-y-8 p-0 @min-[44em]:grid-cols-2">
            {PAIRS.map((p) => (
              <li key={p.problem} className="min-w-0">
                <h3 className={H3}>{p.problem}</h3>
                <p className={`${BODY} mt-2`}>{p.answer}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="h-tampilan" className={`${BAND} bg-[var(--bg-grouped)]`}>
        <div className={`${MEASURE} @container`}>
          <h2 id="h-tampilan" className={H2}>
            Seperti apa tampilannya
          </h2>
          <div className="mt-8 grid grid-cols-1 items-start gap-8 @min-[59em]:grid-cols-[minmax(0,55fr)_minmax(0,45fr)] @min-[59em]:gap-12">
            <figure className="m-0 min-w-0">
              <div className={FRAME}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a first-party static file; the site host serves no /_next/image */}
                <img
                  src={kasirScreen.pic.src}
                  width={kasirScreen.pic.width}
                  height={kasirScreen.pic.height}
                  alt={kasirScreen.alt}
                  loading="lazy"
                  className="block h-auto w-full rounded-[var(--radius-field)] border border-[var(--border)]"
                />
              </div>
              <figcaption className={`${BODY} mt-3 text-[0.9375rem]`}>{kasirScreen.name}. Contoh tampilan dengan data contoh.</figcaption>
            </figure>
            <div aria-labelledby="h-peran" className="min-w-0">
              <h2 id="h-peran" className="m-0 text-[1.25rem] font-bold leading-tight tracking-tight min-[700px]:text-[1.375rem]">
                Untuk setiap peran di klinik
              </h2>
              <ul className="m-0 mt-4 list-none divide-y divide-[var(--border)] p-0">
                {ROLES.map((r) => (
                  <li key={r.role} className="py-4 first:pt-0 last:pb-0">
                    <h3 className={H3}>{r.role}</h3>
                    <p className={`${BODY} mt-1 text-[0.9375rem]`}>{r.line}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="h-keamanan" className={`${BAND} bg-[var(--bg)]`}>
        <div className={`${MEASURE} @container`}>
          <div className="grid grid-cols-1 gap-6 @min-[59em]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @min-[59em]:grid-rows-[auto_1fr] @min-[59em]:gap-x-12">
            <h2 id="h-keamanan" className={H2}>
              Keamanan dan kendali akses
            </h2>
            <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 @min-[59em]:col-start-2 @min-[59em]:row-span-2 @min-[59em]:row-start-1">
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
          </div>
        </div>
      </section>

      <section id="cara-mulai" aria-labelledby="h-mulai" className={`${BAND} bg-[var(--bg-grouped)]`}>
        <div className={`${MEASURE} @container`}>
          <h2 id="h-mulai" className={H2}>
            Cara mulai
          </h2>
          <ol className="m-0 mt-8 grid list-none grid-cols-1 gap-4 p-0 @min-[54em]:grid-cols-3 @min-[70em]:grid-cols-5">
            {STEPS.map((s, i) => (
              <li key={s.title} className={`${CARD} flex min-w-0 flex-col gap-2`}>
                <span className="text-[1.25rem] font-bold leading-none tabular-nums text-[var(--tint)]">{i + 1}.</span>
                <h3 className={H3}>{s.title}</h3>
                <p className={`${BODY} text-[0.9375rem]`}>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="biaya" aria-labelledby="h-biaya" className={`${BAND} bg-[var(--bg)]`}>
        <div className={`${MEASURE} @container`}>
          <h2 id="h-biaya" className={H2}>
            Biaya
          </h2>
          <div className="mt-6 grid grid-cols-1 items-start gap-8 @min-[59em]:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] @min-[59em]:gap-12">
            <div className="grid min-w-0 content-start gap-3">
              <p className={`${BODY} text-[1.125rem]`}>
                Biaya dihitung per bulan untuk setiap klinik dan ditulis lengkap di penawaran sebelum Anda setuju.
              </p>
              <p className={BODY}>Tagihan dimulai saat klinik mulai beroperasi dengan KlinikMu. Bulan pertama dihitung per hari. Tidak ada penarikan otomatis.</p>
              <p className={BODY}>PPN, jika berlaku, ditulis terpisah.</p>
            </div>
            <div className="min-w-0 rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--bg-grouped)] p-[16px] min-[700px]:p-6">
              <h3 className={H3}>Yang memengaruhi biaya</h3>
              <ul className={`${BODY} mt-3 grid list-disc gap-1.5 pl-5`}>
                {FEE_FACTORS.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section id="tanya-jawab" aria-labelledby="h-tanya" className={`${BAND} bg-[var(--bg-grouped)]`}>
        <div className={`${MEASURE} @container`}>
          <div className="grid grid-cols-1 items-start gap-6 @min-[59em]:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)] @min-[59em]:gap-12">
            <h2 id="h-tanya" className={H2}>
              Tanya jawab
            </h2>
            <div className={`${PAPER} min-w-0 divide-y divide-[var(--border)]`}>
              {FAQ.map((f, i) => (
                <Disclosure key={f.q} summary={f.q} tone="heading" open={i === 0} className="px-[16px] py-2 min-[700px]:px-5">
                  <p className={`${BODY} max-w-[72ch] pt-2 pb-3 min-[700px]:pl-[1.375rem]`}>{f.a}</p>
                </Disclosure>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="h-penutup" className="bg-[var(--tint)] py-12 text-[var(--on-tint)] min-[700px]:py-16">
        <div className={`${MEASURE} @container`}>
          <div className="flex flex-col items-start justify-between gap-6 @min-[50em]:flex-row @min-[50em]:items-center">
            <div className="min-w-0">
              <h2 id="h-penutup" className={H2}>
                Lihat KlinikMu di alur klinik Anda
              </h2>
              <p className="m-0 mt-2 max-w-[60ch] leading-relaxed text-[var(--on-tint)]">
                Ajukan demo, lalu tim kami menghubungi Anda untuk menjadwalkannya.
              </p>
            </div>
            <a href={LINKS.demo} className={WHITE_BTN}>
              Ajukan Demo
            </a>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}
