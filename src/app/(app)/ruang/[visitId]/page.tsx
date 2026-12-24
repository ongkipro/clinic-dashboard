// Ceklis Tindakan (UX-9, 19:103-104; T-064): header (patient with birth date and allergy cautions for the identity
// check, room, timer, treatment, VisitTrack); per item either "Sebelum mulai" (identity, consent/payment/exam
// readiness from the database, materials, performer → Mulai), or the running execution (stage stepper, Jeda/Lanjut,
// Bahan Tambahan, Usul Tindakan Tambahan, Selesai Tindakan with four outcomes and material deviations only), or the
// record of what was done: performer, materials with batch, the signed note, aftercare and the control visit (record-sections.tsx). The timer end never completes anything. Controls keep the 52 px clinical size (UI-4).
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FocusMode } from "../../../../components/shell/shell";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { visitLinks } from "../../../../components/templates/visit-links";
import { Button } from "../../../../components/ui/button";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { VisitTrack } from "../../../../components/visit-track/visit-track";
import { packageLine } from "../../../../modules/packages/sessions-left";
import { STAGES, type TreatmentView } from "../../../../modules/treatment/treatment";
import { ALERT_PAIR, CautionBox, CLINICAL_CARD, Section } from "../../pemeriksaan/section";
import { MediaPanel } from "../../pemeriksaan/_media/panel";
import { AddAllergy } from "../../pemeriksaan/_alergi/forms";
import { CurrentMedicines, MedicinesLoading } from "../../pemeriksaan/current-medicines";
import { loadDetail } from "../data";
import { ExtraMaterialForm, FinishForm, OpenRequestForm, StageTimer, StartForm, TimerControls } from "../forms";
import { BLOCKER_LABEL, CLINICAL_CONTROL, CLINICAL_LINK, OUTCOME_LABEL, ROOM_BUTTONS, STAGE_LABEL, STATE_LABEL } from "../labels";
import { FreeCareMark } from "../free-care";
import { KitNotice } from "../kit-notice";
import { NoBranch } from "../no-branch";
import { VisitRoomForm } from "../record-forms";
import { FinishedRecord, loadRecord } from "../record-sections";
import { hasAuthenticator } from "../step-up";
import { batchText, withChoice } from "../record-text";
import { MinorNote } from "../../persetujuan-tindakan/minor-note";
import { EarlyReason, IntervalNotes, loadIntervals } from "../intervals";
import { Advice, Confirmed, DeviceDue, DeviceLines, FillerRescue, loadNotes, SameVisitOrder, StartNotes } from "../room-notes";
import { loadPoints, TreatmentPoints } from "../points";
import { track } from "../track";
import { REPORT_DEVICE } from "../../logbook/alat/link";
import { VialNotices } from "./vial";

export const metadata: Metadata = { title: "Ceklis Tindakan" };

const muted = "m-0 text-sm text-muted-foreground";
const when = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
// A birth date is a calendar date: format it in UTC so no time zone shifts the day.
const birth = (iso: string | null) => (iso ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : null);

// The materials of an item for the finish sheet: per request line still open on the item (T-062 ledger).
// D-23: treatment_get (0144) names each open vial's item, unit and batch; the module type does not list them yet.
function linesOf(view: TreatmentView, planItem: string, linked: string | null) {
  return view.material_requests
    .filter((r) => r.state === "issued" && (r.id === linked || r.plan_item_id === planItem))
    .flatMap((r) => r.lines.map((l) => ({
      request: r.id, item: l.item_id, name: l.name, unit: l.unit,
      issued: l.batches.reduce((t, b) => t + b.issued, 0), open: l.batches.reduce((t, b) => t + b.free, 0), batches: batchText(l.batches),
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

// The open vials past their use-by among the materials of this item: a finish that counts them is refused (vial_lapsed), so the item says it first.
function lapsedVials(view: TreatmentView, planItem: string, linked: string | null) {
  const batches = new Set(view.material_requests.filter((r) => r.state === "issued" && (r.id === linked || r.plan_item_id === planItem)).flatMap((r) => r.lines.flatMap((l) => l.batches.map((b) => b.batch_id))));
  return view.open_vials.filter((o) => o.lapsed && batches.has(o.batch_id));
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
  if (d.kind === "forbidden") return <ListPage as="section" title="Ceklis Tindakan" back={{ label: "Ruang Tindakan", href: "/ruang" }} state={{ kind: "permission", object: "ruang tindakan", page: "/ruang", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Ceklis Tindakan" />;
  if (d.kind === "not-found") notFound();
  const v = d.view;
  const notes = v.items.length > 0 ? await loadNotes(v.visit.id) : null;
  const record = v.items.some((i) => i.execution?.state === "finished") ? await loadRecord(v.visit.id) : null;
  const points = v.items.length > 0 ? await loadPoints(v.visit.id) : null;
  const factor = v.items.some((i) => i.execution) ? await hasAuthenticator() : true;
  const gaps = v.items.length > 0 ? await loadIntervals(v.visit.id) : null;
  const waitingRoom = !v.visit.closed && v.items.length > 0 && v.items.every((i) => !i.execution);
  const t = track({ steps: v.visit.steps, closed: v.visit.closed, blocker: v.visit.blocker });
  const running = v.items.find((i) => i.execution && i.execution.state !== "finished");
  const roomName = (id: string | null | undefined) => v.rooms.find((r) => r.id === id)?.name;
  // The name of who did it: any clinical staff of the branch may be on a finished treatment, also one who may no longer perform it.
  const nameOf = (i: TreatmentView["items"][number]) => [...i.performers, ...v.assistants, ...v.supervisors].find((p) => p.staff_id === i.execution?.performer_staff_id)?.name;
  const born = birth(v.patient.birth_date);
  // From t3 the open vials of the room stand beside the treatments (ADAPTIVE.md 4.11), from t5 the photos too.
  const vials = v.open_vials.length > 0;
  // The photo before and after is taken where the patient is (SOP 0.17): a nurse has no menu row to the examination sheet.
  const branch = ["doctor", "nurse"].includes(d.role) && v.items.length > 0 ? d.ctx.b : undefined;
  const beside = vials || !!branch;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* The room's 52 px targets (--target-clinical) for the header's back link too. */}
      <div className="min-w-0 [--target:var(--target-clinical)]">
        <PageTitle avatar title={v.patient.name} subtitle={[v.patient.mrn, born ? `Lahir ${born}` : "Tanggal lahir belum tercatat"].join(" · ")} back={{ label: "Ruang Tindakan", href: "/ruang" }}
          secondary={[...visitLinks(d.role, v.visit.id, v.patient.id, "ruang"), REPORT_DEVICE]}
          status={v.visit.closed ? { tone: "neutral", label: "Kunjungan selesai" } : undefined} />
      </div>
      <header aria-label="Ringkasan tindakan" className="grid min-w-0 gap-4">
        {/* The name and birth date of the identity check stand in the head, the allergy cautions right under it, before anything starts. */}
        <div className={ALERT_PAIR}>
        <CautionBox cautions={d.cautions} unread="Alergi belum dapat ditampilkan · tanyakan ke pasien"
          after={(d.role === "doctor" || !v.visit.closed) && ["doctor", "nurse", "therapist"].includes(d.role) && (
            <div className="min-w-0 [--target:var(--target-clinical)]"><AddAllergy ctx={d.ctx} visit={v.visit.id} back={`/ruang/${v.visit.id}`} doctor={d.role === "doctor"} /></div>
          )} />
        {!v.visit.closed && <Suspense fallback={<MedicinesLoading />}><CurrentMedicines visit={v.visit.id} /></Suspense>}
        </div>
        {!v.visit.closed && <MinorNote visit={v.visit.id} />}
        {/* Where and how long at the left, how far the visit is at the right. */}
        <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-center gap-4", (waitingRoom || running) && "@t3/page:grid-cols-[22em_minmax(0,1fr)] @t3/page:gap-6")}>
          {waitingRoom && (
            <div className={`${CLINICAL_CARD} gap-3 ${ROOM_BUTTONS}`}>
              <p className={muted}>{[roomName(v.assigned?.room_id) ?? "Ruang belum ditentukan", v.assistants.find((p) => p.staff_id === v.assigned?.staff_id)?.name ?? "petugas belum ditentukan"].join(", ")}</p>
              <VisitRoomForm ctx={d.ctx} visit={v.visit.id} rooms={v.rooms} people={v.assistants.map((p) => ({ id: p.staff_id, name: p.name }))} now={v.assigned} />
            </div>
          )}
          {running && <div className={`${CLINICAL_CARD} gap-1`}>
            <p className={muted}>{`${roomName(running.execution!.room_id) ?? "Ruang belum ditentukan"} · ${running.name} · ${STAGE_LABEL[running.execution!.stage]}`}</p>
            <StageTimer stageStartedAt={running.execution!.stage_started_at} pausedAt={running.execution!.paused_at} serverNow={v.now} />
          </div>}
          <div className="grid min-w-0 gap-3">
            {d.packages === null && <p className={muted}>Sisa sesi paket belum bisa ditampilkan. Tanyakan ke kasir.</p>}
            {d.packages && d.packages.length > 0 && <ul aria-label="Paket pasien" className={`${muted} grid list-none gap-0.5 p-0 [overflow-wrap:anywhere]`}>{d.packages.map((p) => <li key={p.id}>{packageLine(p)}</li>)}</ul>}
            {t.blocker ? <VisitTrack states={t.states} blocker={t.blocker} /> : <VisitTrack states={t.states} />}
          </div>
        </div>
      </header>
      <VialNotices ctx={d.ctx} vials={d.vials} />
      {!v.visit.closed && v.items.some((i) => i.execution?.state !== "finished") && <Suspense fallback={null}><KitNotice /></Suspense>}
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", vials && "@t3/page:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]", beside && "@t5/page:grid-cols-[minmax(0,1fr)_26em] @t6/page:grid-cols-[minmax(0,1fr)_34em]")}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {!v.visit.closed && <SameVisitOrder notes={notes} open={v.items.filter((i) => i.execution?.state !== "finished" && !i.blockers.includes("consent_refused")).map((i) => i.plan_item_id)} />}
      {v.items.length === 0 && <p className={`${muted} ${CLINICAL_CARD}`}>Belum ada item rencana tindakan untuk pasien ini.</p>}
      {v.items.map((i) => {
        const e = i.execution;
        const refused = !e && i.blockers.includes("consent_refused"); // 0248: nothing to start, and nothing else is asked for it
        const skipped = refused || (!e && withChoice(i.blockers, v.visit.steps).includes("not_chosen")); // planned, but not on the paid bill: only Tanpa Tagihan stays
        return (
          <section key={i.plan_item_id} aria-label={i.name} className={CLINICAL_CARD}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="m-0 text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{i.name}</h2>
              {!e && v.visit.closed && <StatusBadge tone="neutral">Tidak dilakukan</StatusBadge>}
              {!e && !v.visit.closed && <StatusBadge tone={skipped ? "neutral" : i.blockers.length ? "blocked" : "success"}>{refused ? "Ditolak pasien" : skipped ? "Tidak dipilih" : i.blockers.length ? "Belum siap" : "Siap dimulai"}</StatusBadge>}
              {e && e.state !== "finished" && <StatusBadge tone="warning">{`${STATE_LABEL[e.state]} · ${STAGE_LABEL[e.stage]}`}</StatusBadge>}
              {e?.state === "finished" && e.outcome && <StatusBadge tone={e.counted ? "success" : "locked"}>{OUTCOME_LABEL[e.outcome]}</StatusBadge>}
            </div>
            {!e && !v.visit.closed && i.blockers.length > 0 && (
              // long words ("ditandatangani") at 200 % text must wrap inside the card (overflow-wrap is inherited)
              <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                <BlockedState reason={refused ? BLOCKER_LABEL.consent_refused : skipped ? "Pasien tidak mengambil tindakan ini di kunjungan ini" : withChoice(i.blockers, v.visit.steps).map((b) => BLOCKER_LABEL[b] ?? b).join("; ")} unblock={refused ? "Tindakan ini tidak dilakukan. Bila pasien berubah pikiran, catat di Persetujuan Tindakan" : skipped ? "Tidak perlu dikerjakan. Tindakan ini tetap ada di rencana untuk kunjungan berikutnya" : withChoice(i.blockers, v.visit.steps).every((b) => b === "selection_missing") ? "BC mengonfirmasi pilihan pasien di Pendampingan, lalu kasir membuat tagihannya" : "Dokter, kasir, atau front office menyelesaikannya lebih dulu"} />
                {/* The consent may be captured by the nurse too (DEC-065): the blocker links to its page. */}
                {(refused || !skipped) && i.blockers.some((b) => CLINICAL_LINK[b]) && (d.role === "doctor" || d.role === "nurse") && (
                  <Button asChild variant="outline" className={`${CLINICAL_CONTROL} mt-2 justify-self-start`}><Link href={`/persetujuan-tindakan/${v.visit.id}?dari=/ruang/${v.visit.id}`} className="no-underline">Buka Persetujuan Tindakan</Link></Button>
                )}
              </div>
            )}
            {!refused && <Suspense fallback={null}><FreeCareMark ctx={d.ctx} visit={v.visit.id} item={i.plan_item_id} name={i.name} started={!!e || v.visit.closed} unpaid={i.blockers.includes("payment_unpaid")} /></Suspense>}
            {!e && !skipped && !v.visit.closed && <DeviceDue notes={notes} item={i.plan_item_id} />}
            {!e && !skipped && !v.visit.closed && <StartNotes notes={notes} item={i.plan_item_id} role={d.role} />}
            {!e && !skipped && !v.visit.closed && <IntervalNotes n={gaps} item={i.plan_item_id} />}
            {e?.state !== "finished" && !skipped && !v.visit.closed && <Advice notes={notes} item={i.plan_item_id} today={v.now} />}
            {e?.state !== "finished" && !skipped && !v.visit.closed && <FillerRescue notes={notes} item={i.plan_item_id} />}
            {!e && !skipped && !v.visit.closed && <TreatmentPoints ctx={d.ctx} data={points} item={i.plan_item_id} name={i.name} factor={factor} />}
            {!e && !skipped && !v.visit.closed && (
              <StartForm early={Boolean(gaps?.early[i.plan_item_id] ?? gaps?.pairs?.[i.plan_item_id])} key={`${v.assigned?.room_id}${v.assigned?.staff_id}`} ctx={d.ctx} visit={v.visit.id} item={{ id: i.plan_item_id, name: i.name }} performers={i.performers} supervisors={v.supervisors}
                assistants={v.assistants} rooms={v.rooms} blockers={i.blockers} me={d.staffId} assigned={v.assigned}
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
                {/* One row of what may be pressed during the treatment; its end stands alone at the foot of the card. */}
                <div className="flex min-w-0 flex-wrap items-start gap-2">
                  <TimerControls ctx={d.ctx} execution={e.id} stage={e.stage} paused={e.state === "paused"} stages={STAGES} />
                  <ExtraMaterialForm ctx={d.ctx} visit={v.visit.id} item={i.plan_item_id} depots={v.room_depots} stock={v.stock_items} />
                  <Button asChild variant="outline" className={CLINICAL_CONTROL}><Link href={`/permintaan/baru?visit=${v.visit.id}`} className="no-underline">Usul Tindakan Tambahan</Link></Button>
                </div>
                <DeviceLines notes={notes} item={i.plan_item_id} execution={e} name={i.name} ctx={d.ctx} now={v.now} />
                <TreatmentPoints ctx={d.ctx} data={points} item={i.plan_item_id} name={i.name} factor={factor} />
                {waiting(v, i.plan_item_id, e.material_request_id).map((r) => (
                  <div key={r.id} className="grid min-w-0 gap-2 rounded-md border border-border p-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <StatusBadge tone="warning">Menunggu apoteker</StatusBadge>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{r.label}</span>
                    </div>
                    <p className={muted}>Simpan Hasil menunggu sampai apoteker mengeluarkan bahan ini di Siapkan, atau permintaan dibatalkan.</p>
                    {r.own && <OpenRequestForm ctx={d.ctx} request={r.id} label={r.label} />}
                  </div>
                ))}
                {lapsedVials(v, i.plan_item_id, e.material_request_id).map((o) => (
                  <p key={`${o.batch_id}:${o.depot_id}`} className="m-0 text-sm text-warning [overflow-wrap:anywhere]">
                    {`Vial terbuka ${o.item_name ?? ""} sudah lewat batas pakai. Pakai vial yang masih tersegel, dan minta apoteker membuang sisanya.`}
                  </p>
                ))}
                <FinishForm ctx={d.ctx} execution={e.id} lines={linesOf(v, i.plan_item_id, e.material_request_id)} signer={e.performer_staff_id === d.staffId} factor={factor} points={points?.items.find((x) => x.plan_item_id === i.plan_item_id)?.done?.version} />
              </>
            )}
            {e?.state === "finished" && (
              <FinishedRecord factor={factor} points={<TreatmentPoints ctx={d.ctx} data={points} item={i.plan_item_id} name={i.name} factor={factor} />} controls={gaps?.controls[i.plan_item_id]} record={record} item={i.plan_item_id} ctx={d.ctx} devices={<DeviceLines notes={notes} item={i.plan_item_id} execution={e} name={i.name} ctx={d.ctx} now={v.now} />} fallback={[`Selesai ${when(e.finished_at!)}`, nameOf(i), roomName(e.room_id), e.stop_reason].filter(Boolean).join(" · ")} />
            )}
            {e && <EarlyReason n={gaps} item={i.plan_item_id} />}
            {e?.state === "finished" && <Confirmed notes={notes} item={i.plan_item_id} />}
            {/* A medical stop may be an incident; the form comes filled in and is reported only by its own button (CLINICAL-28). */}
            {e?.state === "finished" && e.outcome === "medical_stop" && (
              <Button asChild variant="outline" className={`${CLINICAL_CONTROL} justify-self-start`}><Link href={`/keluhan/insiden/baru?tindakan=${e.id}`} className="no-underline">Catat Insiden</Link></Button>
            )}
            {/* Issued and used but not settled: something is left, or a return waits for the pharmacist (0199). */}
            {e?.state === "finished" && v.material_requests.filter((r) => r.state === "issued" && r.consumed_at && (r.id === e.material_request_id || r.plan_item_id === i.plan_item_id)).map((r) => (
              <Button key={r.id} asChild variant="outline" className={`${CLINICAL_CONTROL} justify-self-start`}><Link href={`/ruang/sisa/${r.id}`} className="no-underline">Sisa Bahan</Link></Button>
            ))}
          </section>
        );
      })}
      </div>
      {beside && <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {vials && (
        <section aria-label="Vial terbuka di ruang" className={CLINICAL_CARD}>
          <h2 className="m-0 text-base font-semibold text-foreground">Sisa vial di ruang</h2>
          <ul className="m-0 grid gap-1 pl-5">
            {v.open_vials.map((o) => (
              <li key={`${o.batch_id}:${o.depot_id}`} className="[overflow-wrap:anywhere]">
                {`${o.item_name ?? "Vial"}${o.batch_no ? ` · batch ${o.batch_no}` : ""} · ${o.remaining}${o.unit ? ` ${o.unit}` : ""} tersisa · pakai sebelum ${when(o.use_by)}${o.disposal_pending ? " · dibuang, menunggu persetujuan" : o.lapsed ? " · lewat batas pakai" : ""}`}
              </li>
            ))}
          </ul>
          {/* HYG-AUDIT-45: the room roles cannot waste stock; the pharmacist does (Buang Sisa Vial on the item page of Stok). */}
          <p className={muted}>Vial yang lewat batas pakai atau tidak dipakai lagi dibuang oleh apoteker dengan saksi. Beri tahu apoteker cabang ini.</p>
        </section>
      )}
        {branch && (
          <Section id="foto-h" title="Foto & Bandingkan" description="Foto sebelum dan sesudah tindakan.">
            <Suspense fallback={<LoadingList rows={2} label="Memuat foto" />}>
              <MediaPanel patientId={v.patient.id} visit={{ id: v.visit.id, branchId: branch, open: !v.visit.closed }} path={`/ruang/${v.visit.id}`} />
            </Suspense>
          </Section>
        )}
      </div>}
      </div>
    </div>
  );
}

export default function CeklisPage({ params }: { params: Promise<{ visitId: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* H-23 / NAV-7: the sidebar starts as the 48 px rail below 1440 px on the treatment checklist. */}
      <FocusMode />
      <Suspense fallback={<><PageTitle title="Ceklis Tindakan" back={{ label: "Ruang Tindakan", href: "/ruang" }} /><LoadingList rows={4} /></>}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
