// Proposes and compares a doctor's weekly practice hours summary from 28 days of published-branch work shifts (G7 / PR-66).
// Pure: no database; never writes the site automatically.
import { clockLabel } from "../links";

export type DoctorShiftRow = {
  branch: string;
  from: string; // YYYY-MM-DD (today in branch timezone)
  date: string; // YYYY-MM-DD
  starts: string; // HH:MM
  ends: string; // HH:MM
};

const WEEK_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;
const MON_FIRST = [1, 2, 3, 4, 5, 6, 0] as const;
const LIST_ID = new Intl.ListFormat("id", { type: "conjunction" });
const MAX_SUMMARY_LENGTH = 240;

const dayNum = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
const weekdayFromNum = (n: number) => new Date(n * 86_400_000).getUTCDay();

function formatDayIndices(monIndices: number[]): string {
  const runs: number[][] = [];
  for (const idx of monIndices) {
    const last = runs.at(-1);
    if (last && idx === last[last.length - 1] + 1) last.push(idx);
    else runs.push([idx]);
  }
  const parts: string[] = [];
  for (const run of runs) {
    if (run.length >= 3) {
      parts.push(`${WEEK_NAMES[MON_FIRST[run[0]]]} sampai ${WEEK_NAMES[MON_FIRST[run[run.length - 1]]]}`);
    } else {
      for (const idx of run) parts.push(WEEK_NAMES[MON_FIRST[idx]]);
    }
  }
  return LIST_ID.format(parts);
}

function summarizeBranch(rows: readonly DoctorShiftRow[]): string | null {
  if (rows.length === 0) return null;
  let from = rows[0].from;
  let end = "";
  for (const r of rows) {
    if (r.from < from) from = r.from;
    if (r.date >= r.from && r.date > end) end = r.date;
  }
  if (!end || end < from) return null;

  const fromN = dayNum(from);
  const endN = dayNum(end);
  const totalByDay = [0, 0, 0, 0, 0, 0, 0];
  for (let d = fromN; d <= endN; d++) {
    totalByDay[weekdayFromNum(d)] += 1;
  }

  // Group shifts by date, sorted chronologically and by starts time.
  const byDate = new Map<string, { starts: string; ends: string }[]>();
  for (const r of rows) {
    if (r.date < from || r.date > end) continue;
    const list = byDate.get(r.date) ?? [];
    list.push({ starts: r.starts, ends: r.ends });
    byDate.set(r.date, list);
  }

  const datesByWeekday = new Map<number, string[]>();
  for (const date of [...byDate.keys()].sort()) {
    const w = weekdayFromNum(dayNum(date));
    const list = datesByWeekday.get(w) ?? [];
    list.push(date);
    datesByWeekday.set(w, list);
  }

  const weekdayHours = new Map<number, string>();
  for (const w of MON_FIRST) {
    const total = totalByDay[w];
    const dates = datesByWeekday.get(w) ?? [];
    if (total === 0 || dates.length === 0 || dates.length * 2 < total) continue;
    // Most frequent daily hours string wins; earliest date breaks ties.
    const counts = new Map<string, { count: number; first: string }>();
    for (const dt of dates) {
      const shifts = [...(byDate.get(dt) ?? [])].sort((a, b) => (a.starts < b.starts ? -1 : a.starts > b.starts ? 1 : a.ends.localeCompare(b.ends)));
      const text = shifts.map((s) => `${clockLabel(s.starts)} sampai ${clockLabel(s.ends)}`).join(" dan ");
      const cur = counts.get(text);
      if (cur) cur.count += 1;
      else counts.set(text, { count: 1, first: dt });
    }
    let best = "";
    let bestCount = -1;
    let bestFirst = "";
    for (const [text, info] of counts) {
      if (info.count > bestCount || (info.count === bestCount && info.first < bestFirst)) {
        best = text;
        bestCount = info.count;
        bestFirst = info.first;
      }
    }
    if (best) weekdayHours.set(w, best);
  }

  if (weekdayHours.size === 0) return null;

  // Group weekdays with identical hours, ordered by first day (Monday first).
  const groups = new Map<string, number[]>();
  for (let i = 0; i < MON_FIRST.length; i++) {
    const h = weekdayHours.get(MON_FIRST[i]);
    if (!h) continue;
    const list = groups.get(h) ?? [];
    list.push(i);
    groups.set(h, list);
  }

  return [...groups.entries()].map(([hours, indices]) => `${formatDayIndices(indices)} ${hours}`).join("; ");
}

/** `elsewhere`: the doctor also works at a branch that this reader may not look at. `branches`: the names on the public site. */
export type DoctorHours = { rows: DoctorShiftRow[]; elsewhere: boolean; branches: string[] };
export type BranchHours = { branch: string; text: string };
export type NoProposal = "unreadable" | "elsewhere" | "empty" | "irregular" | "long";

/** The weekly hours of the roster, per branch, as one text for the site; or why there is none. `hours` null: this role may not read it. */
export function readRoster(hours: DoctorHours | null): { proposal: string; parts: BranchHours[] } | { proposal: null; why: NoProposal } {
  if (!hours) return { proposal: null, why: "unreadable" };
  if (hours.elsewhere) return { proposal: null, why: "elsewhere" };
  if (hours.rows.length === 0) return { proposal: null, why: "empty" };
  const byBranch = new Map<string, DoctorShiftRow[]>();
  for (const r of hours.rows) byBranch.set(r.branch, [...(byBranch.get(r.branch) ?? []), r]);
  const parts = [...byBranch].flatMap(([branch, rows]) => {
    const text = summarizeBranch(rows);
    return text ? [{ branch, text }] : [];
  });
  if (parts.length === 0) return { proposal: null, why: "irregular" };
  const proposal = byBranch.size === 1 ? parts[0].text : parts.map((s) => `${s.branch}: ${s.text}`).join("; ");
  return proposal.length > MAX_SUMMARY_LENGTH ? { proposal: null, why: "long" } : { proposal, parts };
}

const DAY_INDEX: Record<string, number> = {
  minggu: 0,
  senin: 1,
  selasa: 2,
  rabu: 3,
  kamis: 4,
  jumat: 5,
  "jum'at": 5,
  sabtu: 6,
};

const TOKEN_RE = /\b(setiap\s+hari)\b|\b(minggu|senin|selasa|rabu|kamis|jum'?at|sabtu)\b|(?<!\d)([01]?\d|2[0-3])[.:]([0-5]\d)(?!\d)/gi;
const RANGE_BETWEEN_RE = /^\s*(?:sampai|hingga|s\/d|s\.d\.|sd|-|–|—)\s*$/i;
const EXCEPTED_RE = /\b(?:kecuali|libur|tutup)\b/i; // a day named without being open: not read, so never called a difference

export function readHours(text: string | null | undefined): Map<number, string> | null {
  if (!text || EXCEPTED_RE.test(text)) return null;
  const result = new Map<number, Set<string>>();
  let days: number[] = [];
  let seenClock = false;
  let lastDay: { day: number; end: number } | null = null;
  let anyDay = false;
  let anyClock = false;

  for (const m of text.matchAll(TOKEN_RE)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (m[1]) {
      anyDay = true;
      if (seenClock) {
        days = [];
        seenClock = false;
        lastDay = null;
      }
      days.push(0, 1, 2, 3, 4, 5, 6);
      lastDay = null;
    } else if (m[2]) {
      const day = DAY_INDEX[m[2].toLowerCase()];
      anyDay = true;
      if (seenClock) {
        days = [];
        seenClock = false;
        lastDay = null;
      }
      if (lastDay !== null && RANGE_BETWEEN_RE.test(text.slice(lastDay.end, start))) {
        for (let d = (lastDay.day + 1) % 7; ; d = (d + 1) % 7) {
          days.push(d);
          if (d === day) break;
        }
        lastDay = null;
      } else {
        days.push(day);
        lastDay = { day, end };
      }
    } else if (m[3] !== undefined && m[4] !== undefined) {
      anyClock = true;
      seenClock = true;
      lastDay = null;
      const clock = `${m[3].padStart(2, "0")}.${m[4]}`;
      for (const d of days) {
        let set = result.get(d);
        if (!set) {
          set = new Set<string>();
          result.set(d, set);
        }
        set.add(clock);
      }
    }
  }

  if (!anyDay || !anyClock || result.size === 0) return null;
  const out = new Map<number, string>();
  for (const [d, set] of result) {
    out.set(d, [...set].sort().join(" "));
  }
  return out;
}

type Week = Map<number, string>;
const sameWeek = (a: Week, b: Week) => a.size === b.size && [...a].every(([d, v]) => b.get(d) === v);
function together(weeks: Week[]): Week {
  const all = new Map<number, Set<string>>();
  for (const w of weeks) for (const [d, v] of w) all.set(d, new Set([...(all.get(d) ?? []), ...v.split(" ")]));
  return new Map([...all].map(([d, v]) => [d, [...v].sort().join(" ")]));
}
/** "Cabang Pasar Minggu" is written as "Pasar Minggu" too. */
const core = (branch: string) => branch.trim().replace(/^(?:cabang|klinik)\s+(?=\S)/i, "").toLowerCase();
const DAY_WORDS = /\b(?:setiap\s+hari|minggu|senin|selasa|rabu|kamis|jum'?at|sabtu|sampai|hingga|dan|s\/d|sd)\b|s\.d\./gi;

// The written text per branch, "" when it names none; null when it cannot be told which hours belong to which branch.
function readParts(text: string, branches: readonly string[]): Map<string, Week> | null {
  const names = [...new Set(branches.map(core))].filter(Boolean).sort((a, b) => b.length - a.length);
  const found: { name: string; at: number; end: number }[] = [];
  if (names.length > 0) {
    const any = new RegExp(`(?<![\\p{L}\\d])(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\d])`, "giu");
    for (const m of text.matchAll(any)) found.push({ name: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length });
  }
  const headed = found.length > 0 && /^\s*(?:(?:cabang|klinik)\s+)?$/i.test(text.slice(0, found[0].at)) && found.every((f) => /^\s*:/.test(text.slice(f.end)));
  if (found.length > 1 && !headed) return null;
  const pieces: [string, string][] = found.length === 0 ? [["", text]]
    : headed ? found.map((f, i) => [f.name, text.slice(f.end, found[i + 1]?.at).replace(/^\s*:/, "")])
    : [[found[0].name, text.slice(0, found[0].at) + text.slice(found[0].end)]];
  const out = new Map<string, Week>();
  for (const [name, piece] of pieces) {
    // A heading that is not a day ("Tebet: …") may be a branch nobody knows here
    if ([...piece.matchAll(/([^;:,\n]*):(?!\d)/g)].some((m) => /\p{L}/u.test(m[1].replace(DAY_WORDS, "")))) return null;
    const week = readHours(piece);
    if (!week) return null;
    out.set(name, out.has(name) ? together([out.get(name)!, week]) : week);
  }
  return out;
}

/** Whether the text on the site says other hours than the roster; false when either cannot be read. A text without a branch name is compared with all branches together. */
export function hoursDiffer(stored: string | null | undefined, roster: readonly BranchHours[], branches: readonly string[]): boolean {
  const written = stored ? readParts(stored, [...branches, ...roster.map((r) => r.branch)]) : null;
  const now = new Map<string, Week>();
  for (const r of roster) {
    const week = readHours(r.text);
    if (!week) return false;
    now.set(core(r.branch), week);
  }
  if (!written || now.size === 0) return false;
  const plain = written.get("");
  if (plain) return !sameWeek(plain, together([...now.values()]));
  return written.size !== now.size || [...written].some(([name, week]) => !now.has(name) || !sameWeek(week, now.get(name)!));
}
