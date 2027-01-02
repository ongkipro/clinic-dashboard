// Jadwal Staf (UX-33, PR-48, T-043): one request in the active context. Owner and Admin Pusat see every
// branch; the manager the branches of their set (07 "Staff schedules"). The roster lists the branch's
// staff in the performer and front roles; the grid shows the branch's hours and closures for the week.
import "server-only";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { type Branch, closures, type Closure, type Interval, listBranches, weeklyHours } from "../../../modules/org/branches/branches";
import { type ActiveContext, type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { listStaff } from "../../../modules/org/staff/staff";
import { isDate } from "../jadwal/janji-text";
import { branchLeave, type Leave, type LeaveRequest, openLeaveRequests, rosterEnds, type ShiftRow, weekShifts } from "../../../modules/scheduling/rosters/rosters";

import { addDays, mondayOf } from "./week-copy";
import { endsText } from "./ends";
import { rosterStaff, type RosterStaff } from "./roster-staff";

export const WRITERS = ["owner", "admin_pusat", "manager"];

export type JadwalData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "no-branch" }
  | { kind: "choose"; branches: Branch[] }
  | {
      kind: "ok"; ctx: RenderedContext; branches: Branch[]; branch: Branch; week: string; today: string; days: string[];
      staff: RosterStaff[]; ends: { text: string; week: string; day: string } | null; // ends: the roster runs out soon (JDW-15)
      before: { leave: { staffId: string; from: string; to: string }[]; closures: Closure[]; planned: string[] }; // of the week before, for the count under the grid; planned: who had hours in the week before that
      shifts: ShiftRow[]; previous: ShiftRow[]; leave: Leave[]; requests: LeaveRequest[]; names: Record<string, string>; hours: Interval[]; closures: Closure[];
    };

const ownBranches = (active: ActiveContext, all: Branch[]) => (active.context.actingRole === "manager" ? all.filter((b) => active.branches.some((x) => x.id === b.id)) : all);
/** The branch whose roster this person may plan, for an action that reads before it writes; undefined for every other role, branch and clinic, and for a closed branch. */
export async function plannedBranch(db: Db, active: ActiveContext, id: string): Promise<Branch | undefined> {
  if (!WRITERS.includes(active.context.actingRole)) return undefined;
  return ownBranches(active, await listBranches(db)).find((b) => b.id === id && !b.closedAt);
}
export const branchToday = async (db: Db, tz: string): Promise<string> => (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [tz])).rows[0].d;

export async function loadJadwal(q: { cabang?: string; minggu?: string }): Promise<JadwalData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!WRITERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const c = rc.active.context;
  return withTenantContext(await appPool(), c, async (db) => {
    const all = (await listBranches(db)).filter((b) => !b.closedAt || b.id === q.cabang || b.id === c.activeBranchId); // a closed branch only where it was asked for
    const branches = ownBranches(rc.active, all);
    const branch = branches.find((b) => b.id === q.cabang) ?? branches.find((b) => b.id === c.activeBranchId) ?? (branches.length === 1 ? branches[0] : undefined);
    if (!branch && branches.length > 1) return { kind: "choose" as const, branches }; // "Semua Cabang": it asks, and never shows the first branch as if it were all
    if (!branch) return { kind: "no-branch" as const };
    const today = await branchToday(db, branch.timezone);
    const week = mondayOf(isDate(q.minggu) ? q.minggu : today);
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i));
    const everyone = await listStaff(db);
    const staff = rosterStaff(everyone, branch);
    const last = addDays(week, -7);
    const hours = await weeklyHours(db, branch.id);
    return {
      kind: "ok" as const, ctx: renderedContext(c), branches, branch, week, today, days, staff,
      ends: branch.closedAt ? null : endsText(staff, await rosterEnds(db, branch.id, today), today, branch.closesOn, hours.map((x) => x.weekday), await closures(db, branch.id, today)),
      before: { leave: (await branchLeave(db, branch.id, last, addDays(last, 6))).filter((l) => !l.cancelledAt).map(({ staffId, from, to }) => ({ staffId, from, to })), closures: await closures(db, branch.id, last, addDays(last, 6)), planned: [...new Set((await weekShifts(db, branch.id, addDays(last, -7))).map((r) => r.staffId))] },
      shifts: await weekShifts(db, branch.id, week), previous: await weekShifts(db, branch.id, last), leave: await branchLeave(db, branch.id, week, days[6]),
      requests: await openLeaveRequests(db, branch.id), names: Object.fromEntries(everyone.map((s) => [s.staffId, s.name])), // a leave can be of someone outside the grid
      hours, closures: await closures(db, branch.id, week, days[6]),
    };
  });
}
