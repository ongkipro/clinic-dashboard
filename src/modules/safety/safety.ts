// Logbooks and the patient-safety incident register (PR-82, UX-9 ▸ Logbook, UX-28 ▸ Insiden; T-068). Every call runs
// inside withTenantContext; the database decides authority (logbook writers: doctor, nurse, therapist, manager at the
// active branch, the pharmacist for kit and temperatures; schedules: manager; incidents reported by every staff role except
// the auditor, handled by the facility head; the rest of 0227 is in registers.ts). Commands go through runCommand with the caller's key; database errors are mapped outside it. Results hold ids
// only.
import type pg from "pg";
import { CommandError, runCommand, type ErrorCode, type Json } from "../../lib/command";
import { countEachTenant } from "../../lib/each-tenant";
import { assertProductionGoLive } from "../vendor/profile/profile";
import type { DEVICE_RESULTS, INCIDENT_CLASSES, INCIDENT_EVENT_KINDS, INCIDENT_STATES, LOGBOOK_ENTRY_KINDS, LOGBOOK_KINDS, REPORT_CHANNELS, SCHEDULE_KINDS, STERILIZATION_METHODS, WASTE_CATEGORIES } from "./schema";

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);

export class SafetyError extends CommandError {
  constructor(code: ErrorCode, readonly reason?: string) {
    super(code);
  }
}
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new SafetyError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}
export async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[]) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => ((await c.query(sql, args)).rows[0]?.r ?? null) as T));
  if (!out.ok) throw out.error;
  return { result: out.result, replayed: out.replayed };
}
export const read = async <T>(db: pg.ClientBase, sql: string, args: unknown[]) => call(async () => (await db.query(sql, args)).rows[0].r as T);

export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];
export type LogbookKind = (typeof LOGBOOK_KINDS)[number];
export type EntryKind = (typeof LOGBOOK_ENTRY_KINDS)[number];
export type SterilizationMethod = (typeof STERILIZATION_METHODS)[number];
export type DeviceResult = (typeof DEVICE_RESULTS)[number];
export type WasteCategory = (typeof WASTE_CATEGORIES)[number];
export type IncidentClass = (typeof INCIDENT_CLASSES)[number];
export type IncidentState = (typeof INCIDENT_STATES)[number];
export type IncidentEventKind = (typeof INCIDENT_EVENT_KINDS)[number];

// Dates, whole numbers and times are validated by the definers (safety_date, the interval / grams patterns, the
// occurred_at cast): the database is the trust boundary, so the module passes the values through.

// ── Schedules (manager) ──────────────────────────────────────────────────────────────────────────────────────────
export type ScheduleInput = { deviceId: string; kind: ScheduleKind; intervalDays: number; nextDueOn: string; active?: boolean };
export async function setSchedule(db: pg.ClientBase, key: string, branchId: string, s: ScheduleInput) {
  const p: Record<string, Json> = { device_id: s.deviceId, kind: s.kind, interval_days: s.intervalDays, next_due_on: s.nextDueOn };
  if (s.active !== undefined) p.active = s.active;
  const out = await command<string>(db, "device_schedule_set", key, { branch_id: branchId, schedule: p }, `select device_schedule_set($1, $2::jsonb) as r`, [branchId, JSON.stringify(p)]);
  return { scheduleId: out.result, replayed: out.replayed };
}

// ── Entries ──────────────────────────────────────────────────────────────────────────────────────────────────────
export type EntryInput =
  | { kind: "sterilization"; performedOn: string; method: SterilizationMethod; items: string; passed: boolean; cycleNo?: string; deviceId?: string; roomId?: string; note?: string; corrects?: string }
  | { kind: "calibration" | "maintenance"; performedOn: string; deviceId: string; result: DeviceResult; performerName: string; certificateNo?: string; note?: string; corrects?: string }
  | { kind: "b3_waste"; performedOn: string; wasteCategory: WasteCategory; quantityGrams: number; handlerName: string; handoverRef: string; closes?: string[]; note?: string; corrects?: string }
  // 0227. Waste put in store: its last day is worked out by the database (waste_store_until). Temperatures in tenths of a degree.
  | { kind: "waste_stored"; performedOn: string; wasteCategory: WasteCategory; quantityGrams: number; storage: "normal" | "frozen"; note?: string; corrects?: string }
  | { kind: "emergency_kit"; event: "check"; performedOn: string; complete: boolean; sealed: boolean; nearestExpiry?: string; items?: string; note?: string; corrects?: string }
  | { kind: "emergency_kit"; event: "opened"; performedOn: string; items: string; patientId?: string; note?: string; corrects?: string }
  | { kind: "emergency_kit"; event: "decision"; performedOn: string; continue: boolean; note: string; corrects?: string }
  | { kind: "temperature"; performedOn: string; placeId: string; slot: "morning" | "evening"; low: number; high: number; now: number; note?: string; corrects?: string };
export async function recordEntry(db: pg.ClientBase, key: string, branchId: string, e: EntryInput) {
  const p: Record<string, Json> = { kind: e.kind, performed_on: e.performedOn };
  if (e.note) p.note = e.note;
  if (e.corrects) p.corrects = e.corrects;
  if (e.kind === "sterilization") {
    Object.assign(p, { method: e.method, items: e.items, passed: e.passed });
    if (e.cycleNo) p.cycle_no = e.cycleNo;
    if (e.deviceId) p.device_id = e.deviceId;
    if (e.roomId) p.room_id = e.roomId;
  } else if (e.kind === "b3_waste") {
    Object.assign(p, { waste_category: e.wasteCategory, quantity_grams: e.quantityGrams, handler_name: e.handlerName, handover_ref: e.handoverRef });
    // A correction names the whole list again, also when it is empty: without it the database keeps what the corrected handover took.
    if (e.closes && (e.closes.length || e.corrects)) p.closes = e.closes;
  } else if (e.kind === "waste_stored") {
    Object.assign(p, { waste_category: e.wasteCategory, quantity_grams: e.quantityGrams, storage: e.storage });
  } else if (e.kind === "emergency_kit") {
    p.event = e.event;
    if (e.event === "check") Object.assign(p, { complete: e.complete, sealed: e.sealed, ...(e.nearestExpiry ? { nearest_expiry: e.nearestExpiry } : {}), ...(e.items ? { items: e.items } : {}) });
    else if (e.event === "opened") Object.assign(p, { items: e.items, ...(e.patientId ? { patient_id: e.patientId } : {}) });
    else p.continue = e.continue;
  } else if (e.kind === "temperature") {
    Object.assign(p, { place_id: e.placeId, slot: e.slot, low: e.low, high: e.high, now: e.now });
  } else {
    Object.assign(p, { device_id: e.deviceId, result: e.result, performer_name: e.performerName });
    if (e.certificateNo) p.certificate_no = e.certificateNo;
  }
  const out = await command<string>(db, "logbook_record", key, { branch_id: branchId, entry: p }, `select logbook_record($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { entryId: out.result, replayed: out.replayed };
}

export type Schedule = { id: string; kind: ScheduleKind; interval_days: number; next_due_on: string; active: boolean; overdue: boolean };
export type Device = { id: string; label: string; type: string; active: boolean; schedules: Schedule[] };
export type Entry = {
  id: string; kind: EntryKind; performed_on: string; device_id?: string; device_label?: string; room_id?: string; room_name?: string; cycle_no?: string; method?: SterilizationMethod;
  items?: string; passed?: boolean; result?: DeviceResult; performer_name?: string; certificate_no?: string; waste_category?: WasteCategory;
  quantity_grams?: number; handler_name?: string; handover_ref?: string; note?: string; corrects?: string; corrected: boolean;
  recorded_name: string; recorded_as: string; recorded_at: string;
  kit_event?: "check" | "opened" | "decision"; kit_complete?: boolean; kit_sealed?: boolean; nearest_expiry?: string; kit_continue?: boolean; patient_id?: string; patient_name?: string;
  place_id?: string; place_name?: string; slot?: "morning" | "evening"; temp_low?: number; temp_high?: number; temp_now?: number; limit_low?: number; limit_high?: number; out_of_range?: boolean;
  storage?: "normal" | "frozen"; store_until?: string; handed_over?: boolean;
  closes?: StoredWaste[]; // the stored waste a handover took
};
export type KitProblem = "never" | "late" | "incomplete" | "seal_broken" | "expired" | "opened";
export type KitState = { checked: boolean; check_id?: string; checked_on?: string; due_on?: string; nearest_expiry?: string; problems: KitProblem[]; decision?: { continue: boolean; note: string; name: string } };
export type TemperaturePlace = { id: string; name: string; kind: "fridge" | "room" | "freezer"; low: number | null; high: number | null; active: boolean };
export type StoredWaste = { id: string; category: WasteCategory; grams: number; stored_on: string; store_until: string; storage: "normal" | "frozen" };
export type LogbookOverview = { role: string; can_write: boolean; can_schedule: boolean; today: string; devices: Device[]; rooms: { id: string; name: string }[]; entries: Entry[];
  total: number; page_size: number; can_place: boolean; can_decide: boolean; kit: KitState; kit_list: { place: string; contents: string; set_at: string; set_name: string } | null;
  places: TemperaturePlace[]; stored: StoredWaste[] };
// One page of 50 entries, newest first, with the total (0227).
export const logbookOverview = (db: pg.ClientBase, branchId: string, kind: LogbookKind | null, page = 1) =>
  read<LogbookOverview>(db, `select logbook_overview($1, $2, $3::integer) as r`, [branchId, kind, page]);

// The storage places without today's reading, and those read outside their limits today. The evening reading is asked from 14.00 on the branch's clock.
export function coldState(o: Pick<LogbookOverview, "today" | "places" | "entries">, hour: number) {
  const slots = hour >= 14 ? ["morning", "evening"] : ["morning"];
  const today = o.entries.filter((e) => e.performed_on.slice(0, 10) === o.today && !e.corrected);
  const of = (id: string) => today.filter((e) => e.place_id === id);
  const places = o.places.filter((p) => p.active);
  return { missing: places.filter((p) => slots.some((s) => !of(p.id).some((e) => e.slot === s))).length, out: places.filter((p) => of(p.id).some((e) => e.out_of_range)).length };
}

// ── Incidents ────────────────────────────────────────────────────────────────────────────────────────────────────
export type IncidentInput = { classification: IncidentClass; occurredAt: string; summary: string; immediateResponse: string; patientId?: string; visitId?: string; executionId?: string; complaintId?: string };
export async function reportIncident(db: pg.ClientBase, key: string, branchId: string, i: IncidentInput) {
  const p: Record<string, Json> = { classification: i.classification, occurred_at: i.occurredAt, summary: i.summary, immediate_response: i.immediateResponse };
  if (i.patientId) p.patient_id = i.patientId;
  if (i.visitId) p.visit_id = i.visitId;
  if (i.executionId) p.execution_id = i.executionId;
  if (i.complaintId) p.complaint_id = i.complaintId;
  const out = await command<string>(db, "incident_report", key, { branch_id: branchId, incident: p }, `select incident_report($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { incidentId: out.result, replayed: out.replayed };
}

export type ReportChannel = (typeof REPORT_CHANNELS)[number];
export type IncidentStep =
  | { step: "take" }
  | { step: "investigate"; investigation: string; rootCause: string; reviewer?: string }
  | { step: "determine"; reportRequired: false }
  | { step: "determine"; reportRequired: true; recipient: string; dueOn: string; channel?: ReportChannel; batchNo?: string }
  | { step: "submit"; reference: string }
  | { step: "close"; correctiveAction: string };
export async function handleIncident(db: pg.ClientBase, key: string, incidentId: string, s: IncidentStep) {
  const p: Record<string, Json> =
    s.step === "investigate" ? { investigation: s.investigation, root_cause: s.rootCause, ...(s.reviewer ? { reviewer: s.reviewer } : {}) }
    : s.step === "determine" ? (s.reportRequired ? { report_required: true, recipient: s.recipient, due_on: s.dueOn, ...(s.channel ? { channel: s.channel } : {}), ...(s.batchNo ? { batch_no: s.batchNo } : {}) } : { report_required: false })
    : s.step === "submit" ? { reference: s.reference }
    : s.step === "close" ? { corrective_action: s.correctiveAction }
    : {};
  const out = await command(db, "incident_handle", key, { incident_id: incidentId, step: s.step, body: p }, `select incident_handle($1, $2, $3::jsonb) as r`, [incidentId, s.step, JSON.stringify(p)]);
  return { replayed: out.replayed };
}

export type Incident = {
  id: string; branch_id: string; classification: IncidentClass; occurred_at: string; state: IncidentState; summary: string; immediate_response: string;
  reported_at: string; reported_as: string; reported_name: string; mine: boolean; has_patient: boolean; patient_id?: string; patient_name?: string; patient_mrn?: string;
  officer_name?: string; investigation?: string; root_cause?: string; investigated_at?: string; report_required?: boolean; report_recipient?: string;
  report_due_on?: string; submitted_at?: string; submission_ref?: string; corrective_action?: string; closed_at?: string;
  late: boolean; complaint_id?: string; treatment?: string; reviewer_name?: string; open_reports?: number;
};
export type ReportLine = { id: string; channel: ReportChannel; recipient: string; due_on?: string; batch_no?: string; sent_on?: string; reference?: string; withdrawn_at?: string; withdraw_reason?: string; added_name?: string };
export type IncidentList = { role: string; register: boolean; can_report: boolean; can_handle: boolean; incidents: Incident[] };
export type IncidentDetail = Incident & { can_handle: boolean; needs_reviewer: boolean; can_add_report: boolean; today: string; reports: ReportLine[] | null; events: { kind: IncidentEventKind; actor_as: string; actor_name: string; at: string }[] };
export const incidentList = (db: pg.ClientBase, branchId: string) => read<IncidentList>(db, `select incident_list($1) as r`, [branchId]);
export const incidentGet = (db: pg.ClientBase, incidentId: string) => read<IncidentDetail>(db, `select incident_get($1) as r`, [incidentId]);
export type PatientOption = { patient_id: string; visit_id: string; name: string; mrn: string };
export const incidentPatientOptions = (db: pg.ClientBase, branchId: string) => read<PatientOption[]>(db, `select incident_patient_options($1) as r`, [branchId]);

/** The daily due scan (worker connection, no tenant context): alerts the manager of each branch per overdue schedule, the reminders of 0227 (kit, stored
 *  waste, outside reports past their date) and of 0231 (competence letters, delegations). One clinic per transaction. */
export const runDueScan = (db: pg.Pool | pg.ClientBase, today?: string) =>
  countEachTenant(db, "safety.logbook", `select logbook_due_scan_tenant($1, $2::date) + safety_reminder_scan_tenant($1, $2::date) + staff_paper_scan_tenant($1, $2::date) as n`, today ?? null);
