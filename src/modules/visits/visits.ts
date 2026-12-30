// Visits and Hari Ini (PR-7, UX-6; T-047, DEC-057). Every call runs inside withTenantContext. Check-in
// and close go through runCommand with the caller's idempotency key (production needs the go-live gate
// first); database errors are mapped outside it. The board reads names and MRNs only: no clinical content.
import { openComplaintMarks } from "../clinical/complaints/followed";
import type pg from "pg";
import type { StepState, VisitStep } from "../../components/visit-track/visit-track";
import { CommandError } from "../../lib/command";
import { missingData } from "../patients/empty";
import { refusals } from "../refusals";
import { logFailure } from "../../lib/log";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]);

export class VisitError extends CommandError {}
const { call, command } = refusals(VisitError, KNOWN);

export const STEP_COLUMNS = ["intake", "doctor", "selection", "consent", "payment", "preparation", "treatment", "dispensing"] as const;
type Column = (typeof STEP_COLUMNS)[number];
export type Step = "not_started" | "in_progress" | "done" | "not_needed" | "blocked";

export type LeftReason = "long_wait" | "changed_mind" | "other";
export type CancelReason = "wrong_patient" | "not_here" | "other";
export type Visit = {
  id: string; kind: "booked" | "walk_in"; checkedInAt: Date; appointmentId: string | null; startsAt: Date | null;
  patientId: string; patientName: string; patientMrn: string; blocker: string | null; closedAt: Date | null;
  left?: LeftReason | null; // she went home before anything was done (0574)
  doctorId?: string | null; doctorName?: string | null; // whose patient she is (0673)
} & Record<Column, Step>;
export type Arrival = {
  id: string; state: "booked" | "confirmed"; startsAt: Date; checkInFrom: Date; patientId: string; patientName: string; patientMrn: string; serviceName: string;
};
export type Today = { now: Date; timezone: string; today: string; visits: Visit[]; arrivals: Arrival[] };

export async function today(db: pg.ClientBase, branchId: string): Promise<Today> {
  const r = (await call(() => db.query(`select visits_today($1) as r`, [branchId]))).rows[0].r as Record<string, unknown>;
  const d = (x: unknown) => (x ? new Date(x as string) : null);
  return {
    now: new Date(r.now as string), timezone: r.timezone as string, today: r.today as string,
    visits: (r.visits as Record<string, unknown>[]).map((x) => ({
      id: x.id as string, kind: x.kind as Visit["kind"], checkedInAt: new Date(x.checked_in_at as string), appointmentId: (x.appointment_id as string | null) ?? null,
      startsAt: d(x.starts_at), patientId: x.patient_id as string, patientName: x.patient_name as string, patientMrn: x.patient_mrn as string,
      blocker: (x.blocker as string | null) ?? null, closedAt: d(x.closed_at), left: (x.left_reason as LeftReason | null) ?? null,
      doctorId: (x.doctor_id as string | null) ?? null, doctorName: (x.doctor_name as string | null) ?? null,
      ...(Object.fromEntries(STEP_COLUMNS.map((c) => [c, x[c] as Step])) as Record<Column, Step>),
    })),
    arrivals: (r.arrivals as Record<string, unknown>[]).map((x) => ({
      id: x.id as string, state: x.state as Arrival["state"], startsAt: new Date(x.starts_at as string), checkInFrom: new Date(x.check_in_from as string),
      patientId: x.patient_id as string, patientName: x.patient_name as string, patientMrn: x.patient_mrn as string, serviceName: x.service_name as string,
    })),
  };
}

// Pasien Datang: returns the new visit's id (a replay returns the same id). The other services of her visit today arrive with it (0520).
export async function checkIn(db: pg.ClientBase, key: string, appointmentId: string) {
  const out = await command<string>(db, "visit.check_in", key, { appointment: appointmentId }, `select visit_check_in_together($1) as r`, [appointmentId]);
  return { visitId: out.result as string, replayed: out.replayed };
}
// Datang Semua (FF-9): friends who come together arrive in one press, each with an own visit and number.
export async function checkInFriends(db: pg.ClientBase, key: string, appointmentId: string) {
  const out = await command<string[]>(db, "visit.check_in_friends", key, { appointment: appointmentId }, `select to_jsonb(visit_check_in_friends($1)) as r`, [appointmentId]);
  return { visitIds: out.result as string[], replayed: out.replayed };
}
export const closeVisit = (db: pg.ClientBase, key: string, visitId: string) =>
  command<null>(db, "visit.close", key, { visit: visitId }, `select visit_close($1) as r`, [visitId]);

// Pulang sebelum dilayani (0574): the closing of a visit nobody started, with why. Refused `already_started` once a step was.
export const leaveVisit = (db: pg.ClientBase, key: string, visitId: string, reason: LeftReason) =>
  command<null>(db, "visit.leave", key, { visit: visitId, reason }, `select visit_leave($1, $2) as r`, [visitId, reason]);
// Batalkan Kedatangan (0667): undo an arrival made for the wrong patient or before she arrived; closes the visit with its reason and returns any appointment.
export const cancelArrival = (db: pg.ClientBase, key: string, visitId: string, reason: CancelReason) =>
  command<null>(db, "visit.arrival_cancel", key, { visit: visitId, reason }, `select visit_arrival_cancel($1, $2) as r`, [visitId, reason]);
export const untouched = (v: Pick<Visit, Column | "closedAt">) => v.closedAt === null && STEP_COLUMNS.every((c) => v[c] === "not_started" || v[c] === "not_needed");
// Keperluan of a walk-in, also after its number (0574): until somebody serves her.
export const setPurpose = (db: pg.ClientBase, key: string, visitId: string, purpose: string | null) =>
  command<null>(db, "visit.purpose", key, { visit: visitId, purpose }, `select visit_purpose_set($1, $2) as r`, [visitId, purpose]);

// Several appointments on one arrival (0368). `joinable`: an appointment of today whose patient is here (or was treated here today) and the visit it
// belongs with; `joined`: what was joined. Of the whole branch, or of one appointment.
export type SameDay = { appointmentId: string; visitId: string; checkedInAt: Date; open: boolean; service: string; startsAt: Date };
export type SameDayFacts = { joinable: (SameDay & { deposit: boolean })[]; joined: SameDay[] };
export async function sameDay(db: pg.ClientBase, branchId: string, appointmentId: string | null = null): Promise<SameDayFacts> {
  const r = (await call(() => db.query(`select visit_same_day($1, $2) as r`, [branchId, appointmentId]))).rows[0].r as Record<"joinable" | "joined", Record<string, unknown>[]>;
  const one = (x: Record<string, unknown>): SameDay => ({
    appointmentId: x.appointment_id as string, visitId: x.visit_id as string, checkedInAt: new Date(x.checked_in_at as string), open: x.open === true, service: x.service as string, startsAt: new Date(x.starts_at as string),
  });
  return { joinable: r.joinable.map((x) => ({ ...one(x), deposit: x.deposit === true })), joined: r.joined.map(one) };
}
// Gabungkan ke kunjungan ini: the appointment becomes arrived without a second queue number; a held DP goes to the patient's balance.
export const joinVisit = (db: pg.ClientBase, key: string, visitId: string, appointmentId: string) =>
  command<{ visit_id: string; appointment_id: string; deposit: boolean }>(db, "visit.join_appointment", key, { visit: visitId, appointment: appointmentId }, `select visit_join_appointment($1, $2) as r`, [visitId, appointmentId]);

// What stays open when this visit closes, for the question before closing (0229; rule 111, CLINICAL-04): the doctor whose examination is not
// signed yet, and what was paid here and not started. `package`: a package session held for the visit. `requests`: what a colleague asked and no doctor
// decided; it ends with the visit (0583). A warning, never a block.
export type ClosingOpen = { doctor: string | null; undone: { name: string; quantity: number; package: boolean }[]; requests: { kind: string; item: string; by: string }[] };
export const closingOpen = async (db: pg.ClientBase, visitId: string): Promise<ClosingOpen> =>
  (await call(() => db.query(`select visit_closing_open($1) as r`, [visitId]))).rows[0].r;

/** The open visits of the branch with something paid here and not done yet (0673): the `undone` of closingOpen, for all of them in one read. */
export const visitsUndone = async (db: pg.ClientBase, branchId: string): Promise<string[]> => (await call(() => db.query(`select visits_undone($1) as r`, [branchId]))).rows[0].r;

// What stands beside a name on Hari Ini and Antrean (0229). `servedAt`: the latest start of an intake, examination or treatment of the visit.
// `missing`: the parts of the patient's record nobody filled in, by the rule the profile uses, per patient of today's visits and arrivals.
export type VisitFacts = { patientId: string; purpose: string | null; service: string | null; servedAt: Date | null; package: "reserved" | "active" | null };
// `complaints`: patients with an open complaint; the value is one this person may open (VF-2, 0494).
export type ArrivalFacts = { visits: Record<string, VisitFacts>; missing: Record<string, string[]>; complaints: Record<string, string | null> };
export async function arrivalFacts(db: pg.ClientBase, branchId: string | null): Promise<ArrivalFacts> {
  const r = (await call(() => db.query(`select visit_arrival_facts($1) as r`, [branchId]))).rows[0].r as { visits: Record<string, string | null>[]; patients: Record<string, string>[] };
  return {
    complaints: Object.fromEntries(await openComplaintMarks(db, [...r.visits.map((x) => x.patient_id!), ...r.patients.map((x) => x.id)])),
    visits: Object.fromEntries(r.visits.map((x) => [x.id, {
      patientId: x.patient_id!, purpose: x.purpose, service: x.service, servedAt: x.served_at ? new Date(x.served_at) : null, package: x.package as VisitFacts["package"],
    }])),
    missing: Object.fromEntries(r.patients.map((x) => [x.id, missingData({
      identityType: x.identity_type, religion: x.religion, education: x.education, maritalStatus: x.marital_status, occupation: x.occupation,
    })])),
  };
}
// The same under a SAVEPOINT: null when they cannot be read, and the list they stand beside opens without them.
export async function arrivalFactsOrNull(db: pg.ClientBase, branchId: string | null): Promise<ArrivalFacts | null> {
  await db.query("savepoint arrival_facts");
  try {
    const facts = await arrivalFacts(db, branchId);
    await db.query("release savepoint arrival_facts");
    return facts;
  } catch (e) {
    await db.query("rollback to savepoint arrival_facts");
    if (!(e instanceof CommandError)) logFailure("visits: arrival reader failed", e);
    return null;
  }
}

// The close blocker of an open visit (PR-15, UX-6), in the order the database refuses; null when none.
// unbilled_addition (T-074): a performed addition not billed yet; the visit row does not carry it, so a caller that knows
// passes it (the database refuses it before the unpaid bill).
export type CloseBlocker = "unbilled_addition" | "unpaid_bill" | "pending_dispensing" | "pending_treatment";
export function closeBlocker(v: Pick<Visit, "payment" | "dispensing" | "treatment"> & { unbilledAddition?: boolean }): CloseBlocker | null {
  const held = (s: Step) => s === "in_progress" || s === "blocked";
  if (v.unbilledAddition) return "unbilled_addition";
  if (held(v.payment)) return "unpaid_bill";
  if (held(v.dispensing)) return "pending_dispensing";
  if (held(v.treatment)) return "pending_treatment";
  return null;
}
export const BLOCKER_COPY: Record<CloseBlocker, string> = {
  unbilled_addition: "Tindakan tambahan belum ditagih",
  unpaid_bill: "Tagihan belum lunas",
  pending_dispensing: "Obat belum diserahkan",
  pending_treatment: "Tindakan belum selesai",
};
export const unpaid = (v: Pick<Visit, "payment" | "closedAt">) => v.closedAt === null && (v.payment === "in_progress" || v.payment === "blocked");

// VisitTrack states for a visit (10:70): Daftar is done once checked in; Selesai when closed. Pendampingan
// is the intake step. A blocked step always comes with a blocker text (VisitTrack requires it, r1 P1-3).
const SEGMENT: Record<Column, VisitStep> = {
  intake: "Pendampingan", doctor: "Dokter", selection: "Pilihan", consent: "Persetujuan", payment: "Bayar",
  preparation: "Persiapan", treatment: "Tindakan", dispensing: "Serahkan",
};
const TRACK: Record<Step, StepState> = { not_started: "belum", in_progress: "berjalan", done: "selesai", not_needed: "tidak_perlu", blocked: "terblokir" };
// `waits`: the text says what is still to be done in the ordinary course (medicine, bill, treatment), not that something went wrong. Only a
// blocker somebody wrote and a step the database blocked are faults, and only those are drawn in red (DECIDED-q-ux UX-8).
/** C15: the treatment comes first, then the counter (rulebook 141). */
export const TREATMENT_FIRST = "Tindakan dulu, produk diserahkan setelahnya.";
// `treatmentWaits`: a treatment paid here or held on a package is still to come. An open hand-over keeps its own state; Tindakan stands before it, so it is the current step.
export function trackStates(v: Visit, treatmentWaits = false): { states: Partial<Record<VisitStep, StepState>>; blocker?: string; waits?: true } {
  const states: Partial<Record<VisitStep, StepState>> = { Daftar: "selesai", Selesai: v.closedAt ? "selesai" : "belum" };
  for (const c of STEP_COLUMNS) states[SEGMENT[c]] = TRACK[v[c]];
  const cb = v.closedAt ? null : closeBlocker(v);
  const anyBlocked = STEP_COLUMNS.some((c) => v[c] === "blocked");
  const first = treatmentWaits && v.closedAt === null && v.dispensing === "in_progress" && v.treatment === "not_started";
  if (first) states.Tindakan = "berjalan";
  const text = v.blocker?.trim() || (first && cb === "pending_dispensing" ? TREATMENT_FIRST : cb ? BLOCKER_COPY[cb] : anyBlocked ? "Menunggu penyelesaian kendala" : "");
  return !text ? { states } : v.blocker?.trim() || anyBlocked ? { states, blocker: text } : { states, blocker: text, waits: true };
}
