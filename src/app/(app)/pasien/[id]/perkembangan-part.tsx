// Hasil tahap on the examination sheet (CF-8): the stages of which something was given, the doctor's last word about each, and the question when a stage is done.
import "server-only";
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import { shortDay } from "../../../../modules/clinical/plans/words";
import { patientProgress } from "../../../../modules/clinical/progress/progress";
import { lastEvaluation, RESULT } from "../../../../modules/clinical/progress/words";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ownRead } from "../../pemeriksaan/own-read";
import { EvaluationForm } from "./perkembangan-form";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
export const loadProgress = (patient: string) => ownRead("patient-progress", (db) => patientProgress(db, patient));

/** `exam`: the doctor's own open examination, else null: then the words are read only. */
export async function StageResults({ ctx, patient, exam }: { ctx: RenderedContext; patient: string; exam: string | null }) {
  const p = await loadProgress(patient);
  if (!p) return <p className={muted}>Hasil tahap belum dapat ditampilkan. Muat ulang halaman.</p>;
  const stages = p.stages ?? [];
  return (
    <div className="grid min-w-0 gap-3">
      {stages.length > 0 && (
        <ul aria-label="Hasil tiap tahap" className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm">
          {stages.map((s) => {
            const e = lastEvaluation(p, s.plan_id, s.stage);
            return (
              <li key={`${s.plan_id}${s.stage}`} className="[overflow-wrap:anywhere]"><span className="font-medium">{`${s.title}, tahap ${s.stage}`}</span>
                {s.due && <span className="block text-warning">Semua tindakan tahap ini selesai. Nilai hasilnya.</span>}
                {e && <span className="block text-muted-foreground">{`${RESULT[e.result]}, ${e.doctor}, ${shortDay(e.on)}. ${e.next_step}`}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        {exam && stages.length > 0 && <EvaluationForm ctx={ctx} exam={exam} stages={stages} />}
        <Button asChild variant="outline"><Link href={`/pasien/${patient}/perkembangan`} prefetch={false} className="no-underline">Perkembangan</Link></Button>
      </div>
    </div>
  );
}
