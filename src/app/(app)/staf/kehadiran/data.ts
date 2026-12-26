// Kehadiran (PF-1, 0480): what the page of a day and the month per person read, in the active context. Owner, Admin Pusat and finance see every branch, the
// manager the branches of their set; the database decides the same again (attendance_list). Finance has the month only and corrects nothing.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type AttendanceList, attendanceList } from "../../../../modules/attendance/attendance";
import { type Branch, listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { listStaff } from "../../../../modules/org/staff/staff";
import { isDate } from "../../jadwal/janji-text";
import { addDays, MONTH, monthDays, READERS, WRITERS } from "./labels";

export type Q = { cabang?: string; tanggal?: string; bulan?: string; status?: string; staf?: string; ekspor?: string };
type Stop = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "choose"; branches: Branch[] };
type Base = { kind: "ok"; ctx: RenderedContext; role: string; write: boolean; branches: Branch[]; branch: Branch; today: string; list: AttendanceList };
export type Day = Base & { day: string; people: { id: string; name: string }[] }; // people: who may be recorded at this branch
export type Month = Base & { month: string; from: string; to: string };

const BACK = 7; // a forgotten Pulang of the week before still asks for an answer on the page of today

async function base<T extends object>(q: Q, allowed: ReadonlySet<string>, read: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], b: Branch, today: string, role: string) => Promise<T & { list: AttendanceList }>): Promise<Stop | (Base & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!allowed.has(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  const own = new Set(rc.active.branches.map((b) => b.id));
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    const branches = c.actingRole === "manager" ? all.filter((b) => own.has(b.id)) : all;
    const branch = branches.find((b) => b.id === q.cabang) ?? branches.find((b) => b.id === c.activeBranchId) ?? (branches.length === 1 ? branches[0] : undefined);
    if (!branch && branches.length > 1) return { kind: "choose" as const, branches }; // "Semua Cabang": it asks, and never shows the first branch as if it were all
    if (!branch) return { kind: "no-branch" as const };
    const today = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [branch.timezone])).rows[0].d as string;
    return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, write: WRITERS.has(c.actingRole), branches, branch, today, ...(await read(db, branch, today, c.actingRole)) };
  });
}

export const loadDay = (q: Q) => base(q, WRITERS, async (db, b, today): Promise<Omit<Day, keyof Base> & { list: AttendanceList }> => {
  const day = isDate(q.tanggal) && q.tanggal <= addDays(today, 31) ? q.tanggal : today;
  const list = await attendanceList(db, b.id, addDays(day, day === today ? -BACK : 0), day);
  const people = (await listStaff(db)).filter((s) => s.active && s.roles.some((r) => r.branchIds.includes(b.id)) && s.staffId !== list.me).map((s) => ({ id: s.staffId, name: s.name })).sort((x, y) => x.name.localeCompare(y.name, "id"));
  return { day, list, people };
});

export const loadMonth = (q: Q) => base(q, READERS, async (db, b, today): Promise<Omit<Month, keyof Base> & { list: AttendanceList }> => {
  const month = q.bulan && MONTH.test(q.bulan) && q.bulan <= today.slice(0, 7) ? q.bulan : today.slice(0, 7);
  const { from, to } = monthDays(month, today);
  return { month, from, to, list: await attendanceList(db, b.id, from, to) };
});
