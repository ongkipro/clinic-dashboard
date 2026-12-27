// Jadwalkan Rangkaian (FF-8, 0560): what of a patient can be scheduled (sessions of a package, treatments of a plan), a proposal for every session, and
// one command that books all or none. Every call runs inside withTenantContext; the database decides role, clinic, branch and how many are left.
import type pg from "pg";
import { CommandError, runCommand } from "../../../lib/command";
import { refusals } from "../../refusals";
import { bindResidencyContext } from "../../platform/residency";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import type { BookingChannel } from "../booking/booking";
import { openings } from "../booking/booking";
import { type CourseStart, nearest, pickDay, plus, type Want } from "./pick";

export class CourseError extends CommandError {}
const { call } = refusals(CourseError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export type Source = {
  kind: "package" | "plan"; id: string; itemId: string; versionId: string | null; title: string | null; service: string; stage: number | null;
  left: number; booked: number; open: number; lastDay: string | null; from: string; minDays: number | null; planDays: number | null; offered: boolean; owing: boolean; // owing: a package paid in part (0565)
};
export type Busy = { id: string; from: Date; to: Date }; // the patient's own appointments
export async function courseSources(db: pg.ClientBase, branchId: string, patientId: string): Promise<{ today: string; busy: Busy[]; sources: Source[] }> {
  const r = (await call(() => db.query(`select course_sources($1, $2) as r`, [branchId, patientId]))).rows[0].r as { today: string; busy: { id: string; from: string; to: string }[]; sources: Record<string, never>[] };
  return {
    today: r.today, busy: r.busy.map((x) => ({ id: x.id, from: new Date(x.from), to: new Date(x.to) })),
    sources: r.sources.map((x) => ({ kind: x.kind, id: x.id, itemId: x.item_id, versionId: x.version_id, title: x.title, service: x.service, stage: x.stage, left: x.left, booked: x.booked, open: x.open,
      lastDay: x.last_day, from: x.from, minDays: x.min_days, planDays: x.plan_days ?? null, offered: x.offered, owing: x.owing === true })),
  };
}

// One session to find: at least `gap` days after the one before it, or on the day somebody chose (`on`). `versionId`, `staffId`: per session, because
// moving a course keeps the service and the person of each.
export type Session = { versionId: string; gap: number; staffId: string | null; on?: string };
export type Found = {
  target: string; // the earliest day by the distance
  day: string | null; starts: CourseStart[]; at: string | null; // the day found, its free starts and the proposed one
  why?: "none" | "ends" | "far"; // no day: nothing free within three weeks, the package ends before, or over a year ahead
  other: boolean; // the wished person has no time, so everybody who is free is shown
  staff: Record<string, string>;
};
const LAST = 365; // days ahead that booking_create accepts
export async function proposeCourse(db: pg.ClientBase, i: { branchId: string; tz: string; today: string; first: string; sessions: Session[]; want: Want; until?: string | null; busy?: Busy[]; moving?: string[] }): Promise<Found[]> {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: i.tz });
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: i.tz, hour: "2-digit", minute: "2-digit", hour12: false });
  const end = [i.until, plus(i.today, LAST)].filter((x): x is string => !!x).sort()[0];
  const ask = async (s: Session, from: string, to: string, staffId: string | null) => {
    const r = await openings(db, { branchId: i.branchId, versionId: s.versionId, from, to: to < end ? to : end, staffId, moving: i.moving?.length ? i.moving : undefined });
    const free = r.starts.filter((x) => !i.busy?.some((b) => !i.moving?.includes(b.id) && b.from < x.endsAt && x.startsAt < b.to));
    return { staff: r.staff, starts: free.map((x): CourseStart => { const [h, m] = clock.format(x.startsAt).split(":"); return { at: x.startsAt.toISOString(), day: day.format(x.startsAt), min: Number(h) * 60 + Number(m), staff: x.staff }; }) };
  };
  const out: Found[] = [];
  let before = i.first;
  for (const [k, s] of i.sessions.entries()) {
    const target = s.on ?? (k === 0 ? i.first : plus(before, s.gap));
    if (target > end) {
      out.push({ target, day: null, starts: [], at: null, why: i.until && i.until <= end ? "ends" : "far", other: false, staff: {} });
      before = target;
      continue;
    }
    // the first week from the target, then two more; the wished person first, then anybody
    const steps = s.on ? [[0, 0]] : [[0, 6], [7, 20]];
    let hit: Found | null = null;
    for (const who of s.staffId ? [s.staffId, null] : [null]) {
      for (const [a, b] of steps) {
        if (hit || plus(target, a) > end) continue;
        const r = await ask(s, plus(target, a), plus(target, b), who);
        const d = pickDay(r.starts, plus(target, a), i.want);
        if (!d) continue;
        const starts = r.starts.filter((x) => x.day === d);
        hit = { target, day: d, starts, at: nearest(starts, i.want.hour)!.at, other: s.staffId !== null && who === null, staff: r.staff };
      }
    }
    out.push(hit ?? { target, day: null, starts: [], at: null, why: "none", other: false, staff: {} });
    before = hit?.day ?? target;
  }
  return out;
}

export async function bookCourse(db: pg.ClientBase, key: string, i: { branchId: string; patientId: string; kind: Source["kind"]; sourceId: string; itemId: string; items: { startsAt: Date; staffId: string | null }[]; channel: BookingChannel; note?: string | null }) {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const items = i.items.map((x) => ({ start: x.startsAt.toISOString(), staff: x.staffId }));
  const body = { branch: i.branchId, patient: i.patientId, kind: i.kind, source: i.sourceId, item: i.itemId, items, channel: i.channel, note: i.note ?? null };
  const out = await call(() => runCommand<{ link_id: string | null; appointments: string[] }>(db, { command: "booking.create_course", key, body }, async (c) =>
    (await c.query(`select course_book($1, $2, $3, $4, $5, $6::jsonb, $7, $8) as r`, [i.branchId, i.patientId, i.kind, i.sourceId, i.itemId, JSON.stringify(items), i.channel, i.note ?? null])).rows[0].r));
  if (!out.ok) throw out.error;
  return { appointmentIds: out.result.appointments, linkId: out.result.link_id, replayed: out.replayed };
}
