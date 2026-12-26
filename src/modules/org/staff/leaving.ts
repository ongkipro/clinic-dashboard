// Someone leaves (P28, ACCESS-26, migration 0241): what would be left in their name, the announced last working day, and the hand-over of what is
// left. Read live, so nothing here is a task list to keep in step. The database decides who may do what; runs inside withTenantContext.
import type pg from "pg";
import { call } from "../licences/licences";

export const LEFT_KINDS = ["appointment", "waiting", "exam", "cash", "plan", "doctor_plan", "chat", "lead", "followup"] as const;
export type LeftKind = (typeof LEFT_KINDS)[number];
/** The kinds that go back to the shared list of the branch, where a colleague takes them. */
export type ReleaseKind = "chat" | "lead" | "followup";
export type LeavingCount = { branch: string | null; kind: LeftKind; count: number };

// Owner, Admin Pusat: before they end a membership, or take one role away (at one branch).
export async function leavingCounts(db: pg.ClientBase, staffId: string, role: string | null = null, branchId: string | null = null): Promise<LeavingCount[]> {
  return (await counts(db, staffId, role, branchId)).map((x) => ({ branch: x.branch, kind: x.kind, count: x.count }));
}
type Row = LeavingCount & { timezone: string | null; first_at: string | null };
const counts = async (db: pg.ClientBase, staffId: string, role: string | null, branchId: string | null) =>
  (await call(() => db.query(`select staff_leaving_counts($1, $2, $3) as r`, [staffId, role, branchId]))).rows[0].r as Row[];

// Owner, Admin Pusat: what is left in this person's name now, after an end, an announced last day, or a role or branch taken away. The same list
// as Pekerjaan yang Ditinggalkan: a role that is taken away ('') is none, so only work they can no longer do counts. `first`: the first appointment.
export type LeftNow = { counts: LeavingCount[]; appointments: number; first: { at: Date; branch: string; timezone: string } | null };
export async function leftNow(db: pg.ClientBase, staffId: string): Promise<LeftNow> {
  const rows = await counts(db, staffId, "", null);
  const ap = rows.filter((x) => x.kind === "appointment").sort((a, b) => Date.parse(a.first_at!) - Date.parse(b.first_at!));
  return {
    counts: rows.map((x) => ({ branch: x.branch, kind: x.kind, count: x.count })), appointments: ap.reduce((n, x) => n + x.count, 0),
    first: ap[0] ? { at: new Date(ap[0].first_at!), branch: ap[0].branch!, timezone: ap[0].timezone! } : null,
  };
}
export async function endMembershipOn(db: pg.ClientBase, staffId: string, lastDay: string): Promise<void> {
  await call(() => db.query(`select staff_end_membership_on($1, $2)`, [staffId, lastDay]));
}
export async function withdrawEnd(db: pg.ClientBase, staffId: string): Promise<void> {
  await call(() => db.query(`select staff_end_membership_withdraw($1)`, [staffId]));
}

type Who = { patient_name: string; patient_mrn: string };
export type LeftWork = {
  staff_id: string; name: string; clinic: string; last_at: string | null; now: string; today: string;
  branch: { id: string; name: string; timezone: string }; branches: { id: string; name: string }[];
  counts: Partial<Record<LeftKind, number>>;
  appointments: (Who & { id: string; starts_at: string; ends_at: string; state: string; patient_id: string; service: string; soon: boolean })[];
  waiting: (Who & { id: string; at: string })[]; cash: { id: string; at: string }[]; plans: (Who & { patient_id: string; plans: number })[];
};
// The manager of the branch, Owner, Admin Pusat. No branch: the active one, else the branch with the first appointment.
export async function leftWork(db: pg.ClientBase, staffId: string, branchId: string | null): Promise<LeftWork> {
  return (await call(() => db.query(`select staff_left_work($1, $2) as r`, [staffId, branchId]))).rows[0].r as LeftWork;
}
/** Who still has work of this branch in their name after leaving: the manager's Ringkasan Cabang (branch_left_work, 0337). */
export type BranchLeft = { staff_id: string; name: string; n: number };
export async function branchLeftWork(db: pg.ClientBase, branchId: string): Promise<BranchLeft[]> {
  return (await call(() => db.query(`select branch_left_work($1) as r`, [branchId]))).rows[0].r as BranchLeft[];
}
export async function releaseLeft(db: pg.ClientBase, staffId: string, branchId: string, kind: ReleaseKind): Promise<number> {
  return (await call(() => db.query(`select staff_left_release($1, $2, $3) as r`, [staffId, branchId, kind]))).rows[0].r as number;
}

// Who can take one appointment over at its own time, and the hand-over: the patient keeps the time, the state and the DP.
export async function staffOptions(db: pg.ClientBase, appointmentId: string): Promise<{ id: string; name: string }[]> {
  return (await call(() => db.query(`select appointment_staff_options($1) as r`, [appointmentId]))).rows[0].r as { id: string; name: string }[];
}
export async function replaceStaff(db: pg.ClientBase, appointmentId: string, staffId: string): Promise<void> {
  await call(() => db.query(`select appointment_replace_staff($1, $2)`, [appointmentId, staffId]));
}
