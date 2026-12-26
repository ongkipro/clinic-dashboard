// KlinikMu /keamanan on SITE_HOST (HYG-AUDIT-93, RES2 §3.3.3, DEC-219): the checkable list, each line as the code does it
// today: IAM-1 / TOTP_ROLES and the password rules (src/auth/policy.ts), RATE-2 lock-out, IAM-7 idle lock and SET-35, absolute
// sessions (src/auth/server.ts), SEC-5 audit (append-only, chained per tenant), TEN-14 support sessions (0092, 0049: 5–120 min, no
// extension with personal data, Owner approval for personal or clinical kinds, every read listed), Owner recovery (0415), RLS isolation, TEN-12 agreement gate (0051),
// PR-52 export (step-up, 24 h link). Left out until true (DEC-219): data location, backups, PSE, certifications, breach notice.
import type { Metadata } from "next";
import { connection } from "next/server";
import auditHp from "../gambar/audit-hp.webp";
import audit from "../gambar/audit.webp";
import { Band, BODY, Closing, crumbs, DemoButton, H2, H3, Ld, Near, PageHead, Shot } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { siteMeta } from "../_site";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/keamanan",
    "Keamanan Data Pasien dan Akses KlinikMu yang Tercatat - KlinikMu",
    "Cara KlinikMu menjaga data pasien: verifikasi dua langkah, log audit atas akses rekam medis, dan akses tim kami lewat sesi yang disetujui Owner.",
  );
}

const SESSION = [
  { title: "Kami meminta", text: "Permintaan berisi alasan dan lama yang diperlukan.", open: false },
  { title: "Owner menyetujui", text: "Tanpa persetujuan, tidak ada data pribadi yang terbuka.", open: false },
  { title: "Sesi berjalan", text: "Paling lama 2 jam. Sesi yang memuat data pribadi tidak bisa diperpanjang.", open: true },
  { title: "Sesi tertutup", text: "Anda membaca daftar catatan yang dibuka selama sesi.", open: false },
];

// Each group opens with the one number an owner can check at the screen.
const GROUPS = [
  {
    title: "Masuk dengan akun sendiri",
    fact: "15 karakter",
    of: "paling sedikit untuk kata sandi",
    items: [
      "Akun staf hanya dibuat lewat undangan. Kata sandi yang terlalu umum atau memuat alamat email ditolak.",
      "Verifikasi dua langkah wajib untuk Owner, Admin Pusat, manajer, dokter, keuangan, dan peran lain yang membuka data penting. Selain kata sandi, mereka memasukkan kode dari aplikasi autentikator di ponsel.",
      "Setiap akun tim KlinikMu juga wajib memakainya.",
    ],
  },
  {
    title: "Layar yang ditinggalkan",
    fact: "2 menit",
    of: "lalu layar resepsionis dan kasir terkunci",
    items: [
      "Peran lain terkunci setelah 15 menit. Owner bisa mengaturnya antara 5 dan 60 menit.",
      "Setelah 5 kali salah kata sandi dalam 15 menit, akun tidak bisa dicoba lagi sampai jeda itu lewat.",
      "Sesi masuk berakhir paling lama 12 jam untuk staf klinik dan 8 jam untuk tim KlinikMu.",
    ],
  },
  {
    title: "Log Audit",
    fact: "Siapa, apa, kapan",
    of: "di setiap catatan",
    items: [
      "Yang dicatat: akses rekam medis, tampilan dan unduhan foto, ekspor, tanda tangan, persetujuan, koreksi keuangan, perubahan pengaturan, dan sesi dukungan.",
      "Lewat aplikasi, catatan di Log Audit tidak bisa diubah atau dihapus. Setiap kali Log Audit dibuka, KlinikMu memeriksa apakah ada catatan yang berubah sejak disimpan.",
    ],
  },
  {
    title: "Ekspor dan berhenti",
    fact: "24 jam",
    of: "masa berlaku tautan unduhan",
    items: [
      "Owner membuat ekspor data klinik sendiri: rekam medis dalam PDF dan FHIR (format standar data kesehatan), data keuangan dan CRM dalam CSV yang bisa dibuka di spreadsheet.",
      "Setiap ekspor meminta kode autentikator yang baru dimasukkan. Daftar berkas disertakan untuk memeriksa keutuhannya.",
      "Ekspor tetap bisa dibuat selama masa keluar dari layanan.",
    ],
  },
];

const APART = [
  { title: "Halaman kerja tim KlinikMu", text: "Tim kami melihat data pendaftaran klinik, status, dan jumlah. Data pasien tidak tampil di sana." },
  { title: "Klinik lain", text: "Data setiap klinik dipisahkan oleh aturan di database, tidak hanya di layar. Kami menguji bahwa halaman satu klinik tidak bisa membaca data klinik lain." },
  { title: "Sebelum data asli masuk", text: "Perjanjian pengolahan data ditandatangani dan disetujui dulu. Sebelum itu, sistem menolak data pasien asli." },
];

export default async function KlinikMuSecurity() {
  await connection();
  const identity = await siteIdentity();
  return (
    <SiteShell active="/keamanan" identity={identity} wide>
      <Ld data={crumbs(["Keamanan", "/keamanan"])} />
      <PageHead
        title="Anda tahu siapa yang membuka data pasien"
        lead="Setiap orang masuk dengan akunnya sendiri, dan rekam medis yang ia buka lewat aplikasi tercatat. Dengan akun bersama, hal itu tidak bisa diketahui."
        aside={<Shot eager pic={audit} phone={auditHp} name="Log Audit" alt="Empat catatan Log Audit: resepsionis mendaftarkan pasien, perawat membuka daftar foto klinis, dokter membuka rekam medis, dan CS mendaftarkan pasien, masing-masing dengan nama dan jamnya" />}
      >
        <DemoButton />
      </PageHead>
      <Band labelledBy="h-dukungan">
        <h2 id="h-dukungan" className={H2}>Kalau tim KlinikMu perlu membantu</h2>
        <p className={`${BODY} mt-4 max-w-[68ch]`}>Kami tidak punya jalan masuk yang selalu terbuka. Data pribadi terlihat hanya selama sesi dukungan yang Anda setujui.</p>
        <ol className="m-0 mt-10 grid list-none grid-cols-1 p-0 @min-[56em]:grid-cols-4">
          {SESSION.map((x, i) => (
            <li key={x.title} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 @min-[18em]:gap-x-4 @min-[56em]:block">
              <div aria-hidden="true" className="flex flex-col items-center @min-[56em]:flex-row">
                <span className={`inline-flex size-8 shrink-0 @min-[18em]:size-12 items-center justify-center rounded-full text-[1.25rem] font-bold tabular-nums ${x.open ? "bg-[var(--tint)] text-[var(--on-tint)]" : "bg-[var(--tint-soft)] text-[var(--tint-ink)]"}`}>{i + 1}</span>
                {i < SESSION.length - 1 && <span className="min-h-4 w-0.5 flex-1 bg-[var(--tint-soft)] @min-[56em]:h-0.5 @min-[56em]:min-h-0 @min-[56em]:w-auto" />}
              </div>
              <div className="min-w-0 pb-8 @min-[56em]:pb-0 @min-[56em]:pr-6 @min-[56em]:pt-4">
                <h3 className={H3}>{x.title}</h3>
                <p className={`m-0 mt-1 text-[1rem] font-semibold ${x.open ? "text-[var(--tint)]" : "text-[var(--label-2)]"}`}>{x.open ? "Akses terbuka" : "Akses tertutup"}</p>
                <p className={`${BODY} mt-1.5`}>{x.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-4 grid grid-cols-1 gap-x-14 gap-y-6 @min-[56em]:mt-12 @min-[56em]:grid-cols-2">
          <p className="m-0 text-[1.375rem] font-semibold leading-snug tracking-tight text-pretty">Rekam medis, foto, dan chat pasien tidak dapat dibuka tim KlinikMu lewat aplikasi, juga selama sesi dukungan.</p>
          <p className={BODY}>Bila Owner tidak bisa masuk lagi, dua orang di tim KlinikMu harus memeriksa dan menyetujui sebelum tautan pemulihan dibuat. Tautan itu berlaku 30 menit, dan pemakaiannya tercatat.</p>
        </div>
      </Band>
      <Band ground="pale" labelledBy="h-rinci">
        <h2 id="h-rinci" className={H2}>Daftar yang bisa Anda periksa</h2>
        <p className={`${BODY} mt-4 max-w-[68ch]`}>Inilah cara kerja KlinikMu hari ini. Mintalah kami menunjukkan setiap poinnya di aplikasi.</p>
        <div className="mt-10 grid grid-cols-1 gap-x-14 gap-y-12 @min-[56em]:grid-cols-2">
          {GROUPS.map((g) => (
            <section key={g.title} aria-label={g.title} className="min-w-0">
              <h3 className={H3}>{g.title}</h3>
              <p className="m-0 mt-2 leading-snug"><span className="block text-[clamp(1.5rem,8vw,2rem)] font-bold leading-tight tracking-tight text-[var(--tint)]">{g.fact}</span><span className="text-[1.0625rem] font-medium">{g.of}</span></p>
              <ul className={`${BODY} mt-4 grid min-w-0 max-w-[68ch] list-disc grid-cols-1 gap-2 pl-5`}>
                {g.items.map((i) => <li key={i}>{i}</li>)}
              </ul>
            </section>
          ))}
        </div>
      </Band>
      <Band labelledBy="h-tertutup">
        <h2 id="h-tertutup" className={H2}>Yang tetap terpisah</h2>
        <dl className="m-0 mb-12 mt-8 grid grid-cols-1 gap-x-10 gap-y-8 @min-[50em]:grid-cols-3">
          {APART.map((a) => (
            <div key={a.title} className="min-w-0">
              <dt className={H3}>{a.title}</dt>
              <dd className={`${BODY} m-0 mt-2`}>{a.text}</dd>
            </div>
          ))}
        </dl>
        <Near items={[{ href: "/fitur/rekam-medis", label: "Rekam medis", why: "Bagaimana catatan dokter dikunci dan dikoreksi." }, { href: "/kebijakan-privasi", label: "Kebijakan Privasi", why: "Data yang Anda kirim lewat formulir demo." }]} />
      </Band>
      <Closing title="Minta buktinya saat demo" text="Pilih tiga poin yang paling Anda ragukan. Kami mulai dari sana." />
    </SiteShell>
  );
}
