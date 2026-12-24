// Insiden detail (UX-28 ▸ Insiden, 17:188, PR-82; T-068): what was reported, the officer, investigation and root cause,
// the reporting determination (recipient and deadline as the clinic verified them) and submission evidence, the
// corrective action and closure, and the history. The facility head handles in order, from the page header: Tangani → Investigasi →
// Keputusan Pelaporan → Tutup, with the outside reports in their own section ("Investigasi belum selesai" until it is). A reporter sees the state only.
import type { Metadata } from "next";
import { Printer, ShieldAlert, UserRound } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { splitName } from "../../../../../components/shell/sidebar";
import { PersonCell } from "../../../../../components/templates/person";
import { DetailPage, PageTitle } from "../../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import { BlockedState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { loadIncident } from "../data";
import { CloseForm, DetermineForm, InvestigateForm, TakeForm } from "../forms";
import { ReportsSection } from "../reports-section";
import { PRINTERS, READERS, CLASS_LABEL, day, EVENT, roleLabel, STATE, when, WIDE } from "../labels";

export const metadata: Metadata = { title: "Insiden" };
const TITLE = "Insiden Keselamatan Pasien";
const dl = "m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4";

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 text-sm [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadIncident(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <><PageTitle title={TITLE} /><PermissionState object="insiden keselamatan pasien" page="/keluhan/insiden" roles={[...READERS] as Role[]} role={d.role} /></>;
  if (d.kind !== "ok") notFound();
  const i = d.incident;
  const p = { ctx: d.ctx, incident: i.id };
  const full = i.officer_name !== undefined || i.investigation !== undefined || i.state === "reported" && i.can_handle;
  const undecided = i.report_required === undefined;
  const unsent = Boolean(i.open_reports); // a reminder only: the incident closes without the number (CLINICAL-29, 0227)
  const working = i.can_handle && i.state === "investigating";
  // what still stands before Tutup Insiden, in the order of the work
  const next = !working ? null : !i.investigated_at ? ["Investigasi belum selesai", "Catat hasil investigasi dan akar masalahnya sebelum menutup insiden"]
    : undecided ? ["Keputusan pelaporan belum dicatat", "Catat apakah insiden perlu dilaporkan ke pihak luar sebelum menutup insiden"]
    : null;
  const report = (
    <dl className={dl}>
      <Fact label="Ringkasan" value={i.summary} />
      <Fact label="Tindakan segera" value={i.immediate_response} />
    </dl>
  );
  const reporter = roleLabel(i.reported_as);
  const people = (
    <dl className={dl}>
      <Fact label="Pelapor" value={<span className="mt-1 block"><PersonCell name={i.reported_name} role={reporter} detail={reporter} /></span>} />
      <Fact label="Dilaporkan" value={when(i.reported_at)} />
      {i.officer_name && <Fact label="Petugas penanggung jawab" value={<span className="mt-1 block"><PersonCell name={i.officer_name} /></span>} />}
    </dl>
  );
  const patient = i.patient_name ? `${i.patient_name} · ${i.patient_mrn}` : i.has_patient ? "Tercatat (tidak ditampilkan untuk peran ini)" : "Tanpa pasien";
  const handling = (
    <dl className={dl}>
      {!i.officer_name && <Fact label="Petugas penanggung jawab" value="Belum ditangani" />}
      {i.closed_at && <Fact label="Ditutup" value={when(i.closed_at)} />}
      {(i.investigation || i.officer_name && !i.investigated_at) && <Fact label="Hasil investigasi" value={i.investigation ?? "Belum dicatat"} />}
      {i.root_cause && <Fact label="Akar masalah" value={i.root_cause} />}
      {i.reviewer_name && <Fact label="Dokter lain yang meninjau" value={i.reviewer_name} />}
      {!undecided && <Fact label="Keputusan pelaporan" value={i.report_required ? `Dilaporkan ke ${i.report_recipient}, paling lambat ${day(i.report_due_on!)}` : i.reports?.some((l) => !l.withdrawn_at) ? "Semula tidak perlu dilaporkan. Laporan ke luar ditambahkan kemudian." : "Tidak perlu dilaporkan ke pihak luar"} />}
      {i.corrective_action && <Fact label="Tindakan korektif" value={i.corrective_action} />}
    </dl>
  );
  return (
    <DetailPage as="section" avatar={<ShieldAlert />} title={`${CLASS_LABEL[i.classification].long} (${CLASS_LABEL[i.classification].short})`}
      back={{ label: TITLE, href: WIDE.has(d.ctx.r) ? `/keluhan/insiden?cabang=${i.branch_id}` : "/keluhan/insiden" }} status={{ tone: STATE[i.state].tone, label: STATE[i.state].label }}
      facts={[["Waktu kejadian", when(i.occurred_at)], ["Pasien", patient], ...(i.treatment ? [["Tindakan", i.treatment] as [string, React.ReactNode]] : []), ...(i.late ? [["Pelaporan", "Terlambat, lebih dari 2x24 jam"] as [string, React.ReactNode]] : [])]}
      secondary={[
        ...(PRINTERS.has(d.ctx.r) ? [{ label: "Cetak", href: `/keluhan/insiden/${i.id}/cetak`, icon: <Printer /> }] : []),
        ...(i.patient_name && i.patient_id ? [{ label: "Data Pasien", href: `/pasien/${i.patient_id}`, icon: <UserRound /> }] : []),
      ]}
      actionSlot={i.can_handle && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {i.state === "reported" && <TakeForm {...p} />}
          {working && undecided && <div className="grid min-w-0"><DetermineForm {...p} prominent={Boolean(i.investigated_at)} /></div>}
          {working && !i.investigated_at && <div className="grid min-w-0"><InvestigateForm {...p} needsReviewer={i.needs_reviewer} /></div>}
          {working && !next && <div className="grid min-w-0"><CloseForm {...p} /></div>}
        </div>
      )}
      sections={[{ id: "laporan", label: "Laporan", content: report }, ...(full ? [{ id: "penanganan", label: "Penanganan", content: handling }] : []), ...(i.reports && (i.reports.length > 0 || i.can_add_report) ? [{ id: "laporan-luar", label: "Laporan ke luar", content: <ReportsSection incident={i} ctx={d.ctx} /> }] : []), { id: "petugas", label: "Pelapor dan petugas", content: people, side: true }]}
      timeline={i.events.map((e) => ({ at: e.at, label: EVENT[e.kind], detail: `${splitName(e.actor_name, roleLabel(e.actor_as))[0]} (${roleLabel(e.actor_as)})` }))}>
      {next && <BlockedState reason={next[0]} unblock={next[1]} />}
      {full && unsent && <p role="status" className="m-0 text-sm text-warning">Ada laporan ke luar yang belum dikirim atau belum ada nomornya. Insiden tetap dapat ditutup.</p>}
    </DetailPage>
  );
}

export default function InsidenDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Announcer>
      <Announcement />
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </Announcer>
  );
}
