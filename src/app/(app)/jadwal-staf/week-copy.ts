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

export type CopiedWeek = { cells: Record<string, CellValues>; copied: number; leave: number; closed: number; kept: number };

// The boxes ("staffId|date") to fill. Never touched: a day gone by, a box that already has hours, a day of leave, a day the branch is closed.
export function copyWeek(i: {
  staff: readonly string[]; days: readonly string[]; today: string; previous: readonly ShiftRow[]; leave: readonly Away[]; closures: readonly Shut[]; filled: (staffId: string, date: string) => boolean;
}): CopiedWeek {
  const r: CopiedWeek = { cells: {}, copied: 0, leave: 0, closed: 0, kept: 0 };
  for (const s of i.staff) for (const d of i.days) {
    if (d < i.today) continue;
    const before = i.previous.filter((x) => x.staffId === s && x.date === plus(d, -7));
    const w = before.find((x) => x.kind === "work");
    if (!w) continue;
    if (i.filled(s, d)) { r.kept++; continue; }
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
// covers a day without a shift and a day away alike, so the printed page never says that someone is on leave.
export function practiceHours(i: { staffId: string; date: string; shifts: readonly ShiftRow[]; leave: readonly Away[]; closures: readonly Shut[] }): string {
  const shut = i.closures.filter((c) => c.date === i.date);
  if (shut.some((c) => !c.from)) return "Klinik libur";
  const mine = i.shifts.filter((x) => x.staffId === i.staffId && x.date === i.date);
  let spans: Span[] = away(i.leave, i.staffId, i.date) ? [] : mine.filter((x) => x.kind === "work").map((x) => [x.starts, x.ends]);
  for (const b of mine) if (b.kind === "break") spans = cut(spans, b.starts, b.ends);
  for (const c of shut) spans = cut(spans, c.from!, c.until!);
  return spans.sort((a, b) => a[0].localeCompare(b[0])).map(([a, b]) => `${a}–${b}`.replaceAll(":", ".")).join(", ") || "Tidak praktik";
}
