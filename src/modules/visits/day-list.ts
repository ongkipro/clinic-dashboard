// Daftar Cadangan (DR-3, 0448): the patients of one branch on one day, today or tomorrow, with allergies and current medicines, to keep on paper for
// when internet or power fails. The database decides who may read it (the five roles that read both) and writes every opening to the audit log.
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../lib/command";
import type { Medicines } from "../clinical/intake/medicines";

export type DayListRow = {
  id: string; at: string; booked: boolean; service: string | null; purpose: string | null; performer: string | null;
  patient_name: string; patient_mrn: string; birth_date: string;
  allergies: string[]; allergy_answer: "recorded" | "none" | "unknown" | "ask"; medicines: Medicines;
};
export type DayList = { branch: string; address: string | null; timezone: string; day: string; now: string; rows: DayListRow[] };

export async function dayList(db: pg.ClientBase, branchId: string, day: string): Promise<DayList> {
  try {
    return (await db.query(`select day_backup_list($1, $2::date) as r`, [branchId, day])).rows[0].r as DayList;
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_NOT_FOUND|ERR_INVALID_INPUT):/.exec((e as { message?: string }).message ?? "");
    if (m) throw new CommandError(m[1] as ErrorCode);
    throw e;
  }
}
