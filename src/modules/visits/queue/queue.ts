// Queue numbers, walk-in and paired displays (PR-71, NAV-8; T-048, DEC-058). Every staff call runs inside
// withTenantContext; writers go through runCommand with the caller's idempotency key (production needs
// the go-live gate first) and database errors are mapped outside it. The display feed runs outside any
// tenant context with the token's hash and carries numbers and room names only.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import { UUID } from "../../../lib/form";
import { hashToken } from "../../org/staff/staff";
import { refusals } from "../../refusals";
import type { DoctorChoice } from "../doctor";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]);

export class QueueError extends CommandError {}
const { call, command } = refusals(QueueError, KNOWN);

export type TicketState = "waiting" | "called" | "skipped" | "done";
export type Ticket = {
  id: string; number: string; seq: number; state: TicketState; calledAt: Date | null; roomId: string | null; roomName: string | null;
  visitId: string; kind: "booked" | "walk_in"; patientId: string; patientName: string; patientMrn: string;
  // 0673. `calledText`: called_at as the database wrote it, microseconds kept, posted back as what this page showed (SeenCall).
  calledText?: string | null; calledBy?: string | null; doctorId?: string | null; doctorName?: string | null; needsDoctor?: boolean; bookedRoom?: { id: string; name: string } | null;
};
/** The call a page showed when somebody pressed Panggil. Never through `new Date()`: it would lose the microseconds. */
export type SeenCall = { at: string | null; room: string | null };
const AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)$/;
export const seenCall = (at: string, room: string): SeenCall => ({ at: AT.test(at) ? at : null, room: UUID.test(room) ? room : null });
// A number is served when the intake, the examination or a treatment of its visit started and nobody called it to another room since (0229):
// called since, it is Dipanggil; called since and not there, it is Dilewati.
export const beingServed = (t: Pick<Ticket, "state" | "calledAt">, servedAt: Date | null | undefined): boolean =>
  !!servedAt && t.state !== "done" && !(t.calledAt !== null && t.calledAt > servedAt);
// The list of Antrean a number stands in; also its anchor there.
export const LIST_OF = { waiting: "menunggu", called: "dipanggil", skipped: "dilewati", done: "selesai" } as const;
export const listOf = (t: Pick<Ticket, "state" | "calledAt">, servedAt: Date | null | undefined) => (beingServed(t, servedAt) ? "dilayani" : LIST_OF[t.state]);
export type Board = {
  now: Date; timezone: string; today: string; branchId: string; tickets: Ticket[];
  rooms: { id: string; name: string }[]; displays: { id: string; label: string; createdAt: Date }[]; doctors?: DoctorChoice[];
};

// The room list of Panggil opens on its first room: a patient from the waiting room goes to the doctor or a treatment room, and to the
// pharmacy last. By name inside a kind; a room whose kind is not known keeps its place before the pharmacy.
const ROOM_ORDER = ["consultation", "treatment", undefined, "pharmacy"];
export function roomsToCallTo<R extends { id: string }>(rooms: readonly R[], kinds: readonly { id: string; kind: string }[]): R[] {
  const place = (r: R) => { const at = ROOM_ORDER.indexOf(kinds.find((k) => k.id === r.id)?.kind); return at < 0 ? 2 : at; };
  return [...rooms].sort((a, b) => place(a) - place(b));
}
/** The same list for one number: the room of her booking first, or under the consultation rooms while she still goes to the doctor. */
export function roomsFor<R extends { id: string; kind?: string }>(rooms: readonly R[], t: Pick<Ticket, "bookedRoom" | "needsDoctor">): R[] {
  const booked = rooms.find((r) => r.id === t.bookedRoom?.id);
  if (!booked) return [...rooms];
  const rest = rooms.filter((r) => r !== booked);
  const at = t.needsDoctor ? rest.filter((r) => r.kind === "consultation").length : 0;
  return [...rest.slice(0, at), booked, ...rest.slice(at)];
}

// Antrean of the branch acted on: the active branch, or the named one for Owner and Admin Pusat.
export async function queueBoard(db: pg.ClientBase, branchId: string | null): Promise<Board> {
  const r = (await call(() => db.query(`select queue_board($1) as r`, [branchId]))).rows[0].r as Record<string, unknown>;
  return {
    now: new Date(r.now as string), timezone: r.timezone as string, today: r.today as string, branchId: r.branch_id as string,
    tickets: (r.tickets as Record<string, unknown>[]).map((x) => ({
      id: x.id as string, number: x.number as string, seq: x.seq as number, state: x.state as TicketState, calledAt: x.called_at ? new Date(x.called_at as string) : null,
      roomId: (x.room_id as string | null) ?? null, roomName: (x.room_name as string | null) ?? null, visitId: x.visit_id as string, kind: x.kind as Ticket["kind"],
      patientId: x.patient_id as string, patientName: x.patient_name as string, patientMrn: x.patient_mrn as string,
      calledText: (x.called_at as string | null) ?? null, calledBy: (x.called_by_name as string | null) ?? null, doctorId: (x.doctor_id as string | null) ?? null, doctorName: (x.doctor_name as string | null) ?? null,
      needsDoctor: x.needs_doctor === true, bookedRoom: (x.booked_room as Ticket["bookedRoom"]) ?? null,
    })),
    rooms: r.rooms as { id: string; name: string }[], doctors: (r.doctors as DoctorChoice[] | undefined) ?? [],
    displays: (r.displays as Record<string, unknown>[]).map((x) => ({ id: x.id as string, label: x.label as string, createdAt: new Date(x.created_at as string) })),
  };
}

export type Found = { id: string; mrn: string; fullName: string; birthYear: number; maskedPhone: string | null };
// Up to 21 rows, one more than a page shows.
export async function searchPatients(db: pg.ClientBase, query: string): Promise<Found[]> {
  const r = (await call(() => db.query(`select queue_patient_search($1) as r`, [query]))).rows[0].r as Record<string, unknown>[];
  return r.map((x) => ({ id: x.id as string, mrn: x.mrn as string, fullName: x.full_name as string, birthYear: x.birth_year as number, maskedPhone: (x.masked_phone as string | null) ?? null }));
}

// Pasien Datang tanpa janji (scenario PR-71): a walk-in visit with the next number of the day. A patient with a booking today at the
// branch is refused `has_appointment` unless `separate` says this is another visit (HYG-AUDIT-117); it joins the idempotency body only
// when set, so a key claimed before it existed still replays. `purpose` (0229), the optional Keperluan, joins it the same way.
export async function walkIn(db: pg.ClientBase, key: string, patientId: string, branchId: string | null, separate = false, purpose: string | null = null) {
  const args = [patientId, branchId, separate, ...(purpose ? [purpose] : [])];
  const out = await command<{ [k: string]: Json }>(db, "visit.walk_in", key, { patient: patientId, branch: branchId, ...(separate ? { separate } : {}), ...(purpose ? { purpose } : {}) },
    `select visit_walk_in(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args);
  return { visitId: out.result!.visit_id as string, number: out.result!.number as string, replayed: out.replayed };
}
// `seen`: the call the page showed (0673). A call made since by somebody else is refused called_meanwhile, unless `again`. Without it (tests) nothing is compared.
export const callTicket = (db: pg.ClientBase, key: string, ticketId: string, roomId: string, seen?: SeenCall, again = false) =>
  seen === undefined
    ? command<null>(db, "queue.call", key, { ticket: ticketId, room: roomId }, `select queue_call($1, $2) as r`, [ticketId, roomId])
    : command<null>(db, "queue.call", key, { ticket: ticketId, room: roomId, seen, again }, `select queue_call_seen($1, $2, $3::timestamptz, $4, $5) as r`, [ticketId, roomId, seen.at, seen.room, again]);
export const skipTicket = (db: pg.ClientBase, key: string, ticketId: string) =>
  command<null>(db, "queue.skip", key, { ticket: ticketId }, `select queue_skip($1) as r`, [ticketId]);

// Pasangkan Layar TV: the token is made here and never stored (only its hash, plan r1 P1-1); the
// idempotent result holds only the display id, so a replay cannot show the token again.
export async function pairDisplay(db: pg.ClientBase, key: string, branchId: string | null, label: string) {
  const token = randomBytes(32).toString("base64url");
  const out = await command<string>(db, "queue.display_pair", key, { branch: branchId, label }, `select queue_display_pair($1, $2, $3) as r`, [branchId, label, hashToken(token)]);
  return { displayId: out.result as string, token: out.replayed ? null : token, replayed: out.replayed };
}
export const revokeDisplay = (db: pg.ClientBase, key: string, displayId: string) =>
  command<null>(db, "queue.display_revoke", key, { display: displayId }, `select queue_display_revoke($1) as r`, [displayId]);

export type Feed = { branch: string; timezone: string; orientation: "landscape" | "portrait"; voice: boolean; current: { number: string; room: string; at: number }[]; next: string[] };
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
// The display's feed, outside any tenant context (the pool's own connection): null for a bad, unknown or
// revoked token.
export async function displayFeed(app: pg.Pool, token: string): Promise<Feed | null> {
  if (!TOKEN.test(token)) return null;
  const r = (await app.query(`select queue_display_feed($1) as r`, [hashToken(token)])).rows[0].r as Feed | null;
  return r ?? null;
}
