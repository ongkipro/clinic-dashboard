// Sesi lalu on the examination sheet: the points and doses really given at the last five treatments of this patient, read only, under today's map. The
// doctor of the open draft may take one over as a start; every point stays editable there.
import "server-only";
import { Disclosure } from "../../../components/ui/disclosure";
import type { RenderedContext } from "../../../modules/org/context/context";
import { pointSessions } from "../../../modules/treatment/points";
import { OUTCOME_LABEL } from "../ruang/labels";
import { moment } from "../ruang/record-text";
import { ownRead } from "./own-read";
import { PointsView } from "./point-map";
import { PART } from "./section";
import { SessionMarksForm } from "./session-form";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
export async function PastSessions({ ctx, visit, exam }: { ctx: RenderedContext; visit: string; /** the reader's own open draft */ exam?: string }) {
  const past = await ownRead("point-sessions", (db) => pointSessions(db, visit));
  if (past === null) return <p className={muted}>Titik sesi lalu belum dapat ditampilkan. Muat ulang halaman.</p>;
  if (past.length === 0) return null;
  return (
    <section aria-labelledby="sesi-lalu-h" className={PART}>
      <h3 id="sesi-lalu-h" className="m-0 text-sm font-semibold">Sesi lalu</h3>
      {past.map((s, i) => (
        <Disclosure key={s.execution_id} open={i === 0} summary={<>{s.name}<span className="font-normal text-muted-foreground">{` ${moment(s.finished_at, s.timezone)}`}</span></>}>
          <div className="grid min-w-0 gap-3 pb-2 pt-1">
            <p className={muted}>{`Dikerjakan ${s.performer} di ${s.branch}. ${s.outcome === "completed" ? "" : `${OUTCOME_LABEL[s.outcome]}. `}Catatan sesi itu, bukan anjuran dosis.`}</p>
            <PointsView points={s.points} label={`Titik ${s.name}`} />
            {exam && <SessionMarksForm ctx={ctx} visit={visit} exam={exam} execution={s.execution_id} name={s.name} />}
          </div>
        </Disclosure>
      ))}
    </section>
  );
}
