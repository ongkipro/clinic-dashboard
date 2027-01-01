// JDW-09: is Saturday evening covered? The fewest people at work at one moment in the first and in the second half of the opening hours, per role, with
// leave and closed hours taken off. People on duty are counted, so a break is no hole. Pure: the grid counts its own unsaved cells with it.
import type { ShiftRow } from "../../../modules/scheduling/rosters/rosters";

type Span = { from: string; to: string };
export type Cover = { early: number | null; late: number | null }; // null: closed for that half
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** null: the branch is closed the whole day. */
export function coverOf(i: { rows: readonly ShiftRow[]; away: (staffId: string) => boolean; open: readonly Span[]; shut: readonly { from: string | null; until: string | null }[] }): Cover | null {
  if (i.open.length === 0 || i.shut.some((c) => !c.from)) return null;
  const open = i.open.map((o) => [min(o.from), min(o.to)]);
  const shut = i.shut.map((c) => [min(c.from!), min(c.until!)]);
  const rows = i.rows.filter((r) => r.kind === "work" && r.starts && r.ends && !i.away(r.staffId)).map((r) => ({ ...r, a: min(r.starts), z: min(r.ends) }));
  const [first, last] = [Math.min(...open.map((o) => o[0])), Math.max(...open.map((o) => o[1]))];
  const half = (first + last) / 2;
  const marks = [...new Set([half, ...open.flat(), ...shut.flat(), ...rows.flatMap((r) => [r.a, r.z])])].filter((t) => t >= first && t < last).sort((a, b) => a - b); // the number can only change here
  const within = (t: number, s: number[][]) => s.some(([a, z]) => a <= t && t < z);
  const at = (t: number) => new Set(rows.filter((r) => r.a <= t && t < r.z).map((r) => r.staffId)).size;
  const fewest = (of: number[]) => { const n = of.filter((t) => within(t, open) && !within(t, shut)).map(at); return n.length > 0 ? Math.min(...n) : null; };
  const [early, late] = [fewest(marks.filter((t) => t < half)), fewest(marks.filter((t) => t >= half))];
  return early === null && late === null ? null : { early, late };
}

/** Fewer than half of the same weekday a week earlier. */
export const thin = (now: number | null, before: number | null | undefined): boolean => now !== null && typeof before === "number" && now * 2 < before;
