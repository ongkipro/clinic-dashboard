// The one question on the receipt (AU-growth-vendor-10, PR-78, 0597), on the booking host only: how was the visit, 1 to 5. The link stands on the paper, so the
// page says clinic and branch and nothing about who came or for what. No session, no tracking.
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { EdgePage } from "../../../../../components/edge-page";
import { surveyPage } from "../../../../../modules/crm/surveys/surveys";
import { appPool } from "../../../../../modules/org/context/store";
import { patientSite } from "../../../../../modules/public-site/patient-head";
import { ClinicContact, panel, PatientFrame, PatientHead, shell } from "../../_frame";
import { ScoreForm } from "./form";

export const metadata: Metadata = { title: "Nilai Kunjungan", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function Content({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const p = await surveyPage(await appPool(), token);
  if (p.state === "not_found") return <EdgePage title="Nilai Kunjungan">Tautan ini tidak dikenali. Pindai lagi kode di struk Anda.</EdgePage>;
  const site = await patientSite(await appPool(), p.site_slug), logo = site?.logo;
  if (p.state === "over") return <EdgePage title={p.clinic_name} accent={p.accent} logo={logo}>Waktu memberi nilai untuk kunjungan ini sudah lewat.</EdgePage>;
  if (p.state === "early") return <EdgePage title={p.clinic_name} accent={p.accent} logo={logo}>Nilai bisa diberikan setelah perawatan Anda selesai. Buka lagi tautan ini nanti.</EdgePage>;
  return (
    <PatientFrame site={site} head={p}>
      <div className={panel}>
        <header className="grid gap-1">
          <PatientHead site={site} head={p} />
          <h1 className="m-0 text-[min(2rem,11vw)] font-bold leading-tight">{p.state === "answered" ? "Terima Kasih" : "Bagaimana Kunjungan Anda?"}</h1>
        </header>
        <section aria-label="Nilai kunjungan" className="grid min-w-0 content-start gap-4 rounded-[var(--radius-group)] bg-[var(--surface)] p-[min(1rem,4.5vw)]">
          {p.state === "answered" ? <p role="status" className="m-0">Nilai untuk kunjungan ini sudah kami terima.</p> : <ScoreForm token={token} />}
        </section>
        <ClinicContact site={site} contact={p.contact} branch={p.branch_name} ask="Ada yang ingin disampaikan?" words="Ada yang ingin disampaikan? Hubungi klinik" />
      </div>
    </PatientFrame>
  );
}

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<main className={shell} aria-busy="true"><div className={panel}><div className="h-8 w-2/3 rounded-[var(--radius-field)] bg-[var(--surface-2)]" /><div className="h-40 rounded-[var(--radius-group)] bg-[var(--surface-2)]" /></div></main>}>
      <Content params={params} />
    </Suspense>
  );
}
