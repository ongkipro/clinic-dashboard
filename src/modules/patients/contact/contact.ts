// How a patient wants to be served and reached, and every contact with her in one list (0545; FF-6). Every call runs inside withTenantContext; the
// database decides who reads what. Nothing is copied: patient_history reads the calls, messages, tasks and surveys where they were recorded.
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import { logFailure } from "../../../lib/log";
import { refusals } from "../../refusals";
import type { HistoryRow, LastContact, Reminder, Wish } from "./words";

export class ContactError extends CommandError {}
const { call, command } = refusals(ContactError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export const WISH_WRITERS: readonly string[] = ["owner", "admin_pusat", "manager", "fo_cashier", "central_cs", "bc"];
export const WISH_READERS: readonly string[] = [...WISH_WRITERS, "doctor", "nurse", "therapist", "facility_head"];
export const SPECIAL_BY: readonly string[] = ["owner", "manager"]; // who may call a patient "Tamu khusus"

export type WishInput = { staffId: string | null; closedRoom: boolean; noCalls: boolean; reminder: Reminder; special: boolean; note: string | null };
/** `seen`: the wishes the writer looked at (null: none yet); when somebody changed them meanwhile it is refused. */
export async function setPatientWishes(db: pg.ClientBase, key: string, patientId: string, branchId: string, seen: string | null, w: WishInput) {
  const p = { staff_id: w.staffId, closed_room: w.closedRoom, no_calls: w.noCalls, reminder: w.reminder, special: w.special, note: w.note };
  return (await command<string>(db, "patient_wishes_set", key, { patient_id: patientId, branch_id: branchId, seen, ...p }, `select patient_wishes_set($1, $2, $3, $4::jsonb) as r`, [patientId, branchId, seen, JSON.stringify(p)])).replayed;
}
export const patientWishes = async (db: pg.ClientBase, patients: string[]): Promise<Record<string, Wish>> =>
  patients.length === 0 ? {} : (await call(() => db.query(`select patient_wishes($1::uuid[]) as r`, [[...new Set(patients)]]))).rows[0].r as Record<string, Wish>;

export type ContactInput = { channel: "phone" | "whatsapp" | "in_person"; result: "dijawab" | "tidak_merespons" | "minta_dihubungi_lagi"; nextOn: string | null; note: string | null };
export async function addContact(db: pg.ClientBase, key: string, patientId: string, branchId: string, c: ContactInput) {
  const p = { channel: c.channel, result: c.result, next_on: c.nextOn, note: c.note };
  return (await command<string>(db, "patient_contact_add", key, { patient_id: patientId, branch_id: branchId, ...p }, `select patient_contact_add($1, $2, $3::jsonb) as r`, [patientId, branchId, JSON.stringify(p)])).replayed;
}
export const lastContacts = async (db: pg.ClientBase, patients: string[]): Promise<Record<string, LastContact>> =>
  patients.length === 0 ? {} : (await call(() => db.query(`select patient_last_contacts($1::uuid[]) as r`, [[...new Set(patients)]]))).rows[0].r as Record<string, LastContact>;
export const patientHistory = async (db: pg.ClientBase, patientId: string): Promise<HistoryRow[]> =>
  ((await call(() => db.query(`select patient_history($1) as r`, [patientId]))).rows[0].r as { rows: HistoryRow[] }).rows;

export type Callback = { id: string; patient_id: string; patient_name: string; patient_mrn: string; next_on: string; at: string; note: string | null; channel: string; by: string };
export const callbacks = async (db: pg.ClientBase, branchId: string): Promise<Callback[]> => (await call(() => db.query(`select patient_callbacks($1) as r`, [branchId]))).rows[0].r as Callback[];

/** The wishes alone, for the lists of the day. */
export const patientWishesOrNone = async (db: pg.ClientBase, patients: string[]) => (await aboutPatients(db, patients, false)).wish;
/** Wishes and last contacts beside a list that must open without them: empty when they cannot be read. */
export async function aboutPatients(db: pg.ClientBase, patients: string[], calls = true): Promise<{ wish: Record<string, Wish>; last: Record<string, LastContact> }> {
  await db.query("savepoint about_patients");
  try {
    const out = { wish: await patientWishes(db, patients), last: calls ? await lastContacts(db, patients) : {} };
    await db.query("release savepoint about_patients");
    return out;
  } catch (e) {
    await db.query("rollback to savepoint about_patients");
    if (!(e instanceof CommandError)) logFailure("patients: wishes could not be read", e, { reader: "about_patients" });
    return { wish: {}, last: {} };
  }
}
