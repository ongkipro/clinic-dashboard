// The rows of Pantauan (CF-3), one line each: in the room with a correction button, in the record without.
import type { Observation } from "../../../modules/treatment/record";
import { clockAt } from "../branch-time";

const KIND = { start: "Infus mulai", reading: "", end: "Infus selesai" } as const;
export const observationText = (o: Observation) => [KIND[o.kind], o.systolic !== undefined && `tekanan darah ${o.systolic}/${o.diastolic}`, o.pulse !== undefined && `nadi ${o.pulse}`, o.drip !== undefined && `${o.drip} tetes per menit`, o.complaint]
  .filter(Boolean).join(", ");
export function ObservationList({ rows, tz, fix }: { rows: Observation[]; tz: string; fix?: (o: Observation) => React.ReactNode }) {
  return (
    <ul aria-label="Pantauan" className="m-0 grid w-full min-w-0 list-none gap-2 p-0 text-sm">
      {rows.map((o) => (
        <li key={o.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium tabular-nums">{clockAt(o.at, tz)}</span>{` ${observationText(o)} `}<span className="text-muted-foreground">{`(${o.by}${o.corrected ? ", dikoreksi" : ""})`}</span></span>
          {fix?.(o)}
        </li>
      ))}
    </ul>
  );
}
