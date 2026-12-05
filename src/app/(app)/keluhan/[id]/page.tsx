// Keluhan detail (UX-28, PR-43; T-057): one task. A handler of the kind sees the summary, the resolution and the
// notes, and acts: Tangani, Ubah Triase (klinis), Catatan, Selesaikan, Buka Kembali; Jadwalkan Kontrol for the roles
// that book in Jadwal. A flagger outside the handlers sees the status and the history without notes. Time since
// report and time left come from the database clock.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WRITERS as BOOKERS } from "../../jadwal/data";
import { loadDetail } from "../data";
import { NoteForm, ReopenForm, ResolveForm, TakeForm, TriageForm } from "../forms";
import { CATEGORY_LABEL, EVENT_LABEL, KIND_LABEL, left, OUTCOME_LABEL, roleLabel, since, SOURCE_LABEL, STATE, TRIAGE, when } from "../labels";

export const metadata: Metadata = { title: "Keluhan — Clinic Dashboard" };

const muted = "m-0 text-sm text-muted-foreground";
const card = "grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const pair = "grid min-w-0 content-start gap-0.5";

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadDetail(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <><PageTitle title="Keluhan" /><PermissionState object="keluhan" /></>;
  if (d.kind === "not-found" || d.kind === "no-branch") notFound();
  const t = d.task;
  const st = STATE[t.state];
  const open = t.state !== "resolved";
  const flagger = `${t.flagged_by_name}${t.flagged_as ? ` (${roleLabel(t.flagged_as)})` : ""}`;
  return (
    <>
      <Link href="/keluhan" className="inline-flex min-h-[var(--target)] items-center justify-self-start text-[var(--tint)] no-underline">‹ Keluhan</Link>
      <PageTitle title={t.patient_name} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-semibold">{t.patient_mrn} · Keluhan {KIND_LABEL[t.kind]}</span>
        {t.triage && <StatusBadge tone={TRIAGE[t.triage].tone}>{`Triase ${TRIAGE[t.triage].label}`}</StatusBadge>}
        {t.category && <StatusBadge tone="neutral">{CATEGORY_LABEL[t.category]}</StatusBadge>}
        {t.overdue && <StatusBadge tone="danger">Lewat target</StatusBadge>}
        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
      </div>
      <section aria-label="Ringkasan" className={card}>
        <dl className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-3 min-[700px]:grid-cols-2">
          <div className={pair}><dt className={muted}>Cabang</dt><dd className="m-0">{t.branch_name}</dd></div>
          <div className={pair}>
            <dt className={muted}>Dilaporkan</dt>
            <dd className="m-0 [overflow-wrap:anywhere]">{`${when(t.created_at)} (${since(t.created_at, d.nowMs)}) · oleh ${flagger} · dari ${SOURCE_LABEL[t.source].toLowerCase()}`}</dd>
          </div>
          <div className={pair}>
            <dt className={muted}>Target respons</dt>
            <dd className={`m-0 ${open ? (t.overdue ? "text-[var(--danger)]" : "text-[var(--warning)]") : ""}`}>
              {open ? `${when(t.due_at)} · ${left(t.due_at, d.nowMs)}` : when(t.due_at)}
            </dd>
          </div>
          <div className={pair}>
            <dt className={muted}>Ditangani oleh</dt>
            <dd className={`m-0 ${t.assigned_to_name ? "" : "text-[var(--label-2)]"}`}>{t.assigned_to_name ?? "Belum ada"}</dd>
          </div>
          {t.resolved_at && <div className={pair}><dt className={muted}>Selesai</dt><dd className="m-0">{when(t.resolved_at)}</dd></div>}
          <div className={pair}>
            <dt className={muted}>Pasien</dt>
            <dd className="m-0"><Link href={`/pasien/${t.patient_id}`} className="inline-flex min-h-[var(--target)] items-center text-[var(--tint)] [overflow-wrap:anywhere]">{`${t.patient_name} · ${t.patient_mrn}`}</Link></dd>
          </div>
          {t.content && <div className={`${pair} min-[700px]:col-span-2`}><dt className={muted}>Keluhan</dt><dd className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{t.summary}</dd></div>}
          {t.content && t.resolution_outcome && (
            <div className={`${pair} min-[700px]:col-span-2`}><dt className={muted}>Hasil</dt><dd className="m-0 [overflow-wrap:anywhere]">{`${OUTCOME_LABEL[t.resolution_outcome]}: ${t.resolution_note}`}</dd></div>
          )}
        </dl>
        {!t.content && <p className={muted}>Isi keluhan dan penanganannya hanya terlihat oleh tim yang menangani.</p>}
      </section>
      {t.handler && (
        <section aria-label="Penanganan" className={card}>
          <h2 className="m-0 text-base font-semibold text-foreground">Penanganan</h2>
          {/* Forms stay mounted across state changes so each result shows (T-054 lesson). One prominent action: Tangani
              while the complaint is new (Selesaikan stays available, secondary: the database lets a handler resolve an open
              task and records them as its handler), Selesaikan once someone handles it. */}
          <TakeForm ctx={d.ctx} task={t.id} open={t.state === "open"} />
          {t.kind === "klinis" && <TriageForm ctx={d.ctx} task={t.id} current={t.triage!} open={open} />}
          <NoteForm ctx={d.ctx} task={t.id} />
          <ResolveForm ctx={d.ctx} task={t.id} kind={t.kind} done={t.state === "resolved"} prominent={t.state === "in_progress"} />
          <ReopenForm ctx={d.ctx} task={t.id} open={t.state === "resolved"} />
          {/* Jadwalkan Kontrol (UX-28) for the roles that book in Jadwal; the patient is preselected there. */}
          {open && BOOKERS.includes(d.role) && (
            <Link href={`/jadwal?aksi=baru&pasien=${t.patient_id}`} className={`${buttonVariants({ variant: "outline", size: "default" })} justify-self-start no-underline`}>Jadwalkan Kontrol</Link>
          )}
        </section>
      )}
      <section aria-label="Riwayat" className={card}>
        <h2 className="m-0 text-base font-semibold text-foreground">Riwayat</h2>
        <ol className="m-0 grid min-w-0 list-none gap-3 p-0">
          {t.events.map((e) => (
            <li key={e.id} className="grid min-w-0 content-start gap-1">
              <span className="font-semibold">{EVENT_LABEL[e.kind]}</span>
              <span className={muted}>{`${when(e.created_at)}${e.actor_name ? ` · ${e.actor_name}` : " · sistem"}`}</span>
              {e.note && <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{e.note}</span>}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

export default function KeluhanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
