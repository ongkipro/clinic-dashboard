// Dokter utama, the plans a doctor leaves behind, and Ringkasan untuk Dokter Baru (CF-9, 0525). The database decides who reads and sets what.
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import { refusals } from "../../refusals";
import type { Medicines } from "../intake/medicines";
import type { Caution } from "./words";

export class DoctorError extends CommandError {}
const { call, command } = refusals(DoctorError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export const MAIN_DOCTOR_READERS: readonly string[] = ["doctor", "bc", "fo_cashier", "manager", "facility_head"];
type Person = { id: string; name: string };
/** `here`: works at this branch; `works`: works at any branch of the clinic. `plan`: the doctor of the newest running plan, offered only. */
export type MainDoctor = { seen: string | null; now: (Person & { why: "wish" | "plan" | "left"; at: string; by: string; here: boolean; works: boolean }) | null; plan: Person | null; doctors: Person[] };
export const mainDoctor = async (db: pg.ClientBase, patientId: string): Promise<MainDoctor> => (await call(() => db.query(`select patient_main_doctor($1) as r`, [patientId]))).rows[0].r as MainDoctor;
export async function setMainDoctor(db: pg.ClientBase, key: string, patientId: string, doctorId: string | null, why: "wish" | "plan", seen: string | null) {
  const p = { why, ...(doctorId ? { doctor_id: doctorId } : {}), ...(seen ? { seen } : {}) };
  return (await command<string>(db, "patient_main_doctor_set", key, { patient_id: patientId, ...p }, `select patient_main_doctor_set($1, $2::jsonb) as r`, [patientId, JSON.stringify(p)])).replayed;
}

type Who = { patient_id: string; patient_name: string; patient_mrn: string };
export type LeftPlans = { branch_id: string; doctors: Person[]; plans: (Who & { plan_id: string; title: string; next_at: string | null })[]; tell: (Who & { doctor: string; at: string })[] };
export const leftPlans = async (db: pg.ClientBase, staffId: string, branchId: string | null): Promise<LeftPlans> => (await call(() => db.query(`select left_doctor_plans($1, $2) as r`, [staffId, branchId]))).rows[0].r as LeftPlans;
export async function givePlans(db: pg.ClientBase, key: string, staffId: string, branchId: string, plans: string[], doctorId: string) {
  const out = await command<number>(db, "left_doctor_plans_give", key, { staff_id: staffId, branch_id: branchId, plans: plans as unknown as Json, doctor_id: doctorId }, `select left_doctor_plans_give($1, $2, $3::uuid[], $4) as r`, [staffId, branchId, plans, doctorId]);
  return { given: out.result, replayed: out.replayed };
}
export const toldPatient = async (db: pg.ClientBase, key: string, staffId: string, branchId: string, patientId: string) =>
  (await command<string>(db, "left_doctor_told", key, { staff_id: staffId, branch_id: branchId, patient_id: patientId }, `select left_doctor_told($1, $2, $3) as r`, [staffId, branchId, patientId])).replayed;

export type DoctorBrief = {
  patient: { id: string; name: string; mrn: string; birth_date: string | null; sex: string }; timezone: string; main: string | null;
  skin: { value: string; signed_at: string; doctor: string; timezone: string } | null; allergies: Caution[]; medicines: Medicines;
  told: { kind: "pregnancy" | "condition" | "prior_treatment"; value: string; on: string; branch: string }[];
  answers: { question: string; answer: string; note?: string; on: string; branch: string }[];
  inside: { name: string; category: string; on: string; branch: string; doctor: string }[];
  reactions: { source: "note" | "complaint" | "incident"; what: string; treatment?: string; on: string; branch: string }[];
};
export const doctorBrief = async (db: pg.ClientBase, visitId: string): Promise<DoctorBrief> => (await call(() => db.query(`select doctor_brief($1) as r`, [visitId]))).rows[0].r as DoctorBrief;
