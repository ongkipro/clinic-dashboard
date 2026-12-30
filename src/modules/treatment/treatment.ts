// Ruang Tindakan (PR-14, PR-11, UX-9; T-064, DEC-074). Every call runs inside withTenantContext; the database decides
// authority (doctor, nurse, therapist at the active branch; the start gate is treatment_start_check plus payment).
// Commands go through runCommand with the caller's key (production needs the go-live gate first); database errors are
// mapped outside it (a refusal rolls the attempt back whole). Results hold ids only; readers return names and the
// treatment names, no clinical text.
import type pg from "pg";
import { CommandError, type Json } from "../../lib/command";
import type { MaterialRequest } from "../inventory/materials/materials";
import type { EXECUTION_OUTCOMES, EXECUTION_STAGES, EXECUTION_STATES } from "./schema";
import { refusals } from "../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT",
  "ERR_START_BLOCKED", "ERR_STOCK_UNFIT", "ERR_STOCK_INSUFFICIENT"]);

export class TreatmentError extends CommandError {}
export const { call, command } = refusals(TreatmentError, KNOWN);

export type ExecutionState = (typeof EXECUTION_STATES)[number];
export type Stage = (typeof EXECUTION_STAGES)[number];
export type Outcome = (typeof EXECUTION_OUTCOMES)[number];
export const STAGES: readonly Stage[] = ["preparation", "anesthesia", "procedure", "recovery"];
/** The start blockers named by the database (ERR_START_BLOCKED reason, comma-separated). */
export const blockersOf = (e: unknown) => (e instanceof TreatmentError && e.code === "ERR_START_BLOCKED" ? (e.reason ?? "").split(",").filter(Boolean) : []);

export type StartInput = { planItemId: string; performerId: string; assistantId?: string | null; supervisorId?: string | null; roomId?: string | null;
  materialRequestId?: string | null; identityConfirmed: boolean };
export async function startTreatment(db: pg.ClientBase, key: string, visitId: string, s: StartInput) {
  const p = { plan_item_id: s.planItemId, performer_id: s.performerId, assistant_id: s.assistantId ?? null, supervisor_id: s.supervisorId ?? null,
    room_id: s.roomId ?? null, material_request_id: s.materialRequestId ?? null, identity_confirmed: s.identityConfirmed };
  const out = await command<string>(db, "treatment_start", key, { visit_id: visitId, start: p }, `select treatment_start($1, $2, $3::jsonb) as r`, [key, visitId, JSON.stringify(p)]);
  return { executionId: out.result, replayed: out.replayed };
}
export async function advanceStage(db: pg.ClientBase, key: string, executionId: string, stage: Stage) {
  const out = await command(db, "treatment_timer", key, { execution_id: executionId, action: "stage", stage }, `select treatment_timer($1, $2, 'stage', $3) as r`, [key, executionId, stage]);
  return { replayed: out.replayed };
}
export async function pauseTreatment(db: pg.ClientBase, key: string, executionId: string) {
  const out = await command(db, "treatment_timer", key, { execution_id: executionId, action: "pause" }, `select treatment_timer($1, $2, 'pause', null) as r`, [key, executionId]);
  return { replayed: out.replayed };
}
export async function resumeTreatment(db: pg.ClientBase, key: string, executionId: string) {
  const out = await command(db, "treatment_timer", key, { execution_id: executionId, action: "resume" }, `select treatment_timer($1, $2, 'resume', null) as r`, [key, executionId]);
  return { replayed: out.replayed };
}
const QTY = /^\d{1,10}(\.\d{1,4})?$/;
export type MaterialLine = { itemId: string; quantity: string; batchId?: string | null };
// PR-14: the outcome; a stop needs its reason; materials are deviations per request (omitted: what is still issued).
export async function finishTreatment(db: pg.ClientBase, key: string, executionId: string, f: { outcome: Outcome; reason?: string | null; materials?: Record<string, MaterialLine[]> }) {
  const materials: Record<string, Json> = {};
  for (const [req, lines] of Object.entries(f.materials ?? {})) {
    materials[req] = lines.map((l) => {
      if (!QTY.test(l.quantity)) throw new TreatmentError("ERR_INVALID_INPUT", "quantity");
      return { item_id: l.itemId, quantity: l.quantity, batch_id: l.batchId ?? null };
    });
  }
  const p: Record<string, Json> = { outcome: f.outcome, reason: f.reason ?? null };
  if (f.materials) p.materials = materials;
  const out = await command(db, "treatment_finish", key, { execution_id: executionId, finish: p }, `select treatment_finish($1, $2, $3::jsonb) as r`, [key, executionId, JSON.stringify(p)]);
  return { replayed: out.replayed };
}

// ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────
export type Steps = Record<"intake" | "doctor" | "selection" | "consent" | "payment" | "preparation" | "treatment" | "dispensing", string>;
export type ExecutionBrief = { id: string; state: ExecutionState; stage: Stage; stage_started_at: string; paused_at: string | null; outcome: Outcome | null };
/** Who has the patient now (0674 visit_holder_now); `me`: the reader. */
export type Holder = { id: string; name: string; since: string; note: string | null; me: boolean };
export type RoomVisit = { visit_id: string; checked_in_at: string; closed: boolean; patient_name: string; patient_mrn: string; blocker: string | null; steps: Steps;
  room: { id: string; name: string } | null; taken_by: string | null; mine: boolean; items: { plan_item_id: string; name: string; stage: number; execution: ExecutionBrief | null; /** the reader may perform it; only of what has not begun */ may?: boolean }[];
  holder?: Holder | null; /** the person of the appointment, or the doctor the visit was given to instead (`assigned`, 0676) */ booked?: { id: string; name: string; assigned?: boolean } | null; last_finished_at?: string | null };
export type RoomList = { now: string; today: string; branch_name: string; visits: RoomVisit[]; me?: string; /** the end of the reader's own shift of today at this branch */ shift_end?: string | null };
export type Execution = ExecutionBrief & { visit_id: string; plan_item_id: string; room_id: string | null; material_request_id: string | null; performer_staff_id: string;
  assisting_staff_id: string | null; supervisor_staff_id: string | null; started_at: string; finished_at: string | null; counted: boolean | null; stop_reason: string | null };
export type TreatmentView = {
  now: string;
  visit: { id: string; closed: boolean; blocker: string | null; steps: Steps };
  patient: { id: string; name: string; mrn: string; birth_date: string };
  items: { plan_item_id: string; name: string; kind: "service" | "product"; stage: number; qty: number; /** how many of qty this visit gives (0641) */ today?: number; blockers: string[];
    performers: { staff_id: string; name: string; mode: "performs" | "supervised"; credential_ok: boolean }[]; execution: Execution | null }[];
  assigned: { room_id: string | null; staff_id: string | null } | null; // 0238: set for a waiting patient
  /** Who has the patient now, the message of the hand-over and the room (0674); null: nobody touched the visit yet. */
  held?: { staff_id: string | null; name: string | null; since: string; note: string | null; note_by: string | null; room_id: string | null } | null;
  supervisors: { staff_id: string; name: string }[];
  assistants: { staff_id: string; name: string }[];
  rooms: { id: string; name: string }[];
  material_requests: MaterialRequest[];
  room_depots: { id: string; name: string; room_id: string | null }[];
  stock_items: { id: string; code: string; name: string; unit: string; class: "bulk" | "standard" | "precise" }[];
  open_vials: { batch_id: string; depot_id: string; remaining: number; use_by: string; lapsed: boolean; item_name: string | null; unit: string; batch_no: string;
    disposal_pending?: boolean }[];
};
const read = async <T>(db: pg.ClientBase, sql: string, args: unknown[]): Promise<T> => (await call(() => db.query(sql, args))).rows[0].r as T;
export const roomList = (db: pg.ClientBase) => read<RoomList>(db, `select treatment_room_list() as r`, []);
// Today's open visits with a treatment not started yet: what each still waits for before it can start (0198 treatment_waits; the blocker codes of
// treatment_get). An empty list: it can start.
export type Waits = Map<string, string[]>;
export const treatmentWaits = async (db: pg.ClientBase): Promise<Waits> =>
  new Map((await read<{ visit_id: string; waits: string[] }[]>(db, `select treatment_waits() as r`, [])).map((x) => [x.visit_id, x.waits]));
export const getTreatment = (db: pg.ClientBase, visitId: string) => read<TreatmentView>(db, `select treatment_get($1) as r`, [visitId]);
