// KlinikMu /biaya on SITE_HOST: what the fee depends on, never an amount (DEC-219 (4)); the factors must match how the offer is really made.
import type { Metadata } from "next";
import { connection } from "next/server";
import { Band, BODY, Closing, crumbs, DemoButton, H2, H3, Ld, Near, PageHead } from "../_parts";
import { SiteShell, siteIdentity } from "../_shell";
import { SECONDARY, siteMeta, siteOrigin } from "../_site";
import { PrintButton } from "./_print";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/biaya",
    "Biaya Sistem Klinik Kecantikan dan yang Memengaruhinya - KlinikMu",
    "Biaya KlinikMu dihitung per bulan dan ditulis lengkap di penawaran. Baca apa saja yang memengaruhi biaya dan yang perlu disiapkan klinik Anda.",
  );
}

const OFFER = [
  { what: "Pemakaian KlinikMu", note: "untuk semua cabang yang disebut", when: "per bulan" },
  { what: "Pemindahan data lama", when: "menurut data" },
  { what: "Persiapan dan pelatihan", when: "menurut jumlah orang" },
  { what: "Permintaan khusus", note: "misalnya desain situs sendiri", when: "terpisah" },
];
// Two clinics side by side, without an amount: what makes the work, and so the offer, smaller or larger.
const FACTORS = [
  { what: "Jumlah cabang", ask: "Berapa cabang yang ikut?", less: "Satu cabang.", more: "Beberapa cabang. Stok, jadwal, kasir, dan ruangnya disiapkan satu per satu." },
  { what: "Data yang dipindahkan", ask: "Seberapa rapi data lama Anda?", less: "Satu berkas pasien yang rapi.", more: "Sisa paket dari tiga buku berbeda, yang perlu dicocokkan dulu bersama tim Anda." },
  { what: "Pelatihan dan persiapan", ask: "Siapa saja yang perlu dilatih?", less: "Dua resepsionis di satu tempat.", more: "Dua puluh orang di empat cabang." },
  { what: "Permintaan khusus", ask: "Adakah yang harus dibuat khusus?", less: "Memakai yang sudah ada di KlinikMu.", more: "Desain situs sendiri. Dibahas dulu, lalu ditulis sebagai baris tersendiri." },
];
const QUESTIONS = [
  { q: "Apa yang sudah termasuk dalam biaya bulanan?", why: "Minta daftar fitur dan jumlah penggunanya ditulis." },
  { q: "Berapa biaya memindahkan data lama?", why: "Tanyakan data apa saja yang ikut dan siapa yang merapikannya." },
  { q: "Bagaimana kalau cabang bertambah?", why: "Minta perhitungannya sebelum cabang baru dibuka." },
  { q: "Fitur mana yang belum bisa dipakai hari ini?", why: "Yang masih rencana sebaiknya tidak ikut dibayar." },
  { q: "Siapa di pihak Anda yang bisa membuka data pasien?", why: "Minta ditunjukkan catatannya, bukan hanya dijanjikan." },
  { q: "Data apa yang kami bawa kalau berhenti?", why: "Tanyakan format berkasnya dan apakah Owner bisa mengunduhnya sendiri." },
];

export default async function KlinikMuFee() {
  await connection();
  const identity = await siteIdentity();
  const origin = siteOrigin();
  return (
    <SiteShell active="/biaya" identity={identity} wide>
      <Ld data={crumbs(["Biaya", "/biaya"])} />
      <PageHead title="Biaya tertulis lengkap sebelum Anda setuju" lead="Biaya dihitung per bulan untuk setiap klinik dan ditulis lengkap di penawaran sebelum Anda setuju. Kami belum memasang daftar harga. Klinik dengan satu cabang dan data yang rapi memerlukan persiapan yang berbeda dari klinik dengan empat cabang."
        aside={
          <figure className="m-0 min-w-0">
            <div className="@container rotate-0 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)] @min-[56em]:rotate-1 @min-[56em]:p-7">
              <p className="m-0 border-b-2 border-[var(--label)] pb-3 text-[1.375rem] font-bold tracking-tight">Penawaran untuk klinik Anda</p>
              <dl className="m-0">
                {OFFER.map((o) => (
                  <div key={o.what} className="grid grid-cols-1 items-baseline gap-x-5 border-b border-[var(--border)] py-3 @min-[18em]:grid-cols-[minmax(0,1fr)_auto]">
                    <dt className="min-w-0 text-[1.0625rem] font-semibold leading-snug">{o.what}{o.note && <span className="block text-[1rem] font-normal text-[var(--label-2)]">{o.note}</span>}</dt>
                    <dd className="m-0 text-[1rem] text-[var(--tint)]">{o.when}</dd>
                  </div>
                ))}
              </dl>
              <p className="m-0 mt-4 text-[1rem] text-[var(--label-2)]">Disetujui oleh Owner, sebelum ada tagihan.</p>
            </div>
            <figcaption className="m-0 mt-4 text-[0.9375rem] text-[var(--label-2)]">Susunan penawaran, tanpa angka.</figcaption>
          </figure>
        }
      >
        <DemoButton />
      </PageHead>
      <Band labelledBy="h-faktor">
        <h2 id="h-faktor" className={`${H2} max-w-[24ch]`}>Empat jawaban Anda menentukan besarnya</h2>
        <div aria-hidden="true" className="mt-10 hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.25fr)] gap-x-10 text-[1.0625rem] font-semibold @min-[52em]:grid"><span /><span className="pb-3">Lebih sedikit pekerjaan</span><span className="rounded-t-[var(--radius-field)] bg-[var(--tint-soft)] px-5 py-3 text-[var(--tint-ink)]">Lebih banyak pekerjaan</span></div>
        <dl className="m-0 mt-8 grid grid-cols-1 gap-y-10 @min-[52em]:mt-0 @min-[52em]:gap-y-0">
          {FACTORS.map((f) => (
            <div key={f.what} className="grid grid-cols-1 gap-x-10 gap-y-3 @min-[52em]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.25fr)]">
              <dt className="text-[1.25rem] font-bold leading-snug tracking-tight @min-[52em]:border-t @min-[52em]:border-[var(--border)] @min-[52em]:py-5">{f.ask}<span className="mt-1 block text-[1.0625rem] font-medium tracking-normal text-[var(--tint)]">{f.what}</span></dt>
              <dd className="m-0 text-[1.0625rem] leading-relaxed @min-[52em]:border-t @min-[52em]:border-[var(--border)] @min-[52em]:py-5"><strong className="block font-semibold @min-[52em]:sr-only">Lebih sedikit pekerjaan: </strong>{f.less}</dd>
              <dd className="m-0 rounded-[var(--radius-field)] bg-[var(--tint-soft)] px-4 py-3 text-[1.0625rem] leading-relaxed @min-[52em]:rounded-none @min-[52em]:px-5 @min-[52em]:py-5"><strong className="block font-semibold text-[var(--tint-ink)] @min-[52em]:sr-only">Lebih banyak pekerjaan: </strong>{f.more}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-10 max-w-[68ch] border-l-4 border-[var(--tint)] pl-4">
          <p className="m-0 text-[1.1875rem] font-medium leading-relaxed">Tagihan dibuat per bulan. Tidak ada penarikan otomatis. PPN, jika berlaku, ditulis terpisah.</p>
          <p className={`${BODY} mt-2`}>Biaya bulanan dihitung sejak klinik Anda mulai beroperasi di KlinikMu. Bila mulai di tengah bulan, yang dihitung hanya hari yang tersisa.</p>
        </div>
      </Band>
      <Band ground="pale" labelledBy="h-banding">
        <div className="km-print grid grid-cols-1 gap-10 print:gap-4 @min-[60em]:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] @min-[60em]:gap-16">
          <div className="min-w-0">
            <h2 id="h-banding" className={H2}>Tanyakan ini ke setiap penyedia</h2>
            <p className={`${BODY} mt-4 max-w-[62ch]`}>Juga kepada kami. Jawaban atas pertanyaan yang sama membuat dua penawaran mudah dibandingkan.<span className="print:hidden"> Yang tercetak hanya daftar ini, dengan ruang untuk menulis jawabannya.</span></p>
            <div className="mt-6 print:hidden"><PrintButton className={SECONDARY}>Cetak daftar ini</PrintButton></div>
          </div>
          <ol className="m-0 min-w-0 list-none p-0">
            {QUESTIONS.map((x) => (
              <li key={x.q} className="grid grid-cols-1 gap-x-4 gap-y-2 border-t border-[var(--border)] py-4 first:border-t-0 first:pt-0 @min-[20em]:grid-cols-[1.75rem_minmax(0,1fr)] print:py-3">
                <span aria-hidden="true" className="mt-1 block size-6 rounded-[5px] border-2 border-[var(--label-2)] bg-[var(--surface)]" />
                <div className="min-w-0"><p className={H3}>{x.q}</p><p className={`${BODY} mt-1`}>{x.why}</p><div aria-hidden="true" className="hidden print:block"><span className="block h-7 border-b border-[var(--label-2)]" /><span className="block h-7 border-b border-[var(--label-2)]" /></div></div>
              </li>
            ))}
          </ol>
          {origin && <p className="m-0 hidden text-[1rem] print:block">{origin.replace(/^https?:\/\//, "")}/biaya</p>}
        </div>
        <div className="mt-14 print:hidden">
        <Near items={[{ href: "/cara-mulai", label: "Cara mulai", why: "Yang terjadi setelah penawaran disetujui." }, { href: "/tanya-jawab", label: "Tanya jawab", why: "Jawaban singkat, termasuk yang belum aktif." }]} />
        </div>
      </Band>
      <Closing title="Minta penawaran untuk klinik Anda" text="Isi jumlah cabang dan sistem yang dipakai sekarang. Penawaran disiapkan setelah demo." />
    </SiteShell>
  );
}
