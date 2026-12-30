// The record of a treatment (GAPS N04, 0238; Permenkes 24/2022 Pasal 16): the note and signature of the person who gave the care, who assisted and
// supervised, the materials with batch and expiry, the room and person of a waiting patient, and the request for a control visit. The database decides
// authority: the room roles at their active branch, the record readers for one patient, front office and Central CS for the requests. treatment_notes,
// visit_rooms and control_visit_requests are in SQL only, without a grant or a policy. A signature needs the second factor, as the doctor's (records.ts).
import type pg from "pg";
import { type StepUp, verifyStepUp } from "../../auth/server";
import type { Json } from "../../lib/command";
import { command, read, SafetyError } from "../safety/safety";
import type { NoteDetails } from "./note-fields";
import type { DonePoints } from "./points";
import type { Outcome } from "./treatment";

export type NoteKind = "original" | "correction" | "addendum";
export type TreatmentNote = { version: number; kind: NoteKind; body: string; /** The fields of this kind of treatment (0492) and their words. */ details?: NoteDetails | null; details_text?: string | null; reason: string | null; written_by: string; written_at: string;
  signed_by: string | null; signed_as: "doctor" | "nurse" | "therapist" | null; signed_at: string | null };
/** Pantauan of an infusion or after a heavy reaction (0492). */
export type Observation = { id: string; kind: "start" | "reading" | "end"; at: string; systolic?: number; diastolic?: number; pulse?: number; drip?: number; complaint?: string; by: string; corrected?: true };
/** `estimated`: bulk material, written down as an estimate and without a batch (0281). */
export type UsedMaterial = { name: string; unit: string; amount: number } & ({ batch_no: string; expiry: string; estimated?: false } | { batch_no: null; expiry: null; estimated: true });
export type TreatmentRecord = {
  execution_id: string; visit_id: string; plan_item_id: string; name: string; started_at: string; finished_at: string; timezone: string; outcome: Outcome; stop_reason: string | null;
  room: string | null; performer: string; assistant: string | null; supervisor: string | null;
  materials: UsedMaterial[];
  devices: { device: string; area: string; settings: string }[]; notes: TreatmentNote[];
  category?: string; observations?: Observation[];
  points?: DonePoints; // the points and doses really given, newest version
  asked?: boolean; // false: finished before notes were asked for (0242 treatment_notes_from)
  performer_change?: { from: string; reason: string; signed_by: string; signed_as: "doctor" | "nurse" | "therapist"; signed_at: string }; // the last signed correction of who did it (0255)
  assistant_change?: { from: string | null; reason: string; signed_by: string; signed_as: "doctor" | "nurse" | "therapist"; signed_at: string }; // and of who assisted (0347)
};
/** What the reader may do with the note: write it for the performer, sign it, correct it, add to it, or nothing. */
export type NoteStep = "write" | "sign" | "correct" | "add" | null;
export type RoomRecord = TreatmentRecord & { may: NoteStep; aftercare: string | null; control: { id: string; wanted_on: string; outcome: "booked" | "dropped" | null; by_room?: boolean | null; /** The appointment that stands for it (0292). */ starts_at?: string | null } | null };
export type VisitRecord = { today: string; timezone: string; clinic: string; legal?: string | null; branch: string; address: string | null; patient: string; mrn: string; reader: string; items: RoomRecord[] };

/** The finished treatments of one visit, for the room (audited). */
export const visitRecord = (db: pg.ClientBase, visitId: string) => read<VisitRecord>(db, `select treatment_record($1) as r`, [visitId]);
/** The treatments of one patient at the active branch, newest first, for the readers of the medical record (audited): profile and examination sheet. */
export const patientTreatments = (db: pg.ClientBase, patientId: string) => read<TreatmentRecord[]>(db, `select patient_treatment_records($1) as r`, [patientId]);
/** What the doctor signed about a plan item (CF-1): dose and note of the item, the plan note of that examination. */
export type DoctorOrder = { visit_here: boolean; signed_at: string; doctor: string; plan_note?: string; dose_micro?: number; dose_unit?: string; note?: string };
/** An earlier treatment with its branch; `notes` holds signed versions only. */
export type LastSession = TreatmentRecord & { branch: string; same_service?: boolean };
export type SkinType = { value: string; signed_at: string; doctor: string; timezone: string };
export type LastSessions = { skin: SkinType | null; recent: LastSession[]; items: { plan_item_id: string; orders: DoctorOrder[]; sessions: LastSession[] }[] };
/** Sesi Lalu and Instruksi Dokter for doctor, nurse and therapist with the open visit, sessions of every branch of the clinic (audited). */
export const lastSessions = (db: pg.ClientBase, visitId: string) => read<LastSessions>(db, `select treatment_last_sessions($1) as r`, [visitId]);
export type NoteDue = { execution_id: string; visit_id: string; treatment: string; patient_name: string; patient_mrn: string; finished_at: string; timezone?: string };
/** The reader's own treatments that still wait for a signature. */
export const notesDue = (db: pg.ClientBase) => read<NoteDue[]>(db, `select treatment_notes_due() as r`, []);

type NoteResult = { id: string; version: number; signed: boolean };
/** An unsigned note: whoever performed, assisted or finished may write it until it is signed. `seen`: written_at of the unsigned note the screen showed;
 *  a note that someone else wrote since then is not overwritten (0242). */
export async function keepNote(db: pg.ClientBase, key: string, executionId: string, body: string, seen?: string, details?: NoteDetails) {
  const p: Record<string, Json> = { body, sign: false, ...(seen ? { seen } : {}), ...(details ? { details } : {}) };
  const out = await command<NoteResult>(db, "treatment_note_keep", key, { execution_id: executionId, note: p }, `select treatment_note_write($1, $2::jsonb) as r`, [executionId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}
/** `change`: a signed note is never edited; a correction or an addendum is a new signed version. `version` is the newest one the screen showed. `seen` as in keepNote.
 *  `points`: the version of the points the screen showed; the signature covers them. */
export async function signNote(db: pg.ClientBase, key: string, executionId: string, body: string, stepUp: StepUp, change?: { kind: "correction" | "addendum"; version: number; reason: string }, seen?: string, points?: number, details?: NoteDetails) {
  if (!(await verifyStepUp(db, stepUp))) throw new SafetyError("ERR_FORBIDDEN", "step_up_required");
  const p: Record<string, Json> = { body, sign: true, ...change, ...(seen ? { seen } : {}), ...(points ? { points } : {}), ...(details && change?.kind !== "addendum" ? { details } : {}) };
  const out = await command<NoteResult>(db, "treatment_note_sign", key, { execution_id: executionId, note: p }, `select treatment_note_write($1, $2::jsonb) as r`, [executionId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}

export type ObservationInput = { kind: Observation["kind"]; systolic?: number; diastolic?: number; pulse?: number; drip?: number; complaint?: string; corrects?: string };
export async function recordObservation(db: pg.ClientBase, key: string, executionId: string, o: ObservationInput) {
  const p = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as Record<string, Json>;
  const out = await command<string>(db, "treatment_observation_record", key, { execution_id: executionId, observation: p }, `select treatment_observation_record($1, $2::jsonb) as r`, [executionId, JSON.stringify(p)]);
  return { observationId: out.result, replayed: out.replayed };
}
/** After a heavy reaction: a notice to the supervising doctor, or the patient in Telepon Pasien tomorrow. */
export async function followReaction(db: pg.ClientBase, key: string, executionId: string, what: "doctor" | "call") {
  const out = await command<string | null>(db, "treatment_reaction_follow", key, { execution_id: executionId, what }, `select treatment_reaction_follow($1, $2)::text as r`, [executionId, what]);
  return { day: out.result, replayed: out.replayed };
}

/** The room and the person; null takes one back. `seen`: who had the patient on the screen, so that a colleague's press in between refuses (0674); with it an
 *  undefined room leaves her where she is. `note`: a message for who gets her, read in the room only. */
export async function setVisitRoom(db: pg.ClientBase, key: string, visitId: string, roomId: string | null | undefined, staffId: string | null, more: { seen?: string | null; note?: string } = {}) {
  const p: Record<string, Json> = { ...(roomId === undefined ? {} : { room_id: roomId }), staff_id: staffId, ...(more.seen === undefined ? {} : { seen_staff: more.seen }), ...(more.note ? { note: more.note } : {}) };
  const out = await command<string>(db, "treatment_room_set", key, { visit_id: visitId, room: p }, `select treatment_room_set($1, $2::jsonb) as r`, [visitId, JSON.stringify(p)]);
  return { id: out.result, replayed: out.replayed };
}

/** Ambil, Ambil Alih and Lepas (0674): who has the patient; never who performed. `seen`: who had her on the screen. */
export type Take = "take" | "over" | "release";
export async function takeVisit(db: pg.ClientBase, key: string, visitId: string, what: Take, seen: string | null = null, note: string | null = null) {
  const out = await command<string>(db, "treatment.take", key, { visit_id: visitId, do: what, seen, note }, `select treatment_take($1, $2, $3, $4) as r`, [visitId, seen, what, note]);
  return { id: out.result, replayed: out.replayed };
}

// ── The control visit ───────────────────────────────────────────────────────────────────────────────────────────
export async function askControl(db: pg.ClientBase, key: string, executionId: string, day: string) {
  const out = await command<string>(db, "treatment_control_ask", key, { execution_id: executionId, day }, `select treatment_control_ask($1, $2) as r`, [executionId, day]);
  return { requestId: out.result, replayed: out.replayed };
}
export async function closeControl(db: pg.ClientBase, key: string, requestId: string, outcome: "booked" | "dropped") {
  const out = await command(db, "control_request_close", key, { request_id: requestId, outcome }, `select control_request_close($1, $2) as r`, [requestId, outcome]);
  return { replayed: out.replayed };
}
export type ControlRequest = { id: string; patient_id: string; patient_name: string; patient_mrn: string; treatment: string; treated_on: string; wanted_on: string; asked_by: string;
  next_on?: string | null; next_id?: string | null; // the patient's next appointment at this branch (0242, 0584)
  again?: "cancelled" | "no_show" | null }; // here once more, because the appointment made for it ended so (0280)
export const controlRequests = (db: pg.ClientBase, branchId: string) => read<{ today: string; requests: ControlRequest[] }>(db, `select control_request_list($1) as r`, [branchId]);
