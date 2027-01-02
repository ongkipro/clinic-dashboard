// Ceklis Tindakan (UX-9, 19:103-104; T-064): header (patient with birth date and allergy cautions for the identity
// check, room, timer, treatment, VisitTrack); identity and room asked once per visit (visit-start.tsx);
// a treatment that cannot start yet is one line with its reason (the readiness comes from the database); per treatment that can: materials, performer → Mulai, or the running execution (stage stepper, Jeda/Lanjut,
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
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { VisitTrack } from "../../../../components/visit-track/visit-track";
import { packageLine } from "../../../../modules/packages/sessions-left";
import { STAGES, type TreatmentView } from "../../../../modules/treatment/treatment";
import { PrevisitAnswersBox } from "../../pemeriksaan/previsit";
import { AllergyAnswer } from "../../pemeriksaan/allergy-answer";
import { ALERT_PAIR, CautionBox, CLINICAL_CARD, Section } from "../../pemeriksaan/section";
import { MediaPanel } from "../../pemeriksaan/_media/panel";
import { AddAllergy } from "../../pemeriksaan/_alergi/forms";
import { CurrentMedicines, MedicinesLoading } from "../../pemeriksaan/current-medicines";
import { loadDetail } from "../data";
import { qty } from "../../stok/labels";
import { activeZone } from "../../active-zone";
import { clockAt } from "../../branch-time";
import { loadRunning, RunningNow, runningOf } from "../running";
import { loadSpots, SpotLine, TestSpotSection } from "../test-spot";
import { ExtraMaterialForm, FinishForm, OpenRequestForm, StartForm, TimerControls } from "../forms";
import { ADDITIONS_UNREAD, BLOCKER_LABEL, consentOpen, hour, PACKAGE_UNUSED, timesToday, CLINICAL_CONTROL, OUTCOME_LABEL, ROOM_BUTTONS, STAGE_LABEL, STATE_LABEL } from "../labels";
import { RoomSoon } from "../../antrean/room-soon";
import { AboutPatient } from "../../pasien/about";
import { FreeCareMark } from "../free-care";
import { PaidEarlierNote } from "../../paid-earlier";
import { KitNotice } from "../kit-notice";
import { NoBranch } from "../no-branch";
import { VisitRoomForm } from "../record-forms";
import { HandForm } from "../take-forms";
import { FinishedRecord, loadRecord } from "../record-sections";
import { hasAuthenticator } from "../step-up";
import { batchText, openVialLine, withChoice } from "../record-text";
import { MinorNote } from "../../persetujuan-tindakan/minor-note";
import { EarlyReason, IntervalNotes, loadIntervals } from "../intervals";
import { Advice, Confirmed, DeviceDue, DeviceLines, FillerRescue, lettersOf, loadNotes, SameVisitOrder, ToldDoctor } from "../room-notes";
import { loadPoints, TreatmentPoints } from "../points";
import { DoctorOrder, LastTreatments, loadLast, loadSessionPhotos } from "../last-sessions";
import { laterStage, mayBeAdded } from "../order";
import { track } from "../track";
import { Observations } from "../observations";
import { reportDevice } from "../../logbook/alat/link";
import { MadeNotice } from "../made-notice";
import { VialNotices } from "./vial";
import { VisitStartCard, VisitStartProvider } from "../visit-start";
import { OpenComplaint } from "../../keluhan/open-mark";

export const metadata: Metadata = { title: "Ceklis Tindakan" };

const muted = "m-0 text-sm text-muted-foreground";
// A birth date is a calendar date: format it in UTC so no time zone shifts the day.
const birth = (iso: string | null) => (iso ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : null);

type Item = TreatmentView["items"][number];
// The materials of an item for the finish sheet: per request line still open on the item (T-062 ledger).
// D-23: treatment_get (0144) names each open vial's item, unit and batch; the module type does not list them yet.
function linesOf(view: TreatmentView, planItem: string, linked: string | null) {
  return view.material_requests
    .filter((r) => r.state === "issued" && (r.id === linked || r.plan_item_id === planItem))
    .flatMap((r) => r.lines.map((l) => ({
      request: r.id, item: l.item_id, name: l.name, unit: l.unit,
      issued: l.batches.reduce((t, b) => t + b.issued, 0), open: l.batches.reduce((t, b) => t + b.free, 0), batches: batchText(l.batches),
      parts: l.class === "bulk" ? [] : l.batches.filter((b) => b.free > 0).map((b) => ({ id: b.batch_id, no: b.batch_no, free: b.free })),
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

// What was already written down as used during the treatment ("Catat Dipakai dari Ruang"), so that a second pair of hands does not write it again.
function usedNow(view: TreatmentView, planItem: string, linked: string | null) {
  return view.material_requests
    .filter((r) => r.consumed_at && (r.id === linked || r.plan_item_id === planItem))
    .flatMap((r) => r.lines.map((l) => ({ id: l.id, at: r.consumed_at!, text: `${l.name} · ${qty(l.batches.reduce((t, b) => t + b.consumed, 0))} ${l.unit}` })));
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
  // Before the start, during and until the visit closes: afterwards the medical record is the place to read.
  const last = !v.visit.closed && v.items.some((i) => i.kind === "service") ? await loadLast(v.visit.id) : undefined;
  const sessionPhotos = await loadSessionPhotos(last, v.patient.id);
  const factor = v.items.some((i) => i.execution) ? await hasAuthenticator() : true;
  const gaps = v.items.length > 0 ? await loadIntervals(v.visit.id) : null;
  // A product nobody started is handed over by the pharmacy, so it is no treatment card. A doctor, or a nurse under a doctor, may still use it here (DEC-065).
  const products = v.items.filter((i) => i.kind === "product" && !i.execution);
  const treatments = v.items.filter((i) => !products.includes(i));
  const isAddition = (i: Item) => mayBeAdded(i.plan_item_id, d.additions);
  const refused = (i: Item) => i.blockers.includes("consent_refused"); // 0248: nothing to start, and nothing else is asked for it
  const skipped = (i: Item) => refused(i) || withChoice(i.blockers, v.visit.steps, isAddition(i)).includes("not_chosen"); // planned, but not on the paid bill: only Tanpa Tagihan stays
  const running = runningOf(v);
  // What unstarted treatments still wait for (whether none began yet, or another waits after one finished), without refused or not-taken ones and those of a later stage.
  const later = laterStage(treatments, d.additions);
  const leftToStart = !v.visit.closed && running.length === 0 ? treatments.filter((i) => !i.execution && !skipped(i) && !later(i)) : [];
  // Also between two treatments: she waits in a room, with somebody or free.
  const waitingRoom = !v.visit.closed && treatments.length > 0 && (treatments.every((i) => !i.execution) || leftToStart.length > 0);
  // Who has her and where she is (0674); before anybody touched the visit nothing is set.
  const has = v.held;
  const placed = has?.room_id ?? v.assigned?.room_id ?? null;
  const keeper = has !== undefined ? has?.staff_id ?? null : v.assigned?.staff_id ?? null;
  const used = new Set(running.flatMap((i) => notes?.items.find((x) => x.plan_item_id === i.plan_item_id)?.lines.map((l) => l.device_id) ?? []));
  const waitsFor = leftToStart.flatMap((i) => withChoice(i.blockers, v.visit.steps, isAddition(i)));
  const t = track({ steps: v.visit.steps, closed: v.visit.closed, blocker: v.visit.blocker }, waitsFor, leftToStart.some((i) => i.blockers.length === 0), leftToStart.length > 0);
  const live = running.length > 0 && !v.visit.closed ? await loadRunning(v.visit.id) : null;
  const spots = v.items.some((i) => i.kind === "service") ? await loadSpots(v.visit.id) : null;
  const tz = await activeZone();
  const when = (iso: string) => clockAt(iso, tz);
  const roomName = (id: string | null | undefined) => v.rooms.find((r) => r.id === id)?.name;
  // The name of who did it: any clinical staff of the branch may be on a finished treatment, also one who may no longer perform it.
  const nameOf = (i: TreatmentView["items"][number]) => [...i.performers, ...v.assistants, ...v.supervisors].find((p) => p.staff_id === i.execution?.performer_staff_id)?.name;
  const born = birth(v.patient.birth_date);
  // From t3 the open vials of the room stand beside the treatments (ADAPTIVE.md 4.11), from t5 the photos too.
  const vials = v.open_vials.length > 0;
  // The photo before and after is taken where the patient is (SOP 0.17): a nurse and a therapist have no menu row to the examination sheet.
  const branch = ["doctor", "nurse", "therapist"].includes(d.role) && v.items.length > 0 ? d.ctx.b : undefined;
  const beside = vials || !!branch;
  const categoryOf = (item: string) => notes?.items.find((x) => x.plan_item_id === item)?.category;
  // Ready: nothing in the database holds the start. What waits is a line of its own list, so three treatments of a patient who is still with the doctor stay three lines.
  const canStart = (i: Item) => !i.execution && !v.visit.closed && i.blockers.length === 0;
  const opens = (i: Item) => !!i.execution || canStart(i);
  // What to read before the start; a treatment that waits keeps it behind one press, so the room can prepare.
  const brief = (i: Item) => (
    <>
      {last !== undefined && i.kind === "service" && <DoctorOrder last={last} item={i.plan_item_id} name={i.name} />}
      <DeviceDue notes={notes} item={i.plan_item_id} />
      <SpotLine spots={spots} item={i.plan_item_id} />
      <IntervalNotes n={gaps} item={i.plan_item_id} />
      <Advice notes={notes} item={i.plan_item_id} now={v.now} tz={tz} />
      <FillerRescue notes={notes} item={i.plan_item_id} />
      {last !== undefined && i.kind === "service" && <LastTreatments photos={sessionPhotos} last={last} item={i.plan_item_id} name={i.name} />}
      <TreatmentPoints ctx={d.ctx} data={points} item={i.plan_item_id} name={i.name} factor={factor} />
    </>
  );
  const waits = (i: Item) => {
    const codes = withChoice(i.blockers, v.visit.steps, isAddition(i));
    const state = v.visit.closed ? "Tidak dilakukan" : refused(i) ? "Ditolak pasien" : skipped(i) ? "Tidak dipilih" : "Belum siap";
    const reason = v.visit.closed ? null
      : refused(i) ? "Tidak dilakukan. Bila pasien berubah pikiran, catat di Persetujuan Tindakan."
      : skipped(i) ? "Pasien tidak mengambilnya di kunjungan ini. Tetap ada di rencana untuk kunjungan berikutnya."
      : codes.every((b) => b === "selection_missing") ? "BC mengonfirmasi pilihan pasien di Pendampingan, lalu kasir membuat tagihannya."
      : `${codes.map((b) => BLOCKER_LABEL[b] ?? b).join("; ")}.${codes.includes("payment_unpaid") && d.packages?.length ? ` ${PACKAGE_UNUSED}` : ""}`;
    const free = <FreeCareMark ctx={d.ctx} visit={v.visit.id} item={i.plan_item_id} name={i.name} started={v.visit.closed} unpaid={i.blockers.includes("payment_unpaid")} part="mark" />;
    return (
      <li key={i.plan_item_id} aria-label={i.name} className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0 [overflow-wrap:anywhere]">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="m-0 text-sm font-semibold text-foreground">{i.name}</h3>
          <StatusBadge tone={v.visit.closed || skipped(i) ? "neutral" : "blocked"}>{state}</StatusBadge>
        </div>
        {reason && <p className={muted}>{reason}</p>}
        {!refused(i) && <Suspense fallback={null}>{free}</Suspense>}
        {!v.visit.closed && !skipped(i) && (
          <Disclosure summary="Baca untuk persiapan" className="[--target:var(--target-clinical)]">
            <div className="grid min-w-0 gap-3 pt-2">
              {brief(i)}
              <Suspense fallback={null}><FreeCareMark ctx={d.ctx} visit={v.visit.id} item={i.plan_item_id} name={i.name} started={false} unpaid={i.blockers.includes("payment_unpaid")} part="how" /></Suspense>
            </div>
          </Disclosure>
        )}
      </li>
    );
  };
  const waitingList = (list: Item[]) => {
    // The consent may be captured by the nurse too (DEC-065): one button for the visit, on whose page all of them stand.
    const consent = !v.visit.closed && (d.role === "doctor" || d.role === "nurse") && list.some((i) => (refused(i) || !skipped(i)) && consentOpen(i.blockers));
    // Nothing here waits for anybody when the patient took none of them: no word that promises a start.
    const title = v.visit.closed ? "Tidak dilakukan" : list.every(skipped) ? "Tidak dikerjakan hari ini" : "Belum bisa dimulai";
    return (
      <section aria-label={title} className={CLINICAL_CARD}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h2 className="m-0 text-base font-semibold leading-snug text-foreground">{title}</h2>
          {consent && <Button asChild variant="outline" className={CLINICAL_CONTROL}><Link href={`/persetujuan-tindakan/${v.visit.id}?dari=/ruang/${v.visit.id}`} className="no-underline">Buka Persetujuan Tindakan</Link></Button>}
        </div>
        <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">{list.map(waits)}</ul>
      </section>
    );
  };
  const card = (i: Item) => {
        const e = i.execution;
        return (
          <section key={i.plan_item_id} aria-label={i.name} className={`group/care ${CLINICAL_CARD}`}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="m-0 text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{i.name}</h2>
              {!e && <StatusBadge tone="success">Siap dimulai</StatusBadge>}
              {e && e.state !== "finished" && <StatusBadge tone="warning">{`${STATE_LABEL[e.state]} · ${STAGE_LABEL[e.stage]}`}</StatusBadge>}
              {e?.state === "finished" && e.outcome && <StatusBadge tone={e.counted ? "success" : "locked"}>{OUTCOME_LABEL[e.outcome]}</StatusBadge>}
            </div>
            <Suspense fallback={null}><FreeCareMark ctx={d.ctx} visit={v.visit.id} item={i.plan_item_id} name={i.name} started={!!e || v.visit.closed} /></Suspense>
            <Suspense fallback={null}><PaidEarlierNote visit={v.visit.id} item={i.plan_item_id} /></Suspense>
            {timesToday(i) && <p className={muted}>{timesToday(i)}</p>}
            {!e && brief(i)}
            {!e && <RoomSoon visit={v.visit.id} item={i.plan_item_id} rooms={v.rooms} tz={tz} />}
            {!e && (
              <StartForm early={Boolean(gaps?.early[i.plan_item_id] ?? gaps?.pairs?.[i.plan_item_id])} key={`${v.assigned?.staff_id}`} ctx={d.ctx} visit={v.visit.id} item={{ id: i.plan_item_id, name: i.name }} performers={i.performers} supervisors={v.supervisors}
                assistants={v.assistants} me={d.staffId} assigned={v.assigned} category={categoryOf(i.plan_item_id)} letters={lettersOf(notes, i.plan_item_id)}
                requests={startable(v, i.plan_item_id)} />
            )}
            {e && e.state !== "finished" && !v.visit.closed && (
              <>
                {last !== undefined && i.kind === "service" && <DoctorOrder last={last} item={i.plan_item_id} name={i.name} />}
                <SpotLine spots={spots} item={i.plan_item_id} />
                <Advice notes={notes} item={i.plan_item_id} now={v.now} tz={tz} />
                <FillerRescue notes={notes} item={i.plan_item_id} />
                {last !== undefined && i.kind === "service" && <LastTreatments photos={sessionPhotos} last={last} item={i.plan_item_id} name={i.name} />}
              </>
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
                  <ExtraMaterialForm ctx={d.ctx} visit={v.visit.id} item={i.plan_item_id} depots={v.room_depots} stock={v.stock_items} room={d.roomGoods} />
                  <Button asChild variant="outline" className={CLINICAL_CONTROL}><Link href={`/permintaan/baru?visit=${v.visit.id}`} className="no-underline">Usul Tindakan Tambahan</Link></Button>
                </div>
                {usedNow(v, i.plan_item_id, e.material_request_id).length > 0 && (
                  <div className="grid min-w-0 gap-1 text-sm">
                    <h3 className="m-0 text-sm font-semibold">Bahan yang sudah dicatat dipakai</h3>
                    <ul className="m-0 grid min-w-0 list-none gap-0.5 p-0">
                      {usedNow(v, i.plan_item_id, e.material_request_id).map((x) => <li key={x.id} className="[overflow-wrap:anywhere]">{x.text} <span className="text-muted-foreground">{`(${when(x.at)})`}</span></li>)}
                    </ul>
                  </div>
                )}
                <DeviceLines notes={notes} item={i.plan_item_id} execution={e} name={i.name} ctx={d.ctx} now={v.now} tz={tz} />
                <TreatmentPoints ctx={d.ctx} data={points} item={i.plan_item_id} name={i.name} factor={factor} />
                <Observations ctx={d.ctx} execution={e.id} name={i.name} rows={notes?.items.find((x) => x.plan_item_id === i.plan_item_id)?.observations ?? []} category={categoryOf(i.plan_item_id)} heavy={false} open tz={tz} />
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
                <FinishForm waits={waiting(v, i.plan_item_id, e.material_request_id).length > 0} last={e.state !== "paused" && e.stage === STAGES.at(-1)} ctx={d.ctx} execution={e.id} lines={linesOf(v, i.plan_item_id, e.material_request_id)} category={categoryOf(i.plan_item_id)} signer={e.performer_staff_id === d.staffId} factor={factor} points={points?.items.find((x) => x.plan_item_id === i.plan_item_id)?.done?.version} />
              </>
            )}
            {e?.state === "finished" && (
              // leftover: issued and used but not settled: something is left, or a return waits for the pharmacist (0199)
              <FinishedRecord leftover={v.material_requests.filter((r) => r.state === "issued" && r.consumed_at && (r.id === e.material_request_id || r.plan_item_id === i.plan_item_id)).map((r) => (
                <Button key={r.id} asChild variant="outline" className={CLINICAL_CONTROL}><Link href={`/ruang/sisa/${r.id}`} className="no-underline">Sisa Bahan</Link></Button>
              ))} now={v.now} factor={factor} points={<TreatmentPoints ctx={d.ctx} data={points} item={i.plan_item_id} name={i.name} factor={factor} />} controls={gaps?.controls[i.plan_item_id]} record={record} item={i.plan_item_id} ctx={d.ctx} devices={<DeviceLines notes={notes} item={i.plan_item_id} execution={e} name={i.name} ctx={d.ctx} now={v.now} tz={tz} />} fallback={[`Selesai ${when(e.finished_at!)}`, nameOf(i), roomName(e.room_id), e.stop_reason].filter(Boolean).join(" · ")} />
            )}
            {e && <EarlyReason n={gaps} item={i.plan_item_id} />}
            {e?.state === "finished" && <Confirmed tz={tz} notes={notes} item={i.plan_item_id} />}
            {/* A medical stop may be an incident; the form comes filled in and is reported only by its own button (CLINICAL-28). */}
            {e?.state === "finished" && e.outcome === "medical_stop" && (
              <Button asChild variant="outline" className={`${CLINICAL_CONTROL} justify-self-start`}><Link href={`/keluhan/insiden/baru?tindakan=${e.id}`} className="no-underline">Catat Insiden</Link></Button>
            )}
          </section>
        );
  };
  // Simpan Hasil waits for the pharmacist: this page looks by itself whether the material was issued, else its button would stay off.
  const held = !v.visit.closed && treatments.some((i) => i.execution && i.execution.state !== "finished" && waiting(v, i.plan_item_id, i.execution.material_request_id).length > 0);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {held && <WorklistRefresh />}
      {/* The room's 52 px targets (--target-clinical) for the header's back link too. */}
      <div className="min-w-0 [--target:var(--target-clinical)]">
        <PageTitle avatar title={v.patient.name} subtitle={[v.patient.mrn, born ? `Lahir ${born}` : "Tanggal lahir belum tercatat"].join(" · ")} back={{ label: "Ruang Tindakan", href: "/ruang" }}
          secondary={[...visitLinks(d.role, v.visit.id, v.patient.id, "ruang"), reportDevice(v.visit.id, used.size === 1 ? [...used][0] : undefined)]}
          status={v.visit.closed ? { tone: "neutral", label: "Kunjungan selesai" } : undefined} />
      </div>
      <Suspense fallback={null}><OpenComplaint patient={v.patient.id} name={v.patient.name} /></Suspense>
      <header aria-label="Ringkasan tindakan" className="grid min-w-0 gap-4">
        {/* The name and birth date of the identity check stand in the head, the allergy cautions right under it, before anything starts. */}
        <div className={ALERT_PAIR}>
        <CautionBox cautions={d.cautions} none={<AllergyAnswer patient={v.patient.id} />} unread="Alergi belum dapat ditampilkan · tanyakan ke pasien"
          after={(d.role === "doctor" || !v.visit.closed) && ["doctor", "nurse", "therapist"].includes(d.role) && (
            <div className="min-w-0 [--target:var(--target-clinical)]"><AddAllergy ctx={d.ctx} visit={v.visit.id} back={`/ruang/${v.visit.id}`} doctor={d.role === "doctor"} /></div>
          )} />
        {!v.visit.closed && <Suspense fallback={<MedicinesLoading />}><CurrentMedicines visit={v.visit.id} patient={v.patient.id} /></Suspense>}
        </div>
        {/* ENG-05: once for the visit and above the cards, so it is read before the machine is set, on the first screen of a tablet. */}
        {!v.visit.closed && <ToldDoctor notes={notes} items={treatments.filter((i) => i.execution ? i.execution.state !== "finished" : !skipped(i) && !refused(i))} role={d.role} running={running.length > 0} />}
        {!v.visit.closed && <Suspense fallback={null}><PrevisitAnswersBox role={d.role} visit={v.visit.id} /></Suspense>}
        {!v.visit.closed && <MinorNote visit={v.visit.id} />}
        {!v.visit.closed && <Suspense fallback={null}><AboutPatient patient={v.patient.id} /></Suspense>}
        {/* How far the visit is, then where and how long, each over the whole row. */}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <div className="grid min-w-0 gap-3">
            {d.additions === null && <p role="status" className="m-0 text-sm text-warning">{ADDITIONS_UNREAD}</p>}
            {d.packages === null && <p className={muted}>Sisa sesi paket belum bisa ditampilkan. Tanyakan ke kasir.</p>}
            {d.packages && d.packages.length > 0 && <ul aria-label="Paket pasien" className={`${muted} grid list-none gap-0.5 p-0 [overflow-wrap:anywhere]`}>{d.packages.map((p) => <li key={p.id}>{packageLine(p)}</li>)}</ul>}
            {t.blocker ? <VisitTrack states={t.states} blocker={t.blocker} /> : <VisitTrack states={t.states} />}
          </div>
          {waitingRoom && (
            <div className={`${CLINICAL_CARD} gap-3 ${ROOM_BUTTONS} @t3/page:grid-cols-[minmax(0,1fr)_auto] @t3/page:items-center`}>
              <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                <p className={muted}>{[roomName(placed) ?? "Ruang belum ditentukan", keeper === d.staffId && has ? `Anda, ${hour(has.since, tz)}` : has?.name ?? v.assistants.find((p) => p.staff_id === keeper)?.name ?? "petugas belum ditentukan"].join(", ")}</p>
                {has?.note && <p className="m-0 text-sm">{`Pesan dari ${has.note_by}: ${has.note}`}</p>}
              </div>
              <div className="flex min-w-0 flex-wrap items-start gap-2">
                <VisitRoomForm ctx={d.ctx} visit={v.visit.id} rooms={v.rooms} people={v.assistants.map((p) => ({ id: p.staff_id, name: p.name }))} now={{ room_id: placed, staff_id: keeper }} seen={has === undefined ? undefined : keeper ?? ""} />
                {has && keeper === d.staffId && <HandForm ctx={d.ctx} visit={v.visit.id} name={v.patient.name} me={d.staffId} people={v.assistants.filter((p) => p.staff_id !== d.staffId).map((p) => ({ id: p.staff_id, name: p.name }))} />}
              </div>
            </div>
          )}
          <RunningNow view={v} live={live} ctx={d.ctx} me={d.staffId} tz={tz}
            warn={running[0] && <Suspense fallback={null}><RoomSoon visit={v.visit.id} item={running[0].plan_item_id} rooms={v.rooms.filter((r) => r.id !== live?.running[0]?.room_id)} tz={tz} /></Suspense>} />
        </div>
      </header>
      <VialNotices ctx={d.ctx} vials={d.vials} />
      {!v.visit.closed && <Suspense fallback={null}><MadeNotice items={v.material_requests.filter((r) => r.state !== "cancelled").flatMap((r) => r.lines.map((l) => l.item_id))} allergies={d.cautions?.map((c) => c.value) ?? null} /></Suspense>}
      {!v.visit.closed && treatments.some((i) => i.execution?.state !== "finished") && <Suspense fallback={null}><KitNotice /></Suspense>}
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", vials && "@t3/page:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]", beside && "@t5/page:grid-cols-[minmax(0,1fr)_26em] @t6/page:grid-cols-[minmax(0,1fr)_34em]")}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <VisitStartProvider key={v.visit.id} planned={v.rooms.some((r) => r.id === placed) ? placed! : ""}>
      {!v.visit.closed && <SameVisitOrder notes={notes} open={treatments.filter((i) => i.execution?.state !== "finished" && !(!i.execution && skipped(i))).map((i) => i.plan_item_id)} />}
      {treatments.length === 0 && <p className={`${muted} ${CLINICAL_CARD}`}>Belum ada item rencana tindakan untuk pasien ini.</p>}
      {(treatments.some(canStart) || products.some(canStart) && ["doctor", "nurse"].includes(d.role)) && <VisitStartCard rooms={v.rooms} follows={v.items.some((i) => canStart(i) && startable(v, i.plan_item_id).length > 0)} />}
      {treatments.filter(opens).map(card)}
      {treatments.some((i) => !opens(i)) && waitingList(treatments.filter((i) => !opens(i)))}
      <TestSpotSection ctx={d.ctx} visit={v.visit.id} spots={spots} />
      {products.length > 0 && !v.visit.closed && ["doctor", "nurse"].includes(d.role) && (
        <section aria-label="Produk pasien" className={CLINICAL_CARD}>
          <h2 className="m-0 text-base font-semibold text-foreground">Produk pasien</h2>
          <p className={`${muted} [overflow-wrap:anywhere]`}>{`${products.map((i) => i.name).join(", ")}. Diserahkan oleh apotek, tidak perlu dimulai di sini.`}</p>
          <Disclosure summary="Dipakai di ruang ini" className="[--target:var(--target-clinical)]"><div className="grid min-w-0 gap-4 pt-2">{products.filter(opens).map(card)}{products.some((i) => !opens(i)) && waitingList(products.filter((i) => !opens(i)))}</div></Disclosure>
        </section>
      )}
      </VisitStartProvider>
      </div>
      {beside && <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {vials && (
        <section aria-label="Vial terbuka di ruang" className={CLINICAL_CARD}>
          <h2 className="m-0 text-base font-semibold text-foreground">Sisa vial di ruang</h2>
          <ul className="m-0 grid gap-1 pl-5">
            {v.open_vials.map((o) => (
              <li key={`${o.batch_id}:${o.depot_id}`} className="[overflow-wrap:anywhere]">
                {openVialLine(o, tz)}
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
              <MediaPanel patientId={v.patient.id} visit={{ id: v.visit.id, branchId: branch, open: !v.visit.closed }} path={`/ruang/${v.visit.id}`} folded />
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
      <Suspense fallback={<LoadingList rows={4} record />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
