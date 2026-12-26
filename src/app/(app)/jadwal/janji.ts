// Loader of the appointment's page (PLAN rank 17). One request in the active context; the database decides the role and the branch
// (appointment_detail, appointments_window). Reads only: nothing is moved, cancelled or sent from a loader. Janji Terdampak: terdampak/data.ts.
import "server-only";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type SameDayFacts, sameDay } from "../../../modules/visits/visits";
import { type BeforeCare, beforeCare } from "../../../modules/catalog/service/before-care";
import { type DeskFacts, deskFacts } from "../../../modules/cashier/deposits/holds";
import { drawerHolds } from "../../../modules/cashier/shifts/shifts";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { staffOptions } from "../../../modules/org/staff/leaving";
import {
  type AppointmentDetail, appointmentDetail, calendar, type DepositResult, permitsNotValid, withUnstaffed,
} from "../../../modules/scheduling/appointments/appointments";
import { companions, type Mate } from "../../../modules/scheduling/together/together";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { offeredServices } from "../../../modules/org/branches/branches";
import { ownRead } from "../pemeriksaan/own-read";
import { CONTACT_MASKED } from "../pasien/[id]/tabs";
import { CLINIC_CAUSE, READERS, WRITERS } from "./data";
import { localDate } from "./labels";
import { clinicResult } from "./janji-text";

type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" };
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

/** The services this branch offers, for Ajak Teman. */
export const offeredHere = async (branchId: string) => (await ownRead("offered-services", async (db) => {
  const offered = new Set(await offeredServices(db, branchId));
  return (await commercialCatalog(db)).filter((r) => r.kind === "service" && offered.has(r.itemId)).map((r) => ({ versionId: r.versionId, name: r.name }));
})) ?? [];
export type JanjiData = NotOk | {
  kind: "ok"; ctx: RenderedContext; role: string; write: boolean; clinic: boolean; dpPaidBy: string | null; dpInDrawer: boolean; dpForfeits: boolean; byClinic: DepositResult; before: BeforeCare | null; desk: DeskFacts | null; same: SameDayFacts | null; a: AppointmentDetail; day: string; today: string;
  performers: { id: string; name: string }[]; contact: Contact;
  permitInvalid: boolean; // the performer's permit does not hold on that day, for another reason than its end (question 33); never which
  mates: Mate[]; // who belongs to it (FF-3): the other services of her visit that day
  whole: { a: AppointmentDetail; byClinic: DepositResult }[] | null; // this one and the others, when all can still be moved or cancelled together
  later: { a: AppointmentDetail; byClinic: DepositResult }[] | null; // this session and the later ones of its course that can still be moved (FF-8)
  friends: { a: AppointmentDetail; byClinic: DepositResult }[] | null; // this one and the friends of the same hour that can still be moved (FF-9)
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
      const dpInDrawer = paid?.method === "cash" && a.deposit?.amount != null && (await drawerHolds(db, a.branch.id, a.deposit.amount));
      const byClinic = clinicResult(a.deposit, paid?.method === "balance" || paid?.is_opening === true);
      const mates = await companions(db, id);
      const open = (x: AppointmentDetail) => (x.state === "booked" || x.state === "confirmed") && !x.deposit?.visited;
      // This one and its mates that can still change, in the order of time; null when it stands alone.
      const together = async (list: Mate[]) => {
        if (!write || !open(a) || list.length === 0) return null;
        const all: AppointmentDetail[] = [a];
        for (const m of list) all.push(await appointmentDetail(db, m.id));
        const kept = clinic ? new Set((await db.query(`select appointment_id from booking_deposits where appointment_id = any($1::uuid[]) and state = 'held' and (method = 'balance' or is_opening)`, [all.map((x) => x.id)])).rows.map((x) => x.appointment_id as string)) : new Set<string>();
        const live = all.filter(open).sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
        return live.length > 1 ? live.map((x) => ({ a: x, byClinic: clinicResult(x.deposit, kept.has(x.id)) })) : null;
      };
      const whole = await together(mates.filter((m) => m.kind === "visit"));
      const later = whole ? null : await together(mates.filter((m) => m.kind === "course" && m.startsAt > a.startsAt && m.state !== "arrived"));
      const friends = whole || later ? null : await together(mates.filter((m) => m.kind === "friends" && m.state !== "arrived"));
      return {
        kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, write, clinic, dpPaidBy, dpInDrawer, dpForfeits: !paid || (paid.forfeits && !paid.is_opening && a.deposit?.resultNow !== "waiting"), byClinic, desk: write ? await deskFacts(db, id) : null, same: write ? await sameDay(db, a.branch.id, id) : null, a, day, today: localDate(a.now, a.branch.timezone),
        mates, whole, later, friends,
        performers: write ? (await calendar(db, a.branch.id, day, day)).performers : [],
        permitInvalid: write && !a.unstaffed && !a.permitExpired && (a.state === "held" || a.state === "booked" || a.state === "confirmed") && (await permitsNotValid(db, a.branch.id, day)).includes(a.performerId),
        replacements: write && a.unstaffed ? await staffOptions(db, id) : null, // also for a patient who already waits (0495)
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
