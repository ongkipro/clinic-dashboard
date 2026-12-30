// KlinikMu /ajukan-demo on SITE_HOST (HYG-AUDIT-94, RES2-20, §3.3.4; DEC-219): the application form and its thank-you state.
// The form posts to /api/v1/site/ajukan-demo (demo-form.tsx); src/proxy.ts admits Turnstile's loader and frame on this page alone,
// and only with TURNSTILE_SITE_KEY. No analytics or pixel (DEC-219 (3)), no JSON-LD. The thank-you state says what happens next and
// promises no time: no response time is decided. A plain form post comes back here with `galat=`/`kolom=` (never a field value).
// The two drawings of this site are here: beside the form and on the thank-you state (DESIGN.md Illustration).
import type { Metadata } from "next";
import { connection } from "next/server";
import { BeresScene, ResepsiPagiScene } from "../../../components/art/scenes";
import { SiteShell, siteIdentity } from "../_shell";
import { CARD, H1, LINKS, SECONDARY, siteMeta } from "../_site";
import { DemoForm, type FormError, type Galat } from "./demo-form";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  return siteMeta(
    "/ajukan-demo",
    "Ajukan Demo Sistem Klinik Kecantikan untuk 1-5 Cabang - KlinikMu",
    "Ceritakan klinik Anda lewat formulir singkat ini. Tim KlinikMu menghubungi Anda lewat WhatsApp atau email untuk mengatur jadwal demo.",
  );
}

const GALAT: readonly Galat[] = ["verifikasi", "versi", "data", "batas", "gagal"];
const KOLOM = /^[a-z]{3,12}$/;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

const NEXT_STEPS = [
  "Tim KlinikMu membaca pengajuan Anda.",
  "Kami menghubungi Anda lewat WhatsApp, atau email bila Anda mengisinya, untuk mengatur jadwal demo.",
  "Saat demo kami menunjukkan cara kerja KlinikMu dan menjawab pertanyaan Anda, lalu menyiapkan penawaran untuk klinik Anda.",
  "Setelah kontrak, Anda menerima undangan dari tim KlinikMu untuk membuat akun. Data pasien asli baru bisa masuk setelah perjanjian pengolahan data disetujui.",
];

const LEAD = "m-0 mt-4 max-w-[62ch] text-[1.125rem] leading-relaxed text-[var(--label-2)]";

function Steps({ title }: { title: string }) {
  return (
    <section aria-labelledby="pengajuan-berikutnya">
      <h2 id="pengajuan-berikutnya" className="m-0 text-[1.25rem] font-semibold leading-snug">
        {title}
      </h2>
      <ol className="m-0 mt-4 grid list-none grid-cols-1 gap-4 p-0 text-[1.0625rem] leading-relaxed text-[var(--label-2)]">
        {NEXT_STEPS.map((s, i) => (
          <li key={s} className="flex min-w-0 gap-3">
            <span aria-hidden="true" className="inline-flex size-[1.75rem] shrink-0 items-center justify-center rounded-full bg-[var(--tint-soft)] text-[0.875rem] font-semibold tabular-nums text-[var(--tint-ink)]">
              {i + 1}
            </span>
            <span className="min-w-0">{s}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default async function KlinikMuAjukanDemo({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const [identity, q] = await Promise.all([siteIdentity(), searchParams]);

  if (one(q.terkirim) === "1") {
    return (
      <SiteShell active="/ajukan-demo" identity={identity}>
        <div className={`${CARD} @container max-w-[800px] min-[700px]:p-8`}>
          <div className="flex min-w-0 flex-col items-start gap-6 @min-[36rem]:flex-row">
            <BeresScene />
            <div className="max-w-full min-w-0">
              <h1 className="m-0 text-[clamp(1.375rem,7vw,1.75rem)] font-bold leading-tight tracking-tight">Terima kasih, pengajuan Anda sudah kami terima</h1>
              <p className="m-0 mt-3 leading-relaxed text-[var(--label-2)]">
                Kami menghubungi nomor WhatsApp yang Anda tulis di formulir. Bila nomor itu mungkin salah, kirim formulirnya sekali lagi dengan nomor yang benar.
              </p>
              <div className="mt-6">
                <Steps title="Yang terjadi berikutnya" />
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                <a href={LINKS.demo} className={SECONDARY}>
                  Isi Formulir Lagi
                </a>
                <a href={LINKS.home} className={SECONDARY}>
                  Kembali ke Beranda
                </a>
              </div>
            </div>
          </div>
        </div>
      </SiteShell>
    );
  }

  const galat = GALAT.find((g) => g === one(q.galat));
  const kolom = one(q.kolom);
  const initial: FormError = galat ? { galat, kolom: galat === "data" && kolom && KOLOM.test(kolom) ? kolom : null } : null;
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim() || null;
  return (
    <SiteShell active="/ajukan-demo" identity={identity}>
      <h1 className={H1}>Ajukan demo KlinikMu</h1>
      <p className={LEAD}>
        Ceritakan sedikit tentang klinik Anda. Mengirim formulir ini belum membuat akun, kontrak, atau tagihan. Tim KlinikMu menghubungi Anda lewat WhatsApp atau email untuk mengatur jadwal demo.
      </p>
      <div className="mt-8 grid min-w-0 grid-cols-1 items-start gap-8 min-[1000px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] min-[1000px]:gap-12">
        <DemoForm siteKey={siteKey} initial={initial} scene={<BeresScene />} />
        <aside className="grid min-w-0 gap-6 min-[1000px]:sticky min-[1000px]:top-28">
          {/* The drawing hides itself where the column is narrow in its own em (200 % text); its frame goes with it. */}
          <div className="@container max-[999px]:hidden"><div className="hidden rounded-[var(--radius-group)] bg-[var(--surface-2)] px-6 pt-4 @min-[21rem]:block"><div className="@container">
            <ResepsiPagiScene className="mx-auto h-auto w-full max-w-[20rem] @min-[18rem]:h-auto @min-[18rem]:w-full @min-[28rem]:h-auto @min-[28rem]:w-full" />
          </div></div></div>
          <Steps title="Setelah Anda mengirim" />
        </aside>
      </div>
    </SiteShell>
  );
}
