// The manager's home, what the branch needs today and the database already knows (UX-21; UX4C-09, UX4C-18, RES3B-12). Every number equals the
// rows of the page it links to (tests/reporting/home-readers.test.ts compares them through that page's loader). branch_home_today (0200)
// comes first and is the gate: a manager, at the active branch, without the staff_access lock the pages' own readers hold until the
// transaction ends (DEC-220), so a home that is open never holds up a payment. Nothing here is a new rule: an open shift shows its opening
// float only, the expected cash stays in Shift Kasir (the cashier counts before the system amount is shown).
import type pg from "pg";
import type { Role } from "../../../../auth/policy";
import { CommandError, type ErrorCode } from "../../../../lib/command";
import { openTransfers } from "../../../../modules/inventory/transfers/transfers";
import type { BranchTargets } from "../../../../modules/commission/targets/targets";
import { branchLeftWork } from "../../../../modules/org/staff/leaving";
import { listStaff } from "../../../../modules/org/staff/staff";
import { calendar } from "../../../../modules/scheduling/appointments/appointments";
import { branchLeave, weekShifts } from "../../../../modules/scheduling/rosters/rosters";
import { filterReservations } from "../../jadwal/daftar/model";
import type { Listed } from "../part";

export type StaffToday = { staffId: string; name: string; roles: Role[]; hours: { starts: string; ends: string }[] };
export type BranchToday = {
  today: string;
  // rostered to work today, by first start; absent = the same people with a leave, sick or absent row covering today (its kind and reason stay in Jadwal Staf)
  staff: { present: StaffToday[]; absent: StaffToday[]; href: string };
  cash: {
    open: { id: string; cashier: string; openedAt: string; openingFloat: number }[];
    waiting: Listed; // counted, waiting for a decision
    recount: Listed; // sent back to be counted again
    last: { id: string; cashier: string; closedAt: string; variance: number } | null; // the last settled shift; variance = counted − expected, rupiah
    href: string;
  };
  overdueComplaints?: Listed; // service complaints past their response target (the manager handles only these); left out while the clinic may not read clinical data
  openBills: Listed;
  unbilledAdditions: Listed; // visits with an approved addition that is not billed yet
  openReceivables: Listed;
  unconfirmed: Listed; // reservations of the next 7 days not confirmed yet
  leftWork?: { name: string; n: number; href: string }[]; // one row per person who left with work still in their name (P28); read by load.ts
  target?: BranchTargets | null; // the branch's sales against the owner's amount this month (q-market-6); read by load.ts
  transferDifferences?: Listed; // transfers this branch sent that came short or damaged and wait for its manager (0247); read by load.ts, after the summary
};
type Counts = {
  today: string; open_shifts: BranchToday["cash"]["open"]; waiting_shifts: number; recount_shifts: number; last_shift: BranchToday["cash"]["last"];
  overdue_complaints: number | null; open_bills: number; unbilled_additions: number; open_receivables: number;
};
// What the home still cannot answer: one quiet line, never a card. K17 is not one of them: DEC-152 keeps commission off this page.
export const NOT_WATCHED = ["pasien tidak datang yang perlu dijadwalkan ulang", "ruang dan alat terpakai", "bentrok cuti besok"] as const;

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
// One value of a 0200 home reader; its refusal by code.
export async function readHome<T>(db: pg.ClientBase, sql: string, args: unknown[] = []): Promise<T> {
  try {
    return (await db.query(sql, args)).rows[0].r as T;
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_NOT_FOUND):/.exec((e as { message?: string }).message ?? "");
    throw m ? new CommandError(m[1] as ErrorCode) : e;
  }
}
// Daftar Reservasi › Terjadwal, the next 7 days of one branch: the same reader, window and filter as the page.
export async function unconfirmedAt(db: pg.ClientBase, branchId: string, today: string): Promise<Listed> {
  const cal = await calendar(db, branchId, today, addDays(today, 6));
  return { n: filterReservations(cal.appointments, "dibuat").length, href: `/jadwal/daftar?${new URLSearchParams({ cabang: branchId, hari: "7", status: "dibuat" })}` };
}

// The transfers the manager still has to decide: those this branch sent. One of them opens itself, more open the list. Its reader takes the
// staff_access lock (stock_reader), so load.ts calls it last (DEC-220).
export async function transferDifferencesAt(db: pg.ClientBase, branchId: string): Promise<Listed> {
  const own = (await openTransfers(db, branchId)).filter((t) => t.from_branch_id === branchId && t.open > 0);
  return { n: own.length, href: own.length === 1 ? `/pembelian/transfer/${own[0].id}` : "/pembelian/transfer" };
}

// What someone who left still has in their name here: one row per person, because each has a page of their own (Pekerjaan yang Ditinggalkan).
export async function leftWorkAt(db: pg.ClientBase, branchId: string) {
  return (await branchLeftWork(db, branchId)).map((x) => ({ name: x.name, n: x.n, href: `/staf/${x.staff_id}/pekerjaan` }));
}

export async function readBranchToday(db: pg.ClientBase, branchId: string): Promise<BranchToday> {
  const c = await readHome<Counts>(db, `select branch_home_today($1) as r`, [branchId]);

  const shifts = await weekShifts(db, branchId, mondayOf(c.today));
  const away = new Set((await branchLeave(db, branchId, c.today, c.today)).filter((l) => !l.cancelledAt).map((l) => l.staffId));
  const rows: StaffToday[] = [];
  for (const s of await listStaff(db)) {
    const hours = shifts.filter((x) => x.staffId === s.staffId && x.date === c.today && x.kind === "work").map((x) => ({ starts: x.starts, ends: x.ends }));
    if (s.active && hours.length > 0) rows.push({ staffId: s.staffId, name: s.name, roles: s.roles.filter((r) => r.branchIds.includes(branchId)).map((r) => r.role), hours });
  }
  rows.sort((a, b) => a.hours[0].starts.localeCompare(b.hours[0].starts) || a.name.localeCompare(b.name, "id")); // weekShifts reads each person's hours in order

  return {
    today: c.today,
    staff: { present: rows.filter((r) => !away.has(r.staffId)), absent: rows.filter((r) => away.has(r.staffId)), href: `/jadwal-staf?cabang=${branchId}` },
    cash: {
      open: c.open_shifts, last: c.last_shift, href: "/kasir/tutup",
      waiting: { n: c.waiting_shifts, href: "/kasir/tutup?status=pending_approval" }, recount: { n: c.recount_shifts, href: "/kasir/tutup?status=recount" },
    },
    ...(c.overdue_complaints === null ? {} : { overdueComplaints: { n: c.overdue_complaints, href: "/keluhan?tab=layanan&lewat=1" } }),
    openBills: { n: c.open_bills, href: "/kasir/terbuka" },
    unbilledAdditions: { n: c.unbilled_additions, href: "/kasir" },
    openReceivables: { n: c.open_receivables, href: "/piutang" },
    unconfirmed: await unconfirmedAt(db, branchId, c.today),
  };
}
