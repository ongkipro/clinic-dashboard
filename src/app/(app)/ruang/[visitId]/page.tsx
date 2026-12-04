// Ceklis Tindakan (UX-9, 19:103-104; T-064): header (patient with birth date and allergy cautions for the identity
// check, room, timer, treatment, VisitTrack); per item either "Sebelum mulai" (identity, consent/payment/exam
// readiness from the database, materials, performer → Mulai), or the running execution (stage stepper, Jeda/Lanjut,
// Bahan Tambahan, Usul Tindakan Tambahan, Selesai Tindakan with four outcomes and material deviations only), or the
// recorded outcome. The timer end never completes anything. Controls keep the 52 px clinical size (UI-4).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FocusMode } from "../../../../components/shell/shell";
import { PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { VisitTrack } from "../../../../components/visit-track/visit-track";
import { STAGES, type TreatmentView } from "../../../../modules/treatment/treatment";
import { isNegated } from "../../pemeriksaan/labels";
import { loadDetail } from "../data";
import { ExtraMaterialForm, FinishForm, OpenRequestForm, StageTimer, StartForm, TimerControls } from "../forms";
import { BLOCKER_LABEL, CLINICAL_LINK, OUTCOME_LABEL, STAGE_LABEL, STATE_LABEL } from "../labels";
import { track } from "../track";

export const metadata: Metadata = { title: "Ceklis Tindakan — Clinic Dashboard" };

const card = "grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const muted = "m-0 text-sm text-muted-foreground";
const when = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
// A birth date is a calendar date: format it in UTC so no time zone shifts the day.
const birth = (iso: string | null) => (iso ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : null);
const alertBadge = "max-w-full items-start whitespace-normal text-left [overflow-wrap:anywhere]";

// The materials of an item for the finish sheet: per request line still open on the item (T-062 ledger).
// D-23: treatment_get (0144) names each open vial's item, unit and batch; the module type does not list them yet.
function linesOf(view: TreatmentView, planItem: string, linked: string | null) {
  return view.material_requests
    .filter((r) => r.state === "issued" && (r.id === linked || r.plan_item_id === planItem))
    .flatMap((r) => r.lines.map((l) => ({
      request: r.id, item: l.item_id, name: l.name, unit: l.unit,
      issued: l.batches.reduce((t, b) => t + b.issued, 0), open: l.batches.reduce((t, b) => t + b.free, 0),
    })));
}

// The issued, unconsumed requests an item may link at Mulai: its own first, then visit-level ones, never one already
// linked to another item's execution (impl review 8f69b344 note).
function startable(view: TreatmentView, planItem: string) {
  const linked = new Set(view.items.map((x) => x.execution?.material_request_id).filter(Boolean));
  return view.material_requests
    .filter((r) => r.state === "issued" && !r.consumed_at && !linked.has(r.id) && (r.plan_item_id === planItem || r.plan_item_id === null))
    .sort((a, b) => Number(b.plan_item_id === planItem) - Number(a.plan_item_id === planItem))
    .map((r) => ({ id: r.id, name: r.room_depot }));
}

// The open (not yet issued) requests that hold this item's finish (treatment_requests: its own or the linked one). A
// request the pharmacist made on Siapkan is issued there, never cancelled here: its selection could not be prepared again.
function waiting(view: TreatmentView, planItem: string, linked: string | null) {
  return view.material_requests
    .filter((r) => r.state === "open" && (r.id === linked || r.plan_item_id === planItem))
    .map((r) => ({ id: r.id, own: r.requested_as !== "pharmacist", label: r.lines.map((l) => `${l.name} ${l.requested} ${l.unit}`).join(", ") }));
}

async function Body({ params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  const d = await loadDetail(visitId);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || d.kind === "no-branch") return <PermissionState object="ruang tindakan" />;
  if (d.kind === "not-found") notFound();
  const v = d.view;
  const t = track({ steps: v.visit.steps, closed: v.visit.closed, blocker: v.visit.blocker });
  const running = v.items.find((i) => i.execution && i.execution.state !== "finished");
  const roomName = (id: string | null | undefined) => v.rooms.find((r) => r.id === id)?.name;
  const born = birth(v.patient.birth_date);
  return (
    <>
      <PageTitle title={v.patient.name} />
      <header aria-label="Ringkasan tindakan" className="grid min-w-0 gap-2">
        {/* What the identity check compares (name and birth date) and the allergy cautions, before anything starts. */}
        <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{[v.patient.mrn, born ? `Lahir ${born}` : "Tanggal lahir belum tercatat"].join(" · ")}</p>
        <div aria-label="Alergi pasien" className="flex min-w-0 flex-wrap items-center gap-2">
          {d.cautions === null ? <StatusBadge tone="warning" className={alertBadge}>Alergi belum dapat ditampilkan · tanyakan ke pasien</StatusBadge>
            : d.cautions.length === 0 ? <StatusBadge tone="neutral">Tidak ada alergi tercatat</StatusBadge>
            : d.cautions.map((c) => (
              <StatusBadge key={c.factId} tone={isNegated(c.value) ? "neutral" : "danger"} className={alertBadge}>
                {`Alergi: ${c.value}${c.provenance === "clinician_verified" ? " (diverifikasi)" : " (belum diverifikasi)"}`}
              </StatusBadge>
            ))}
        </div>
        {running && <p className={muted}>{`${roomName(running.execution!.room_id) ?? "Ruang belum ditentukan"} · ${running.name} · ${STAGE_LABEL[running.execution!.stage]}`}</p>}
        {running && <StageTimer stageStartedAt={running.execution!.stage_started_at} pausedAt={running.execution!.paused_at} serverNow={v.now} />}
        {t.blocker ? <VisitTrack states={t.states} blocker={t.blocker} /> : <VisitTrack states={t.states} />}
      </header>
      {v.visit.closed && <BlockedState reason="Kunjungan sudah ditutup" unblock="Tindakan baru dicatat pada kunjungan berikutnya" />}
      {v.items.length === 0 && <p className={muted}>Belum ada item rencana tindakan untuk pasien ini.</p>}
      {v.items.map((i) => {
        const e = i.execution;
        return (
          <section key={i.plan_item_id} aria-label={i.name} className={card}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="m-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{i.name}</h2>
              {!e && <StatusBadge tone={i.blockers.length ? "blocked" : "neutral"}>{i.blockers.length ? "Belum siap" : "Siap dimulai"}</StatusBadge>}
              {e && e.state !== "finished" && <StatusBadge tone="warning">{`${STATE_LABEL[e.state]} · ${STAGE_LABEL[e.stage]}`}</StatusBadge>}
              {e?.state === "finished" && e.outcome && <StatusBadge tone={e.counted ? "success" : "locked"}>{OUTCOME_LABEL[e.outcome]}</StatusBadge>}
            </div>
            {!e && i.blockers.length > 0 && (
              // long words ("ditandatangani") at 200 % text must wrap inside the card (overflow-wrap is inherited)
              <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                <BlockedState reason={i.blockers.map((b) => BLOCKER_LABEL[b] ?? b).join("; ")} unblock="Dokter, kasir, atau front office menyelesaikannya lebih dulu" />
                {/* The consent may be captured by the nurse too (DEC-065): the blocker links to its page. */}
                {i.blockers.some((b) => CLINICAL_LINK[b]) && (d.role === "doctor" || d.role === "nurse") && (
                  <Link href={`/persetujuan-tindakan/${v.visit.id}`} className="inline-flex min-h-[var(--target-clinical)] items-center justify-self-start font-semibold text-[var(--tint)]">Buka Persetujuan Tindakan</Link>
                )}
              </div>
            )}
            {!e && !v.visit.closed && (
              <StartForm ctx={d.ctx} visit={v.visit.id} item={{ id: i.plan_item_id, name: i.name }} performers={i.performers} supervisors={v.supervisors}
                assistants={v.assistants} rooms={v.rooms} blockers={i.blockers} me={d.staffId}
                requests={startable(v, i.plan_item_id)} />
            )}
            {e && e.state !== "finished" && (
              <>
                <p className={muted}>{`Mulai ${when(e.started_at)}${e.state === "paused" ? " · dijeda" : ""}`}</p>
                <ol aria-label="Tahap" className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0">
                  {STAGES.map((s) => (
                    <li key={s} aria-current={s === e.stage ? "step" : undefined}
                      className={`rounded-full px-3 py-1 text-sm ${s === e.stage ? "bg-[var(--tint)] text-[var(--on-tint)]" : STAGES.indexOf(s) < STAGES.indexOf(e.stage) ? "bg-[var(--success-soft)] text-[var(--success)]" : "bg-[var(--neutral-soft)] text-[var(--label-2)]"}`}>
                      {STAGE_LABEL[s]}
                    </li>
                  ))}
                </ol>
                <TimerControls ctx={d.ctx} execution={e.id} stage={e.stage} paused={e.state === "paused"} stages={STAGES} />
                <div className="flex min-w-0 flex-wrap items-start gap-2">
                  <ExtraMaterialForm ctx={d.ctx} visit={v.visit.id} item={i.plan_item_id} depots={v.room_depots} stock={v.stock_items} />
                  <Link href={`/permintaan/baru?visit=${v.visit.id}`} className="inline-flex min-h-[var(--target-clinical)] items-center px-5 font-semibold text-[var(--tint)]">Usul Tindakan Tambahan</Link>
                </div>
                {waiting(v, i.plan_item_id, e.material_request_id).map((r) => (
                  <div key={r.id} className="grid min-w-0 gap-2 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <StatusBadge tone="warning">Menunggu apoteker</StatusBadge>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{r.label}</span>
                    </div>
                    <p className={muted}>Simpan Hasil menunggu sampai apoteker mengeluarkan bahan ini di Siapkan, atau permintaan dibatalkan.</p>
                    {r.own && <OpenRequestForm ctx={d.ctx} request={r.id} label={r.label} />}
                  </div>
                ))}
                <FinishForm ctx={d.ctx} execution={e.id} lines={linesOf(v, i.plan_item_id, e.material_request_id)} />
              </>
            )}
            {e?.state === "finished" && (
              <p className={muted}>{`Selesai ${when(e.finished_at!)}${e.stop_reason ? ` · ${e.stop_reason}` : ""}`}</p>
            )}
          </section>
        );
      })}
      {v.open_vials.length > 0 && (
        <section aria-label="Vial terbuka di ruang" className={card}>
          <h2 className="m-0 text-base font-semibold text-foreground">Sisa vial di ruang</h2>
          <ul className="m-0 grid gap-1 pl-5">
            {v.open_vials.map((o) => (
              <li key={`${o.batch_id}:${o.depot_id}`} className="[overflow-wrap:anywhere]">
                {`${o.item_name ?? "Vial"}${o.batch_no ? ` · batch ${o.batch_no}` : ""} · ${o.remaining}${o.unit ? ` ${o.unit}` : ""} tersisa · pakai sebelum ${when(o.use_by)}${o.disposal_pending ? " · dibuang, menunggu persetujuan" : o.lapsed ? " · lewat batas pakai" : ""}`}
              </li>
            ))}
          </ul>
          {/* HYG-AUDIT-45: the room roles cannot waste stock; the pharmacist does (Buang Sisa Vial on the item page of Stok). */}
          <p className={muted}>Sisa vial yang lewat batas pakai atau tidak dipakai lagi dibuang oleh apoteker cabang ini dengan saksi di Stok › Item › Buang Sisa Vial (langsung bila lewat batas pakai dan bernilai kecil, selain itu setelah persetujuan kedua). Beri tahu apoteker.</p>
        </section>
      )}
      <Link href="/ruang" className="inline-flex min-h-[var(--target-clinical)] items-center justify-self-start font-semibold text-[var(--tint)]">Kembali ke Ruang Tindakan</Link>
    </>
  );
}

export default function CeklisPage({ params }: { params: Promise<{ visitId: string }> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* H-23 / NAV-7: the sidebar starts as the 48 px rail below 1440 px on the treatment checklist. */}
      <FocusMode />
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
