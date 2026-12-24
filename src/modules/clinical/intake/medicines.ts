// The medicines a patient uses now (rule ACCESS-02, 0248): beside the allergies, at every branch where the patient has an open visit, without asking.
// What the patient said last, and what the clinic prescribed in the last 90 days (provisional, set in patient_medicines).
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../../lib/command";

export type Medicines = {
  told: { value: string; at: string } | null;
  told_doctor: { answer: "yes" | "no" | "unknown"; note: string | null; at: string } | null;
  prescribed: { name: string; signa: string; external_use: boolean; signed_at: string }[];
};
export async function patientMedicines(db: pg.ClientBase, patientId: string): Promise<Medicines> {
  try {
    return (await db.query(`select patient_medicines($1) as r`, [patientId])).rows[0].r as Medicines;
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_NOT_FOUND):/.exec((e as { message?: string }).message ?? "");
    if (m) throw new CommandError(m[1] as ErrorCode);
    throw e;
  }
}
