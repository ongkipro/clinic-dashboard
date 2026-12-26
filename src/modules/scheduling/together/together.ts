// Appointments that belong together (0520): several services of one visit (FF-3), a course (FF-8), friends (FF-9). Every call runs inside
// withTenantContext; the database decides role, clinic and branch and books, moves and lets arrive all or none.
import type pg from "pg";
import { bindResidencyContext } from "../../platform/residency";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { CommandError, type Json, runCommand } from "../../../lib/command";
import { refusals } from "../../refusals";
import type { CalendarRow, DepositResult } from "../appointments/appointments";
import { type BookingChannel, openings } from "../booking/booking";
import { type Fit, fits, orders } from "./fit";

export class TogetherError extends CommandError {}
const { call } = refusals(TogetherError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));
export const MOST = 4; // services in one visit

// Which service may not come right after which other one on that day, as places in `versions` ("0>1"), and the days they need.
export async function apart(db: pg.ClientBase, branchId: string, versions: string[], on: string): Promise<{ not: Set<string>; days: number }> {
  const r = (await call(() => db.query(`select booking_pairs($1, $2::uuid[], $3::date) as r`, [branchId, versions, on]))).rows[0].r as { first: string; then: string; days: number }[];
  const not = new Set<string>();
  versions.forEach((a, i) => versions.forEach((b, j) => { if (i !== j && r.some((x) => x.first === a && x.then === b)) not.add(`${i}>${j}`); }));
  return { not, days: r.length ? Math.max(...r.map((x) => x.days)) : 0 };
}

export type Wish = { versionId: string; staffId: string | null };
export type Plan = { fits: Fit[]; staff: Record<string, string>; days: number }; // days: over 0 with no order left means the services need days between them
// Every start of `from`..`to` where all services fit one after another. `moving`: tied appointments whose own places are free (their order then stays:
// `keep`).
export async function together(db: pg.ClientBase, i: { branchId: string; wishes: Wish[]; from: string; to: string; moving?: string[]; keep?: boolean }): Promise<Plan> {
  const pairs = await apart(db, i.branchId, i.wishes.map((w) => w.versionId), i.from);
  const own = i.wishes.map((_, k) => k);
  const order = i.keep ? (own.some((a) => own.slice(a + 1).some((b) => pairs.not.has(`${a}>${b}`))) ? [] : [own]) : orders(i.wishes.length, pairs.not);
  if (order.length === 0) return { fits: [], staff: {}, days: pairs.days };
  const found = [];
  for (const w of i.wishes) found.push(await openings(db, { branchId: i.branchId, versionId: w.versionId, from: i.from, to: i.to, staffId: w.staffId, moving: i.moving }));
  return { fits: fits(found.map((f) => f.starts), pairs.not, order), staff: Object.assign({}, ...found.map((f) => f.staff)) as Record<string, string>, days: 0 };
}

export type Item = { versionId: string; startsAt: Date; staffId: string | null };
export async function bookTogether(db: pg.ClientBase, key: string, i: { branchId: string; patientId: string; items: Item[]; channel: BookingChannel; note?: string | null; controls?: string[] }) {
  const controls = [...new Set(i.controls ?? [])].sort();
  const items = i.items.map((x) => ({ version: x.versionId, start: x.startsAt.toISOString(), staff: x.staffId }));
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const out = await call(() => runCommand<{ link_id: string; items: { appointment_id: string }[] }>(db,
    { command: "booking.create_together", key, body: { branch: i.branchId, patient: i.patientId, items, channel: i.channel, note: i.note ?? null, ...(controls.length ? { controls } : {}) } }, async (c) => {
      const made = (await c.query(`select appointments_book_together($1, $2, $3::jsonb, $4, $5) as r`, [i.branchId, i.patientId, JSON.stringify(items), i.channel, i.note ?? null])).rows[0].r;
      if (controls.length) await c.query(`select control_requests_booked($1::uuid[], $2)`, [controls, made.items[0].appointment_id]);
      return made;
    }));
  if (!out.ok) throw out.error;
  return { linkId: out.result.link_id, appointmentIds: out.result.items.map((x) => x.appointment_id), replayed: out.replayed };
}

export type Move = { id: string; startsAt: Date; staffId: string | null; shown: DepositResult };
// Ubah Jadwal of tied appointments; `reason`: the clinic asks for it (owner and manager). Answers the new appointment of each old one.
export async function moveTogether(db: pg.ClientBase, key: string, moves: Move[], reason: string | null = null) {
  const body = moves.map((m) => ({ id: m.id, start: m.startsAt.toISOString(), staff: m.staffId, shown: m.shown }));
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<{ from: string; appointment_id: string; deposit: DepositResult }[]>(db, { command: "appointment.reschedule_together", key, body: { moves: body, reason } }, async (c) =>
    (await c.query(`select appointments_move_together($1::jsonb, $2) as r`, [JSON.stringify(body), reason])).rows[0].r));
  if (!out.ok) throw out.error;
  return { to: Object.fromEntries(out.result.map((x) => [x.from, x.appointment_id])) as Record<string, string>, deposits: out.result.map((x) => x.deposit), replayed: out.replayed };
}

// Batalkan of the services of one visit (that of `id`), each by its own rule and with the DP result that was shown for it: all or none.
export async function cancelTogether(db: pg.ClientBase, key: string, id: string, items: { id: string; shown: DepositResult }[], reason: string, cause: "patient" | "clinic" | "doctor") {
  await assertProductionGoLive(db);
  const list = [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
  const out = await call(() => runCommand<Json>(db, { command: "appointment.cancel_together", key, body: { id, items: list, reason, cause } }, async (c) => {
    const visit = new Set([id, ...(await companions(c, id)).filter((m) => m.kind === "visit").map((m) => m.id)]);
    if (!list.every((x) => visit.has(x.id))) throw new TogetherError("ERR_VERSION_CONFLICT", "not_together");
    for (const x of list) {
      await (cause === "patient" ? c.query(`select appointment_cancel_shown($1, $2, $3)`, [x.id, reason, x.shown])
        : c.query(`select appointment_cancel_clinic_cause($1, $2, $3, $4)`, [x.id, reason, x.shown, cause]));
    }
    return null;
  }));
  if (!out.ok) throw out.error;
  return { replayed: out.replayed };
}

export type Kind = "visit" | "course" | "friends";
export type Mate = { kind: Kind; id: string; state: string; startsAt: Date; endsAt: Date; serviceName: string; performerId: string; performerName: string; patientId: string; patientName: string };
// Who belongs to an appointment (without itself): standing ones; for a visit and for friends of its own day.
export async function companions(db: pg.ClientBase, id: string): Promise<Mate[]> {
  const r = (await call(() => db.query(`select appointment_companions($1) as r`, [id]))).rows[0].r as Record<string, string>[];
  return r.map((x) => ({ kind: x.kind as Kind, id: x.id, state: x.state, startsAt: new Date(x.starts_at), endsAt: new Date(x.ends_at), serviceName: x.service_name, performerId: x.performer_id, performerName: x.performer_name,
    patientId: x.patient_id, patientName: x.patient_name }));
}
export type Mark = { kind: "visit" | "friends"; link: string; n: number };
// The marks of a list of days: how many stand together that day.
export async function linkMarks(db: pg.ClientBase, branchId: string, from: string, to: string): Promise<Record<string, Mark[]>> {
  const r = (await call(() => db.query(`select appointment_link_marks($1, $2::date, $3::date) as r`, [branchId, from, to]))).rows[0].r as (Mark & { id: string })[];
  const out: Record<string, Mark[]> = {};
  for (const x of r) (out[x.id] ??= []).push({ kind: x.kind, link: x.link, n: Number(x.n) });
  return out;
}
// The rows of a list with their marks.
export async function withLinks<T extends CalendarRow>(db: pg.ClientBase, branchId: string, from: string, to: string, rows: T[]): Promise<T[]> {
  const marks = rows.length ? await linkMarks(db, branchId, from, to) : {};
  return rows.map((x) => (marks[x.id] ? { ...x, links: marks[x.id] } : x));
}

// "Terakhir dengan ...": who did this service last for the patient (`same`), else her last treatment. A hint; `here`: bookable for it at this branch.
// `main`: the Dokter utama of the patient (CF-9, 0525), who goes before it.
type With = { staffId: string; name: string; here: boolean };
export type LastWith = { main?: With; last?: With & { on: string; same: boolean } } | null;
export async function lastWith(db: pg.ClientBase, patientId: string, branchId: string, versionId: string): Promise<LastWith> {
  const x = (await call(() => db.query(`select patient_last_with($1, $2, $3) as r`, [patientId, branchId, versionId]))).rows[0].r;
  const who = (y: { staff_id: string; name: string; here: boolean }): With => ({ staffId: y.staff_id, name: y.name, here: y.here });
  return x ? { ...(x.main ? { main: who(x.main) } : {}), ...(x.staff_id ? { last: { ...who(x), on: x.on, same: x.same } } : {}) } : null;
}
