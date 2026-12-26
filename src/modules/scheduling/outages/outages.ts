// Somebody or something that cannot be used from now or later (FF-2, 0495; PR-48, PR-83, UX-33), and Janji Terdampak: the appointments that are worked
// off because of it. The places close with the record, the appointments stay until a person decides about each. Runs inside withTenantContext; the
// database decides who, which branch and what the DP becomes. Times go in as the branch's own clock ("2026-12-25 13:00").
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import { refusals } from "../../refusals";
import type { AffectedCause, AppointmentState, DepositResult } from "../appointments/appointments";

export class OutageError extends CommandError {}
const { call, command } = refusals(OutageError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export type OutageKind = AffectedCause["kind"];
/** until null: until further notice. `branch`: the name of another branch that recorded it (a person works in several). */
export type Outage = { id: string; kind: OutageKind; resourceId: string; name: string; from: Date; until: Date | null; note: string | null; by: string; branch: string | null };

/** `from` null: now. `until` null: a person until the end of that day, a room or a device until it is taken back. `count`: the appointments it touches here. */
export async function startOutage(db: pg.ClientBase, key: string, x: { branchId: string; kind: OutageKind; resourceId: string; from: string | null; until: string | null; note: string | null }) {
  const out = await command<{ [key: string]: Json }>(db, "outage.start", key, x, `select outage_start($1, $2, $3, $4::timestamp, $5::timestamp, $6) as r`, [x.branchId, x.kind, x.resourceId, x.from, x.until, x.note]);
  return { id: out.result!.id as string, count: Number(out.result!.count), replayed: out.replayed };
}
export const changeOutage = (db: pg.ClientBase, key: string, id: string, branchId: string, until: string | null) =>
  command<null>(db, "outage.until", key, { id, branchId, until }, `select outage_until($1, $2, $3::timestamp) as r`, [id, branchId, until]);
export const endOutage = (db: pg.ClientBase, key: string, id: string, branchId: string) =>
  command<null>(db, "outage.end", key, { id, branchId }, `select outage_end($1, $2) as r`, [id, branchId]);

export async function outagesNow(db: pg.ClientBase, branchId: string): Promise<Outage[]> {
  const r = (await call(() => db.query(`select outages_now($1) as r`, [branchId]))).rows[0].r as { id: string; kind: OutageKind; resource_id: string; name: string; from: string; until: string | null; note: string | null; by: string; branch: string | null }[];
  return r.map((x) => ({ id: x.id, kind: x.kind, resourceId: x.resource_id, name: x.name, from: new Date(x.from), until: x.until ? new Date(x.until) : null, note: x.note, by: x.by, branch: x.branch }));
}
/** My own, for Jadwal Saya. */
export type MyOutage = { id: string; branch: string; timezone: string; from: Date; until: Date; by: string };
export async function outagesMine(db: pg.ClientBase, from: string, to: string): Promise<MyOutage[]> {
  const r = (await call(() => db.query(`select outages_mine($1::date, $2::date) as r`, [from, to]))).rows[0].r as (Omit<MyOutage, "from" | "until"> & { from: string; until: string })[];
  return r.map((x) => ({ id: x.id, branch: x.branch, timezone: x.timezone, from: new Date(x.from), until: new Date(x.until), by: x.by }));
}

/** open: it cannot be served as booked; here: the same and the patient already waits in the clinic; tell: a colleague takes it and the patient has not agreed yet;
 *  done; plan: nothing is wrong with it (the list for a check beforehand). */
export type Phase = "open" | "here" | "tell" | "done" | "plan";
export type AffectedRow = {
  id: string; state: AppointmentState; startsAt: Date; endsAt: Date; phase: Phase; cause: "left" | "away" | "out" | "inactive" | "out_of_service" | null;
  how: "replaced" | "placed" | "moved" | "cancelled" | "no_show" | null; // what was done
  patientId: string; patientName: string; patientMrn: string; serviceName: string; performerId: string; performerName: string;
  versionId: string | null; // what a move books; null: the service is no longer offered here
  options: { id: string; name: string }[]; // who can take it over at its own time
  place: string | null; // the free room or device of the same kind at that time
  places: string | null; // where it is now, after a change of place
  deposit: { result: DepositResult; amount: number | null } | null; // what a move or a cancellation does to the held DP
  to: { id: string; startsAt: Date; endsAt: Date; name: string } | null; // the new appointment
  back: boolean; // the person the patient booked is free again at that time
  calls: number; seen: number; callAt: Date | null; callBy: string | null; agreedAt: Date | null; // calls: unanswered since it is out; seen: all of them, what a new call is written after
};
export async function affectedWork(db: pg.ClientBase, branchId: string, cause: AffectedCause, from: string, to: string): Promise<AffectedRow[]> {
  const at = (x: unknown) => (typeof x === "string" ? new Date(x) : null);
  const r = (await call(() => db.query(`select affected_work($1, $2, $3, $4::date, $5::date) as r`, [branchId, cause.kind, cause.id, from, to]))).rows[0].r as { rows: Record<string, never>[] };
  return r.rows.map((x) => ({
    id: x.id, state: x.state, startsAt: new Date(x.starts_at), endsAt: new Date(x.ends_at), phase: x.phase, cause: x.cause, how: x.how,
    patientId: x.patient_id, patientName: x.patient_name, patientMrn: x.patient_mrn, serviceName: x.service_name, performerId: x.performer_id, performerName: x.performer_name,
    versionId: x.version_id, options: x.options ?? [], place: x.place, places: x.places, deposit: x.deposit, back: x.back === true,
    to: x.to ? { id: (x.to as { id: string }).id, startsAt: new Date((x.to as { starts_at: string }).starts_at), endsAt: new Date((x.to as { ends_at: string }).ends_at), name: (x.to as { name: string }).name } : null,
    calls: Number(x.calls), seen: Number(x.seen), callAt: at(x.call_at), callBy: x.call_by, agreedAt: at(x.agreed_at),
  }));
}

/** What was done with each ticked appointment: `why` is the reason it stayed as it is (none_free, slot_taken, still_works_here, not_scheduled, place_fine). */
export type HandedOver = { id: string; staff_id?: string; to?: string; why?: string };
/** staffId null: for each appointment the colleague who is free then with the least that day. */
export const takeOver = async (db: pg.ClientBase, key: string, branchId: string, ids: string[], staffId: string | null): Promise<HandedOver[]> =>
  (await command<Json[]>(db, "appointments.take_over", key, { branchId, ids, staffId }, `select appointments_take_over($1, $2::uuid[], $3) as r`, [branchId, ids, staffId])).result as HandedOver[];
export const swapPlace = async (db: pg.ClientBase, key: string, branchId: string, ids: string[]): Promise<HandedOver[]> =>
  (await command<Json[]>(db, "appointments.swap_place", key, { branchId, ids }, `select appointments_swap_place($1, $2::uuid[]) as r`, [branchId, ids])).result as HandedOver[];
/** The call about the change. `seen`: how many unanswered calls the row showed, so one call written from two screens counts once. */
export const noteChange = (db: pg.ClientBase, key: string, id: string, outcome: "unanswered" | "agreed", seen: number) =>
  command<number>(db, "appointment.change_note", key, { id, outcome, seen }, `select appointment_change_note($1, $2, $3) as r`, [id, outcome, seen]);
