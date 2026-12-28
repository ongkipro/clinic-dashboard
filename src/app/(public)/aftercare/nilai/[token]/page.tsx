// The one question on the receipt (AU-growth-vendor-10, PR-78, 0597), on the booking host only: how was the visit, 1 to 5. The link stands on the paper, so the
// page says clinic and branch and nothing about who came or for what. No session, no tracking.
import { MessageCircle } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense, type CSSProperties } from "react";
import { ClinicLine } from "../../../../../components/clinic-line";
import { EdgePage } from "../../../../../components/edge-page";
import { surveyPage } from "../../../../../modules/crm/surveys/surveys";
import { appPool } from "../../../../../modules/org/context/store";
import { waNumber } from "../../../../../modules/public-site/links";
import { siteLogo } from "../../../../../modules/public-site/patient-head";
import "../../../../../styles/site.css";
import { readableAccent } from "../../../../../styles/tokens";
import { ScoreForm } from "./form";

export const metadata: Metadata = { title: "Nilai Kunjungan", robots: { index: false, follow: false }, referrer: "no-referrer" };

const shell = "min-h-dvh bg-[var(--bg-grouped)] px-[min(1rem,4.5vw)] pb-10 pt-[max(env(safe-area-inset-top),32px)] text-[var(--label)] min-[700px]:px-5";
const panel = "mx-auto grid w-full max-w-[640px] grid-cols-[minmax(0,1fr)] gap-6 [overflow-wrap:anywhere]";

async function Content({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const p = await surveyPage(await appPool(), token);
  if (p.state === "not_found") return <EdgePage title="Nilai Kunjungan">Tautan ini tidak dikenali. Pindai lagi kode di struk Anda.</EdgePage>;
  const logo = await siteLogo(await appPool(), p.site_slug);
  if (p.state === "over") return <EdgePage title={p.clinic_name} accent={p.accent} logo={logo}>Waktu memberi nilai untuk kunjungan ini sudah lewat.</EdgePage>;
  if (p.state === "early") return <EdgePage title={p.clinic_name} accent={p.accent} logo={logo}>Nilai bisa diberikan setelah perawatan Anda selesai. Buka lagi tautan ini nanti.</EdgePage>;
  const accent = p.accent && /^#[0-9A-Fa-f]{6}$/.test(p.accent) ? ({ "--tint": readableAccent(p.accent).accent } as CSSProperties) : undefined;
  const wa = waNumber(p.contact);
  return (
    <main className={shell} style={accent} data-patient="">
      <div className={panel}>
        <header className="grid gap-1">
          <ClinicLine name={p.clinic_name} branch={p.branch_name} logo={logo} />
          <h1 className="m-0 text-[min(2rem,11vw)] font-bold leading-tight">{p.state === "answered" ? "Terima Kasih" : "Bagaimana Kunjungan Anda?"}</h1>
        </header>
        <section aria-label="Nilai kunjungan" className="grid min-w-0 content-start gap-4 rounded-[var(--radius-group)] bg-[var(--surface)] p-[min(1rem,4.5vw)]">
          {p.state === "answered" ? <p role="status" className="m-0">Nilai untuk kunjungan ini sudah kami terima.</p> : <ScoreForm token={token} />}
        </section>
        {wa && <a href={`https://wa.me/${wa}`} rel="noopener noreferrer" target="_blank" className="inline-flex min-h-[var(--target)] items-center gap-2 justify-self-start text-tint-ink underline-offset-4 hover:underline"><MessageCircle aria-hidden className="size-4" />Ada yang ingin disampaikan? Hubungi klinik</a>}
      </div>
    </main>
  );
}

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<main className={shell} aria-busy="true"><div className={panel}><div className="h-8 w-2/3 rounded-[var(--radius-field)] bg-[var(--surface-2)]" /><div className="h-40 rounded-[var(--radius-group)] bg-[var(--surface-2)]" /></div></main>}>
      <Content params={params} />
    </Suspense>
  );
}
