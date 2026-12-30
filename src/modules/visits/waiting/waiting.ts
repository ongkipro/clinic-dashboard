// Who waits at a branch now, and "terlambat ... menit" (0539; FF-5). Every call runs inside withTenantContext; the database decides who reads and writes.
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import { logFailure } from "../../../lib/log";
import { refusals } from "../../refusals";
import { VisitError } from "../visits";
import type { Waits } from "./estimate";

const { call, command } = refusals(VisitError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

/* eslint-disable @typescript-eslint/no-explicit-any -- the shape is the one visit_waits builds */
export async function visitWaits(db: pg.ClientBase, branchId: string): Promise<Waits> {
  const r = (await call(() => db.query(`select visit_waits($1) as r`, [branchId]))).rows[0].r as any;
  const staff = (x: any) => ({ staffId: x.staff_id, minutes: x.minutes ?? null });
  return {
    now: new Date(r.now), timezone: r.timezone, people: r.people,
    visits: r.visits.map((v: any) => ({ ...v, patientId: v.patient_id, doctorId: v.doctor_id ?? null, checkedInAt: new Date(v.checked_in_at), startsAt: v.starts_at ? new Date(v.starts_at) : null, since: new Date(v.since), for: v.for.map(staff), with: v.with.map((x: any) => ({ staffId: x.staff_id, from: new Date(x.from) })) })),
    coming: r.coming.map((c: any) => ({ id: c.id, ...staff(c), startsAt: new Date(c.starts_at) })),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
// Beside a list that must open without it: null when it cannot be read.
export async function visitWaitsOrNull(db: pg.ClientBase, branchId: string): Promise<Waits | null> {
  await db.query("savepoint visit_waits");
  try {
    const w = await visitWaits(db, branchId);
    await db.query("release savepoint visit_waits");
    return w;
  } catch (e) {
    await db.query("rollback to savepoint visit_waits");
    if (!(e instanceof CommandError)) logFailure("visits: waiting reader failed", e);
    return null;
  }
}
// 0 takes it back. The newest of the day counts.
export const setDelay = (db: pg.ClientBase, key: string, branchId: string, staffId: string, minutes: number) =>
  command<string>(db, "staff.delay_set", key, { branch: branchId, staff: staffId, minutes }, `select staff_delay_set($1, $2, $3) as r`, [branchId, staffId, minutes]);
