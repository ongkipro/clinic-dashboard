// Jadwal (UX-5, PR-83, T-045): one request in the active context. The nine booking roles read the
// calendar of a branch (Owner, Admin Pusat and Central CS any branch, others their own); the five writers
// get the row actions and Buat Janji. Patients are never listed here (plan r2 P1-2): a prefilled patient
// (?pasien=) is read alone in the minimal projection; FO/CS search on demand through a POST action.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { branchDevices, branchRooms, type Branch, listBranches } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type Calendar, calendar, type DepositResult, noShowResults, withUnstaffed } from "../../../modules/scheduling/appointments/appointments";
import { type Board, type DayCount, dayCounts, scheduleBoard } from "../../../modules/scheduling/board/board";
import { withLinks } from "../../../modules/scheduling/together/together";
import { type Openings, openings } from "../../../modules/scheduling/booking/booking";
import { isDate } from "./janji-text";
import { settingValue } from "../../../modules/settings/settings";

export const READERS = ["owner", "admin_pusat", "manager", "fo_cashier", "central_cs", "bc", "doctor", "nurse", "therapist"];
export const WRITERS = ["owner", "admin_pusat", "manager", "fo_cashier", "central_cs"];
// HYG-AUDIT-22 (BILL-13, PR-22; review M1, revisable — DEC-146): declaring "Kendala klinik" keeps a DP the SET-10 cutoff would
// forfeit, so only the owner or a branch manager may (appointment_cancel_clinic and deposit_refund_clinic, 0159): the DP moves to the
// patient's balance or, on the patient's request, is refunded. Every other writer cancels on the patient's request.
export const CLINIC_CAUSE = ["owner", "manager"];
export const SEARCHERS = ["fo_cashier", "central_cs"]; // patient_matches (T-037); the other writers start from the patient's profile (Buat Janji)
// SET-10 (CD-06): the DP rule shown before Batalkan; the cancel definer applies it (deposit_on_patient_change).
export type DpRule = { dp_booking: boolean; batas_ubah: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const VIEWS = { hari: "Hari", papan: "Papan", minggu: "Minggu", bulan: "Bulan" } as const;
export type View = keyof typeof VIEWS;
export type Picked = { id: string; mrn: string; fullName: string; birthYear: number; maskedPhone: string | null };
export type JadwalData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string } // role: the acting role, for PermissionState
  | { kind: "no-branch" }
  | { kind: "choose"; branches: Branch[] }
  | {
      kind: "ok"; ctx: RenderedContext; role: string; write: boolean; search: boolean; branches: Branch[]; branch: Branch; view: View; day: string; days: string[];
      today: string; cal: Calendar; services: { versionId: string; itemId: string; name: string; dp: { amount: number; newOnly: boolean } | null }[]; patient: Picked | null; openNew: boolean; nowMs: number;
      dp: DpRule | null; held: Record<string, { id: string; amount: number; opening: boolean }>; noShow: Record<string, DepositResult>; clinic: boolean;
      board: Board | null; // Papan: the day in columns
      fits: Openings | null; // Papan for one service (?layanan=): the starts where it can be booked
      counts: DayCount[]; places: { rooms: { id: string; name: string }[]; devices: { id: string; name: string }[] }; // Bulan
    };

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
export const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
/** The first day of the month `n` months away. */
export const monthOf = (d: string, n = 0) => { const x = new Date(`${d.slice(0, 7)}-01T12:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

export async function loadJadwal(q: { cabang?: string; tampilan?: string; tanggal?: string; pasien?: string; aksi?: string; layanan?: string; dokter?: string; ruang?: string; alat?: string }): Promise<JadwalData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!READERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const c = rc.active.context;
  const wide = ["owner", "admin_pusat", "central_cs"].includes(c.actingRole);
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = (await listBranches(db)).filter((b) => !b.closedAt || b.id === q.cabang || b.id === c.activeBranchId); // a closed branch only where it was asked for
    const branches = wide ? all : all.filter((b) => allowed.includes(b.id));
    const branch = branches.find((b) => b.id === q.cabang) ?? branches.find((b) => b.id === c.activeBranchId) ?? (branches.length === 1 ? branches[0] : undefined);
    if (!branch && branches.length > 1) return { kind: "choose" as const, branches }; // "Semua Cabang": it asks, and never shows the first branch as if it were all
    if (!branch) return { kind: "no-branch" as const };
    const clock = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d, extract(epoch from clock_timestamp()) * 1000 as ms`, [branch.timezone])).rows[0];
    const today = clock.d as string;
    const view: View = q.tampilan && Object.hasOwn(VIEWS, q.tampilan) ? (q.tampilan as View) : "hari";
    const day = isDate(q.tanggal) ? q.tanggal : today;
    const days = view === "minggu" ? [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(mondayOf(day), i)) : [day];
    const write = WRITERS.includes(c.actingRole);
    // Only the board filter and booking form offer services. Only the form displays the SET-10 rule.
    const booking = write && q.aksi === "baru";
    const services = booking || (write && view === "papan")
      ? (await commercialCatalog(db, { servicesAt: branch.id })).map((r) => ({ versionId: r.versionId, itemId: r.itemId, name: r.name, dp: r.bookingDpEnabled && r.bookingDpAmount ? { amount: r.bookingDpAmount, newOnly: r.bookingDpNewOnly } : null }))
      : [];
    // The branch's SET-10 value (setting_value_at: every tenant member reads active rows); a read failure shows no DP line, never a wrong one.
    let dp: DpRule | null = null;
    if (booking) {
      await db.query("savepoint jadwal_set10");
      try {
        const v = (await settingValue(db, "SET-10", branch.id)) as Partial<DpRule> | null;
        dp = v && typeof v.dp_booking === "boolean" && Number.isInteger(v.batas_ubah) ? { dp_booking: v.dp_booking, batas_ubah: v.batas_ubah as number } : null;
        await db.query("release savepoint jadwal_set10");
      } catch {
        await db.query("rollback to savepoint jadwal_set10");
      }
    }
    // A prefilled patient: one row in the minimal projection, under RLS; unknown or foreign ids are ignored.
    let patient: Picked | null = null;
    if (write && q.pasien && UUID.test(q.pasien)) {
      const r = (await db.query(
        `select p.id, p.mrn, p.full_name, extract(year from p.birth_date)::int as y,
                -- the same mask as patient_match_rows (T-037)
                (select left(cp.value, 3) || repeat('•', greatest(length(cp.value) - 7, 0)) || right(cp.value, 4)
                   from contact_points cp where cp.patient_id = p.id and cp.kind = 'phone' and cp.is_primary) as phone
           from patients p where p.id = $1`,
        [q.pasien],
      )).rows[0];
      if (r) patient = { id: r.id, mrn: r.mrn, fullName: r.full_name, birthYear: r.y, maskedPhone: r.phone ?? null };
    }
    const window = await calendar(db, branch.id, days[0], days[days.length - 1]);
    const cal: Calendar = { ...window, appointments: await withLinks(db, branch.id, days[0], days[days.length - 1], await withUnstaffed(db, branch.id, days[0], days[days.length - 1], window.appointments)) };
    // The held DP of each listed appointment, under RLS booking_deposits_read (the Kasir readers of the branch); other writers read none and
    // the Batalkan sheet then states the rule without an amount.
    const held: Record<string, { id: string; amount: number; opening: boolean }> = {};
    if (write && cal.appointments.length) {
      for (const r of (await db.query(`select d.appointment_id, d.id, d.amount::bigint as amount, d.is_opening from booking_deposits d where d.state = 'held' and d.appointment_id = any($1::uuid[])`,
        [cal.appointments.map((x) => x.id)])).rows) held[r.appointment_id as string] = { id: r.id as string, amount: Number(r.amount), opening: r.is_opening as boolean };
    }
    const board = view === "papan" ? await scheduleBoard(db, branch.id, day) : null;
    const service = view === "papan" && services.find((x) => x.versionId === q.layanan);
    const fits = service ? await openings(db, { branchId: branch.id, versionId: service.versionId, from: day, to: day }) : null;
    let counts: DayCount[] = [];
    const places: { rooms: { id: string; name: string }[]; devices: { id: string; name: string }[] } = { rooms: [], devices: [] };
    if (view === "bulan") {
      const first = mondayOf(monthOf(day));
      const last = addDays(mondayOf(addDays(monthOf(day, 1), -1)), 6);
      const of = q.dokter && UUID.test(q.dokter) ? { kind: "staff" as const, id: q.dokter } : q.ruang && UUID.test(q.ruang) ? { kind: "room" as const, id: q.ruang } : q.alat && UUID.test(q.alat) ? { kind: "device" as const, id: q.alat } : undefined;
      counts = await dayCounts(db, branch.id, first, last, of);
      places.rooms = (await branchRooms(db, branch.id)).filter((x) => x.active).map((x) => ({ id: x.id, name: x.name }));
      places.devices = (await branchDevices(db, branch.id)).filter((x) => x.active).map((x) => ({ id: x.id, name: x.label }));
    }
    const noShow = write && cal.appointments.length ? await noShowResults(db, branch.id, days[0], days[days.length - 1]) : {};
    return {
      kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, write, search: SEARCHERS.includes(c.actingRole), branches, branch, view, day, days, today,
      cal, services, patient, openNew: write && (q.aksi === "baru" || patient !== null), held, noShow, clinic: CLINIC_CAUSE.includes(c.actingRole), board, fits, counts, places,
      nowMs: Number(clock.ms), // the database clock (render-time decisions use it, never Date.now in render)
      dp,
    };
  });
}
