// The working status of a staff member from a date (P30, 0278): the three groups of PMK 168/2023, for the tax adviser's file. Which tax follows from it is not
// decided here. Written by the owner, or by Admin Pusat for the people they manage (staff_employment_set); read through RLS.
import type pg from "pg";
import { command } from "../safety/safety";
import type { Employment } from "./kinds";

export type EmploymentRow = { id: string; status: Employment; from: string; by: string; at: string };
/** The newest start date first; a later record with the same start date replaces the one below it. */
export const employmentOf = async (db: pg.ClientBase, staffId: string): Promise<EmploymentRow[]> =>
  (await db.query(`select e.id, e.status, to_char(e.effective_from, 'YYYY-MM-DD') as "from", s.display_name as by, e.recorded_at as at
     from staff_employments e left join staff s on s.tenant_id = e.tenant_id and s.id = e.recorded_by where e.staff_id = $1 order by e.effective_from desc, e.recorded_at desc, e.id desc`, [staffId])).rows;
export async function setEmployment(db: pg.ClientBase, key: string, staffId: string, status: Employment, from: string) {
  return (await command<string>(db, "staff_employment_set", key, { staff_id: staffId, status, from }, `select staff_employment_set($1, $2, $3, $4::date) as r`, [key, staffId, status, from])).result;
}
