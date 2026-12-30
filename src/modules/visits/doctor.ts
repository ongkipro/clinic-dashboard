// Whose patient a visit is (0673): the doctor who examines her, else the one set last, else the one she booked; and the doctor's own call of her
// number. Every call runs inside withTenantContext; the database decides who may, and refuses a choice made on an older view.
import type pg from "pg";
import { refusals } from "../refusals";
import type { SeenCall } from "./queue/queue";
import { VisitError } from "./visits";

const { call, command } = refusals(VisitError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

/** A doctor a patient of the branch can be given to; `on_duty`: a work shift today and not away. */
export type DoctorChoice = { id: string; name: string; on_duty: boolean };
export type VisitDoctor = { id: string; name: string; since: string | null }; // `since` null: from the booking
/** null: nobody's patient yet. */
export const visitDoctor = async (db: pg.ClientBase, visitId: string): Promise<VisitDoctor | null> =>
  (await call(() => db.query(`select visit_doctor_get($1) as r`, [visitId]))).rows[0].r;

/** `doctorId` null gives the patient back. `seen`: the doctor the page showed; another one now is refused doctor_changed. Before the examination only. */
export const setVisitDoctor = (db: pg.ClientBase, key: string, visitId: string, doctorId: string | null, seen: string | null, reason: string | null = null) =>
  command<string>(db, "visit.doctor_set", key, { visit: visitId, doctor: doctorId, seen, reason }, `select visit_doctor_set($1, $2, $3, $4) as r`, [visitId, doctorId, seen, reason]);

/** The doctor calls the number of a visit to a consultation room. It takes nobody: calling is not examining. */
export const callToRoom = (db: pg.ClientBase, key: string, visitId: string, roomId: string, seen: SeenCall, again = false) =>
  command<null>(db, "room.call", key, { visit: visitId, room: roomId, seen, again }, `select room_call($1, $2, $3::timestamptz, $4, $5) as r`, [visitId, roomId, seen.at, seen.room, again]);
