// A month of roster in minutes (JDW-02, 09, 14, 15): "Salin dari Minggu" from any week, "Ulangi Sampai" over at most eight weeks (every week or none, read again
// from the database), the count under the grid, the warning before the roster runs out, the print per role and Jadwal Saya for the month. Real PostgreSQL and
// the real actions; only the request layer is replaced. Synthetic data.
import { renderToStaticMarkup } from "react-dom/server";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

import { readWeekAction, repeatAction, type RepeatState, saveWeekAction } from "../../src/app/(app)/jadwal-staf/actions";
import { loadJadwalDokter } from "../../src/app/(app)/jadwal-staf/cetak/data";
import CetakPage from "../../src/app/(app)/jadwal-staf/cetak/page";
import { coverOf, thin } from "../../src/app/(app)/jadwal-staf/cover";
import { dayLabel } from "../../src/app/(app)/jadwal-staf/labels";
import { loadJadwal } from "../../src/app/(app)/jadwal-staf/data";
import { endsText } from "../../src/app/(app)/jadwal-staf/ends";
import { addDays, boxText, copyWeek, mondayOf, repeatWeeks, shiftChips, willFill } from "../../src/app/(app)/jadwal-staf/week-copy";
import { rosterEndsAt } from "../../src/app/(app)/ringkasan/cabang/today";
import SayaPage from "../../src/app/(app)/saya/jadwal/page";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { addClosure, setHours } from "../../src/modules/org/branches/branches";
import { activeContext, renderedContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { addLeave, setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Ulang Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string, tz: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
  return { tenantId, b1: await br("UL1", "Asia/Jakarta"), b2: await br("UL2", "Asia/Jayapura") };
}
async function person(t: T, role: Role, name: string, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`ul${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  for (const b of branches) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: branches[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
async function signIn(p: P) {
  const active = await activeContext(app, p.acc, { tenantId: p.tenantId, role: p.role, branchId: p.branch ?? null });
  io.pool = app;
  io.rc = { kind: "ok", accountId: p.acc, sessionId: "s", selection: {}, active };
  return renderedContext(active!.context);
}
type El = { type: unknown; props: { children?: unknown; searchParams?: unknown } };
async function body(page: unknown): Promise<string> {
  const find = (x: unknown): El | null => {
    if (!x || typeof x !== "object") return null;
    if (Array.isArray(x)) { for (const c of x) { const f = find(c); if (f) return f; } return null; }
    const e = x as El;
    return typeof e.type === "function" && e.props?.searchParams ? e : find(e.props?.children);
  };
  const e = find(page)!;
  return renderToStaticMarkup(await (e.type as (p: unknown) => Promise<React.ReactElement>)(e.props));
}
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const WEEK = addDays(mondayOf(today), 14); // a Monday, wholly ahead
const at = (week: number, day: number) => addDays(WEEK, 7 * week + day);
const work = (staffId: string, date: string, starts = "09:00", ends = "17:00"): ShiftRow => ({ staffId, date, starts, ends, kind: "work" });

let A: T; let B: T;
let OWN: P; let MGR: P; let MGR12: P; let FO: P; let BOWN: P; let BDOC: P;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  [A, B] = [await tenant(), await tenant()];
  OWN = await person(A, "owner", "Owner Ulang");
  MGR = await person(A, "manager", "Manajer Satu", A.b1);
  MGR12 = await person(A, "manager", "Manajer Dua Cabang", A.b1, A.b2);
  FO = await person(A, "fo_cashier", "Kasir Satu", A.b1);
  BOWN = await person(B, "owner", "Owner Lain");
  BDOC = await person(B, "doctor", "dr. Klinik Lain", B.b1);
  for (const b of [A.b1, A.b2]) await as(OWN, (db) => setHours(db, b, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
}, 120_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

const ask = async (p: P, o: { week?: string; to: string; pair?: boolean; staff: string[]; branch?: string; seen?: string; save?: boolean; skip?: string }): Promise<RepeatState> => {
  const c = await signIn(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b ?? "", branch: o.branch ?? A.b1, week: o.week ?? WEEK, sampai: o.to, pola: o.pair ? "2" : "1", langkah: o.save ? "simpan" : "lihat", seen: o.seen ?? "", ...(o.skip ? { lewati: o.skip } : {}) })) f.set(k, v);
  for (const s of o.staff) f.append("staff", s);
  return repeatAction({}, f);
};
const look = async (p: P, o: Parameters<typeof ask>[1]) => { const r = await ask(p, o); if (!r.plan) throw new Error(JSON.stringify(r)); return r.plan; };
const save = async (p: P, o: Parameters<typeof ask>[1]) => ask(p, { ...o, save: true, seen: (await look(p, o)).seen });
const stored = async (...staff: string[]) => (await h.admin.query(`select to_char(shift_date, 'YYYY-MM-DD') || ' ' || to_char(starts, 'HH24:MI') || '-' || to_char(ends, 'HH24:MI') || ' ' || kind as x from staff_shifts
  where staff_id = any($1) and shift_date >= $2::date order by 1`, [staff, WEEK])).rows.map((r) => r.x as string);

describe("repeatWeeks", () => {
  const plan = (o: Partial<Parameters<typeof repeatWeeks>[0]> = {}) => repeatWeeks({ staff: ["s"], until: {}, week: "2026-12-21", pair: false, to: "2027-01-31", today: "2026-12-20", leave: [], closures: [],
    rows: [work("s", "2026-12-14", "08:00", "14:00"), work("s", "2026-12-21"), { ...work("s", "2026-12-21", "12:00", "13:00"), kind: "break" }], ...o });
  it("one week goes to every week until the last day, over the end of the month and the year, and stops inside a week", () => {
    expect(plan().flatMap((w) => Object.keys(w.cells))).toEqual(["2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"].map((d) => `s|${d}`));
    expect(boxText(plan()[4].cells["s|2027-01-25"])).toBe("09:00|17:00|12:00|13:00");
    const until = plan({ rows: [work("s", "2026-12-21"), work("s", "2026-12-25")], to: "2027-01-07" });
    expect(until.map((w) => Object.keys(w.cells))).toEqual([["s|2026-12-28", "s|2027-01-01"], ["s|2027-01-04"]]); // Friday the 8th is after the last day
  });
  it("two weeks take turns, beginning with the one before", () => {
    expect(plan({ pair: true }).map((w) => Object.values(w.cells)[0].starts)).toEqual(["08:00", "09:00", "08:00", "09:00", "08:00"]);
  });
  it("leaves filled days, leave, closed days, days gone by and days after the last one, and never goes past eight weeks", () => {
    const w = (o: object) => plan({ to: "2026-12-28", ...o })[0];
    const rows = [work("s", "2026-12-21")];
    expect(w({ rows: [...rows, work("s", "2026-12-28", "10:00", "11:00")] })).toMatchObject({ copied: 0, kept: 1 });
    expect(w({ rows, leave: [{ staffId: "s", from: "2026-12-28", to: "2026-12-28" }] })).toMatchObject({ copied: 0, leave: 1 });
    expect(w({ rows, closures: [{ date: "2026-12-28", from: null, until: null }] })).toMatchObject({ copied: 0, closed: 1 });
    expect(w({ rows, until: { s: "2026-12-27" } })).toMatchObject({ copied: 0, gone: 1 });
    expect(w({ rows, today: "2026-12-29" })).toMatchObject({ copied: 0 });
    expect(plan({ to: "2028-01-01" })).toHaveLength(8);
  });
});

describe("copy from another week, and the chips", () => {
  it("two weeks ago lands on the same weekday", () => {
    const r = copyWeek({ staff: ["s"], days: ["2027-01-04", "2027-01-05"], today: "2027-01-01", previous: [work("s", "2026-12-22", "13:00", "21:00")], back: 14, leave: [], closures: [], filled: () => false });
    expect(r.cells).toEqual({ "s|2027-01-05": { starts: "13:00", ends: "21:00", bstart: "", bend: "" } });
  });
  it("chips: the most used first, at most six, and hours typed just now join at the end", () => {
    const v = (starts: string) => ({ starts, ends: "20:00", bstart: "", bend: "" });
    const old = ["07:00", "08:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00"].map(v);
    expect(shiftChips(old, []).map((x) => x.starts)).toEqual(["08:00", "07:00", "09:00", "10:00", "11:00", "12:00"]);
    expect(shiftChips(old, [v("08:00"), v("15:00")]).map((x) => x.starts)).toEqual(["08:00", "07:00", "09:00", "10:00", "11:00", "15:00"]);
    expect(shiftChips([], [v("15:00"), v(""), { ...v("15:00"), ends: "09:00" }])).toEqual([v("15:00")]); // a new branch: from the first cell on, never impossible hours
  });
});

describe("the count under the grid (JDW-09)", () => {
  const D = "2027-01-09";
  const on = (rows: ShiftRow[], o: object = {}) => coverOf({ rows, away: () => false, open: [{ from: "08:00", to: "20:00" }], shut: [], ...o });
  const full = (...s: string[]) => s.map((x) => work(x, D, "08:00", "20:00"));
  it("the fewest at one moment in each half: a late shift, leave, half a day closed", () => {
    expect(on(full("a", "b"))).toEqual({ early: 2, late: 2 });
    expect(on([...full("a"), work("b", D, "14:00", "20:00")])).toEqual({ early: 1, late: 2 });
    expect(on([...full("a"), work("b", D, "08:00", "17:00")])).toEqual({ early: 2, late: 1 });
    expect(on(full("a", "b"), { away: (s: string) => s === "b" })).toEqual({ early: 1, late: 1 });
    expect(on([work("a", D, "08:00", "14:00")], { shut: [{ from: "14:00", until: "20:00" }] })).toEqual({ early: 1, late: null });
    expect(on(full("a"), { shut: [{ from: null, until: null }] })).toBeNull();
    expect(on([])).toEqual({ early: 0, late: 0 });
  });
  const lunch = (...s: string[]): ShiftRow[] => s.map((x) => ({ ...work(x, D, "12:00", "13:00"), kind: "break" }));
  it("a break is no hole: a whole shift that breaks at the same hour still counts", () => {
    expect(on([...full("a", "b", "c"), ...lunch("a", "b", "c")])).toEqual({ early: 3, late: 3 });
  });
  it("turns orange when most of the day half is missing, also when everybody breaks at the same hour", () => {
    const team = ["a", "b", "c", "d", "e"];
    const was = on([...full(...team), ...lunch(...team)])!;
    const now = on([...full("a", "b"), ...["c", "d", "e"].map((x) => work(x, D, "14:00", "20:00")), ...lunch("a", "b")])!;
    expect([now, was]).toEqual([{ early: 2, late: 5 }, { early: 5, late: 5 }]);
    expect([thin(now.early, was.early), thin(now.late, was.late)]).toEqual([true, false]);
  });
  it("marks fewer than half of the week before, and nothing without a week before", () => {
    expect([thin(3, 7), thin(4, 7), thin(1, 2), thin(0, undefined), thin(0, 0), thin(null, 7)]).toEqual([true, false, false, false, false, false]);
  });
});

describe("the roster runs out (JDW-15)", () => {
  const staff = [{ id: "d", roles: ["doctor"] }, { id: "n", roles: ["nurse"] }, { id: "f", roles: ["fo_cashier"] }];
  const T0 = "2026-12-28"; // Monday
  const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
  const span = (from: string, to: string) => { const all: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) all.push(d); return all; };
  const on = (staffId: string, dates: string[]) => ({ staffId, dates });
  /** Filled every day from `first` to `last`, or only on those weekdays. */
  const e = (staffId: string, last: string, first = "2026-12-14", weekdays = [0, 1, 2, 3, 4, 5, 6]) => on(staffId, span(first, last).filter((d) => weekdays.includes(dow(d))));
  it("says until when, names the role that is short, and opens the first empty week", () => {
    expect(endsText(staff, [e("d", "2027-01-03"), e("n", "2027-01-03")], T0)).toEqual({ text: "Jadwal Praktik terisi sampai Min 3 Jan. Setelah itu pasien belum bisa booking.", week: "2027-01-04", day: "2027-01-04" });
    expect(endsText(staff, [e("d", "2027-01-31"), e("n", "2027-01-03"), e("f", "2027-01-05")], T0)).toEqual({ text: "Perawat baru terisi sampai Min 3 Jan, FO/Kasir sampai Sel 5 Jan.", week: "2027-01-04", day: "2027-01-04" });
    expect(endsText(staff, [e("d", "2027-01-09"), e("n", "2027-01-03")], T0)?.text).toBe("Jadwal Praktik terisi sampai Sab 9 Jan. Setelah itu pasien belum bisa booking. Perawat baru terisi sampai Min 3 Jan.");
    expect(endsText(staff, [e("d", "2026-12-18")], T0)?.week).toBe(T0); // it ended already: this week
  });
  it("a role that is filled beyond the last day of the patients' roles does not run out sooner", () => {
    expect(endsText(staff, [e("d", "2027-01-03"), e("n", "2027-01-03"), e("f", "2027-01-08")], T0)?.text).toBe("Jadwal Praktik terisi sampai Min 3 Jan. Setelah itu pasien belum bisa booking.");
  });
  it("the link opens the week of the first empty day, and a weekday on which the branch is never open is no empty day (A28-8)", () => {
    const six = [1, 2, 3, 4, 5, 6]; // closed on Sunday
    const sat = [e("d", "2027-01-03"), e("f", "2027-01-02")];
    expect(endsText(staff, sat, T0)).toEqual({ text: "Jadwal Praktik terisi sampai Min 3 Jan. Setelah itu pasien belum bisa booking. FO/Kasir baru terisi sampai Sab 2 Jan.", week: T0, day: "2027-01-03" }); // Sunday of this week
    expect(endsText(staff, [e("d", "2027-01-02")], T0, null, six)?.week).toBe("2027-01-04");
    expect(endsText(staff, [e("d", "2027-01-07")], T0, null, six)?.week).toBe("2027-01-04"); // Friday
    expect(endsText(staff, [e("d", "2027-01-09")], "2026-12-27", "2027-01-10", six)).toBeNull(); // the Sunday after it is no working day
    expect(endsText(staff, [e("d", "2027-01-02")], "2027-01-03", null, six)?.week).toBe("2027-01-04"); // asked on that Sunday
  });
  it("names the first empty day itself, never a day gone by", () => {
    expect(endsText(staff, [e("d", "2027-01-06")], T0)).toMatchObject({ week: "2027-01-04", day: "2027-01-07" });
    expect(endsText(staff, [e("d", "2026-12-18")], "2026-12-30")).toMatchObject({ week: T0, day: "2026-12-30" });
  });
  it("a weekday on which a role never worked in its last filled weeks is no empty day for that role, and is one for a role that does", () => {
    const days = [1, 2, 3, 4, 5, 6]; // never a Sunday
    expect(endsText(staff, [e("f", "2027-01-02", "2026-12-21", days)], T0)).toMatchObject({ week: "2027-01-04", day: "2027-01-04" });
    expect(endsText(staff, [e("f", "2027-01-02", "2026-12-21", days), e("d", "2027-01-02", "2026-12-21", [0, ...days])], T0)).toMatchObject({ week: T0, day: "2027-01-03" });
    expect(endsText(staff, [e("f", "2027-01-06", "2027-01-04")], "2027-01-04")?.day).toBe("2027-01-07"); // three filled days tell nothing about the Thursday
  });
  it("a closing branch: patients book until its last day, and the link never opens a week after it", () => {
    const closes = "2027-01-13"; // a Wednesday, more than 14 days ahead
    expect(endsText(staff, [e("d", "2027-01-03")], T0, closes)?.week).toBe("2027-01-04");
    expect(endsText(staff, [e("d", "2027-01-08")], T0, closes)?.week).toBe("2027-01-04"); // filled until Friday: its Saturday is the first empty day
    expect(endsText(staff, [e("d", "2027-01-10")], T0, "2027-01-10")).toBeNull(); // filled up to the last day
    expect(endsText([...staff], [e("d", "2027-01-08")], "2026-12-27", "2027-01-10")?.week).toBe("2027-01-04"); // its last two days are still empty
  });
  it("is silent while every role is planned past the 14 days, for a role without recent hours, a new branch and somebody of another branch", () => {
    expect(endsText(staff, [e("d", "2027-01-11")], T0)).toBeNull();
    expect(endsText(staff, [e("d", "2027-01-10")], T0)).toBeNull(); // 28 December to 10 January are the 14 days
    expect(endsText(staff, [e("d", "2027-01-09")], T0)?.day).toBe("2027-01-10");
    expect(endsText(staff, [e("d", "2027-01-31"), e("n", "2027-01-03", "2027-01-03")], T0)).toBeNull();
    expect(endsText(staff, [], T0)).toBeNull();
    expect(endsText(staff, [e("x", "2027-01-03")], T0)).toBeNull();
  });
  const week = [1, 2, 3, 4, 5]; // Monday to Friday
  it("a role is short only when its first empty day is one of the 14: not for a closed weekend, nor for a role that works on Wednesdays", () => {
    const doctor = e("d", "2027-01-15", "2026-12-28", week);
    expect(endsText(staff, [doctor], "2027-01-03", null, week)).toBeNull();
    expect(endsText(staff, [e("n", "2027-01-13", "2026-12-30", [3])], "2027-01-04")).toBeNull();
    expect(endsText(staff, [doctor, e("n", "2027-01-06", "2026-12-28", week)], "2027-01-03", null, week)).toEqual({ text: "Perawat baru terisi sampai Rab 6 Jan.", week: "2027-01-04", day: "2027-01-07" }); // the doctor can be booked
  });
  it("one shift far ahead does not hide that the roster ran out, and the sentence says from when patients can book again", () => {
    const two = [...staff, { id: "d2", roles: ["doctor"] }];
    const ended = e("d", "2027-01-08", "2026-12-28", week);
    const far = endsText(two, [ended, on("d2", ["2027-02-01"])], "2027-01-04", null, week);
    expect(far).toEqual({ text: "Jadwal Praktik terisi sampai Jum 8 Jan. Setelah itu pasien baru bisa booking lagi mulai Sen 1 Feb.", week: "2027-01-11", day: "2027-01-11" });
    expect(endsText(staff, [on("d", [...ended.dates, "2027-02-01"])], "2027-01-04", null, week)).toEqual(far); // the same person
    // the nurse stops on the 6th and is back on the 14th, the doctor stops on the 12th: patients can go on booking
    expect(endsText(staff, [e("d", "2027-01-12"), on("n", [...span("2026-12-28", "2027-01-06"), ...span("2027-01-14", "2027-02-10")])], "2027-01-04")?.text).toBe("Dokter baru terisi sampai Sel 12 Jan, perawat sampai Rab 6 Jan.");
  });
  it("no such stretch: a weekly day, a week the branch is closed, empty days that are over, six empty days", () => {
    const shut = (from: string, to: string) => span(from, to).map((date) => ({ date, from: null }));
    const wed = (...skip: string[]) => on("d", e("d", "2027-02-10", "2026-12-23", [3]).dates.filter((d) => !skip.includes(d)));
    const ask = (x: ReturnType<typeof on>, closed: { date: string; from: string | null }[] = [], opens: number[] = []) => endsText(staff, [x], "2027-01-04", null, opens, closed)?.day;
    expect(ask(wed())).toBeUndefined();
    expect(ask(wed("2027-01-13"))).toBe("2027-01-13"); // one Wednesday forgotten
    expect(ask(wed("2027-01-13"), shut("2027-01-11", "2027-01-15"))).toBeUndefined(); // the branch is closed then
    expect(ask(wed("2027-01-13"), [{ date: "2027-01-13", from: "13:00" }])).toBe("2027-01-13"); // closed for the afternoon only
    const holiday = on("d", [...span("2026-12-28", "2027-01-08"), ...span("2027-01-19", "2027-02-10")]); // empty 9 to 18 January
    expect(ask(holiday)).toBe("2027-01-09");
    expect(ask(holiday, shut("2027-01-09", "2027-01-18"))).toBeUndefined();
    expect(ask(holiday, shut("2027-01-10", "2027-01-17"))).toBeUndefined(); // two open days are no stretch
    expect(ask(e("d", "2027-01-08"), shut("2027-01-09", "2027-01-12"))).toBe("2027-01-13"); // really ended: the first open day
    expect(ask(e("d", "2027-01-08"), shut("2027-01-09", "2027-01-20"))).toBeUndefined();
    expect(ask(on("d", ["2026-12-22", ...span("2027-01-04", "2027-02-10")]))).toBeUndefined(); // the empty days are gone by
    expect(ask(on("d", [...span("2026-12-28", "2027-01-08"), ...span("2027-01-15", "2027-02-10")]))).toBeUndefined(); // 9 to 14 January
    expect(ask(e("d", "2027-01-03", "2026-12-20", [0]), [], week)).toBe("2027-01-04"); // worked on Sundays only and the branch no longer opens then
  });
});

describe("Ulangi Sampai", () => {
  let d1: P; let d2: P;
  beforeEach(async () => { [d1, d2] = [await person(A, "doctor", `dr. Ulang ${n}`, A.b1, A.b2), await person(A, "nurse", `Ners Ulang ${n}`, A.b1)]; });
  const plan = (rows: ShiftRow[], week = WEEK) => as(OWN, (db) => setWeek(db, A.b1, week, [...new Set(rows.map((r) => r.staffId))], rows));

  it("looking writes nothing; saving fills every week, leaves what stands there, leave and a closed day, and a second press adds nothing", async () => {
    await plan([work(d1.staffId, at(0, 0)), { ...work(d1.staffId, at(0, 0), "12:00", "13:00"), kind: "break" }, work(d1.staffId, at(0, 1)), work(d2.staffId, at(0, 2), "10:00", "18:00")]);
    await plan([work(d1.staffId, at(1, 0), "13:00", "20:00"), work(d1.staffId, at(1, 4), "08:00", "12:00")], at(1, 0)); // Monday is filled otherwise, and Friday has hours the source has not
    await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: d1.staffId, kind: "sick", from: at(2, 1), to: at(2, 1), reason: "Demam berdarah" }));
    await as(OWN, (db) => addClosure(db, A.b1, { date: at(3, 2), reason: "Fogging ruang" }));
    const before = await stored(d1.staffId, d2.staffId);
    const o = { to: at(3, 6), staff: [d1.staffId, d2.staffId] };
    const p = await look(MGR, o);
    expect(p).toMatchObject({ total: 6, clash: [], weeks: [{ copied: 2, kept: 1 }, { copied: 2, leave: 1 }, { copied: 2, closed: 1 }] });
    expect(JSON.stringify(p)).not.toContain("Demam");
    expect(await stored(d1.staffId, d2.staffId)).toEqual(before);
    expect((await ask(MGR, { ...o, save: true, seen: p.seen })).ok).toMatch(/^6 hari kerja diisi sampai /);
    const after = await stored(d1.staffId, d2.staffId);
    expect(after).toEqual([...before, `${at(1, 1)} 09:00-17:00 work`, `${at(1, 2)} 10:00-18:00 work`, `${at(2, 0)} 09:00-17:00 work`, `${at(2, 0)} 12:00-13:00 break`, `${at(2, 2)} 10:00-18:00 work`,
      `${at(3, 0)} 09:00-17:00 work`, `${at(3, 0)} 12:00-13:00 break`, `${at(3, 1)} 09:00-17:00 work`].sort());
    expect((await ask(MGR, { ...o, save: true, seen: p.seen })).ok).toBe("Tidak ada hari kosong yang perlu diisi.");
    expect(await stored(d1.staffId, d2.staffId)).toEqual(after);
  });
  it("a clash in the third week that the manager may not read names person and day, and saves no week at all; the tick leaves that day empty", async () => {
    await plan([work(d1.staffId, at(0, 0)), work(d2.staffId, at(0, 0))]);
    await as(OWN, (db) => setWeek(db, A.b2, at(3, 0), [d1.staffId], [work(d1.staffId, at(3, 0))]));
    const before = await stored(d1.staffId, d2.staffId);
    const o = { to: at(4, 6), staff: [d1.staffId, d2.staffId] };
    const r = await save(MGR, o);
    expect(r.error).toContain("Belum ada yang disimpan.");
    expect(r.plan?.clash).toEqual([expect.stringMatching(/^dr\. Ulang .*: sudah bertugas di cabang lain pada jam itu$/)]);
    expect(r.plan?.clash[0]).toContain(String(Number(at(3, 0).slice(8))));
    expect(r.plan?.clash[0]).not.toContain("UL2");
    expect(await stored(d1.staffId, d2.staffId)).toEqual(before);
    const again = await ask(MGR, { ...o, save: true, seen: r.plan!.seen, skip: r.plan!.left });
    expect(again.ok).toContain("7 hari kerja diisi");
    expect(again.ok).toContain("1 hari yang bentrok dibiarkan kosong");
    expect(await stored(d2.staffId)).toHaveLength(5);
  });
  it("who may read the other branch sees it beforehand with its name and hours, compared as moments over two time zones", async () => {
    // 17.00 WIB is 19.00 WIT: a shift there until 11.00 WIT ends at 09.00 WIB and does not meet, one until 12.00 does.
    await plan([work(d1.staffId, at(0, 0))]);
    await as(OWN, (db) => setWeek(db, A.b2, at(1, 0), [d1.staffId], [work(d1.staffId, at(1, 0), "08:00", "11:00")]));
    await as(OWN, (db) => setWeek(db, A.b2, at(2, 0), [d1.staffId], [work(d1.staffId, at(2, 0), "08:00", "12:00")]));
    const before = await stored(d1.staffId);
    const o = { to: at(2, 6), staff: [d1.staffId] };
    expect((await look(MGR12, o)).weeks.map((w) => [w.copied, w.clash])).toEqual([[1, 0], [1, 1]]); // the clashing day is never filled, so the sheet takes it off
    expect((await look(MGR12, o)).clash).toEqual([expect.stringMatching(/: sudah bertugas di UL2 08\.00–12\.00$/)]);
    expect((await save(MGR12, o)).error).toBe("Ada staf yang sudah bertugas di cabang lain. Belum ada yang disimpan. Centang “Biarkan hari yang bentrok kosong, isi yang lain” di bawah, lalu simpan lagi."); // names the box (A28-4)
    expect(await stored(d1.staffId)).toEqual(before);
    const shown = await look(MGR12, o);
    expect((await ask(MGR12, { ...o, save: true, skip: shown.left, seen: shown.seen })).ok).toMatch(/^1 hari kerja diisi/);
  });
  describe("leaving days empty covers the days that were shown, and no other", () => {
    const days = [0, 1, 2, 3, 4];
    const mon = (o: RepeatState) => o.plan!.clash.length;
    it("clashes in two weeks at a branch this person may not read are all named before any is left empty", async () => {
      await plan(days.map((d) => work(d1.staffId, at(0, d))));
      await as(OWN, (db) => setWeek(db, A.b2, at(1, 0), [d1.staffId], [work(d1.staffId, at(1, 0))]));
      await as(OWN, (db) => setWeek(db, A.b2, at(2, 0), [d1.staffId], days.map((d) => work(d1.staffId, at(2, d)))));
      const before = await stored(d1.staffId);
      const o = { to: at(3, 6), staff: [d1.staffId] };
      const r = await save(MGR, o);
      expect([r.ok, mon(r)]).toEqual([undefined, 6]);
      expect(await stored(d1.staffId)).toEqual(before);
      expect((await ask(MGR, { ...o, save: true, seen: r.plan!.seen, skip: r.plan!.left })).ok).toBe(`8 hari kerja diisi sampai ${dayLabel(at(3, 6))}. 6 hari yang bentrok dibiarkan kosong.`);
    });
    it("a clash that could be read beforehand does not stand for one that could not", async () => {
      const b3 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [A.tenantId, `UL3${n}`])).rows[0].id as string;
      await as(OWN, (db) => setHours(db, b3, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
      const d3 = await person(A, "doctor", `dr. Tiga ${n}`, A.b1, A.b2, b3);
      await plan([0, 1].map((d) => work(d3.staffId, at(0, d))));
      await as(OWN, (db) => setWeek(db, A.b2, at(1, 0), [d3.staffId], [work(d3.staffId, at(1, 0))]));
      await as(OWN, (db) => setWeek(db, b3, at(2, 0), [d3.staffId], [work(d3.staffId, at(2, 1))]));
      const before = await stored(d3.staffId);
      const o = { to: at(2, 6), staff: [d3.staffId] };
      const p = await look(MGR12, o);
      expect(p.clash).toHaveLength(1);
      for (const skip of [undefined, p.left]) {
        const r = await ask(MGR12, { ...o, save: true, seen: p.seen, skip });
        expect([r.ok, mon(r)], String(skip)).toEqual([undefined, 2]);
        expect(await stored(d3.staffId)).toEqual(before);
      }
    });
    it("a clash that came after the list was shown is shown first", async () => {
      await plan(days.map((d) => work(d1.staffId, at(0, d))));
      await as(OWN, (db) => setWeek(db, A.b2, at(1, 0), [d1.staffId], [work(d1.staffId, at(1, 0))]));
      const o = { to: at(3, 6), staff: [d1.staffId] };
      const first = await save(MGR, o);
      expect(mon(first)).toBe(1);
      for (const w of [2, 3]) await as(OWN, (db) => setWeek(db, A.b2, at(w, 0), [d1.staffId], [work(d1.staffId, at(w, 3))]));
      const before = await stored(d1.staffId);
      const r = await ask(MGR, { ...o, save: true, seen: first.plan!.seen, skip: first.plan!.left });
      expect([r.ok, mon(r)]).toEqual([undefined, 3]);
      expect(r.error).toContain("Belum ada yang disimpan.");
      expect(await stored(d1.staffId)).toEqual(before);
    });
    it("more than 100 clashing days are no list to agree to: nothing is saved and nothing is offered", async () => {
      const many = await Promise.all(Array.from({ length: 30 }, (_, i) => person(A, "nurse", `Ners Banyak ${i}`, A.b1, A.b2)));
      const week = (w: number) => many.flatMap((p) => [0, 1, 2, 3, 4, 5, 6].map((d) => work(p.staffId, at(w, d))));
      await plan(week(0));
      await as(OWN, (db) => setWeek(db, A.b2, at(1, 0), many.map((p) => p.staffId), week(1)));
      const r = await save(MGR, { to: at(1, 6), staff: many.map((p) => p.staffId) });
      expect(r).toMatchObject({ error: "Lebih dari 100 hari bentrok dengan cabang lain. Belum ada yang disimpan. Pilih tanggal akhir yang lebih dekat, atau tampilkan satu peran saja.", plan: undefined });
      expect(await stored(...many.map((p) => p.staffId))).toHaveLength(420);
      // whoever may read the other branch is told at the preview, before there is anything to agree to
      expect(await ask(MGR12, { to: at(1, 6), staff: many.map((p) => p.staffId) })).toMatchObject({ error: expect.stringContaining("Lebih dari 100 hari bentrok"), plan: undefined });
    });
    it("says how many days clashed when nothing else was left to fill", async () => {
      await plan([work(d1.staffId, at(0, 0))]);
      await as(OWN, (db) => setWeek(db, A.b2, at(1, 0), [d1.staffId], [work(d1.staffId, at(1, 0))]));
      const o = { to: at(1, 6), staff: [d1.staffId] };
      const r = await save(MGR, o);
      expect([r.error, willFill(r.plan!)]).toEqual(["Semua hari yang masih kosong bentrok dengan cabang lain, jadi tidak ada yang bisa diisi.", 0]); // asks for no box and offers no save
      expect((await ask(MGR, { ...o, save: true, seen: r.plan!.seen, skip: r.plan!.left })).ok).toBe("Tidak ada yang diisi: 1 hari bentrok dengan cabang lain dan dibiarkan kosong.");
    });
  });
  it("a branch that closes: names its last day, and says so when it closes before the first week", async () => {
    const t = await tenant();
    const own = await person(t, "owner", "Owner Tutup");
    const d = await person(t, "doctor", "dr. Tutup", t.b1);
    await as(own, (db) => setHours(db, t.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
    await as(own, (db) => setWeek(db, t.b1, WEEK, [d.staffId], [work(d.staffId, at(0, 0))]));
    const o = { branch: t.b1, to: at(4, 6), staff: [d.staffId] };
    await h.admin.query(`update branches set closes_on = $2 where id = $1`, [t.b1, at(0, 5)]);
    expect(await ask(own, o)).toMatchObject({ error: `Hari terakhir buka cabang ini ${dayLabel(at(0, 5))}, jadi tidak ada minggu yang bisa diisi.`, plan: undefined });
    await h.admin.query(`update branches set closes_on = $2 where id = $1`, [t.b1, at(2, 2)]);
    expect((await save(own, o)).ok).toBe(`2 hari kerja diisi sampai ${dayLabel(at(2, 2))}.`);
  });
  it("a colleague who saves between looking and saving is not overwritten: nothing is saved and the new outcome is shown", async () => {
    await plan([work(d1.staffId, at(0, 0)), work(d1.staffId, at(0, 1))]);
    const o = { to: at(2, 6), staff: [d1.staffId] };
    const p = await look(MGR, o);
    await plan([work(d1.staffId, at(1, 0), "14:00", "20:00")], at(1, 0));
    const before = await stored(d1.staffId);
    const r = await ask(MGR, { ...o, save: true, seen: p.seen });
    expect(r).toMatchObject({ error: expect.stringContaining("Jadwal baru saja berubah"), plan: { total: 3, weeks: [{ copied: 1, kept: 1 }, { copied: 2 }] } });
    expect(await stored(d1.staffId)).toEqual(before);
    expect((await ask(MGR, { ...o, save: true, seen: r.plan!.seen })).ok).toMatch(/^3 hari kerja/);
    expect(await stored(d1.staffId)).toContain(`${at(1, 0)} 14:00-20:00 work`);
    expect(await stored(d1.staffId)).not.toContain(`${at(1, 0)} 09:00-17:00 work`);
  });
  it("two presses at the same moment, and a week saved beside them, follow each other", async () => {
    await plan([work(d1.staffId, at(0, 0))]);
    const o = { to: at(3, 6), staff: [d1.staffId, d2.staffId] };
    const seen = (await look(MGR, o)).seen;
    const c = await signIn(MGR);
    const week = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b ?? "", branch: A.b1, week: at(1, 0), staff: d2.staffId, [`s_${d2.staffId}_${at(1, 3)}_starts`]: "10:00", [`s_${d2.staffId}_${at(1, 3)}_ends`]: "15:00", [`s_${d2.staffId}_${at(1, 3)}_was`]: "|||" })) week.set(k, v);
    const all = await Promise.all([ask(MGR, { ...o, save: true, seen }), ask(MGR, { ...o, save: true, seen }), saveWeekAction({}, week)]);
    expect(all.map((r) => r.error)).toEqual([undefined, undefined, undefined]);
    expect(await stored(d1.staffId)).toHaveLength(4);
    expect(await stored(d2.staffId)).toEqual([`${at(1, 3)} 10:00-15:00 work`]);
  });
  it("waits for a colleague whose save is still running, and then sees it", async () => {
    await plan([work(d1.staffId, at(0, 0))]);
    const o = { to: at(2, 6), staff: [d1.staffId] };
    const seen = (await look(MGR, o)).seen;
    let locked!: () => void; let asked!: () => void;
    const [holds, goOn] = [new Promise<void>((r) => { locked = r; }), new Promise<void>((r) => { asked = r; })];
    const colleague = as(OWN, async (db) => {
      await db.query(`select pg_advisory_xact_lock(hashtextextended('jadwal-staf:' || $1, 0))`, [A.b1]); // as saveWeekAction does first
      locked();
      await goOn;
      await setWeek(db, A.b1, at(1, 0), [d1.staffId], [work(d1.staffId, at(1, 0), "14:00", "20:00")]);
    });
    await holds;
    const second = ask(MGR, { ...o, save: true, seen });
    await new Promise((r) => setTimeout(r, 400)); // long enough to read the roster, were it not waiting
    asked();
    await colleague;
    expect((await second).error).toContain("Jadwal baru saja berubah");
    expect(await stored(d1.staffId)).toEqual([`${at(0, 0)} 09:00-17:00 work`, `${at(1, 0)} 14:00-20:00 work`]);
  });
  it("refuses another branch, another clinic and another role before it tells anything, and takes no staff from there", async () => {
    await plan([work(d1.staffId, at(0, 0))]);
    await as(OWN, (db) => setWeek(db, A.b2, WEEK, [d1.staffId], [work(d1.staffId, at(0, 3))]));
    await as(BOWN, (db) => setWeek(db, B.b1, WEEK, [BDOC.staffId], [work(BDOC.staffId, at(0, 0))]));
    const count = async () => (await h.admin.query(`select count(*)::int c from staff_shifts`)).rows[0].c as number;
    const before = await count();
    const o = { to: at(2, 6), staff: [d1.staffId, BDOC.staffId] };
    for (const [who, branch] of [[MGR, A.b2], [MGR, B.b1], [OWN, B.b1], [BOWN, A.b1], [FO, A.b1], [d1, A.b1]] as const) for (const save of [false, true]) {
      const r = await ask(who, { ...o, branch, save });
      expect(r.error, `${who.role} ${save}`).toBeTruthy();
      expect(r.plan, who.role).toBeUndefined();
    }
    expect(await count()).toBe(before);
    expect((await look(MGR, { ...o, staff: [BDOC.staffId] })).total).toBe(0);
    const read = async (p: P, branch: string) => { const c = await signIn(p); const f = new FormData(); for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b ?? "", branch, dari: WEEK })) f.set(k, v); return readWeekAction(f); };
    expect(await read(MGR, A.b1)).toMatchObject({ rows: expect.arrayContaining([work(d1.staffId, at(0, 0))]) });
    for (const [who, branch] of [[MGR, A.b2], [OWN, B.b1], [BOWN, A.b1], [FO, A.b1], [d1, A.b1]] as const) expect(Object.keys(await read(who, branch)), who.role).toEqual(["error"]);
  });
  it("refuses a day past the eighth week, a day inside the source week and a week that does not begin on Monday", async () => {
    for (const x of [{ to: at(9, 0) }, { to: at(0, 6) }, { to: "2026-02-30" }, { to: at(2, 0), week: at(0, 1) }]) expect((await ask(MGR, { staff: [d1.staffId], ...x })).error, JSON.stringify(x)).toBeTruthy();
    expect((await ask(MGR, { staff: [d1.staffId], to: at(8, 6) })).plan?.weeks).toHaveLength(8);
  });
});

describe("who reads it", () => {
  let t: T; let own: P; let mgr: P; let doc: P; let nur: P; let other: P;
  beforeAll(async () => {
    t = await tenant();
    [own, mgr, doc, nur, other] = [await person(t, "owner", "Owner Baca"), await person(t, "manager", "Manajer Baca", t.b1), await person(t, "doctor", "dr. Baca", t.b1, t.b2), await person(t, "nurse", "Ners Baca", t.b1), await person(t, "nurse", "Ners Cabang Dua", t.b2)];
    const now = mondayOf(today);
    for (const w of [0, 1]) await as(own, (db) => setWeek(db, t.b1, addDays(now, 7 * w), [doc.staffId, nur.staffId], [doc, nur].map((p) => work(p.staffId, addDays(now, 7 * w + 6 - w)))));
    await as(own, (db) => setWeek(db, t.b2, addDays(now, 21), [doc.staffId], [work(doc.staffId, addDays(now, 27))]));
    await as(own, (db) => setWeek(db, t.b2, now, [other.staffId], [work(other.staffId, addDays(now, 6))]));
    await as(own, (db) => addLeave(db, { branchId: t.b1, staffId: nur.staffId, kind: "sick", from: addDays(now, 12), to: addDays(now, 12), reason: "Operasi kecil" }));
  });
  it("the warning is the same on Jadwal Praktik and the manager's home, counts this branch only, and a closed branch has none", async () => {
    // Planned are Sunday and the Saturday after it. The days worked before this week, on every weekday, are written past the guard.
    await h.admin.query(`alter table staff_shifts disable trigger staff_shifts_guard`);
    await h.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) select $1, $2, s, d::date, '09:00', '17:00', 'work', $4 from unnest($5::uuid[]) s, generate_series($3::date - 14, $6::date - 1, interval '1 day') d`, [t.tenantId, t.b1, today, own.staffId, [doc.staffId, nur.staffId], mondayOf(today)]);
    await h.admin.query(`alter table staff_shifts enable always trigger staff_shifts_guard`);
    await signIn(mgr);
    const p = await loadJadwal({});
    if (p.kind !== "ok") throw new Error(p.kind);
    expect(p.ends).toMatchObject({ text: expect.stringMatching(/^Jadwal Praktik terisi sampai Sab .*\. Setelah itu pasien belum bisa booking\.$/), week: addDays(mondayOf(today), 7), day: addDays(mondayOf(today), 13) });
    const home = await as(mgr, (db) => rosterEndsAt(db, t.b1, today));
    expect(home).toEqual({ text: p.ends!.text, href: `/jadwal-staf?cabang=${t.b1}&minggu=${p.ends!.week}&hari=${p.ends!.day}` });
    expect(p.ends!.day >= p.ends!.week && p.ends!.day <= addDays(p.ends!.week, 6)).toBe(true);
    expect(await as(BOWN, (db) => rosterEndsAt(db, t.b1, today))).toBeUndefined();
    for (const ahead of [13, 14, 30]) { // the page and the home decide the same
      await h.admin.query(`update branches set closes_on = $2 where id = $1`, [t.b1, addDays(today, ahead)]);
      await signIn(mgr);
      const q = await loadJadwal({});
      const there = await as(mgr, (db) => rosterEndsAt(db, t.b1, today));
      expect(there?.text, String(ahead)).toBe(q.kind === "ok" ? q.ends?.text : "?");
      if (there) expect(there.href.slice(-10) <= addDays(today, ahead), there.href).toBe(true);
      expect(Boolean(there), String(ahead)).toBe(ahead >= 14);
    }
    await h.admin.query(`update branches set closes_on = null where id = $1`, [t.b1]);
    for (let n = 13; n <= 20; n++) await as(own, (db) => addClosure(db, t.b1, { date: addDays(mondayOf(today), n), reason: "Libur bersama" })); // every day of the 14 that is empty
    await signIn(mgr);
    expect(await loadJadwal({})).toMatchObject({ kind: "ok", ends: null });
    expect(await as(mgr, (db) => rosterEndsAt(db, t.b1, today))).toBeUndefined();
    await h.admin.query(`update branches set closes_on = $2, closed_at = now(), closed_by = $3 where id = $1`, [t.b1, today, own.staffId]);
    expect(await as(own, (db) => rosterEndsAt(db, t.b1, today))).toBeUndefined();
    await h.admin.query(`update branches set closed_at = null, closed_by = null, closes_on = null where id = $1`, [t.b1]);
  });
  it("the paper per role: nurses read Tidak bertugas, never leave or why; the paper for patients stays doctors only", async () => {
    await signIn(mgr);
    const minggu = addDays(mondayOf(today), 7);
    const paper = async (peran?: string) => { const x = await body(CetakPage({ searchParams: Promise.resolve({ minggu, semua: "1", ...(peran ? { peran } : {}) }) })); return words(x.slice(x.indexOf("<table"), x.indexOf("</table>"))); };
    expect(await paper()).toContain("dr. Baca");
    expect(await paper()).not.toContain("Ners Baca");
    const nurses = await paper("nurse");
    expect(nurses).toContain("Ners Baca");
    for (const no of ["dr. Baca", "Ners Cabang Dua", "Operasi", "Sakit", "sakit", "Cuti", "cuti", "Izin", "09.00"]) expect(nurses, no).not.toContain(no); // her only shift is on the day she is away
    expect(nurses).toContain("Tidak bertugas");
    const all = await paper("semua");
    for (const yes of ["dr. Baca", "Ners Baca", "Dokter", "Perawat"]) expect(all).toContain(yes);
    expect(all).not.toContain("Tidak praktik");
    expect(await body(CetakPage({ searchParams: Promise.resolve({ minggu, semua: "1", peran: "semua" }) }))).toMatch(/<tbody><tr><th scope="rowgroup"/);
    await signIn(nur);
    expect(await loadJadwalDokter({ minggu, peran: "semua" })).toMatchObject({ kind: "forbidden" });
  });
  it("Jadwal Saya goes on to the end of next month on request: own shifts of both branches in their own time, no colleague, no patient", async () => {
    await signIn(doc);
    const short = words(await body(SayaPage({ searchParams: Promise.resolve({}) })));
    expect(short).toContain("Lihat Sampai Akhir Bulan Depan");
    expect(short).not.toContain("WIT");
    const long = words(await body(SayaPage({ searchParams: Promise.resolve({ sampai: "bulan-depan" }) })));
    expect(long).toContain("09.00–17.00 WIT · UL2");
    expect(long).toMatch(/Jadwal Anda terisi sampai Minggu, \d+ \w+/);
    await signIn(nur);
    const nurse = words(await body(SayaPage({ searchParams: Promise.resolve({ sampai: "bulan-depan" }) })));
    expect(nurse).not.toContain("UL2");
    await signIn(BDOC);
    expect(words(await body(SayaPage({ searchParams: Promise.resolve({ sampai: "bulan-depan" }) })))).not.toContain("UL1 ·");
  });
});
