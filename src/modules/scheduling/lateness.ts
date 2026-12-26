// Lateness (PR-8, SET-15, D-05; T-046): the branch's own minutes, null when it set none. Nothing releases a late patient by itself (DEC-240): she keeps the
// booking and the DP, and staff free the room and the staff time by hand (appointment_slot_release, late-arrival.ts). The calendar reader runs first, so its
// role and branch checks apply whether the rule is on or off (review r1 P1-1). Runs inside withTenantContext; the time is the database clock.
import type pg from "pg";
import { settingValue } from "../settings/settings";
import { calendar } from "./appointments/appointments";

// The branch's lateness minutes in force now, or null when the rule is off (after the scope check).
export async function lateness(db: pg.ClientBase, branchId: string): Promise<number | null> {
  // An unknown or foreign branch yields no row here; the calendar call answers not-found for it.
  const c = (await db.query(`select to_char(clock_timestamp() at time zone timezone, 'YYYY-MM-DD') as d, clock_timestamp() as now from branches where id = $1`, [branchId])).rows[0] ?? { d: "2000-01-01", now: new Date(0) };
  await calendar(db, branchId, c.d, c.d);
  const v = await settingValue<number | null>(db, "SET-15", branchId, c.now);
  return typeof v === "number" ? v : null;
}
