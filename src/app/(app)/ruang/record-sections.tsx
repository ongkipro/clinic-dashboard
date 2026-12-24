// What Ceklis Tindakan shows of a finished treatment (GAPS N04): the record with its note, the aftercare to give along and the control visit. Read apart
// from the checklist itself: when it cannot be read the checklist still works, and says so.
import "server-only";
import { Clock } from "lucide-react";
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
import { CONTROL_OUTCOME, day, moment } from "./record-text";
import { RecordView } from "./record-view";

const muted = "m-0 text-sm text-muted-foreground";
export const loadRecord = (visit: string) => own("record", (db) => visitRecord(db, visit));

const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export function FinishedRecord({ record, item, ctx, fallback, devices, controls = [], factor = true }: { factor?: boolean; record: VisitRecord | null; controls?: string[]; item: string; ctx: RenderedContext; fallback: string; devices: React.ReactNode }) {
  const r: RoomRecord | undefined = record?.items.find((x) => x.plan_item_id === item);
  if (!record || !r) return <><p className={muted}>{fallback}</p><p className={muted}>Catatan tindakan belum dapat ditampilkan. Muat ulang halaman.</p>{devices}</>;
  return (
    <div className={`grid min-w-0 gap-4 ${ROOM_BUTTONS}`}>
      <RecordView r={r} devices={devices} />
      <NoteForm ctx={ctx} r={r} factor={factor} />
      <PerformerChange ctx={ctx} visit={r.visit_id} execution={r.execution_id} name={r.name} />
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
        {r.control && <p className={muted}>{r.control.outcome === "booked" && r.control.starts_at ? `Janji kontrol sudah dibuat: ${moment(r.control.starts_at, record.timezone)}.` : r.control.outcome ? CONTROL_OUTCOME[r.control.by_room ? "withdrawn" : r.control.outcome] : `Kontrol diminta untuk ${day(r.control.wanted_on)}. Menunggu resepsionis.`}</p>}
        {r.control && !r.control.outcome
          ? <ControlWithdrawForm ctx={ctx} id={r.control.id} name={r.name} />
          : <ControlForm ctx={ctx} execution={r.execution_id} name={r.name} suggested={controls.filter((x) => x > record.today)} from={plus(record.today, 1)} to={plus(record.today, 366)} />}
      </section>
    </div>
  );
}

/** On Ruang: the reader's own finished treatments whose note still waits for a signature. */
export async function NotesDue() {
  const due = await own("notes-due", (db) => notesDue(db));
  if (!due || due.length === 0) return null;
  return (
    <section aria-labelledby="catatan-menunggu" className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 px-4 py-3 text-sm [overflow-wrap:anywhere]">
      <h2 id="catatan-menunggu" className="m-0 flex items-start gap-2 text-sm font-semibold"><Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />{`${due.length} catatan tindakan menunggu tanda tangan Anda`}</h2>
      <ul className="m-0 grid min-w-0 list-none gap-x-6 p-0 @t4/page:grid-cols-2">
        {due.map((d) => <li key={d.execution_id}><Link href={`/ruang/${d.visit_id}`} prefetch={false} className="inline-flex min-h-[var(--target-clinical)] items-center underline underline-offset-2">{`${d.patient_name}, ${d.treatment}, ${moment(d.finished_at, d.timezone ?? "Asia/Jakarta")}`}</Link></li>)}
      </ul>
    </section>
  );
}
