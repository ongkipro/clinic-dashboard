// On Ruang Tindakan: all rooms of the branch. Kept separate from running.tsx so the list page doesn't bundle visit-detail forms.
import Link from "next/link";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type Running, runningNow } from "../../../modules/treatment/room-time";
import { CLINICAL_CARD } from "../pemeriksaan/section";
import { CLINICAL_CONTROL, STAGE_LABEL } from "./labels";
import { own } from "./own";
import { StageTimer, TimeLeft } from "./timers";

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
