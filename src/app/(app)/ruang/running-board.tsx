// On Ruang Tindakan: all rooms of the branch. Kept separate from running.tsx so the list page doesn't bundle visit-detail forms.
import Link from "next/link";
import { StatusBadge } from "../../../components/ui/status-badge";
import { renderedContext } from "../../../modules/org/context/context";
import { requestContext } from "../../../modules/org/context/store";
import { branchRooms } from "../../../modules/org/branches/branches";
import { type Running, runningNow, TIMED } from "../../../modules/treatment/room-time";
import { activeZone } from "../active-zone";
import { CLINICAL_CARD } from "../pemeriksaan/section";
import { CLINICAL_CONTROL, dripLine, hour, ROOM_BUTTONS, STAGE_LABEL } from "./labels";
import { own } from "./own";
import { MoveForm, TakeForm } from "./take-forms";
import { StageTimer, TimeLeft } from "./timers";

const Clock = ({ r, now }: { r: Running; now: string }) => (r.minutes && TIMED.includes(r.stage)
  ? <TimeLeft small key={`${r.stage_started_at}${r.minutes}`} name={`${r.patient_name}, ${r.treatment}`} stageStartedAt={r.stage_started_at} pausedAt={r.paused_at} minutes={r.minutes} serverNow={now} />
  : <span className="[&>span]:text-sm [&>span]:font-semibold [&>span]:leading-5"><StageTimer stageStartedAt={r.stage_started_at} pausedAt={r.paused_at} serverNow={now} /></span>);

/** On Ruang Tindakan: all rooms of the branch, who is over time first. Two treatments of one patient are two rows and one holder: both change together. */
export async function RunningBoard() {
  const d = await own("running-board", (db) => runningNow(db));
  if (!d || d.running.length === 0) return null;
  const rc = await requestContext();
  const c = rc.kind === "ok" ? rc.active.context : null;
  const [tz, rooms] = await Promise.all([activeZone(), c?.activeBranchId ? own("running-rooms", (db) => branchRooms(db, c.activeBranchId!, { kind: "treatment", activeOnly: true })) : null]);
  const others = (r: Running) => [
    r.holder && `Dijaga: ${r.holder_id === c?.staffId ? "Anda" : r.holder}`, r.performer && r.performer !== r.holder && `Pelaksana: ${r.performer}`].filter(Boolean).join(" · ");
  return (
    <section aria-label="Sedang berjalan" className={`${CLINICAL_CARD} gap-2`}>
      <h2 className="m-0 text-base font-semibold">Sedang berjalan</h2>
      <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {d.running.map((r) => (
          <li key={r.execution_id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 py-1">
            <Link href={`/ruang/${r.visit_id}`} prefetch={false} className={`${CLINICAL_CONTROL} grid min-w-0 grow basis-[16rem] content-center text-sm text-foreground no-underline [overflow-wrap:anywhere]`}>
              <span className="font-semibold">{r.patient_name}</span>
              <span className="text-muted-foreground">{[r.room ?? "Ruang belum ditentukan", r.treatment, STAGE_LABEL[r.stage]].filter(Boolean).join(" · ")}</span>
              {others(r) && <span className="text-muted-foreground">{others(r)}</span>}
              {dripLine(r, tz) && <span className="text-muted-foreground">{dripLine(r, tz)}</span>}
              {r.holder_note && <span>{`Pesan dari ${r.holder_note_by}: ${r.holder_note}`}</span>}
            </Link>
            {r.waits_doctor && <StatusBadge tone="warning">Menunggu Dokter</StatusBadge>}
            <Clock r={r} now={d.now} />
            {c && (
              <div className={`flex min-w-0 flex-wrap items-start gap-2 ${ROOM_BUTTONS}`}>
                {r.holder_id !== c.staffId && <TakeForm ctx={renderedContext(c)} visit={r.visit_id} name={`${r.patient_name}, ${r.treatment}`} what={r.holder_id ? "over" : "take"} seen={r.holder_id ?? ""}
                  ask={r.holder_since ? `Dijaga ${r.holder} sejak ${hour(r.holder_since, tz)}. Ambil alih? Pelaksana dan komisi tidak berubah.` : ""} />}
                <MoveForm ctx={renderedContext(c)} visit={r.visit_id} name={`${r.patient_name}, ${r.treatment}`} rooms={(rooms ?? []).map(({ id, name }) => ({ id, name }))} now={r.room_id} holder={r.holder_id} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
