// Keluhan detail (UX-28, PR-43; T-057): one task. A handler of the kind sees the summary, the resolution and the
// notes, and acts: Tangani (page header), Ubah Triase (klinis), Catatan, Selesaikan, Buka Kembali; Jadwalkan Kontrol for the roles
// that book in Jadwal. A flagger outside the handlers sees the status and the history without notes. Time since
// report and time left come from the database clock.
import type { Metadata } from "next";
import { CalendarPlus, TicketPercent, UserRound } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PersonCell } from "../../../../components/templates/person";
import { DetailPage } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WRITERS as BOOKERS } from "../../jadwal/data";
import { loadDetail } from "../data";
import { Contacts, Photos, Subject } from "../followed-view";
import { IncidentQuestion } from "../insiden/question";
import { Emergency } from "../triage";
import { NoteForm, ReopenForm, ResolveForm, TakeForm, TriageForm } from "../forms";
import { CATEGORY_LABEL, dayName, DOCTORS, EVENT_LABEL, FLAGGERS, KIND_LABEL, left, OUTCOME_LABEL, overdueBy, roleLabel, since, SOURCE_LABEL, STATE, TRIAGE, when } from "../labels";

export const metadata: Metadata = { title: "Keluhan" };

const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <dt className={muted}>{label}</dt>
      <dd className="m-0 text-sm [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadDetail(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Keluhan" object="keluhan" page="/keluhan" role={d.role} />;
  if (d.kind === "not-found" || d.kind === "no-branch") notFound();
  const t = d.task;
  const st = STATE[t.state];
  const open = t.state !== "resolved";
  const complaint = t.content ? (
    <dl className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Fact label="Isi keluhan"><span className="whitespace-pre-wrap">{t.summary}</span></Fact>
      {t.resolution_outcome && <Fact label="Hasil penanganan">{`${OUTCOME_LABEL[t.resolution_outcome]}: ${t.resolution_note}`}</Fact>}
      {d.control === "book" && <Fact label="Berikutnya"><Button asChild variant="outline" className="mt-1"><Link href={`/jadwal/baru?pasien=${t.patient_id}`} className="no-underline">Jadwalkan Kontrol</Link></Button></Fact>}
      {d.control === "room" && <Fact label="Berikutnya"><Button asChild variant="outline" className="mt-1"><Link href={`/ruang/${t.visit_id}`} className="no-underline">Minta Jadwal Kontrol</Link></Button></Fact>}
      {d.control === "ask" && <Fact label="Berikutnya">Beri tahu front office untuk membuat janjinya di Jadwal.</Fact>}
    </dl>
  ) : <p className="m-0 text-sm text-muted-foreground">Isi keluhan dan penanganannya hanya terlihat oleh tim yang menangani.</p>;
  const report = (
    <dl className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Fact label="Pelapor"><span className="mt-1 block"><PersonCell name={t.flagged_by_name} role={roleLabel(t.flagged_as) || undefined} detail={roleLabel(t.flagged_as) || undefined} /></span></Fact>
      <Fact label="Dilaporkan">{`${when(t.created_at, d.tz)} (${since(t.created_at, d.nowMs)})`}</Fact>
      <Fact label="Asal laporan">{SOURCE_LABEL[t.source]}</Fact>
      <Fact label="Cabang">{t.branch_name}</Fact>
      {t.received_branch_name && <Fact label="Dilaporkan di">{t.received_branch_name}</Fact>}
      {t.resolved_at && <Fact label="Selesai">{when(t.resolved_at, d.tz)}</Fact>}
    </dl>
  );
  // Rulebook 114: a complaint that was ever MERAH is closed by a doctor; KUNING by others after a doctor wrote about it (the database decides).
  const doctor = DOCTORS.has(d.role);
  const waits = t.kind !== "klinis" || doctor || !open ? null
    : t.was_red ? "Keluhan yang pernah merah hanya diselesaikan oleh dokter. Tulis catatan Anda, lalu minta dokter menyelesaikannya."
    : t.triage === "kuning" ? "Keluhan kuning dapat diselesaikan setelah dokter menulis catatan di sini." : null;
  // Forms stay mounted across the state change they make, so each result shows (T-054 lesson); a solved complaint shows the last one only. One prominent action: Tangani in the header while the
  // complaint is new (Selesaikan stays available, secondary: the database lets a handler resolve an open task and records them as its
  // handler), Selesaikan once someone handles it.
  const handling = (
    <div className="@container min-w-0">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 @min-[48em]:grid-cols-2">
        <div className="grid min-w-0 content-start gap-6">
          <NoteForm ctx={d.ctx} task={t.id} />
          {t.kind === "klinis" && open && <TriageForm folded ctx={d.ctx} task={t.id} current={t.triage!} doctor={doctor} />}
        </div>
        <div className="grid min-w-0 content-start gap-6">
          {waits && <p className="m-0 text-sm text-muted-foreground">{waits}</p>}
          {!(waits && t.was_red) && <ResolveForm ctx={d.ctx} task={t.id} kind={t.kind} triage={t.triage} done={!open} prominent={t.state === "in_progress"}
            today={d.followed.today} tries={d.followed.unreached} said={d.followed.contacts.find((c) => c.better)?.better === "ya" ? "ya" : ""} />}
          <ReopenForm ctx={d.ctx} task={t.id} open={!open} />
        </div>
      </div>
    </div>
  );
  const history = (
    <ol className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
      {t.events.map((e) => (
        <li key={e.id} className="grid min-w-0 content-start gap-0.5 py-3 first:pt-0 last:pb-0">
          <span className="text-sm font-medium">{`${EVENT_LABEL[e.kind]}${e.triage && e.kind === "triaged" ? ` menjadi ${TRIAGE[e.triage].label.toLowerCase()}` : ""}`}</span>
          {e.note && <span className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{e.note}</span>}
          <span className={muted}>{`${when(e.created_at, d.tz)}${e.actor_name ? ` · ${e.actor_name}` : " · sistem"}`}</span>
        </li>
      ))}
    </ol>
  );
  return (
    <DetailPage as="section" avatar title={t.patient_name} back={{ label: "Keluhan", href: "/keluhan" }}
      subtitle={`${t.patient_mrn} · Keluhan ${KIND_LABEL[t.kind]}`} status={{ tone: st.tone, label: st.label }}
      facts={[
        ...(t.triage ? [["Triase", <StatusBadge key="t" tone={TRIAGE[t.triage].tone}>{TRIAGE[t.triage].label}</StatusBadge>] as [string, React.ReactNode]] : []),
        ...(t.category ? [["Kategori", CATEGORY_LABEL[t.category]] as [string, React.ReactNode]] : []),
        ["Target respons", <span key="r" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{when(t.due_at, d.tz)}{t.overdue ? <StatusBadge tone="danger">{overdueBy(t.due_at, d.nowMs)}</StatusBadge> : open && <span className="font-normal text-muted-foreground">{left(t.due_at, d.nowMs)}</span>}</span>],
        ...(d.followed.next_on ? [["Hubungi lagi", <span key="h" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{dayName(d.followed.next_on)}{d.followed.next_late && <StatusBadge tone="danger">Terlewat</StatusBadge>}</span>] as [string, React.ReactNode]] : []),
        ["Ditangani oleh", t.assigned_to_name ?? "Belum ada"],
      ]}
      actionSlot={t.handler && open && <TakeForm ctx={d.ctx} task={t.id} open={t.state === "open"} />}
      secondary={[
        // Jadwalkan Kontrol (UX-28) for the roles that book in Jadwal; the patient is preselected there.
        ...(t.handler && open && BOOKERS.includes(d.role) ? [{ label: "Jadwalkan Kontrol", href: `/jadwal/baru?pasien=${t.patient_id}`, icon: <CalendarPlus /> }] : []),
        ...(["owner", "manager"].includes(d.role) ? [{ label: "Beri Voucher", href: `/pasien/${t.patient_id}?bagian=voucher#beri-voucher`, icon: <TicketPercent /> }] : []),
        { label: "Data Pasien", href: `/pasien/${t.patient_id}`, icon: <UserRound /> },
      ]}
      sections={[
        { id: "ringkasan", label: "Keluhan", content: complaint },
        // the order of the work: ask the patient, write down and treat, finish
        { id: "kontak", label: "Kontak dengan pasien", content: <Contacts d={d} /> },
        ...(t.handler ? [{ id: "penanganan", label: "Penanganan", content: handling }] : []),
        ...(!t.handler && t.kind === "klinis" && open && t.triage !== "merah" && FLAGGERS.has(d.role) ? [{ id: "triase", label: "Keadaan memburuk", content: <TriageForm ctx={d.ctx} task={t.id} current={t.triage!} doctor={false} /> }] : []),
        ...(t.kind === "klinis" ? [{ id: "foto", label: "Foto", content: <Photos d={d} /> }] : []),
        ...(d.followed.can_subject || d.followed.subject ? [{ id: "terkait", label: "Terkait", content: <Subject d={d} />, side: true }] : []),
        { id: "laporan", label: "Laporan", content: report, side: true },
        { id: "riwayat", label: "Riwayat", content: history, side: true },
      ]}>
      {open && t.kind === "klinis" && t.triage === "merah" && <Emergency />}
      {t.handler && t.state === "open" && <BlockedState reason="Belum ada yang menangani" unblock="Tekan Tangani untuk mencatat Anda sebagai penanggung jawabnya" />}
      {t.handler && t.kind === "klinis" && t.triage === "merah" && t.branch_id === d.ctx.b && <Suspense fallback={null}><IncidentQuestion task={t.id} /></Suspense>}
    </DetailPage>
  );
}

export default function KeluhanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingList rows={4} record />}>
      <Body params={params} />
    </Suspense>
  );
}
