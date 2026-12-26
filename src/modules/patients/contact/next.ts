// The appointments a patient still has, for the top of her profile (FF-6), and the branch a contact is written for. The database decides what is seen.
import type pg from "pg";

export type NextAppointment = { id: string; startsAt: Date; timezone: string; branch: string; service: string; performer: string | null };
export async function nextAppointments(db: pg.ClientBase, patientId: string): Promise<NextAppointment[]> {
  const r = (await db.query(`select patient_next_appointments($1) as r`, [patientId])).rows[0].r as (Omit<NextAppointment, "startsAt"> & { starts_at: string })[];
  return r.map(({ starts_at, ...x }) => ({ ...x, startsAt: new Date(starts_at) }));
}
/** The active branch, or `other` (where the patient is registered) for who works without one; with the day it is there. */
export async function callbackBranch(db: pg.ClientBase, other: string): Promise<{ id: string; today: string } | null> {
  const r = (await db.query(`select id, to_char(clock_timestamp() at time zone timezone, 'YYYY-MM-DD') as today from branches where id = coalesce(nullif(current_setting('app.active_branch_id', true), '')::uuid, $1::uuid)`, [other])).rows[0];
  return r ? { id: r.id as string, today: r.today as string } : null;
}
