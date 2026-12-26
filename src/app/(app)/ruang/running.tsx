// Every treatment that runs: on the visit, each with its room, stage and clock (two people may work on one patient at the same time), and on Ruang Tindakan the
// whole branch in one card, so nobody waits longer under numbing cream than was meant (CF-10).
import Link from "next/link";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type Running, type RunningNow as Live, runningNow, TIMED } from "../../../modules/treatment/room-time";
import type { TreatmentView } from "../../../modules/treatment/treatment";
import { CLINICAL_CARD } from "../pemeriksaan/section";
import { StageTimer } from "./forms";
import { CLINICAL_CONTROL, ROOM_BUTTONS, STAGE_LABEL } from "./labels";
import { own } from "./own";
import { HelperForm, TargetForm, TimeLeft, WaitForm } from "./room-clock";

type View = Pick<TreatmentView, "items" | "rooms" | "now"> & Partial<Pick<TreatmentView, "assistants">>;
export const runningOf = (v: Pick<View, "items">) => v.items.filter((i) => i.execution && i.execution.state !== "finished");
export const loadRunning = (visit: string) => own("running", (db) => runningNow(db, visit));

/** `live`: the minutes, the marks and the people (0542); without it the clocks still stand. */
export function RunningNow({ view: v, live = null, ctx }: { view: View; live?: Live | null; ctx?: RenderedContext }) {
  const running = runningOf(v);
  if (running.length === 0) return null;
  return (
    <ul aria-label="Tindakan yang berjalan" className={`${CLINICAL_CARD} m-0 list-none gap-3`}>
      {running.map((i) => {
        const e = i.execution!;
        const l = live?.running.find((x) => x.execution_id === e.id);
        return (
          <li key={i.plan_item_id} className={`flex min-w-0 flex-wrap items-center gap-3 ${ROOM_BUTTONS}`}>
            <div className="grid min-w-0 flex-[1_1_10rem] gap-1">
            <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`${v.rooms.find((r) => r.id === e.room_id)?.name ?? "Ruang belum ditentukan"} · ${i.name} · ${STAGE_LABEL[e.stage]}`}</p>
            {l && <p className="m-0 text-sm [overflow-wrap:anywhere]">{[l.performer, l.assistant && `dibantu ${l.assistant}`].filter(Boolean).join(", ")}</p>}
            {l?.waits_doctor && <span className="justify-self-start"><StatusBadge tone="warning">Menunggu Dokter</StatusBadge></span>}
            </div>
            <div className="min-w-0 @t3/page:mr-3">{l?.minutes ? <TimeLeft key={`${e.stage_started_at}${l.minutes}`} name={i.name} stageStartedAt={e.stage_started_at} pausedAt={e.paused_at} minutes={l.minutes} serverNow={v.now} /> : <StageTimer stageStartedAt={e.stage_started_at} pausedAt={e.paused_at} serverNow={v.now} />}</div>
            {l && ctx && (
              <>
                {TIMED.includes(e.stage) && <TargetForm key={`${e.stage}${l.minutes}`} ctx={ctx} execution={e.id} minutes={l.minutes} usual={l.usual} name={i.name} />}
                  <WaitForm key={String(!!l.waits_doctor)} ctx={ctx} execution={e.id} on={!!l.waits_doctor} name={i.name} doctor={ctx.r === "doctor"} />
                  {l.may_assist && v.assistants && <HelperForm ctx={ctx} execution={e.id} name={i.name} now={l.assistant_id} people={v.assistants.filter((p) => p.staff_id !== e.performer_staff_id && p.staff_id !== l.assistant_id).map((p) => ({ id: p.staff_id, name: p.name }))} />}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const Clock = ({ r, now }: { r: Running; now: string }) => (r.minutes
  ? <TimeLeft small key={`${r.stage_started_at}${r.minutes}`} name={`${r.patient_name}, ${r.treatment}`} stageStartedAt={r.stage_started_at} pausedAt={r.paused_at} minutes={r.minutes} serverNow={now} />
  : <span className="[&>span]:text-sm [&>span]:font-semibold [&>span]:leading-5"><StageTimer stageStartedAt={r.stage_started_at} pausedAt={r.paused_at} serverNow={now} /></span>);
/** On Ruang Tindakan: all rooms of the branch. */
export async function RunningBoard() {
  const d = await own("running-board", (db) => runningNow(db));
  if (!d || d.running.length === 0) return null;
  return (
    <section aria-label="Sedang berjalan" className={`${CLINICAL_CARD} gap-2`}>
      <h2 className="m-0 text-base font-semibold">Sedang berjalan</h2>
      <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {d.running.map((r) => (
          <li key={r.execution_id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 py-1">
            <Link href={`/ruang/${r.visit_id}`} prefetch={false} className={`${CLINICAL_CONTROL} grid min-w-0 grow basis-[16rem] content-center text-sm text-foreground no-underline [overflow-wrap:anywhere]`}>
              <span className="font-semibold">{r.patient_name}</span>
              <span className="text-muted-foreground">{[r.room ?? "Ruang belum ditentukan", r.treatment, STAGE_LABEL[r.stage], r.performer].filter(Boolean).join(" · ")}</span>
            </Link>
            {r.waits_doctor && <StatusBadge tone="warning">Menunggu Dokter</StatusBadge>}
            <Clock r={r} now={d.now} />
          </li>
        ))}
      </ul>
    </section>
  );
}
