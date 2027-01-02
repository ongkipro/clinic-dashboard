// "Ulangi Sampai" on the server (JDW-02): what the coming weeks would take from the source week, read from the database only, and writing it. Runs inside
// withTenantContext; the caller holds the roster lock of the branch while it writes, and one transaction holds all weeks.
import "server-only";
import { createHash } from "node:crypto";
import type { Db } from "../../../db/rls/context";
import { type Branch, closures } from "../../../modules/org/branches/branches";
import { listStaff } from "../../../modules/org/staff/staff";
import { branchLeave, branchShifts, RosterError, setWeek, type ShiftRow, shiftsElsewhere } from "../../../modules/scheduling/rosters/rosters";
import { dayLabel } from "./labels";
import { rosterStaff } from "./roster-staff";
import { addDays, type CellValues, mergeWeek, mondayOf, type RepeatedWeek, repeatWeeks } from "./week-copy";

const EMPTY = "|||";
/** What the screen shows before anything is saved. `seen` names this very outcome: a save that would do something else is shown first. `left` names these very
 *  clashes: agreeing to leave their days empty holds for them and no others. `copied` and `total` count the clashing days too; `clash` of a week says how many. */
export type RepeatPlan = { weeks: (Omit<RepeatedWeek, "cells"> & { clash: number })[]; clash: string[]; total: number; seen: string; left: string };
type Hit = { staffId: string; date: string; text: string };
type Plan = { weeks: RepeatedWeek[]; hits: Hit[]; now: ShiftRow[]; names: Map<string, string>; today: string; to: string };

const boxes = (cells: Record<string, CellValues>) => Object.entries(cells).map(([k, v]) => ({ staffId: k.split("|")[0], date: k.split("|")[1], was: EMPTY, v }));

export async function planRepeat(db: Db, i: { branch: Branch; today: string; week: string; pair: boolean; to: string; staff: readonly string[] }): Promise<Plan> {
  const to = i.branch.closesOn && i.branch.closesOn < i.to ? i.branch.closesOn : i.to; // nobody works after the last day of a branch that closes
  if (to < addDays(i.week, 7)) return { weeks: [], hits: [], now: [], names: new Map(), today: i.today, to };
  const [first, end] = [addDays(i.week, 7), addDays(to, 6)]; // the whole last week, so that its later days are carried along
  const staff = rosterStaff(await listStaff(db), i.branch).filter((s) => i.staff.includes(s.id));
  const now = await branchShifts(db, i.branch.id, i.pair ? addDays(i.week, -7) : i.week, end);
  const weeks = repeatWeeks({ ...i, to, staff: staff.map((s) => s.id), until: Object.fromEntries(staff.map((s) => [s.id, s.until])), rows: now, leave: await branchLeave(db, i.branch.id, first, end), closures: await closures(db, i.branch.id, first, end) });
  const hits = (await shiftsElsewhere(db, i.branch.id, mergeWeek(weeks.flatMap((w) => boxes(w.cells)), [], i.today).rows))
    .map((h) => ({ staffId: h.staffId, date: h.date, text: `${h.staff}, ${dayLabel(h.date)}: sudah bertugas di ${h.branch}${h.on === h.date ? "" : ` ${dayLabel(h.on)}`} ${h.starts}–${h.ends}` }));
  return { weeks, hits, now, names: new Map(staff.map((s) => [s.id, s.name])), today: i.today, to };
}

const mark = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const clashMark = (hits: readonly Hit[]) => mark(hits.map((h) => [h.staffId, h.date, h.text].join("|")).sort());
export const shownPlan = (p: Plan, hits: readonly Hit[] = p.hits): RepeatPlan => ({
  weeks: p.weeks.map(({ week, copied, kept, leave, closed, gone }) => ({ week, copied, kept, leave, closed, gone, clash: new Set(hits.filter((h) => mondayOf(h.date) === week).map((h) => `${h.staffId}|${h.date}`)).size })), clash: hits.map((h) => h.text), total: p.weeks.reduce((n, w) => n + w.copied, 0),
  seen: mark([p.weeks, p.hits.map((h) => h.text)]), left: clashMark(hits),
});

const overlap = (e: unknown) => e instanceof RosterError && e.reason === "shift_overlap";
/** Saves one week; false when somebody in it already works at another branch then. Nothing of that try stays. */
async function tryWeek(db: Db, branch: string, week: string, p: Plan, cells: Record<string, CellValues>): Promise<boolean> {
  const m = mergeWeek(boxes(cells), p.now.filter((r) => r.date >= week && r.date <= addDays(week, 6)), p.today);
  await db.query("savepoint roster_repeat");
  try {
    await setWeek(db, branch, week, m.staff, m.rows);
    await db.query("release savepoint roster_repeat");
    return true;
  } catch (e) {
    if (!overlap(e)) throw e;
    await db.query("rollback to savepoint roster_repeat; release savepoint roster_repeat");
    return false;
  }
}

/** More clashing days than this are no list a person can agree to, and take the database too long to name. */
export const MAX_CLASH = 100;
export class RepeatClash extends Error { constructor(readonly hits: Hit[]) { super("repeat clash"); } }
/** Writes every week or throws. Days on which somebody already works at another branch stay empty, but only when `agreed` (RepeatPlan.left) names exactly the
 *  clashes of all weeks found now; otherwise the throw takes everything back and carries the whole list. */
export async function saveRepeat(db: Db, branch: string, p: Plan, agreed: string, at: (w: { week: string; staff: string[] }) => void): Promise<{ filled: number; skipped: number; to: string }> {
  const hits = [...p.hits];
  const gone = new Set(hits.map((h) => `${h.staffId}|${h.date}`));
  const open = (cells: Record<string, CellValues>) => Object.fromEntries(Object.entries(cells).filter(([k]) => !gone.has(k)));
  let filled = 0;
  for (const w of p.weeks) {
    let cells = open(w.cells);
    if (Object.keys(cells).length === 0) continue;
    at({ week: w.week, staff: [...new Set(Object.keys(cells).map((k) => k.split("|")[0]))] });
    if (!(await tryWeek(db, branch, w.week, p, cells))) {
      const found = await hiddenHits(db, branch, w.week, p, cells);
      if (found.length === 0) throw new RosterError("ERR_INVALID_INPUT", "shift_overlap");
      hits.push(...found);
      if (hits.length > MAX_CLASH) throw new RepeatClash(hits);
      for (const h of found) gone.add(`${h.staffId}|${h.date}`);
      cells = open(w.cells);
      if (Object.keys(cells).length > 0 && !(await tryWeek(db, branch, w.week, p, cells))) throw new RosterError("ERR_INVALID_INPUT", "shift_overlap");
    }
    filled += Object.keys(cells).length;
  }
  if (hits.length > 0 && agreed !== clashMark(hits)) throw new RepeatClash(hits);
  return { filled, skipped: gone.size, to: p.to };
}

// A branch this person may not read: the database knows the clash and only says that there is one. Ask for 25 days at a time and halve a group
// that clashes until the days are named: a question costs about as much as the hours it carries, so breaks stay out of it.
async function hiddenHits(db: Db, branch: string, week: string, p: Plan, cells: Record<string, CellValues>): Promise<Hit[]> {
  const hits: Hit[] = [];
  const find = async (own: [string, CellValues][], clashes: boolean): Promise<void> => {
    if (hits.length > MAX_CLASH || (!clashes && (await tryWeek(db, branch, week, p, Object.fromEntries(own))))) return;
    if (own.length === 1) {
      const [staffId, date] = own[0][0].split("|");
      hits.push({ staffId, date, text: `${p.names.get(staffId) ?? "Staf"}, ${dayLabel(date)}: sudah bertugas di cabang lain pada jam itu` });
      return;
    }
    const [half, before] = [Math.ceil(own.length / 2), hits.length];
    await find(own.slice(0, half), false);
    await find(own.slice(half), hits.length === before); // not in the first half, so in this one
  };
  await db.query("savepoint roster_ask");
  const all = Object.entries(cells).map(([k, v]): [string, CellValues] => [k, { ...v, bstart: "", bend: "" }]).sort(([a], [b]) => a.localeCompare(b));
  for (let i = 0; i < all.length; i += 25) await find(all.slice(i, i + 25), false);
  await db.query("rollback to savepoint roster_ask; release savepoint roster_ask");
  return hits.sort((a, b) => a.date.localeCompare(b.date) || a.text.localeCompare(b.text));
}
