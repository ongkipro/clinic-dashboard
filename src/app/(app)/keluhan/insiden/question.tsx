// "Catat sebagai insiden?" on a MERAH complaint (CLINICAL-28, 0227): Ya opens Catat Insiden filled in from the complaint, Tidak asks a reason. Once
// answered the card says what was answered. It never holds the handling of the complaint.
import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import { loadQuestion } from "./data";
import { when } from "./labels";
import { DeclineForm } from "./report-forms";

export async function IncidentQuestion({ task }: { task: string }) {
  const d = await loadQuestion(task);
  if (d === "failed") {
    return (
      <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm">
        Pertanyaan insiden belum bisa dibaca. Muat ulang halaman, atau <Link href={`/keluhan/insiden/baru?keluhan=${task}`}>Catat Insiden</Link> bila kejadian ini membahayakan pasien.
      </p>
    );
  }
  if (!d || !(d.q.ask || d.q.recorded || d.q.reason)) return null;
  const { q } = d;
  return (
    <section aria-label="Insiden keselamatan pasien" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm">
      <h2 className="m-0 text-sm font-semibold">{q.ask ? "Catat sebagai insiden?" : "Insiden keselamatan pasien"}</h2>
      {q.ask ? (
        <>
          <p className="m-0 text-muted-foreground">Keluhan merah bisa berarti kejadian yang membahayakan pasien. Data keluhan ini langsung terisi di laporan insiden.</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button asChild variant="outline"><Link href={`/keluhan/insiden/baru?keluhan=${task}`} className="no-underline"><ShieldAlert aria-hidden="true" />Ya, Catat Insiden</Link></Button>
            <DeclineForm ctx={d.ctx} task={task} />
          </div>
        </>
      ) : q.recorded ? (
        <p className="m-0">Keluhan ini sudah dicatat sebagai insiden.{q.incident_id && <>{" "}<Link href={`/keluhan/insiden/${q.incident_id}`}>Lihat Insiden</Link></>}</p>
      ) : (
        <p className="m-0 [overflow-wrap:anywhere]">{`Bukan insiden: ${q.reason}. Dijawab ${q.answered_name ?? "staf"}, ${when(q.answered_at!, d.tz)}.`}</p>
      )}
    </section>
  );
}
