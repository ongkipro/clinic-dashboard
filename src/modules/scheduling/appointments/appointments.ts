// Appointment states (PR-83, UX-5; T-045, DEC-055). Every call runs inside withTenantContext. Confirm,
// cancel, no-show and reschedule go through runCommand with the caller's idempotency key; database
// errors are mapped outside it (the T-038 lesson: a raised error rolls the claim back). No money moves
// here: booking-DP effects (PR-22) arrive with the cashier (M4).
import type pg from "pg";
import { CommandError, type Json } from "../../../lib/command";
import { refusals } from "../../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]);

export class AppointmentError extends CommandError {}
const { call, command } = refusals(AppointmentError, KNOWN);

export const APPOINTMENT_STATES = ["held", "booked", "confirmed", "arrived", "no_show", "cancelled", "rescheduled"] as const;
export type AppointmentState = (typeof APPOINTMENT_STATES)[number];
export type CalendarRow = {
  links?: { kind: "visit" | "friends"; link: string; n: number }[]; // what stands together with it that day (0520, withLinks); only on the lists
  id: string; state: AppointmentState; startsAt: Date; endsAt: Date; holdUntil: Date | null; noShowFrom: Date; channel: string;
  patientId: string; patientName: string; patientMrn: string; serviceName: string; versionId: string; performerId: string; performerName: string;
  rooms: { id: string; name: string }[]; devices: { id: string; name: string }[];
  expectedAt?: Date | null; // a late patient comes at this later time of the same day (0277)
  unstaffed?: boolean; // the performer no longer works there at that time (withUnstaffed)
};
export type Calendar = { appointments: CalendarRow[]; performers: { id: string; name: string }[] };

// A branch's appointments for branch-local dates [from, to] (≤ 62 days) and its performers.
export async function calendar(db: pg.ClientBase, branchId: string, from: string, to: string): Promise<Calendar> {
  const r = await call(() => db.query(`select appointments_window($1, $2::date, $3::date) as w`, [branchId, from, to]));
  const w = r.rows[0].w as { appointments: Record<string, unknown>[]; performers: { id: string; name: string }[] };
  return {
    performers: w.performers,
    appointments: w.appointments.map((x) => ({
      id: x.id as string, state: x.state as AppointmentState, startsAt: new Date(x.starts_at as string), endsAt: new Date(x.ends_at as string),
      expectedAt: x.expected_at ? new Date(x.expected_at as string) : null, holdUntil: x.hold_until ? new Date(x.hold_until as string) : null, noShowFrom: new Date(x.no_show_from as string), channel: x.channel as string,
      patientId: x.patient_id as string, patientName: x.patient_name as string, patientMrn: x.patient_mrn as string, serviceName: x.service_name as string,
      versionId: x.version_id as string, performerId: x.performer_id as string, performerName: x.performer_name as string,
      rooms: x.rooms as { id: string; name: string }[], devices: x.devices as { id: string; name: string }[],
    })),
  };
}

// "Petugas perlu diganti" (ACCESS-26, 0241): the same rows, marked where the performer left, lost the role or the branch, or will have left by then.
export async function withUnstaffed<R extends Pick<CalendarRow, "id">>(db: pg.ClientBase, branchId: string, from: string, to: string, rows: R[]): Promise<(R & { unstaffed: boolean })[]> {
  const ids = rows.length ? new Set((await call(() => db.query(`select appointments_unstaffed($1, $2::date, $3::date) as r`, [branchId, from, to]))).rows[0].r as string[]) : new Set<string>();
  return rows.map((r) => ({ ...r, unstaffed: ids.has(r.id) }));
}

export const confirmAttendance = (db: pg.ClientBase, key: string, id: string) =>
  command<null>(db, "appointment.confirm", key, { id }, `select appointment_confirm($1) as r`, [id]);
// Calls before the appointment that nobody answered (0385): written by hand, one row each. `seen`: how many the screen showed, so the same call from two
// screens counts once.
export type MissedCalls = { n: number; lastAt: Date; lastBy: string };
export const noteUnanswered = (db: pg.ClientBase, key: string, id: string, seen: number) =>
  command<number>(db, "appointment.call_unanswered", key, { id, seen }, `select appointment_call_note($1, $2) as r`, [id, seen]);
export async function missedCalls(db: pg.ClientBase, branchId: string, date: string): Promise<Record<string, MissedCalls>> {
  const r = (await call(() => db.query(`select appointment_call_list($1, $2::date) as r`, [branchId, date]))).rows[0].r as Record<string, { n: number; last_at: string; last_by: string }>;
  return Object.fromEntries(Object.entries(r).map(([id, x]) => [id, { n: x.n, lastAt: new Date(x.last_at), lastBy: x.last_by }]));
}
export const cancelAppointment = (db: pg.ClientBase, key: string, id: string, reason: string) =>
  command<null>(db, "appointment.cancel", key, { id, reason }, `select appointment_cancel($1, $2) as r`, [id, reason]);
export const markNoShow = (db: pg.ClientBase, key: string, id: string) =>
  command<null>(db, "appointment.no_show", key, { id }, `select appointment_no_show($1) as r`, [id]);

export type Rescheduled = { appointmentId: string; startsAt: Date; endsAt: Date; staffId: string };
export async function reschedule(db: pg.ClientBase, key: string, id: string, startsAt: Date, staffId: string | null) {
  const out = await command<{ [key: string]: Json }>(db, "appointment.reschedule", key, { id, start: startsAt.toISOString(), staff: staffId },
    `select appointment_reschedule($1, $2, $3) as r`, [id, startsAt, staffId]);
  const r = out.result!;
  return { appointmentId: r.appointment_id as string, startsAt: new Date(r.starts_at as string), endsAt: new Date(r.ends_at as string), staffId: r.staff_id as string, replayed: out.replayed };
}

// ── Appointment pages (0201; PR-6, PR-22, PR-83, PR-48) ─────────────────────────────────────────────────────────────────────
export type DepositState = "held" | "applied" | "moved_to_balance" | "forfeited" | "refunded";
// What a change on the patient's request does to the DP: nothing held, moved to the patient's balance, or forfeited (BILL-13, PR-22).
// waiting (0262): the clinic is the cause, so the patient chooses balance or money. visited_here, visited_elsewhere: she was at a branch that day, so the
// change is refused here; the booking is closed as "Pasien datang, layanan tidak dilakukan" (closeVisited) or by the manager.
export type DepositResult = "none" | "moved_to_balance" | "forfeited" | "waiting" | "visited_here" | "visited_elsewhere";
export const DEPOSIT_RESULTS: readonly DepositResult[] = ["none", "moved_to_balance", "forfeited", "waiting"];
export type AppointmentDetail = CalendarRow & {
  branch: { id: string; name: string; timezone: string }; now: Date; movedTo: string | null; movedFrom: { id: string; startsAt: Date; deposit: DepositState | "waiting" | null } | null;
  note: string | null; reason: string | null; permitExpired: boolean;
  movable: boolean; // false: the service is no longer offered here, so no slot can be found for this booking
  moveVersionId: string; // the present version of the booked service: what a move books (0279)
  priceNow: number | null; priceKept: number | null; // the service today, and what she pays while she does not move it herself (0279); null: the role does not change appointments
  // id and amount only for the Kasir readers; resultNow while the DP is held.
  deposit: { id: string | null; amount: number | null; state: DepositState; cutoffHours: number; cutoffAt: Date; resultNow: DepositResult | null;
    noShowNow: DepositResult | null; visited: "here" | "elsewhere" | null } | null; // visited: another visit with care on the day of the booking
};
// One appointment for its page; an unknown id, another clinic's and another branch's are all ERR_NOT_FOUND.
export async function appointmentDetail(db: pg.ClientBase, id: string): Promise<AppointmentDetail> {
  const x = (await call(() => db.query(`select appointment_detail($1) as a`, [id]))).rows[0].a;
  return {
    id: x.id, state: x.state, startsAt: new Date(x.starts_at), endsAt: new Date(x.ends_at), holdUntil: x.hold_until ? new Date(x.hold_until) : null, noShowFrom: new Date(x.no_show_from),
    channel: x.channel, patientId: x.patient_id, patientName: x.patient_name, patientMrn: x.patient_mrn, serviceName: x.service_name, versionId: x.version_id,
    performerId: x.performer_id, performerName: x.performer_name, rooms: x.rooms, devices: x.devices,
    branch: { id: x.branch_id, name: x.branch_name, timezone: x.timezone }, now: new Date(x.now), movedTo: x.moved_to ?? null,
    movedFrom: x.moved_from ? { id: x.moved_from.id, startsAt: new Date(x.moved_from.starts_at), deposit: x.moved_from.deposit ?? null } : null,
    note: x.note ?? null, reason: x.reason ?? null, permitExpired: x.permit_expired === true, movable: x.movable === true, moveVersionId: x.move_version_id ?? x.version_id,
    priceNow: x.price_now === null || x.price_now === undefined ? null : Number(x.price_now), priceKept: x.price_kept === null || x.price_kept === undefined ? null : Number(x.price_kept),
    deposit: x.deposit ? {
      id: x.deposit.id ?? null, amount: x.deposit.amount === null ? null : Number(x.deposit.amount), state: x.deposit.state, cutoffHours: x.deposit.cutoff_hours,
      cutoffAt: new Date(x.deposit.cutoff_at), resultNow: x.deposit.result_now ?? null, noShowNow: x.deposit.no_show_now ?? null, visited: x.deposit.visited ?? null,
    } : null,
  };
}
// Batalkan / Ubah Jadwal with the DP result the person confirmed on the screen: another result is refused (deposit_result_changed) and
// nothing changes.
export const cancelAppointmentShown = (db: pg.ClientBase, key: string, id: string, reason: string, shown: DepositResult) =>
  command<string>(db, "appointment.cancel_shown", key, { id, reason, shown }, `select appointment_cancel_shown($1, $2, $3) as r`, [id, reason, shown]);
// Batalkan with Kendala klinik or Keputusan dokter, the DP to the patient's balance (owner and manager; BILL-13). The cause is kept on the
// appointment and leaves it out of the no-show figure (K12, 0235). toBalance: the caller moves the DP to the balance in the same step; another choice under the same key is refused.
export const cancelByClinicShown = (db: pg.ClientBase, key: string, id: string, reason: string, shown: DepositResult, cause: "clinic" | "doctor" = "clinic", toBalance = false) =>
  command<string>(db, "appointment.cancel_clinic_shown", key, { id, reason, shown, ...(cause === "clinic" ? {} : { cause }), ...(toBalance && { toBalance }) }, `select appointment_cancel_clinic_cause($1, $2, $3, $4) as r`, [id, reason, shown, cause]);
export async function rescheduleShown(db: pg.ClientBase, key: string, id: string, startsAt: Date, staffId: string | null, shown: DepositResult) {
  const out = await command<{ [key: string]: Json }>(db, "appointment.reschedule_shown", key, { id, start: startsAt.toISOString(), staff: staffId, shown },
    `select appointment_reschedule_shown($1, $2, $3, $4) as r`, [id, startsAt, staffId, shown]);
  return { appointmentId: out.result!.appointment_id as string, deposit: out.result!.deposit as DepositResult, replayed: out.replayed };
}
// Ubah Jadwal because the clinic asks for it (owner and manager; rulebook 4, 0262): the DP waits for the patient's choice and the new date needs no DP.
export async function rescheduleByClinic(db: pg.ClientBase, key: string, id: string, startsAt: Date, staffId: string | null, shown: DepositResult, reason: string) {
  const out = await command<{ [key: string]: Json }>(db, "appointment.reschedule_clinic", key, { id, start: startsAt.toISOString(), staff: staffId, shown, reason },
    `select appointment_reschedule_clinic($1, $2, $3, $4, $5) as r`, [id, startsAt, staffId, shown, reason]);
  return { appointmentId: out.result!.appointment_id as string, deposit: out.result!.deposit as DepositResult, replayed: out.replayed };
}
// Performers of a branch whose STR or practice permit has run out on a date (ids only): a warning at booking, never a block.
export const permitsExpired = async (db: pg.ClientBase, branchId: string, date: string): Promise<string[]> =>
  (await call(() => db.query(`select booking_permits_expired($1, $2::date) as r`, [branchId, date]))).rows[0].r as string[];

// Performers whose permit does not hold on a date for another reason (not recorded, not checked yet, suspended or withdrawn): ids only, and never which reason (0325).
export const permitsNotValid = async (db: pg.ClientBase, branchId: string, date: string): Promise<string[]> =>
  (await call(() => db.query(`select booking_permits_not_valid($1, $2::date) as r`, [branchId, date]))).rows[0].r as string[];
// What 'Tidak Datang' does to the held DP of each booking of these days (0325); a booking that is not named holds no DP.
export const noShowResults = async (db: pg.ClientBase, branchId: string, from: string, to: string): Promise<Record<string, DepositResult>> =>
  (await call(() => db.query(`select deposit_no_show_results($1, $2::date, $3::date) as r`, [branchId, from, to]))).rows[0].r as Record<string, DepositResult>;

// ── Janji terdampak (PLAN rank 18): the live upcoming appointments of a performer, a room or a device. A read only: nothing is moved,
// cancelled or sent from here.
export type AffectedCause = { kind: "staff" | "room" | "device"; id: string };
export type ResourceDown = { kind: AffectedCause["kind"]; id: string; name: string; cause: "inactive" | "out_of_service" | "left" | "away" | "out"; count: number; firstAt: Date; lastAt: Date };
/** `days`: only today and so many days on, in all; without it everything to come. */
export async function resourcesDown(db: pg.ClientBase, branchId: string, days: number | null = null): Promise<ResourceDown[]> {
  const r = (await call(() => db.query(`select booking_resources_down($1, $2) as r`, [branchId, days]))).rows[0].r as Record<string, unknown>[];
  return r.map((x) => ({ kind: x.kind as ResourceDown["kind"], id: x.id as string, name: x.name as string, cause: x.cause as ResourceDown["cause"], count: Number(x.count),
    firstAt: new Date(x.first_at as string), lastAt: new Date(x.last_at as string) }));
}
export const AFFECTED_DAYS = 366; // booking_create takes at most 366 days ahead
const shiftDay = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
// Live and not yet over, as leave_add counts its conflicts (0062: held in time, booked, confirmed, arrived), so a refused leave and this
// list name the same appointments. Read in the calendar reader's 62-day windows.
export async function liveAppointments(db: pg.ClientBase, branchId: string, from: string, to: string): Promise<CalendarRow[]> {
  if (to < from) throw new AppointmentError("ERR_INVALID_INPUT", "dates"); // as the calendar reader answers it, never an empty list unchecked
  const last = to > shiftDay(from, AFFECTED_DAYS) ? shiftDay(from, AFFECTED_DAYS) : to;
  const now = new Date((await db.query(`select clock_timestamp() as now`)).rows[0].now as string).getTime();
  const rows = new Map<string, CalendarRow>();
  for (let d = from; d <= last; d = shiftDay(d, 61)) {
    const end = shiftDay(d, 60) < last ? shiftDay(d, 60) : last;
    for (const a of (await calendar(db, branchId, d, end)).appointments) {
      const live = ["booked", "confirmed", "arrived"].includes(a.state) || (a.state === "held" && a.holdUntil !== null && a.holdUntil.getTime() > now);
      if (live && a.endsAt.getTime() > now) rows.set(a.id, a);
    }
  }
  return [...rows.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.id < b.id ? -1 : 1));
}
export const affectedAppointments = async (db: pg.ClientBase, branchId: string, cause: AffectedCause, from: string, to: string) =>
  (await liveAppointments(db, branchId, from, to)).filter((a) =>
    cause.kind === "staff" ? a.performerId === cause.id : (cause.kind === "room" ? a.rooms : a.devices).some((x) => x.id === cause.id));
