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

// The same facts (0532) per treatment, performer, room or devices: the four totals are equal. key null = the part no treatment of that kind names. minutes: Mulai to Selesai.
export const RESULTS_BY = ["service", "performer", "room", "device"] as const;
export type ResultsBy = (typeof RESULTS_BY)[number];
export type ResultRow = Omit<TreatmentRow, "item_id"> & { key: string | null; branch: string | null; minutes: number };
export const treatmentResults = (db: pg.ClientBase, w: Window, by: ResultsBy) => { const args = period(w); return call(async () => (await db.query(`select report_treatment_results($1::date, $2::date, $3, $4) as r`, [...args, by])).rows[0].r as ResultRow[]); };
export type ProductRow = { item_id: string; name: string | null; unit: string; sold: number; value: number; discount: number; cost: number; uncosted: number };
export const productResults = (db: pg.ClientBase, w: Window) => read<ProductRow[]>(db, "report_products", w);
// What the treatments of a device with a price have left since its first one (owner, finance); two devices in one treatment share it.
export type PaybackRow = { id: string; label: string; branch: string; bought_on: string | null; price: number; done: number; rest: number; uncosted: number };
export const devicePayback = (db: pg.ClientBase, branchId: string | null) => call(async () => (await db.query(`select report_device_payback($1) as r`, [branchId])).rows[0].r as PaybackRow[]);

// How each performer's treatments ended. patient_stop: the patient asked to stop; other_stop: stopped for a medical reason or by the clinic.
export type StopRow = { staff_id: string; name: string; finished: number; patient_stop: number; other_stop: number };
export const treatmentStops = (db: pg.ClientBase, w: Window) => read<StopRow[]>(db, "report_treatment_stops", w);

export const CANCEL_CAUSES = ["clinic", "doctor"] as const;
export type CancelCause = (typeof CANCEL_CAUSES)[number];
export const CANCEL_CAUSE_LABEL: Record<CancelCause, string> = { clinic: "Kendala klinik", doctor: "Keputusan dokter" };
export type ClinicCancelRow = { branch_id: string; cause: CancelCause; staff_id: string | null; name: string | null; n: number };
export const clinicCancellations = (db: pg.ClientBase, w: Window) => read<ClinicCancelRow[]>(db, "report_clinic_cancellations", w);

// Laporan Operasional: patients who went home before anything was done (0574), by the day they came.
export type LeftRow = { branch_id: string; reason: "long_wait" | "changed_mind" | "other"; n: number };
export const LEFT_LABEL: Record<LeftRow["reason"], string> = { long_wait: "Menunggu terlalu lama", changed_mind: "Berubah pikiran", other: "Alasan lain" };
export const leftUnserved = (db: pg.ClientBase, w: Window) => read<LeftRow[]>(db, "report_left_unserved", w);

// Names of the staff the leads of a period belong to (staff id → name).
export const leadAssignees = (db: pg.ClientBase, w: Window) => read<Record<string, string>>(db, "report_lead_assignees", w);

// Aktivitas mencurigakan (rulebook 46).
export const UNUSUAL_KINDS = ["manual_discount", "listed_price", "free_treatment", "void", "refund", "balance_payout", "write_off", "stock_variance", "released_unpaid", "medicine_unpaid", "own_decision",
  "deposit_exception", "cash_difference", "promo", "sample", "unbilled_visit", "visit_no_bill", "material_over", "session_no_booking"] as const;
export type UnusualKind = (typeof UNUSUAL_KINDS)[number];
export type UnusualMark = "free" | "half" | "delivered" | "other_method" | "short" | "surplus" | "clinic" | "doctor" | "recounted" | "rejected" | "care" | "corrected" | "safety" | "complaint" | "transfer" | "merge" | "bill_void" | "examined" | "at_door" | "left";
export type UnusualPerson = { name: string | null; role: string | null };
export type UnusualRow = {
  kind: UnusualKind; id: string; at: string; branch_id: string;
  amount: number | null; // whole rupiah, positive; null = the value is not known
  by: UnusualPerson | null; ok: UnusualPerson | null; reason: string | null; marks: UnusualMark[];
  subject: "invoice" | "refund" | "receivable" | "stock_count" | "shift" | "visit" | "transfer" | null; subject_id: string | null;
};
// side: by = asked for or did it, ok = approved it; over the 30 days up to `to`, the small cash differences included.
// usual_*: the average of 30 days over the 90 days before them (0550); null = fewer than 30 days of work before them, so nothing to compare with.
export type UnusualTotal = { side: "by" | "ok"; staff_id: string; name: string | null; n: number; amount: number; unknown: number; kinds: UnusualKind[]; usual_n: number | null; usual_amount: number | null };
export type Unusual = { from: string; to: string; branch_id: string | null; role: string; kinds: UnusualKind[] | null; counts: Partial<Record<UnusualKind, number>>; rows: UnusualRow[]; people_from: string; people: UnusualTotal[] };
/** Worth a word beside the figure: at least three, and at least twice what is usual for this person. */
export const aboveUsual = (p: Pick<UnusualTotal, "n" | "usual_n">) => p.usual_n !== null && p.n >= 3 && p.n >= 2 * p.usual_n;
export const UNUSUAL_LIMIT = 200;
export const unusual = (db: pg.ClientBase, w: Window & { kinds?: UnusualKind[] | null }) => {
  const args = period(w);
  return call(async () => (await db.query(`select audit_unusual($1::date, $2::date, $3, $4::text[], $5) as r`, [...args, w.kinds?.length ? w.kinds : null, UNUSUAL_LIMIT])).rows[0].r as Unusual);
};
