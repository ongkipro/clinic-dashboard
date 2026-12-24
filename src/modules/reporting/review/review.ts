// Readers behind the report details and the owner's list (P29, migration 0236). The database decides role, clinic and branch
// (dashboard_actor); no answer carries a patient or a clinical text.
import type pg from "pg";
import { call, isCalendarDate, SubledgerError } from "../../accounting/subledgers/subledgers";

type Window = { from: string; to: string; branchId?: string | null };
const period = (w: Window) => {
  if (!isCalendarDate(w.from) || !isCalendarDate(w.to)) throw new SubledgerError("ERR_INVALID_INPUT", "period");
  return [w.from, w.to, w.branchId ?? null];
};
const read = <T>(db: pg.ClientBase, fn: string, w: Window) => {
  const args = period(w);
  return call(async () => (await db.query(`select ${fn}($1::date, $2::date, $3) as r`, args)).rows[0].r as T);
};

// One treatment of the catalog in a period. value, material and commission are the K2 / K7 parts of that treatment (material and commission
// negative); uncosted = material movements without a known cost, estimated = bulk material lines. item_id null = a cost no treatment names.
export type TreatmentRow = { item_id: string | null; name: string | null; done: number; value: number; material: number; commission: number; uncosted: number; estimated: number };
export const treatmentReport = async (db: pg.ClientBase, w: Window) => (await read<{ rows: TreatmentRow[] }>(db, "report_treatments", w)).rows;

// How each performer's treatments ended. patient_stop: the patient asked to stop; other_stop: stopped for a medical reason or by the clinic.
export type StopRow = { staff_id: string; name: string; finished: number; patient_stop: number; other_stop: number };
export const treatmentStops = (db: pg.ClientBase, w: Window) => read<StopRow[]>(db, "report_treatment_stops", w);

export const CANCEL_CAUSES = ["clinic", "doctor"] as const;
export type CancelCause = (typeof CANCEL_CAUSES)[number];
export const CANCEL_CAUSE_LABEL: Record<CancelCause, string> = { clinic: "Kendala klinik", doctor: "Keputusan dokter" };
export type ClinicCancelRow = { branch_id: string; cause: CancelCause; staff_id: string | null; name: string | null; n: number };
export const clinicCancellations = (db: pg.ClientBase, w: Window) => read<ClinicCancelRow[]>(db, "report_clinic_cancellations", w);

// Names of the staff the leads of a period belong to (staff id → name).
export const leadAssignees = (db: pg.ClientBase, w: Window) => read<Record<string, string>>(db, "report_lead_assignees", w);

// Aktivitas mencurigakan (rulebook 46).
export const UNUSUAL_KINDS = ["manual_discount", "listed_price", "free_treatment", "void", "refund", "balance_payout", "write_off", "stock_variance", "released_unpaid", "medicine_unpaid", "own_decision",
  "deposit_exception", "cash_difference", "promo", "sample", "unbilled_visit"] as const;
export type UnusualKind = (typeof UNUSUAL_KINDS)[number];
export type UnusualMark = "free" | "half" | "delivered" | "other_method" | "short" | "surplus" | "clinic" | "doctor" | "recounted" | "rejected" | "care" | "corrected" | "safety" | "complaint" | "transfer" | "merge";
export type UnusualPerson = { name: string | null; role: string | null };
export type UnusualRow = {
  kind: UnusualKind; id: string; at: string; branch_id: string;
  amount: number | null; // whole rupiah, positive; null = the value is not known
  by: UnusualPerson | null; ok: UnusualPerson | null; reason: string | null; marks: UnusualMark[];
  subject: "invoice" | "refund" | "receivable" | "stock_count" | "shift" | "visit" | "transfer" | null; subject_id: string | null;
};
// side: by = asked for or did it, ok = approved it; over the 30 days up to `to`, the small cash differences included.
export type UnusualTotal = { side: "by" | "ok"; staff_id: string; name: string | null; n: number; amount: number; unknown: number; kinds: UnusualKind[] };
export type Unusual = { from: string; to: string; branch_id: string | null; role: string; kinds: UnusualKind[] | null; counts: Partial<Record<UnusualKind, number>>; rows: UnusualRow[]; people_from: string; people: UnusualTotal[] };
export const UNUSUAL_LIMIT = 200;
export const unusual = (db: pg.ClientBase, w: Window & { kinds?: UnusualKind[] | null }) => {
  const args = period(w);
  return call(async () => (await db.query(`select audit_unusual($1::date, $2::date, $3, $4::text[], $5) as r`, [...args, w.kinds?.length ? w.kinds : null, UNUSUAL_LIMIT])).rows[0].r as Unusual);
};
