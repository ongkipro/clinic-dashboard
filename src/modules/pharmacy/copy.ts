// Salinan resep (N08; migration 0221): the original's content plus the facility and the pharmacist who makes the copy, with det/nedet per
// medicine. Never a diagnosis. Each read writes `prescription_copied` to the audit log. PROVISIONAL until the responsible pharmacist confirms.
import type pg from "pg";
import { command, type ItemRef, type PatientRef, read } from "./pharmacy";

export type CopyPurpose = "arsip" | "beli_lain";
export type PrescriptionCopy = {
  id: string; state: string; signed_at: string; printed_at: string; clinic: string; legal?: string | null; branch: string; address: string | null; licence_number: string | null; phone: string | null;
  role: "pharmacist" | "doctor"; weight_kg: number | null; age: number | null; sex: "female" | "male"; patient_address: string | null;
  patient: PatientRef; birth_date: string | null; prescriber: string | null; prescriber_sip: string | null; pharmacist: string; pharmacist_sipa: string | null;
  items: { id: string; item: ItemRef; signa: string; quantity: number; external_use: boolean; cosmetic?: boolean; handed: boolean; handed_quantity: number; repeats: number; supply_days: number | null }[];
  copies: { purpose: CopyPurpose; at: string; by: string | null }[];
};
export const prescriptionCopy = (db: pg.ClientBase, dispensingId: string) => read<PrescriptionCopy>(db, `select prescription_copy($1) as r`, [dispensingId]);
/** 0253 (STOCK-04): why the copy is made. "beli_lain" closes what was not handed over; refused while something paid still waits. */
export async function makeCopy(db: pg.ClientBase, key: string, dispensingId: string, purpose: CopyPurpose) {
  const out = await command<string>(db, "prescription_copy_make", key, { dispensing_id: dispensingId, purpose }, `select prescription_copy_make($1, $2, $3) as r`, [key, dispensingId, purpose]);
  return { id: out.result, replayed: out.replayed };
}
