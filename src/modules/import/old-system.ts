// What came along from the system before this one (PF-3, patient_old_system, 0514): read only, and only while its import stands. Those who treat the patient read
// the note and the treatments; the front desk and the managers read when and how often. Null: nothing came along, or the role reads none of it.
import type pg from "pg";

export type OldSystem = { last_visit: string | null; visits: number | null; note?: string | null; treatments?: { on: string; treatment: string; performer: string | null; branch: string }[] };
export const patientOldSystem = async (db: Pick<pg.ClientBase, "query">, patient: string): Promise<OldSystem | null> =>
  (await db.query<{ r: OldSystem | null }>(`select patient_old_system($1::uuid) as r`, [patient])).rows[0].r;
