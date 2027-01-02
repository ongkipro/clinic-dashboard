// Jadwal Staf, pure helpers (GAPS N06, JDW-02): "Salin dari Minggu" fills the empty boxes of the open week from an earlier one, "Ulangi Sampai" does the
// same for the weeks after it (repeat.ts), the shift chips are read from the hours in sight, and the printed schedule turns shifts, breaks, closures and
// absence into hours per day. No database, no React.
import type { ShiftRow } from "../../../modules/scheduling/rosters/rosters";

export type CellValues = { starts: string; ends: string; bstart: string; bend: string };
type Away = { staffId: string; from: string; to: string; cancelledAt?: Date | null };
type Shut = { date: string; from: string | null; until: string | null };

export const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
export const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const away = (leave: readonly Away[], staffId: string, d: string) => leave.some((l) => !l.cancelledAt && l.staffId === staffId && l.from <= d && d <= l.to);

export type CopiedWeek = { cells: Record<string, CellValues>; copied: number; leave: number; closed: number; kept: number; gone: number };

// The boxes ("staffId|date") to fill. Never touched: a day gone by, a box that already has hours, a day of leave, a day the branch is closed, a day after the
// announced last working day (`until`). `back`: how many days earlier the hours stand in `previous` (whole weeks; the week before by default).
export function copyWeek(i: {
  staff: readonly string[]; until?: Readonly<Record<string, string | null>>; days: readonly string[]; today: string; previous: readonly ShiftRow[]; leave: readonly Away[]; closures: readonly Shut[]; filled: (staffId: string, date: string) => boolean; back?: number;
}): CopiedWeek {
  const r: CopiedWeek = { cells: {}, copied: 0, leave: 0, closed: 0, kept: 0, gone: 0 };
  for (const s of i.staff) for (const d of i.days) {
    if (d < i.today) continue;
    const before = i.previous.filter((x) => x.staffId === s && x.date === addDays(d, -(i.back ?? 7)));
    const w = before.find((x) => x.kind === "work");
    if (!w) continue;
    if (i.filled(s, d)) { r.kept++; continue; }
    if (i.until?.[s] && d > i.until[s]) { r.gone++; continue; }
    if (away(i.leave, s, d)) { r.leave++; continue; }
    if (i.closures.some((c) => c.date === d && !c.from)) { r.closed++; continue; }
    const b = before.find((x) => x.kind === "break");
    r.cells[`${s}|${d}`] = { starts: w.starts, ends: w.ends, bstart: b?.starts ?? "", bend: b?.ends ?? "" };
    r.copied++;
  }
  return r;
}

// What the button says it did: always an answer, also when nothing was copied.
export function copyMessage(r: CopiedWeek, from = "minggu sebelumnya"): string {
  const rest = [
    r.leave > 0 && `${r.leave} hari cuti atau izin dibiarkan kosong.`,
    r.gone > 0 && `${r.gone} hari setelah hari kerja terakhir dibiarkan kosong.`,
    r.closed > 0 && `${r.closed} kotak di hari libur cabang dibiarkan kosong.`,
    r.kept > 0 && `${r.kept} kotak yang sudah terisi tidak diubah.`,
  ].filter(Boolean).join(" ");
  if (r.copied > 0) return `${r.copied} hari kerja disalin dari ${from}. ${rest ? `${rest} ` : ""}Periksa dulu, lalu tekan Simpan Jadwal.`;
  return rest ? `Tidak ada yang disalin. ${rest}` : `Tidak ada jam kerja yang bisa disalin dari ${from}.`;
}

type Span = [string, string];
const cut = (spans: Span[], from: string, to: string): Span[] =>
  spans.flatMap(([a, b]): Span[] => (to <= a || from >= b ? [[a, b]] : [...(a < from ? [[a, from] as Span] : []), ...(to < b ? [[to, b] as Span] : [])]));

// The hours a patient can meet this person on a day: the shifts without the breaks and without the hours the branch is closed. "Tidak praktik" (or `off`)
// covers a day without a shift, a day away and a day after the last working day alike, so the printed page never says that someone is on leave or leaves.
export function practiceHours(i: { off?: string; staffId: string; date: string; until?: string | null; shifts: readonly ShiftRow[]; leave: readonly Away[]; closures: readonly Shut[] }): string {
  const shut = i.closures.filter((c) => c.date === i.date);
  if (shut.some((c) => !c.from)) return "Klinik libur";
  const mine = i.shifts.filter((x) => x.staffId === i.staffId && x.date === i.date);
  let spans: Span[] = away(i.leave, i.staffId, i.date) || (i.until && i.date > i.until) ? [] : mine.filter((x) => x.kind === "work").map((x) => [x.starts, x.ends]);
  for (const b of mine) if (b.kind === "break") spans = cut(spans, b.starts, b.ends);
  for (const c of shut) spans = cut(spans, c.from!, c.until!);
  return spans.sort((a, b) => a[0].localeCompare(b[0])).map(([a, b]) => `${a}–${b}`.replaceAll(":", ".")).join(", ") || (i.off ?? "Tidak praktik");
}

/** Why these four times cannot be saved, in the words the box shows; null when they can. As the database checks them (staff_shifts, break_outside_shift). */
export function cellError(v: CellValues): string | null {
  if (!v.starts && !v.ends) return v.bstart || v.bend ? "Isi jam kerja dulu, baru istirahat." : null;
  if (!v.starts || !v.ends) return "Isi jam mulai dan jam selesai.";
  if (v.ends <= v.starts) return "Jam selesai harus setelah jam mulai.";
  if (!v.bstart && !v.bend) return null;
  if (!v.bstart || !v.bend) return "Isi mulai dan selesai istirahat.";
  if (v.bend <= v.bstart) return "Selesai istirahat harus setelah mulainya.";
  return v.bstart < v.starts || v.bend > v.ends ? "Istirahat harus di dalam jam kerja." : null;
}

/** One box as it was drawn, posted beside its four times: what the person at the form saw. */
export const boxText = (v: CellValues) => [v.starts, v.ends, v.bstart, v.bend].join("|");
const textOf = (rows: readonly ShiftRow[]) => { const w = rows.find((r) => r.kind === "work"), b = rows.find((r) => r.kind === "break"); return boxText({ starts: w?.starts ?? "", ends: w?.ends ?? "", bstart: b?.starts ?? "", bend: b?.ends ?? "" }); };
/**
 * Two people plan the same week: only the boxes this person changed are written, over the roster as it is `now`; every other box keeps what a
 * colleague saved meanwhile. A box that both changed is a clash, which its owner sees before it is replaced. The database replaces every day from
 * `today` on of the staff it is given, so a stored day the form did not send is carried along, and an untouched past day is left out.
 */
export function mergeWeek(boxes: readonly { staffId: string; date: string; was: string; v: CellValues }[], now: readonly ShiftRow[], today: string) {
  const at = (s: string, d: string) => now.filter((r) => r.staffId === s && r.date === d);
  const mine = boxes.filter((b) => boxText(b.v) !== b.was);
  const clash = mine.filter((b) => { const n = textOf(at(b.staffId, b.date)); return n !== b.was && n !== boxText(b.v); }).map((b) => ({ staffId: b.staffId, date: b.date, now: at(b.staffId, b.date) }));
  const staff = [...new Set(mine.map((b) => b.staffId))];
  const kept = now.filter((r) => staff.includes(r.staffId) && r.date >= today && !mine.some((b) => b.staffId === r.staffId && b.date === r.date));
  const rows = mine.flatMap((b): ShiftRow[] => {
    const row = (kind: ShiftRow["kind"], starts: string, ends: string): ShiftRow[] => (starts || ends ? [{ staffId: b.staffId, date: b.date, starts, ends, kind }] : []);
    return [...row("work", b.v.starts, b.v.ends), ...row("break", b.v.bstart, b.v.bend)];
  });
  return { staff, rows: [...kept, ...rows], clash };
}

/** The different hours that stand in these cells, the most used first. */
export function shiftKinds(cells: readonly CellValues[]): CellValues[] {
  const by = new Map<string, { v: CellValues; n: number }>();
  for (const v of cells) if (v.starts && !cellError(v)) by.set(boxText(v), { v, n: (by.get(boxText(v))?.n ?? 0) + 1 });
  return [...by.values()].sort((a, b) => b.n - a.n || boxText(a.v).localeCompare(boxText(b.v))).map((x) => x.v);
}
export const MAX_KINDS = 6;
/** The chips above the grid: at most six. The stored ones keep their place while somebody fills the grid; hours typed just now join at the end. */
export function shiftChips(stored: readonly CellValues[], typed: readonly CellValues[]): CellValues[] {
  const old = shiftKinds(stored).slice(0, MAX_KINDS);
  const fresh = shiftKinds(typed).filter((v) => !old.some((o) => boxText(o) === boxText(v))).slice(0, MAX_KINDS);
  return [...old.slice(0, MAX_KINDS - fresh.length), ...fresh];
}

/** "Ulangi Sampai": how many weeks after the last source week it can fill. */
export const REPEAT_WEEKS = 8;
/** The days a repeat really fills: a day that clashes with another branch never is. */
export const willFill = (p: { total: number; weeks: readonly { clash: number }[] }) => p.total - p.weeks.reduce((n, w) => n + w.clash, 0);
export type RepeatedWeek = CopiedWeek & { week: string };
/**
 * The weeks after `week` up to and including the day `to`, each filled as Salin does. `pair`: two weeks in turn, the one before `week` and `week` itself
 * (early and late); so the first week to fill takes the hours of the one before. `rows`: the source weeks and everything already stored in the weeks to fill.
 */
export function repeatWeeks(i: {
  staff: readonly string[]; until: Readonly<Record<string, string | null>>; week: string; pair: boolean; to: string; today: string; rows: readonly ShiftRow[]; leave: readonly Away[]; closures: readonly Shut[];
}): RepeatedWeek[] {
  const taken = new Set(i.rows.map((r) => `${r.staffId}|${r.date}`));
  const out: RepeatedWeek[] = [];
  for (let k = 1; k <= REPEAT_WEEKS && addDays(i.week, 7 * k) <= i.to; k++) {
    const week = addDays(i.week, 7 * k);
    const source = i.pair && k % 2 === 1 ? addDays(i.week, -7) : i.week;
    const end = addDays(source, 6);
    out.push({ week, ...copyWeek({ ...i, days: [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(week, n)).filter((d) => d <= i.to), back: 7 * (source === i.week ? k : k + 1),
      previous: i.rows.filter((r) => r.date >= source && r.date <= end), filled: (s, d) => taken.has(`${s}|${d}`) }) });
  }
  return out;
}
