// Loaders of the appointment pages (PLAN ranks 17 and 18): one appointment, and the appointments touched by an absent performer or a room
// or device that cannot be used. One request in the active context; the database decides the role and the branch (appointment_detail,
// appointments_window, booking_resources_down). Reads only: nothing is moved, cancelled or sent from a loader.
import "server-only";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type SameDayFacts, sameDay } from "../../../modules/visits/visits";
import { type BeforeCare, beforeCare } from "../../../modules/catalog/service/before-care";
import { type DeskFacts, deskFacts } from "../../../modules/cashier/deposits/holds";
import { type Branch, branchDevices, branchRooms, listBranches } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { staffOptions } from "../../../modules/org/staff/leaving";
import {
  AFFECTED_DAYS, type AffectedCause, affectedAppointments, type AppointmentDetail, appointmentDetail, calendar, type CalendarRow, type DepositResult, permitsNotValid, type ResourceDown, resourcesDown, withUnstaffed,
} from "../../../modules/scheduling/appointments/appointments";
import { ownRead } from "../pemeriksaan/own-read";
import { CONTACT_MASKED } from "../pasien/[id]/tabs";
import { CLINIC_CAUSE, READERS, WRITERS } from "./data";
import { addDays } from "./daftar/data";
import { localDate } from "./labels";
import { clinicResult, isDate, parseCause } from "./janji-text";

type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" } | { kind: "no-branch" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// How this role may reach a patient: their conversation in Pesan (conversations_read decides), the phone number for the roles that see it
// in full (07 "Patient identity"; the others see it masked, so no number leaves the server), else only the patient's page. `masked`: the
// patient's page shows this role no number either, so the branch's front office has to call.
export type Contact = { conversation: string | null; phone: string | null; masked: boolean };
export async function contacts(db: Db, role: string, patientIds: string[]): Promise<Record<string, Contact>> {
  const out: Record<string, Contact> = Object.fromEntries(patientIds.map((id) => [id, { conversation: null, phone: null, masked: CONTACT_MASKED.includes(role) }]));
  if (!patientIds.length) return out;
  for (const r of (await db.query(
    `select distinct on (patient_id) patient_id, id from conversations where patient_id = any($1::uuid[]) order by patient_id, last_inbound_at desc nulls last, id`, [patientIds])).rows)
    out[r.patient_id as string].conversation = r.id as string;
  if (!CONTACT_MASKED.includes(role)) {
    for (const r of (await db.query(`select patient_id, value from contact_points where patient_id = any($1::uuid[]) and kind = 'phone' and is_primary`, [patientIds])).rows)
      out[r.patient_id as string].phone = r.value as string;
  }
  return out;
}

export type JanjiData = NotOk | {
  kind: "ok"; ctx: RenderedContext; role: string; write: boolean; clinic: boolean; dpPaidBy: string | null; dpForfeits: boolean; byClinic: DepositResult; before: BeforeCare | null; desk: DeskFacts | null; same: SameDayFacts | null; a: AppointmentDetail; day: string; today: string;
  performers: { id: string; name: string }[]; contact: Contact;
  permitInvalid: boolean; // the performer's permit does not hold on that day, for another reason than its end (question 33); never which
  replacements: { id: string; name: string }[] | null; // who can take it over at its time, when the performer is gone; null: this role or state cannot change it
};
const COMING = new Set(["held", "booked", "confirmed"]); // what the patient does before the treatment is handed over while the appointment stands
export async function loadJanji(id: string): Promise<JanjiData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!READERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  if (!UUID.test(id)) return { kind: "not-found" };
  const c = rc.active.context;
  try {
    const p = await withTenantContext(await appPool(), c, async (db) => {
      const found = await appointmentDetail(db, id);
      const write = WRITERS.includes(c.actingRole);
      const day = localDate(found.startsAt, found.branch.timezone);
      const [a] = await withUnstaffed(db, found.branch.id, day, day, [found]);
      const clinic = CLINIC_CAUSE.includes(c.actingRole);
      // How the held DP was paid decides how it may go back (dpBack); only for who may give it back, RLS keeps other branches out.
      const paid = clinic && a.deposit?.state === "held" ? ((await db.query(`select method, is_opening, forfeits from booking_deposits where appointment_id = $1 and state = 'held'`, [id])).rows[0] as { method: string; is_opening: boolean; forfeits: boolean } | undefined) : undefined;
      const dpPaidBy = paid?.method ?? null;
      const byClinic = clinicResult(a.deposit, paid?.method === "balance" || paid?.is_opening === true);
      return {
        kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, write, clinic, dpPaidBy, dpForfeits: !paid || (paid.forfeits && !paid.is_opening && a.deposit?.resultNow !== "waiting"), byClinic, desk: write ? await deskFacts(db, id) : null, same: write ? await sameDay(db, a.branch.id, id) : null, a, day, today: localDate(a.now, a.branch.timezone),
        performers: write ? (await calendar(db, a.branch.id, day, day)).performers : [],
        permitInvalid: write && !a.unstaffed && !a.permitExpired && (a.state === "held" || a.state === "booked" || a.state === "confirmed") && (await permitsNotValid(db, a.branch.id, day)).includes(a.performerId),
        replacements: write && a.unstaffed && (a.state === "held" || a.state === "booked" || a.state === "confirmed") ? await staffOptions(db, id) : null,
        contact: write ? (await contacts(db, c.actingRole, [a.patientId]))[a.patientId] : { conversation: null, phone: null, masked: true },
      };
    });
    // Its own read: the appointment stays usable when this text cannot be read.
    return { ...p, before: COMING.has(p.a.state) && p.day >= p.today ? (await ownRead("before-care", (db) => beforeCare(db, p.a.moveVersionId))) ?? null : null };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" };
    throw e;
  }
}

export type TerdampakData = NotOk | {
  kind: "ok"; ctx: RenderedContext; role: string; branches: Branch[]; branch: Branch; today: string; from: string; to: string; cause: AffectedCause | null; causeName: string; unknown: boolean;
  options: { performers: { id: string; name: string; left?: boolean }[]; rooms: { id: string; name: string; active: boolean }[]; devices: { id: string; name: string; active: boolean }[] };
  down: ResourceDown[]; rows: CalendarRow[]; contact: Record<string, Contact>;
};
export async function loadTerdampak(q: { cabang?: string; sebab?: string; dari?: string; sampai?: string }): Promise<TerdampakData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!WRITERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const c = rc.active.context;
  const wide = ["owner", "admin_pusat", "central_cs"].includes(c.actingRole);
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    const branches = wide ? all : all.filter((b) => allowed.includes(b.id));
    const branch = branches.find((b) => b.id === q.cabang) ?? branches.find((b) => b.id === c.activeBranchId) ?? branches[0];
    if (!branch) return { kind: "no-branch" as const };
    const today = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [branch.timezone])).rows[0].d as string;
    const from = isDate(q.dari) && q.dari > today ? q.dari : today;
    const asked = isDate(q.sampai) ? q.sampai : addDays(from, 13);
    const to = asked < from ? from : asked > addDays(from, AFFECTED_DAYS) ? addDays(from, AFFECTED_DAYS) : asked;
    const down = await resourcesDown(db, branch.id);
    // The branch's performers, and those who left it while they still have bookings here (one with an announced last day is still a performer).
    const here = (await calendar(db, branch.id, today, today)).performers;
    const performers = [...here, ...down.filter((x) => x.kind === "staff" && !here.some((p) => p.id === x.id)).map((x) => ({ id: x.id, name: x.name, left: true }))];
    const rooms = (await branchRooms(db, branch.id)).map((x) => ({ id: x.id, name: x.name, active: x.active }));
    const devices = (await branchDevices(db, branch.id)).map((x) => ({ id: x.id, name: x.label, active: x.active }));
    const wanted = parseCause(q.sebab);
    const causeName = wanted ? (wanted.kind === "staff" ? performers : wanted.kind === "room" ? rooms : devices).find((x) => x.id === wanted.id)?.name ?? "" : "";
    const cause = causeName ? wanted : null; // another branch's or clinic's id is not on this branch's lists
    const rows = cause ? await affectedAppointments(db, branch.id, cause, from, to) : [];
    return {
      kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, branches, branch, today, from, to, cause, causeName, unknown: Boolean(q.sebab) && !cause, options: { performers, rooms, devices }, down, rows,
      contact: await contacts(db, c.actingRole, [...new Set(rows.map((r) => r.patientId))]),
    };
  });
}
