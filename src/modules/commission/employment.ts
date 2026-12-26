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

// The written agreement for taking a debt from an employee's pay (question 49, 0352). Recorded by who manages the person; the newest row counts.
export type Deduction = { state: "agreed" | "withdrawn"; on: string; by: string | null };
export const deductionOf = async (db: pg.ClientBase, staffId: string): Promise<Deduction[]> =>
  (await db.query<Deduction>(`select a.state, to_char(a.agreed_on, 'YYYY-MM-DD') as "on", s.display_name as by from staff_deduction_agreements a
     left join staff s on s.tenant_id = a.tenant_id and s.id = a.recorded_by where a.staff_id = $1 order by a.recorded_at desc, a.id desc`, [staffId])).rows;
export async function setDeduction(db: pg.ClientBase, key: string, staffId: string, state: Deduction["state"], on: string) {
  return (await command<string>(db, "staff_deduction_agreement_set", key, { staff_id: staffId, state, on }, `select staff_deduction_agreement_set($1, $2, $3, $4::date) as r`, [key, staffId, state, on])).result;
}
/** The employees among these people whose agreement is not recorded: a debt may not be taken from their pay without one. */
export const withoutAgreement = async (db: pg.ClientBase, staffIds: string[], on: string): Promise<{ employees: string[]; missing: string[] }> => {
  const rows = (await db.query<{ id: string; agreed: boolean }>(`select x.id, coalesce((select a.state = 'agreed' from staff_deduction_agreements a where a.staff_id = x.id order by a.recorded_at desc, a.id desc limit 1), false) as agreed
     from unnest($1::uuid[]) x(id) where (select e.status from staff_employments e where e.staff_id = x.id and e.effective_from <= $2::date
       order by e.effective_from desc, e.recorded_at desc, e.id desc limit 1) in ('permanent', 'non_permanent')`, [staffIds, on])).rows;
  return { employees: rows.map((r) => r.id), missing: rows.filter((r) => !r.agreed).map((r) => r.id) };
};
