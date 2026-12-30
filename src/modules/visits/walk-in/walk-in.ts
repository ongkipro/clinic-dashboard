// A walk-in who wants a treatment (FF-4, PR-71): the real time, person and room she can have now, or an honest "penuh". Accepting books today's
// appointment and records the arrival in one command, with one queue number. Every call runs inside withTenantContext.
import type pg from "pg";
import type { Json } from "../../../lib/command";
import { bindResidencyContext } from "../../platform/residency";
import { type Openings, openings } from "../../scheduling/booking/booking";
import { refusals } from "../../refusals";
import { VisitError } from "../visits";

const { call, command } = refusals(VisitError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));
export const SOON = 120; // minutes: who may be recorded as arrived for it now (visit_check_in)

export type Offer = { startsAt: Date; staffId: string; name: string; room: string | null };
// The first time of each person within two hours, the earliest first; who has the fewest appointments that day leads at the same time. Pure.
export function offersOf(o: Openings, now: Date, most = 4): Offer[] {
  const out: Offer[] = [];
  for (const s of o.starts) {
    if (s.startsAt.getTime() > now.getTime() + SOON * 60_000) break;
    for (const id of s.staff) if (out.length < most && !out.some((x) => x.staffId === id))
      out.push({ startsAt: s.startsAt, staffId: id, name: o.staff[id] ?? "", room: Object.values(s.rooms).map((r) => o.rooms[r[0]]).filter(Boolean).join(", ") || null });
  }
  return out;
}

export type Places = { offers: Offer[]; later: Date[]; elsewhere: { branchId: string; name: string; timezone: string; startsAt: Date }[] };
// `later`: the first time later today and of the next days here; `elsewhere`: the first time at each other branch until tomorrow. Both only when nothing is free now.
export async function walkInPlaces(db: pg.ClientBase, branchId: string, versionId: string, tz: string): Promise<Places> {
  const now = new Date((await db.query(`select clock_timestamp() as now`)).rows[0].now as string);
  const day = (n: number) => { const x = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now)}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const today = await openings(db, { branchId, versionId, from: day(0), to: day(0) });
  const offers = offersOf(today, now);
  if (offers.length > 0) return { offers, later: [], elsewhere: [] };
  const next = await openings(db, { branchId, versionId, from: day(1), to: day(7) });
  const firsts = new Map<string, Date>();
  for (const s of [...today.starts, ...next.starts]) { const d = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(s.startsAt); if (!firsts.has(d)) firsts.set(d, s.startsAt); }
  const r = (await call(() => db.query(`select booking_first_elsewhere($1, $2, $3::date) as r`, [branchId, versionId, day(1)]))).rows[0].r as Record<string, string>[];
  return { offers, later: [...firsts.values()].slice(0, 3), elsewhere: r.map((x) => ({ branchId: x.branch_id, name: x.branch_name, timezone: x.timezone, startsAt: new Date(x.starts_at) })) };
}

export async function walkInBooked(db: pg.ClientBase, key: string, i: { patientId: string; branchId: string | null; versionId: string; startsAt: Date; staffId: string; separate?: boolean }) {
  await bindResidencyContext(db);
  const start = i.startsAt.toISOString();
  const out = await command<{ [k: string]: Json }>(db, "visit.walk_in_booked", key, { patient: i.patientId, branch: i.branchId, version: i.versionId, start, staff: i.staffId, separate: i.separate === true },
    `select visit_walk_in_booked($1, $2, $3, $4, $5, $6) as r`, [i.patientId, i.branchId, i.versionId, start, i.staffId, i.separate === true]);
  const r = out.result!;
  return { visitId: r.visit_id as string, number: r.number as string, appointmentId: r.appointment_id as string, startsAt: new Date(r.starts_at as string), staffId: r.staff_id as string, replayed: out.replayed };
}

export type Room = { id: string; name: string };
// Rooms that are booked for somebody else before a treatment that starts now would be over: room id to time.
export const roomsBookedSoon = async (db: pg.ClientBase, visitId: string, itemId: string): Promise<Record<string, Date>> =>
  Object.fromEntries(Object.entries((await call(() => db.query(`select rooms_booked_soon($1, $2) as r`, [visitId, itemId]))).rows[0].r as Record<string, string>).map(([k, v]) => [k, new Date(v)]));
// Rooms where another patient is under treatment now (`since`), or that are kept for one who has arrived (`held_from`). No name (0674).
export type InUse = Record<string, { since?: string; held_from?: string }>;
export const roomsInUse = async (db: pg.ClientBase, visitId: string, itemId: string): Promise<InUse> =>
  (await call(() => db.query(`select rooms_in_use($1, $2) as r`, [visitId, itemId]))).rows[0].r as InUse;
