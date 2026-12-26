// Jadwal Staf, two pure helpers (GAPS N06): "Salin Minggu Lalu" fills the empty boxes of the open week from the week before it, and the printed
// doctor schedule turns shifts, breaks, closures and absence into hours per day. No database, no React.
import type { ShiftRow } from "../../../modules/scheduling/rosters/rosters";

export type CellValues = { starts: string; ends: string; bstart: string; bend: string };
type Away = { staffId: string; from: string; to: string; cancelledAt?: Date | null };
type Shut = { date: string; from: string | null; until: string | null };

const plus = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const away = (leave: readonly Away[], staffId: string, d: string) => leave.some((l) => !l.cancelledAt && l.staffId === staffId && l.from <= d && d <= l.to);

export type CopiedWeek = { cells: Record<string, CellValues>; copied: number; leave: number; closed: number; kept: number; gone: number };

// The boxes ("staffId|date") to fill. Never touched: a day gone by, a box that already has hours, a day of leave, a day the branch is closed, a day after the
// announced last working day (`until`).
export function copyWeek(i: {
  staff: readonly string[]; until?: Readonly<Record<string, string | null>>; days: readonly string[]; today: string; previous: readonly ShiftRow[]; leave: readonly Away[]; closures: readonly Shut[]; filled: (staffId: string, date: string) => boolean;
}): CopiedWeek {
  const r: CopiedWeek = { cells: {}, copied: 0, leave: 0, closed: 0, kept: 0, gone: 0 };
  for (const s of i.staff) for (const d of i.days) {
    if (d < i.today) continue;
    const before = i.previous.filter((x) => x.staffId === s && x.date === plus(d, -7));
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
export function copyMessage(r: CopiedWeek): string {
  const rest = [
    r.leave > 0 && `${r.leave} hari cuti atau izin dibiarkan kosong.`,
    r.gone > 0 && `${r.gone} hari setelah hari kerja terakhir dibiarkan kosong.`,
    r.closed > 0 && `${r.closed} kotak di hari libur cabang dibiarkan kosong.`,
    r.kept > 0 && `${r.kept} kotak yang sudah terisi tidak diubah.`,
  ].filter(Boolean).join(" ");
  if (r.copied > 0) return `${r.copied} jam kerja disalin dari minggu sebelumnya. ${rest ? `${rest} ` : ""}Periksa dulu, lalu tekan Simpan Jadwal.`;
  return rest ? `Tidak ada yang disalin. ${rest}` : "Tidak ada jam kerja yang bisa disalin dari minggu sebelumnya.";
}

type Span = [string, string];
const cut = (spans: Span[], from: string, to: string): Span[] =>
  spans.flatMap(([a, b]): Span[] => (to <= a || from >= b ? [[a, b]] : [...(a < from ? [[a, from] as Span] : []), ...(to < b ? [[to, b] as Span] : [])]));

// The hours a patient can meet this person on a day: the shifts without the breaks and without the hours the branch is closed. "Tidak praktik"
// covers a day without a shift, a day away and a day after the last working day alike, so the printed page never says that someone is on leave or leaves.
export function practiceHours(i: { staffId: string; date: string; until?: string | null; shifts: readonly ShiftRow[]; leave: readonly Away[]; closures: readonly Shut[] }): string {
  const shut = i.closures.filter((c) => c.date === i.date);
  if (shut.some((c) => !c.from)) return "Klinik libur";
  const mine = i.shifts.filter((x) => x.staffId === i.staffId && x.date === i.date);
  let spans: Span[] = away(i.leave, i.staffId, i.date) || (i.until && i.date > i.until) ? [] : mine.filter((x) => x.kind === "work").map((x) => [x.starts, x.ends]);
  for (const b of mine) if (b.kind === "break") spans = cut(spans, b.starts, b.ends);
  for (const c of shut) spans = cut(spans, c.from!, c.until!);
  return spans.sort((a, b) => a[0].localeCompare(b[0])).map(([a, b]) => `${a}–${b}`.replaceAll(":", ".")).join(", ") || "Tidak praktik";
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
