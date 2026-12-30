// Booking engine (PR-6, DATA-16; T-044, DEC-054). Every call runs inside withTenantContext. Slots come
// from booking_slots (15-minute grid, the service master's prep + treatment + buffer, branch hours and
// closures, the roster, and free rooms and devices); booking_create reserves the performer, room and
// device together under the tenant lock (an exclusion constraint is the last guard). Writes go through
// runCommand with the caller's idempotency key; database errors are mapped outside it (the T-038 lesson:
// a raised error rolls the claim back), and conflicts are retryable.
import type pg from "pg";
import { CommandError, runCommand } from "../../../lib/command";
import { bindResidencyContext } from "../../platform/residency";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { refusals } from "../../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]);

export class BookingError extends CommandError {}
const { call } = refusals(BookingError, KNOWN);

export const BOOKING_CHANNELS = ["walk_in", "phone", "whatsapp", "staff", "online"] as const;
export type BookingChannel = (typeof BOOKING_CHANNELS)[number];
export type Slot = { startsAt: Date; endsAt: Date; staffId: string; free: string[]; rooms: string[]; devices: string[] }; // free: everybody who can do it then, staffId first
export type Booked = { appointmentId: string; state: "held" | "booked"; startsAt: Date; endsAt: Date; staffId: string; rooms: string[]; devices: string[]; holdUntil: Date | null };

// Every valid start of a branch-local date for a service version; optional named performer. `moving`: the appointment that Ubah Jadwal moves; its own
// time does not count as busy then (0369).
export async function slots(db: pg.ClientBase, i: { branchId: string; versionId: string; date: string; staffId?: string | null; moving?: string }): Promise<Slot[]> {
  const r = await call(() => (i.moving
    ? db.query(`select appointment_move_slots($1, $2, $3::date, $4) as s`, [i.moving, i.versionId, i.date, i.staffId ?? null])
    : db.query(`select booking_slots($1, $2, $3::date, $4) as s`, [i.branchId, i.versionId, i.date, i.staffId ?? null])));
  return (r.rows[0].s as Record<string, unknown>[]).map((x) => ({
    startsAt: new Date(x.starts_at as string), endsAt: new Date(x.ends_at as string), staffId: x.staff_id as string, free: x.free as string[], rooms: x.rooms as string[], devices: x.devices as string[],
  }));
}

export type NoneWhy = { why: string; note?: string; kind?: "room" | "device"; code?: string; item?: string; minutes?: number; out?: boolean };
export async function noneWhy(db: pg.ClientBase, i: { branchId: string; versionId: string; date: string; staffId?: string | null; moving?: string }): Promise<NoneWhy | null> {
  const r = await call(() => db.query(`select booking_none_why($1, $2, $3::date, $4, $5) as w`, [i.branchId, i.versionId, i.date, i.staffId ?? null, i.moving ?? null]));
  return (r.rows[0].w as NoneWhy | null) ?? null;
}

// The one search behind every question that is wider than one service, one person and one date (FF-1, 0481): the board, several services in one visit,
// a walk-in, a course, friends, a chat. Every start of at most 32 days with everybody and everything free then; `staff`, `rooms` and `devices` hold
// the names. `moving`: appointments of this branch that are about to move, their own time is free. `after`, `before`: part of the day, "HH:MM".
export type Opening = { startsAt: Date; endsAt: Date; staff: string[]; rooms: Record<string, string[]>; devices: Record<string, string[]> }; // per kind; staff: the one with the fewest appointments that day first
export type Openings = { starts: Opening[]; staff: Record<string, string>; rooms: Record<string, string>; devices: Record<string, string> };
export async function openings(db: pg.ClientBase, i: { branchId: string; versionId: string; from: string; to: string; staffId?: string | null; moving?: string[]; after?: string; before?: string }): Promise<Openings> {
  const r = (await call(() => db.query(`select booking_openings($1, $2, $3::date, $4::date, $5, $6::uuid[], $7::time, $8::time) as r`,
    [i.branchId, i.versionId, i.from, i.to, i.staffId ?? null, i.moving ?? null, i.after ?? null, i.before ?? null]))).rows[0].r;
  return { ...r, starts: r.starts.map((x: Record<string, never>) => ({ startsAt: new Date(x.starts_at), endsAt: new Date(x.ends_at), staff: x.staff, rooms: x.rooms, devices: x.devices })) };
}

type Raw = { appointment_id: string; state: "held" | "booked"; starts_at: string; ends_at: string; staff_id: string; rooms: string[]; devices: string[]; hold_until: string | null };
export async function book(
  db: pg.ClientBase,
  key: string,
  i: { branchId: string; patientId: string; versionId: string; startsAt: Date; staffId?: string | null; channel: BookingChannel; source?: string | null; campaign?: string | null; note?: string | null; hold?: boolean;
    controls?: string[] }, // requests of the treatment room for a control visit that this appointment settles (0280): booked and closed together, or neither
): Promise<Booked & { replayed: boolean }> {
  const controls = [...new Set(i.controls ?? [])].sort();
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const body = {
    branch: i.branchId, patient: i.patientId, version: i.versionId, start: i.startsAt.toISOString(), staff: i.staffId ?? null, channel: i.channel,
    source: i.source ?? null, campaign: i.campaign ?? null, note: i.note ?? null, hold: i.hold === true, ...(controls.length > 0 ? { controls } : {}),
  };
  const out = await call(() => runCommand<Raw>(db, { command: "booking.create", key, body }, async (c) => {
    const made = (await c.query(`select booking_create($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as r`,
      [i.branchId, i.patientId, i.versionId, i.startsAt, i.staffId ?? null, i.channel, i.source ?? null, i.campaign ?? null, i.note ?? null, i.hold === true])).rows[0].r as Raw;
    if (controls.length > 0) await c.query(`select control_requests_booked($1::uuid[], $2)`, [controls, made.appointment_id]);
    return made;
  }));
  if (!out.ok) throw out.error;
  const r = out.result;
  return {
    appointmentId: r.appointment_id, state: r.state, startsAt: new Date(r.starts_at), endsAt: new Date(r.ends_at), staffId: r.staff_id, rooms: r.rooms, devices: r.devices,
    holdUntil: r.hold_until ? new Date(r.hold_until) : null, replayed: out.replayed,
  };
}

// A live hold becomes a booking. No screen calls it: Kasir › Terima DP (deposit_receive) moves a held booking to booked itself. Kept
// because the booking, appointment and residency suites drive booking_confirm through it (HYG-AUDIT-48: not dead, test-only).
export async function confirm(db: pg.ClientBase, key: string, appointmentId: string): Promise<{ replayed: boolean }> {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const out = await call(() => runCommand<null>(db, { command: "booking.confirm", key, body: { appointment: appointmentId } }, async (c) => {
    await c.query(`select booking_confirm($1)`, [appointmentId]);
    return null;
  }));
  if (!out.ok) throw out.error;
  return { replayed: out.replayed };
}
