// An online booking that waits for its DP, and a patient who is late (P08; rulebook DEPOSIT-06 and 10 to 12; migration 0277). The database decides role,
// branch, time and money. Money that came too late is only written down here; it enters the books at the Kasir (Terima DP or Isi Saldo).
import type pg from "pg";
import type { Json } from "../../../lib/command";
import { call } from "./deposits";
import { command } from "./outcomes";

const one = <T extends Json>(name: string, sql: string) => (db: pg.ClientBase, key: string, id: string) => command<T>(db, name, key, { appointment_id: id }, sql, [id]);
const date = (x: unknown) => (x ? new Date(x as string) : null);

/** The patient sent her proof before the end: the slot stays until the front office has checked the money, at the longest until the start. */
export const holdProof = (db: pg.ClientBase, key: string, id: string, reference: string) =>
  command<{ appointment_id: string; hold_until: string }>(db, "booking_hold_proof", key, { appointment_id: id, reference }, `select booking_hold_proof($1, $2::jsonb) as r`, [id, JSON.stringify({ reference })]);
export const endHold = (db: pg.ClientBase, key: string, id: string, reason: string) =>
  command<{ appointment_id: string }>(db, "booking_hold_end", key, { appointment_id: id, reason }, `select booking_hold_end($1, $2) as r`, [id, reason]);
export const waiveDeposit = (db: pg.ClientBase, key: string, id: string, reason: string) =>
  command<{ appointment_id: string }>(db, "booking_hold_waive", key, { appointment_id: id, reason }, `select booking_hold_waive($1, $2) as r`, [id, reason]);
/** The same service at the same time, when it is still free: a new booking with a new hold (or none, when no DP is asked any more). */
export const bookAgain = one<{ appointment_id: string; state: "held" | "booked" }>("booking_hold_again", `select booking_hold_again($1) as r`);
export type LateOutcome = "same_time" | "other_time" | "balance" | "refund";
export type LateMoney = { amount: number; reference: string; sentAt: Date; outcome: LateOutcome };
export const recordLateMoney = (db: pg.ClientBase, key: string, id: string, m: LateMoney) => {
  const p = { amount: m.amount, reference: m.reference, sent_at: m.sentAt.toISOString(), outcome: m.outcome };
  return command<{ appointment_id: string; on_time: boolean }>(db, "booking_hold_late_money", key, { appointment_id: id, late: p }, `select booking_hold_late_money($1, $2::jsonb) as r`, [id, JSON.stringify(p)]);
};

/** lapsed: nobody did anything yet. receive: late money is noted, the Kasir has no payment for it. refund: it came in, the promised refund is not asked for (0283). */
export type HoldStep = "lapsed" | "receive" | "refund";
export type LapsedHold = {
  id: string; patientId: string; patientName: string; patientMrn: string; serviceName: string; startsAt: Date; endsAt: Date; holdUntil: Date; amount: number;
  step: HoldStep; lateAmount: number | null; reference: string | null; outcome: LateOutcome | null;
};
/** Bookings whose DP did not come in time and that nobody has handled yet (14 days), and noted late money until it is in the books (0300: without a time limit). */
export const lapsedHolds = (db: pg.ClientBase, branchId: string): Promise<LapsedHold[]> =>
  call(async () => ((await db.query(`select booking_hold_desk($1) as r`, [branchId])).rows[0].r as Record<string, unknown>[]).map((x) => ({
    id: x.id as string, patientId: x.patient_id as string, patientName: x.patient_name as string, patientMrn: x.patient_mrn as string, serviceName: x.service_name as string, startsAt: new Date(x.starts_at as string),
    endsAt: new Date(x.ends_at as string), holdUntil: new Date(x.hold_until as string), amount: Number(x.amount), step: x.step as HoldStep, lateAmount: x.late_amount == null ? null : Number(x.late_amount),
    reference: (x.reference as string | null) ?? null, outcome: (x.outcome as LateOutcome | null) ?? null })));

export type HoldNote = {
  kind: "proof" | "ended" | "waived" | "rebooked" | "late_money"; at: string; by: string; sent_at: string | null; on_time: boolean | null; amount: number | null; reference: string | null;
  outcome: LateOutcome | null; reason: string | null; new_id: string | null;
};
export type DeskFacts = { asked: boolean; amount: number | null; expectedAt: Date | null; reserved: boolean; notes: HoldNote[] };
export const deskFacts = (db: pg.ClientBase, id: string): Promise<DeskFacts> =>
  call(async () => {
    const x = (await db.query(`select appointment_desk_facts($1) as r`, [id])).rows[0].r;
    return { asked: x.asked === true, amount: x.amount === null ? null : Number(x.amount), expectedAt: date(x.expected_at), reserved: x.reserved === true, notes: x.notes };
  });

// ── A late patient ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Only the room and the staff time are given free; the booking and the DP stay. */
export const releaseSlot = one<{ appointment_id: string }>("appointment_slot_release", `select appointment_slot_release($1) as r`);
/** She comes later the same day: booking and DP stay, the room moves to that time. */
export const arriveLate = (db: pg.ClientBase, key: string, id: string, at: Date) =>
  command<{ appointment_id: string; expected_at: string }>(db, "appointment_arrive_late", key, { appointment_id: id, at: at.toISOString() }, `select appointment_arrive_late($1, $2) as r`, [id, at]);
/** No time is left today: the booking ends and the DP goes to her balance. Refused while a time is still free. */
export const noRoomToday = one<{ appointment_id: string; amount: number | null }>("appointment_no_room", `select appointment_no_room($1) as r`);
// The later time a late patient is waited for, per appointment (the newest note, 0277); row level security keeps it to the readable branches.
export const lateArrivals = async (db: pg.ClientBase, appointments: string[]): Promise<Record<string, Date>> =>
  appointments.length === 0 ? {} : Object.fromEntries((await db.query(
    `select distinct on (n.appointment_id) n.appointment_id id, n.expected_at at from appointment_late_notes n join appointments a on a.id = n.appointment_id and a.tenant_id = n.tenant_id
      where n.appointment_id = any($1::uuid[]) and n.kind = 'expected' and n.expected_at > a.starts_at order by n.appointment_id, n.recorded_at desc, n.id desc`, [appointments])).rows.map((x) => [x.id as string, x.at as Date]));
export type LateOptions = { today: boolean; times: Date[]; expectedAt: Date | null; releaseFrom: Date; reserved: boolean; held: boolean; deposit: number | null }; // deposit: null too when this role does not read the amount
export const lateOptions = (db: pg.ClientBase, id: string): Promise<LateOptions> =>
  call(async () => {
    const x = (await db.query(`select appointment_late_options($1) as r`, [id])).rows[0].r;
    return { today: x.today === true, times: (x.times as string[]).map((t) => new Date(t)), expectedAt: date(x.expected_at), releaseFrom: new Date(x.release_from), reserved: x.reserved === true,
      held: x.deposit_held === true, deposit: x.deposit === null ? null : Number(x.deposit) };
  });
