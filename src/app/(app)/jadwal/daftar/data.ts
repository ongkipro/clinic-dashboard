// Jadwal segments data (19 §2.3 Daftar Reservasi · Booking Online Masuk · Daftar Tunggu; HYG-NAV-2). One request in the active context,
// the same branch rule as /jadwal (T-045): Owner, Admin Pusat and Central CS pick any branch, every other booking role its own. The
// database decides what each role reads (appointments_window, waitlist_list); a refusal on another tenant's branch is not-found.
import "server-only";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { lapsedHolds } from "../../../../modules/cashier/deposits/holds";
import { commercialCatalog } from "../../../../modules/catalog/catalog";
import { type Branch, listBranches, offeredServices } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type Calendar, calendar, withUnstaffed } from "../../../../modules/scheduling/appointments/appointments";
import { withLinks } from "../../../../modules/scheduling/together/together";
import { contacts } from "../janji";
import { opensAt } from "../../../../components/shell/counts";
import { isDate } from "../janji-text";
import { type WaitlistRow, waitlistList } from "../../../../modules/scheduling/waitlist/waitlist";

// appointments_window readers (0061); waitlist_list readers (0114) are the five writers.
export const CALENDAR_READERS = ["owner", "admin_pusat", "manager", "fo_cashier", "central_cs", "bc", "doctor", "nurse", "therapist"];
export const WAITLIST_READERS = ["owner", "admin_pusat", "manager", "fo_cashier", "central_cs"];
const WIDE = ["owner", "admin_pusat", "central_cs"];

export type Frame = { ctx: RenderedContext; role: string; branches: Branch[]; branch: Branch; today: string; others: boolean }; // others: the person has more branches than this page offers
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "choose"; branches: Branch[] };

export const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

// `counted`: a list with a number in the menu opens in "Semua Cabang" on the branch that number is about; with nothing waiting it asks too.
// Every other list asks which branch in "Semua Cabang".
// `activeOnly`: a reader that answers for the active branch alone (waitlist_list, 0114): another branch in the address does not count then.
export async function frame<T>(readers: readonly string[], cabang: string | undefined, fn: (db: Db, f: Frame) => Promise<T>, activeOnly = false, counted?: "booking-online" | "daftar-tunggu"): Promise<NotOk | ({ kind: "ok" } & Frame & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!readers.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const c = rc.active.context;
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    const mine = WIDE.includes(c.actingRole) ? all : all.filter((b) => allowed.includes(b.id));
    const branches = activeOnly && c.activeBranchId ? mine.filter((b) => b.id === c.activeBranchId) : mine;
    const branch = branches.find((b) => b.id === cabang) ?? branches.find((b) => b.id === c.activeBranchId)
      ?? (counted && await opensAt(db, counted, null).then((w) => branches.find((b) => w?.n && b.id === w.id))) ?? (branches.length === 1 ? branches[0] : undefined);
    if (!branch && branches.length > 1) return { kind: "choose" as const, branches }; // "Semua Cabang": it asks, and never shows the first branch as if it were all
    if (!branch) return { kind: "no-branch" as const };
    const today = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [branch.timezone])).rows[0].d as string;
    const f: Frame = { ctx: renderedContext(c), role: c.actingRole, branches, branch, today, others: mine.length > branches.length };
    return { kind: "ok" as const, ...f, ...(await fn(db, f)) };
  });
}

// Appointments of a branch for [from, from + days) (appointments_window allows ≤ 62 days).
// `lapsed`: also the online bookings whose DP did not come in time (P08), for the roles that may handle them.
export async function loadAppointments(q: { cabang?: string; dari?: string; hari?: string; lapsed?: boolean }) {
  const days = q.hari === "30" ? 30 : 7;
  try {
    return await frame(CALENDAR_READERS, q.cabang, async (db, f) => {
      const from = isDate(q.dari) ? q.dari : f.today;
      const to = addDays(from, days - 1);
      const cal = await calendar(db, f.branch.id, from, to);
      return { from, to, days, cal: { ...cal, appointments: await withLinks(db, f.branch.id, from, to, await withUnstaffed(db, f.branch.id, from, to, cal.appointments)) } as Calendar, lapsed: q.lapsed && WAITLIST_READERS.includes(f.role) ? await lapsedHolds(db, f.branch.id) : [], now: new Date() };
    }, false, q.lapsed ? "booking-online" : undefined);
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "forbidden" as const, role: undefined };
    throw e;
  }
}

// The waitlist of a branch (waitlist_list), the services it offers (to add an entry) and, for an entry with an offered slot, the patient's
// own live appointments of that service at the branch in the next 62 days (to record "Pasien setuju" with the appointment the desk booked).
export async function loadWaitlist(q: { cabang?: string }) {
  try {
    return await frame(WAITLIST_READERS, q.cabang, async (db, f) => {
      const rows = (await waitlistList(db, f.branch.id)) as WaitlistRow[];
      // service names from the commercial projection (no clinical content, every member, DEC-046 (2))
      const catalog = (await commercialCatalog(db)).filter((r) => r.kind === "service");
      const offered = new Set(await offeredServices(db, f.branch.id));
      const itemOf = new Map(catalog.map((r) => [r.versionId, r.itemId]));
      const offers = rows.some((r) => r.state === "offered");
      const cal = await calendar(db, f.branch.id, f.today, offers ? addDays(f.today, 62) : f.today);
      const live = offers
        ? cal.appointments
            .filter((a) => ["held", "booked", "confirmed"].includes(a.state))
            .map((a) => ({ id: a.id, patientId: a.patientId, itemId: itemOf.get(a.versionId) ?? "", startsAt: a.startsAt }))
        : [];
      return {
        rows,
        services: Object.fromEntries(catalog.map((r) => [r.itemId, r.name])) as Record<string, string>,
        bookable: catalog.filter((r) => offered.has(r.itemId)).map((r) => ({ itemId: r.itemId, name: r.name })),
        live,
        performers: cal.performers.map((x) => ({ id: x.id, name: x.name })),
        contact: await contacts(db, f.role, [...new Set(rows.map((r) => r.patient_id))]),
      };
    }, true, "daftar-tunggu");
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "forbidden" as const, role: undefined };
    throw e;
  }
}
