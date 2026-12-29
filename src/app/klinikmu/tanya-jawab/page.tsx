// KlinikMu /tanya-jawab on SITE_HOST: the questions owners ask before they choose (research of 25 Dec 2026), each answered in the open. The same
// texts are the page's FAQPage data, so the two never differ.
import { ChevronDown } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Band, BODY, Closing, crumbs, H2, H3, Ld, PageHead } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { siteMeta } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/tanya-jawab",
    "Tanya Jawab Sistem Klinik Kecantikan untuk Owner Klinik - KlinikMu",
    "Jawaban tentang biaya, pindah data, cabang, akses data pasien, SATUSEHAT, WhatsApp, dan berhenti memakai KlinikMu untuk owner klinik kecantikan.",
  );
}

// Sources beside the code each page names: first bill 0331; connection.tsx and kepatuhan/samples.ts sop_downtime; staf/leaving-forms.tsx; the clinic
// holds its data and KlinikMu processes it (PRIV-13, agreement gate 0051); pasien/impor (Owner only); compose.yaml SITE_DOMAIN_ADAPTER (off).
const TOPICS = [
  {
    id: "memilih",
    title: "Memilih dan mulai",
    items: [
      { q: "Berapa biaya KlinikMu?", a: "Ada biaya bulanan per klinik, dan angkanya Anda terima dalam penawaran tertulis. Yang memengaruhinya: jumlah cabang, data lama, pelatihan, dan permintaan khusus. Tidak ada penarikan otomatis." },
      { q: "Kapan kami mulai membayar?", a: "Biaya bulanan dihitung sejak klinik mulai beroperasi di KlinikMu, bukan sejak demo. Bulan pertama dihitung menurut sisa harinya. Biaya pemindahan data dan pelatihan, bila ada, tertulis di penawaran." },
      { q: "Apakah bisa untuk beberapa cabang?", a: "Bisa, sampai lima cabang di bawah satu badan usaha. Stok, jadwal, dan harga diatur per cabang. Owner melihat ringkasan per cabang atau gabungan." },
      { q: "Bisakah pindah dari sistem lama?", a: "Bisa. Data pasien, riwayat perawatan, sisa paket, saldo, piutang, DP, dan janji mendatang memakai templat, lalu diunggah oleh Owner. Layanan dengan harga dan stok awal juga diisi di spreadsheet. Setiap berkas diuji coba dulu sebelum datanya benar-benar masuk, dan tim kami membantu Anda membaca hasilnya. Isi rekam medis, foto, dan tagihan lama belum bisa dipindahkan." },
      { q: "Bisakah memakai domain atau situs klinik sendiri?", a: "Situs klinik memakai alamat di klinikmu.id. Pemasangan domain milik klinik belum dibuka. Klinik yang sudah punya situs bisa memasang tautan ke halaman booking setelah booking online dibuka, dan itu masih menunggu akun WhatsApp resmi KlinikMu." },
      { q: "Perangkat apa yang diperlukan?", a: "KlinikMu dibuka lewat browser di komputer atau tablet dengan koneksi internet. Peran tertentu juga memerlukan aplikasi autentikator di ponsel untuk masuk." },
      { q: "Bagaimana kalau internet di klinik mati?", a: "KlinikMu memerlukan internet, jadi catatan pasien tidak bisa dibuka selama koneksi putus. Isian di layar tetap ada selama halamannya tidak ditutup. Yang sudah Anda simpan dikirim ulang sendiri setelah tersambung. Untuk gangguan yang lama, klinik menyiapkan formulir kertas dan kuitansi bernomor. Contoh SOP-nya tersedia di KlinikMu." },
    ],
  },
  {
    id: "data-pasien",
    title: "Data pasien",
    items: [
      { q: "Siapa yang memegang kendali atas data klinik kami?", a: "Klinik Anda. Anda menentukan data yang dicatat dan staf yang boleh membukanya. KlinikMu mengolahnya untuk klinik Anda, menurut perjanjian pengolahan data yang ditandatangani sebelum data asli masuk." },
      { q: "Apakah tim KlinikMu bisa melihat data pasien?", a: "Tidak secara bebas. Tim KlinikMu meminta sesi dukungan, dan data pribadi baru terlihat setelah Owner menyetujuinya. Sesudahnya Owner bisa membaca apa saja yang dilihat. Rekam medis, foto, dan chat pasien tetap tidak bisa kami buka lewat aplikasi." },
      { q: "Apakah data klinik kami terpisah dari klinik lain?", a: "Ya. Aturan pemisahnya berada di database. Permintaan dari satu klinik tidak mendapat data milik klinik lain, dan hal itu kami uji." },
      { q: "Bagaimana kalau ada staf yang keluar?", a: "Klinik mengakhiri keanggotaannya di KlinikMu, dan semua sesinya langsung dicabut. Catatan yang pernah ia buat tetap tersimpan atas namanya." },
      { q: "Bagaimana jika kami berhenti?", a: "Owner mengekspor data klinik sendiri. Rekam medis keluar sebagai PDF dan FHIR, sedangkan data keuangan dan CRM sebagai CSV yang bisa dibuka di spreadsheet. Ekspor masih bisa dibuat selama masa keluar dari layanan." },
    ],
  },
  {
    id: "sambungan",
    title: "Layanan lain",
    items: [
      { q: "Apakah KlinikMu sudah terhubung ke SATUSEHAT?", a: "Belum. Sambungan ke SATUSEHAT belum selesai dibuat, dan klinik juga memerlukan akses resmi. Rekam medisnya sudah bisa dipakai tanpa itu." },
      { q: "Apakah pengingat WhatsApp sudah otomatis?", a: "Belum. Pesan WhatsApp baru bisa dikirim setelah akun WhatsApp resmi klinik Anda terhubung. Sampai saat itu, tim menghubungi pasien dari daftar kerja di KlinikMu." },
      { q: "Bisakah situs klinik kami membaca data dari KlinikMu?", a: "Bisa, lewat API yang dibuka atas permintaan. Yang bisa dibaca hanya perawatan, cabang, dokter, dan jam kosong yang sudah terbit. API ini tidak memberikan data pasien." },
      { q: "Bisakah pasien membayar online?", a: "Belum. Sambungan ke penyedia pembayaran belum selesai dibuat. Di kasir, tunai, EDC, transfer, QRIS, dan saldo pasien sudah bisa dicatat." },
    ],
  },
];

// The one full list of what waits (each limit also stands beside its subject). Sources: src/lib/sending.ts, SITE_DOMAIN_ADAPTER, flags public_api and
// site_custom_design (0429, 0431), the mock payment provider.
const WAITING = [
  { what: "Pesan WhatsApp otomatis", until: "akun WhatsApp resmi klinik Anda", now: "Pengingat dan kampanye disiapkan di KlinikMu, lalu tim menelepon dari daftar kerja." },
  { what: "Booking online oleh pasien", until: "akun WhatsApp resmi KlinikMu, untuk kode verifikasi", now: "Situs klinik sudah bisa ditayangkan. Janji dibuat oleh resepsionis." },
  { what: "Pembayaran online", until: "sambungan ke penyedia pembayaran, yang belum selesai dibuat", now: "Kasir mencatat tunai, EDC, transfer, QRIS, dan saldo pasien." },
  { what: "SATUSEHAT", until: "sambungan yang belum selesai dibuat, lalu akses resmi klinik", now: "Rekam medis lengkap dipakai di dalam klinik." },
  { what: "Domain milik klinik", until: "pemasangan domain dibuka oleh KlinikMu", now: "Situs klinik memakai alamat di klinikmu.id." },
  { what: "API untuk situs lain", until: "permintaan Anda", now: "Situs dari KlinikMu bisa dipakai tanpa API." },
  { what: "Buku besar resmi", until: "keputusan Owner bersama akuntan", now: "Jurnalnya bisa dibaca sebagai pratinjau." },
];

export default async function KlinikMuAnswers() {
  await connection();
  const identity = await siteIdentity();
  return (
    <SiteShell active="/tanya-jawab" identity={identity} wide>
      <Ld
        data={[
          ...crumbs(["Tanya Jawab", "/tanya-jawab"]),
          { "@type": "FAQPage", inLanguage: "id-ID", mainEntity: TOPICS.flatMap((t) => t.items).map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })) },
        ]}
      />
      <PageHead title="Pertanyaan sebelum memilih sistem klinik" lead="Jawabannya sesuai keadaan KlinikMu hari ini. Yang belum aktif punya daftarnya sendiri di bawah."
        aside={
          <nav aria-label="Topik pertanyaan" className="@container"><div className="grid grid-cols-1 gap-3">
            {[...TOPICS.map((t) => ({ id: t.id, title: t.title, n: t.items.length, unit: "jawaban" })), { id: "belum-aktif", title: "Yang belum aktif", n: WAITING.length, unit: "hal" }].map((t) => (
              <a key={t.id} href={`#${t.id}`} className="flex min-h-14 items-center justify-between gap-x-3 rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--surface)] px-[16px] py-3 text-[1.1875rem] min-[700px]:px-5 font-semibold text-[var(--label)] no-underline hover:bg-[var(--surface-2)] active:bg-[var(--pressed)]">
                <span className="min-w-0 flex-1">{t.title}</span>
                <span className="hidden shrink-0 text-[1rem] font-normal text-[var(--label-2)] @min-[14em]:inline">{t.n}<span className="hidden @min-[24em]:inline"> {t.unit}</span></span>
                <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-[var(--tint)]" />
              </a>
            ))}
          </div></nav>
        }
      />
      {TOPICS.map((t, i) => (
        <Band key={t.id} id={t.id} ground={i % 2 ? "pale" : "white"} labelledBy={`h-${t.id}`}>
          <h2 id={`h-${t.id}`} className={H2}>{t.title}</h2>
          <div className="mt-8 min-w-0">
            {t.items.map((x) => (
              <div key={x.q} className="grid grid-cols-1 gap-x-14 gap-y-2 border-t border-[var(--border)] py-6 @min-[56em]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                <h3 className={H3}>{x.q}</h3>
                <p className={`${BODY} max-w-[68ch]`}>{x.a}</p>
              </div>
            ))}
          </div>
        </Band>
      ))}
      <Band id="belum-aktif" ground="pale" labelledBy="h-belum">
        <h2 id="h-belum" className={H2}>Yang belum aktif hari ini</h2>
        <p className={`${BODY} mt-4 max-w-[68ch]`}>Ini daftar lengkapnya, beserta apa yang bisa dikerjakan tim Anda sementara itu.</p>
        <div aria-hidden="true" className="mt-8 hidden grid-cols-[minmax(0,4fr)_minmax(0,4fr)_minmax(0,6fr)] gap-x-8 pb-3 font-semibold text-[var(--tint)] @min-[56em]:grid"><span>Belum aktif</span><span>Menunggu</span><span>Sementara itu</span></div>
        <dl className="m-0 mt-6 @min-[56em]:mt-0">
          {WAITING.map((w) => (
            <div key={w.what} className="grid grid-cols-1 gap-x-8 gap-y-1 border-t border-[var(--border)] py-4 text-[1.0625rem] leading-relaxed @min-[56em]:grid-cols-[minmax(0,4fr)_minmax(0,4fr)_minmax(0,6fr)]">
              <dt className="font-semibold">{w.what}</dt>
              <dd className="m-0 text-[var(--label-2)]"><span className="@min-[56em]:sr-only">Menunggu: </span>{w.until}</dd>
              <dd className="m-0"><span className="text-[var(--label-2)] @min-[56em]:sr-only">Sementara itu: </span>{w.now}</dd>
            </div>
          ))}
        </dl>
      </Band>
      <Closing title="Pertanyaan Anda belum terjawab?" text="Tulis di catatan formulir. Kami menjawabnya saat menghubungi Anda atau saat demo." />
    </SiteShell>
  );
}
