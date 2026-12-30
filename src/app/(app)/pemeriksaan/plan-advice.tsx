// Beside the plan while the doctor writes it (0344): what the branch's responsible doctor confirmed for this patient (pregnant, breast feeding, isotretinoin) and for the
// treatments done shortly before. The same lines as in Ruang Tindakan, nothing is held. Nothing is shown before Angka Awal Klinis was confirmed, or when it cannot be read.
import { Notice } from "../../../components/ui/notice";
import { ADVICE_HEAD } from "../../../modules/treatment/advice";
import { activeZone } from "../active-zone";
import { todayAt } from "../branch-time";
import { loadIntervals, pairText } from "../ruang/intervals";
import { day } from "../ruang/record-text";
import { adviceLines, loadNotes } from "../ruang/room-notes";

export async function PlanAdvice({ visit, items }: { visit: string; items: { id: string; name: string }[] }) {
  const [notes, gaps] = await Promise.all([loadNotes(visit), loadIntervals(visit)]);
  const today = todayAt(await activeZone());
  const rows = items.map((i) => {
    const e = gaps?.early[i.id], p = gaps?.pairs?.[i.id];
    return { ...i, lines: [...adviceLines(notes, i.id, today), ...(e ? [`Baru ${e.days} hari sejak perawatan ini terakhir dilakukan, disarankan mulai ${day(e.from)}.`] : []), ...(p ? [pairText(p)] : [])] };
    // the same service twice in the plan says it once
  }).filter((x, n, all) => x.lines.length > 0 && all.findIndex((y) => y.name === x.name && y.lines.join() === x.lines.join()) === n);
  if (rows.length === 0) return null;
  return (
    <Notice tone="safety" role="region" aria-label="Saran untuk rencana ini">
      <div className="grid min-w-0 gap-2 font-normal text-foreground">
        <p className="m-0 font-medium">{ADVICE_HEAD}</p>
        {rows.map((r) => <div key={r.id} className="grid min-w-0 gap-0.5"><p className="m-0 font-medium">{r.name}</p>{r.lines.map((x) => <p key={x} className="m-0">{x}</p>)}</div>)}
      </div>
    </Notice>
  );
}
