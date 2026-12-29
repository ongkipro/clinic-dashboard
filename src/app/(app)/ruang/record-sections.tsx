// What Ceklis Tindakan shows of a finished treatment (GAPS N04): the record with its note, the aftercare to give along and the control visit. Read apart
// from the checklist itself: when it cannot be read the checklist still works, and says so.
import "server-only";
import { ChevronDown, Clock } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { notesDue, type RoomRecord, visitRecord, type VisitRecord } from "../../../modules/treatment/record";
import { CLINICAL_CONTROL, ROOM_BUTTONS } from "./labels";
import { FillerCard } from "./intervals";
import { own } from "./own";
import { PerformerChange } from "./performer-change";
import { ControlForm, ControlWithdrawForm, NoteForm } from "./record-forms";
import { CONTROL_OUTCOME, currentNote, day, moment } from "./record-text";
import { RecordView } from "./record-view";
import { HEAVY, reactionText } from "../../../modules/treatment/note-fields";
import { HeavyReaction, Observations } from "./observations";

const muted = "m-0 text-sm text-muted-foreground";
export const loadRecord = (visit: string) => own("record", (db) => visitRecord(db, visit));

const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export function FinishedRecord({ record, item, ctx, fallback, devices, controls = [], factor = true, points, now, leftover }: { /** the buttons Sisa Bahan, beside those that correct who did it */ leftover?: React.ReactNode; now: string; points?: React.ReactNode; factor?: boolean; record: VisitRecord | null; controls?: string[]; item: string; ctx: RenderedContext; fallback: string; devices: React.ReactNode }) {
  const r: RoomRecord | undefined = record?.items.find((x) => x.plan_item_id === item);
  if (!record || !r) return <><p className={muted}>{fallback}</p><p className={muted}>Catatan tindakan belum dapat ditampilkan. Muat ulang halaman.</p>{points}{devices}{leftover}</>;
  const reaction = currentNote(r.notes)?.details?.reaction;
  const heavy = HEAVY.includes(reaction ?? "");
  const watch = !r.notes.some((n) => n.signed_at) && Date.parse(now) - Date.parse(r.finished_at) < 86_400_000;
  return (
    // What was done and its note at the left; what the patient takes home and comes back for at the right, under it on a narrow card.
    <div className="@container min-w-0">
    <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-4 @min-[52em]:grid-cols-[minmax(0,1fr)_22em] ${ROOM_BUTTONS}`}>
      <div className="grid min-w-0 content-start gap-4">
      {heavy && <HeavyReaction ctx={ctx} execution={r.execution_id} name={r.name} role={ctx.r} finished reaction={reactionText(reaction)!} />}
      <RecordView r={r} devices={devices} points={points} watched={<Observations ctx={ctx} execution={r.execution_id} name={r.name} rows={r.observations ?? []} category={r.category} heavy={heavy} open={watch} tz={r.timezone} />} />
      {/* a reader who cannot sign is told who does */}
      {!r.may && r.asked !== false && r.notes.length > 0 && !r.notes.some((n) => n.signed_at) && <p className={muted}>{`Menunggu tanda tangan ${r.performer}, yang mengerjakan tindakan ini.`}</p>}
      <NoteForm ctx={ctx} r={r} factor={factor} />
      <div className="flex min-w-0 flex-wrap items-start gap-2 empty:hidden"><PerformerChange ctx={ctx} visit={r.visit_id} execution={r.execution_id} name={r.name} />{leftover}</div>
      </div>
      <div className="grid min-w-0 content-start gap-4 @min-[52em]:border-l @min-[52em]:border-border @min-[52em]:pl-8">
      {r.aftercare && (
        <section aria-label={`Perawatan di rumah ${r.name}`} className="grid min-w-0 justify-items-start gap-2">
          <h3 className="m-0 text-sm font-semibold">Perawatan di rumah</h3>
          <p className="m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{r.aftercare}</p>
          <Button asChild variant="outline" className={CLINICAL_CONTROL}><Link href={`/ruang/${r.visit_id}/perawatan`} prefetch={false} className="no-underline">Cetak Perawatan di Rumah</Link></Button>
        </section>
      )}
      <Suspense fallback={null}><FillerCard visit={r.visit_id} item={r.plan_item_id} /></Suspense>
      <section aria-label={`Kontrol ${r.name}`} className="grid min-w-0 justify-items-start gap-2">
        <h3 className="m-0 text-sm font-semibold">Kontrol</h3>
        {r.control && <p className={muted}>{r.control.outcome === "booked" && r.control.starts_at ? `Janji kontrol sudah dibuat: ${moment(r.control.starts_at, record.timezone)}.` : r.control.outcome ? CONTROL_OUTCOME[r.control.by_room ? "withdrawn" : r.control.outcome] : `Kontrol diminta untuk ${day(r.control.wanted_on)}. Menunggu front office.`}</p>}
        {r.control && !r.control.outcome
          ? <ControlWithdrawForm ctx={ctx} id={r.control.id} name={r.name} />
          : <ControlForm again={r.control?.outcome === "booked"} ctx={ctx} execution={r.execution_id} name={r.name} suggested={controls.filter((x) => x > record.today)} from={plus(record.today, 1)} to={plus(record.today, 366)} />}
      </section>
      </div>
    </div>
    </div>
  );
}

/** On Ruang: the reader's own finished treatments whose note still waits for a signature: one line with the count, the links once it is opened. */
export async function NotesDue() {
  const due = await own("notes-due", (db) => notesDue(db));
  if (!due || due.length === 0) return null;
  return (
    <details aria-label="Catatan yang menunggu tanda tangan" className="group/due min-w-0 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 px-4 text-sm [overflow-wrap:anywhere]">
      <summary className="flex min-h-[var(--target-clinical)] cursor-pointer list-none items-center gap-2 font-semibold [&::-webkit-details-marker]:hidden">
        <Clock aria-hidden="true" className="size-4 shrink-0 text-warning" />
        <span className="min-w-0 flex-1">{`${due.length} catatan tindakan menunggu tanda tangan Anda`}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform duration-[var(--dur-press)] group-open/due:rotate-180 motion-reduce:transition-none" />
      </summary>
      <Button asChild variant="outline" className={CLINICAL_CONTROL}><Link href="/ruang/catatan" prefetch={false} className="no-underline">Baca dan Tanda Tangani</Link></Button>
      <ul className="m-0 grid min-w-0 list-none gap-x-6 p-0 pb-2 @t4/page:grid-cols-2">
        {due.map((d) => <li key={d.execution_id}><Link href={`/ruang/${d.visit_id}`} prefetch={false} className="inline-flex min-h-[var(--target-clinical)] items-center underline underline-offset-2">{`${d.patient_name}, ${d.treatment}, ${moment(d.finished_at, d.timezone ?? "Asia/Jakarta")}`}</Link></li>)}
      </ul>
    </details>
  );
}
