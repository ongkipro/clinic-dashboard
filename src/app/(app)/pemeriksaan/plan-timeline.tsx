// Jadwal sesi of one plan (0648): every session in the order it comes, given, booked or still to come, with how far the plan is. No hooks: the examination
// sheet draws it in the browser, the profile on the server. A planned day is an estimate and says so.
import { CalendarCheck, Check, Circle, Clock } from "lucide-react";
import { cn } from "cn";
import { type PlanSession, shortDay } from "../../../modules/clinical/plans/words";

const LOOK = {
  done: { icon: Check, dot: "border-success bg-success text-card", word: "Selesai" },
  booked: { icon: CalendarCheck, dot: "border-primary bg-tint-select text-tint-ink", word: "Sudah ada janji" },
  planned: { icon: Circle, dot: "border-border bg-card text-muted-foreground", word: "Belum dijadwalkan" },
  late: { icon: Clock, dot: "border-warning bg-warning-soft text-warning", word: "Lewat waktunya, belum dijadwalkan" },
} as const;
const when = (s: PlanSession) => (s.on === null ? (s.state === "done" ? "Tanggal tidak tercatat" : "Waktu belum diisi") : `${s.state === "planned" || s.state === "late" ? "Sekitar " : ""}${shortDay(s.on)}`);

// Sessions of one item without a day say nothing apart: they stand as one line.
type Row = PlanSession & { last: number };
const itemOf = (s: PlanSession) => s.key.slice(0, s.key.lastIndexOf("-")); // two items may have one name
const rowsOf = (sessions: PlanSession[]) => sessions.reduce<Row[]>((out, s) => {
  const p = out.at(-1);
  if (p && s.on === null && p.on === null && s.state === "planned" && p.state === "planned" && s.n === p.last + 1 && itemOf(s) === itemOf(p)) p.last = s.n;
  else out.push({ ...s, last: s.n });
  return out;
}, []);

export function PlanTimeline({ sessions }: { sessions: PlanSession[] }) {
  if (sessions.length === 0) return null;
  const rows = rowsOf(sessions);
  const done = sessions.filter((s) => s.state === "done").length;
  return (
    <div data-slot="jadwal-sesi" className="grid min-w-0 gap-2">
      <div className="grid min-w-0 gap-1.5">
        <p className="m-0 flex min-w-0 flex-wrap justify-between gap-x-3 text-sm"><span className="font-semibold">Jadwal sesi</span><span className="tabular-nums text-muted-foreground">{`${done} dari ${sessions.length} selesai`}</span></p>
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full origin-left rounded-full bg-success transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${done / sessions.length})` }} /></div>
      </div>
      <ol aria-label="Jadwal sesi" className="rise m-0 grid min-w-0 list-none p-0">
        {rows.map((s, i) => {
          const { icon: Icon, dot, word } = LOOK[s.state];
          return (
            <li key={s.key} data-state={s.state} className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2.5">
              <span aria-hidden="true" className="grid grid-rows-[1.5rem_minmax(0,1fr)] justify-items-center">
                <span className={cn("grid size-6 place-items-center rounded-full border", dot)}><Icon className="size-3.5" /></span>
                {i < rows.length - 1 && <span className="w-px bg-border" />}
              </span>
              <span className={cn("grid min-w-0 content-start gap-0.5 text-sm [overflow-wrap:anywhere]", i < rows.length - 1 && "pb-3")}>
                <span className="font-medium tabular-nums">{when(s)}</span>
                <span>{`${s.name}${s.of > 1 ? `, sesi ${s.last > s.n ? `${s.n} sampai ${s.last}` : s.n} dari ${s.of}` : ""}`}</span>
                <span className={cn("text-xs", s.state === "late" ? "text-warning" : "text-muted-foreground")}>{word}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
