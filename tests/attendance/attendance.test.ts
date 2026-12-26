// Kehadiran (PF-1, PR-48, migration 0480): Datang and Pulang on the server's clock, the place proved by the code of a paired screen that changes every
// minute, laid against the roster and the leave, corrected by the manager with a reason. The real commands run on an earlier clock that moves forward
// (scripts/demo/clock.ts, inside this file's own database), so a whole week can be lived through.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { attendanceList, type Correction, correctAttendance, markAttendance, myAttendance, pairScreen, revokeScreen, screenFeed } from "../../src/modules/attendance/attendance";
import { type AttendanceRow, minutesOf, perPerson } from "../../src/modules/attendance/days";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { addLeave, setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { type DemoClock, installDemoClock } from "../../scripts/demo/clock";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let clock: DemoClock; let n = 0;
type T = { tenantId: string; b1: string; b2: string; b3: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Kehadiran Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string, tz: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
  return { tenantId, b1: await br("K1", "Asia/Jakarta"), b2: await br("K2", "Asia/Makassar"), b3: await br("K3", "Asia/Jakarta") };
}
async function person(t: T, role: Role, name: string, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`hadir${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const bs = WIDE.includes(role) ? [] : branches.length ? branches : [t.b1];
  for (const b of bs) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: bs[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();

// The week of the story: a Monday about two weeks back. `at(2, "22:05")` is Wednesday of that week at K1.
const MON = (() => { const d = new Date(Date.now() - 16 * 86_400_000); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
const day = (k: number) => new Date(Date.parse(`${MON}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
const at = (k: number, hhmm: string, zone = "+07:00") => Date.parse(`${day(k)}T${hhmm}${hhmm.length === 5 ? ":00" : ""}${zone}`);
const hm = (d: Date | null, tz = "Asia/Jakarta") => d && new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);

const code = async (token: string) => (await screenFeed(app, token))!.code;
const mark = async (p: P, kind: "in" | "out", token: string, k = key()) => { const c = await code(token); return as(p, (db) => markAttendance(db, k, kind, c)); };
const rowsOf = async (p: P, branch: string, from: number, to = from, staff?: P) => (await as(p, (db) => attendanceList(db, branch, day(from), day(to), staff?.staffId ?? null))).rows;
const fix = (p: P, c: Partial<Correction> & { staffId: string; branchId: string; date: string }, k = key()) =>
  as(p, (db) => correctAttendance(db, k, { id: null, came: null, left: null, reason: "Lupa menekan", ...c }));
const short = (r: AttendanceRow) => [r.status, r.late, r.open, r.forgot, r.corrected];

let A: T; let B: T; let OWN: P; let AP: P; let MGR: P; let MGR2: P; let FIN: P; let NIA: P; let DEW: P; let DOC: P; let bOWN: P; let bNIA: P;
let K1: string; let K2: string; let kB: string; // the tokens of the screens
const work = (p: P, k: number, starts: string, ends: string): ShiftRow => ({ staffId: p.staffId, date: day(k), starts, ends, kind: "work" });

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  clock = await installDemoClock(owner, day(-7));
  await clock.to(at(-1, "18:00")); // Sunday evening before the week
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner", "Rina Owner"); AP = await person(A, "admin_pusat", "Sari Pusat"); FIN = await person(A, "finance", "Fitri Keuangan");
  MGR = await person(A, "manager", "Maya Manajer", A.b1, A.b3); MGR2 = await person(A, "manager", "Budi Manajer", A.b2);
  NIA = await person(A, "therapist", "Nia Terapis", A.b1); DEW = await person(A, "nurse", "Dewi Perawat", A.b1, A.b2); DOC = await person(A, "doctor", "dr. Tara", A.b1);
  bOWN = await person(B, "owner", "Owner Lain"); bNIA = await person(B, "therapist", "Terapis Lain", B.b1);
}, 300_000);
afterAll(async () => { await clock?.remove().catch(() => {}); await app?.end(); await owner?.end(); await h?.close(); });

describe("the screen of a branch", () => {
  it("is paired by Owner, Admin Pusat and the manager of the branch; the link is given once; the code changes every minute and is nowhere stored", async () => {
    const k = key();
    const first = await as(MGR, (db) => pairScreen(db, k, A.b1, "Meja depan"));
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    K1 = first.token!;
    expect(await as(MGR, (db) => pairScreen(db, k, A.b1, "Meja depan"))).toMatchObject({ id: first.id, token: null, replayed: true });
    K2 = (await as(MGR2, (db) => pairScreen(db, key(), A.b2, "Loket K2"))).token!;
    kB = (await as(bOWN, (db) => pairScreen(db, key(), B.b1, "Layar lain"))).token!;
    expect(await why(as(MGR, (db) => pairScreen(db, key(), A.b2, "Bukan cabangku")))).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN)/);
    for (const p of [NIA, FIN, DOC]) expect(await why(as(p, (db) => pairScreen(db, key(), A.b1, "Bukan peranku")))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(MGR, (db) => pairScreen(db, key(), A.b1, "x")))).toBe("ERR_INVALID_INPUT:label");
    const f = (await screenFeed(app, K1))!;
    expect(f).toMatchObject({ branch: "K1", timezone: "Asia/Jakarta" });
    expect(f.code).toMatch(/^\d{6}$/);
    expect(f.until - f.now).toBeGreaterThan(0); expect(f.until - f.now).toBeLessThanOrEqual(60_000);
    expect(await screenFeed(app, K1.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toBeNull();
    expect(await screenFeed(app, "x")).toBeNull();
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1`, [first.id])).rows.map((r) => r.reason_code)).toEqual(["attendance_screen_paired"]);
    const seen = JSON.stringify((await h.admin.query(`select * from attendance_screens`)).rows);
    expect([seen.includes(K1), seen.includes(f.code)]).toEqual([false, false]);
  });
});

describe("a week at the clinic", () => {
  it("Monday: Datang in time, a double press, an old code, the code of another branch, a late doctor within and beyond the tolerance", async () => {
    // Nia works Monday and a night from Wednesday 22.00 to Thursday 06.00; Dewi Monday at K1 and Tuesday at K2 (WITA); the doctor Monday to Wednesday.
    await as(MGR, (db) => setWeek(db, A.b1, MON, [NIA.staffId, DOC.staffId, DEW.staffId], [
      work(NIA, 0, "09:00", "17:00"), work(NIA, 2, "22:00", "24:00"), work(NIA, 3, "00:00", "06:00"),
      work(DOC, 0, "10:00", "14:00"), work(DOC, 1, "10:00", "14:00"), work(DOC, 2, "10:00", "14:00"), work(DEW, 0, "09:00", "17:00"),
    ]));
    await as(MGR2, (db) => setWeek(db, A.b2, MON, [DEW.staffId], [work(DEW, 1, "09:00", "17:00")]));
    await clock.to(at(0, "08:49"));
    const old = await code(K1);
    await clock.to(at(0, "08:51:05"));
    expect(await as(NIA, (db) => markAttendance(db, key(), "in", old))).toEqual({ ok: false, reason: "attendance_code" }); // two minutes later
    expect(await mark(NIA, "in", K2)).toEqual({ ok: false, reason: "attendance_code" }); // she does not work at K2
    expect(await mark(NIA, "in", kB)).toEqual({ ok: false, reason: "attendance_code" }); // another clinic
    const last = await code(K1);
    await clock.to(at(0, "08:52:01"));
    const k = key();
    const came = await as(NIA, (db) => markAttendance(db, k, "in", last)); // the minute before still counts: she needed a moment to type
    expect(came).toMatchObject({ ok: true, kind: "in", branch: "K1", timezone: "Asia/Jakarta" });
    expect(await as(NIA, (db) => markAttendance(db, k, "in", last))).toEqual(came); // the same press again
    expect(await why(mark(NIA, "in", K1))).toBe("ERR_VERSION_CONFLICT:attendance_just_now");
    expect(await why(mark(NIA, "out", K1))).toBe("ERR_VERSION_CONFLICT:attendance_just_now"); // the finger still on the same place
    await clock.to(at(0, "08:55"));
    expect(await why(mark(NIA, "in", K1))).toBe("ERR_VERSION_CONFLICT:attendance_in");
    expect((await h.admin.query(`select count(*)::int as n from staff_attendance where staff_id = $1`, [NIA.staffId])).rows[0].n).toBe(1);
    expect(await why(mark(DOC, "out", K1))).toBe("ERR_VERSION_CONFLICT:attendance_not_in");
    // 09.05: Dewi's shift has begun, nobody saw her; the doctor's has not
    await clock.to(at(0, "09:05"));
    expect((await rowsOf(MGR, A.b1, 0)).map((r) => [r.staff, r.status])).toEqual([["Nia Terapis", "present"], ["Dewi Perawat", "missing"], ["dr. Tara", "upcoming"]]);
    await clock.to(at(0, "09:10:40"));
    await mark(DEW, "in", K1); // ten minutes: within the tolerance
    await clock.to(at(0, "10:11"));
    await mark(DOC, "in", K1); // eleven
    expect((await rowsOf(MGR, A.b1, 0)).map((r) => [r.staff, r.status, r.late])).toEqual([["Nia Terapis", "present", 0], ["Dewi Perawat", "present", 10], ["dr. Tara", "late", 11]]);
  });

  it("two devices at once make one Datang; Pulang moves with a later press; a forgotten Pulang shows and does not stop the next day", async () => {
    await clock.to(at(0, "14:02"));
    await mark(DOC, "out", K1);
    await clock.to(at(0, "14:20"));
    await mark(DOC, "out", K1); // she went back for her bag: the last one counts
    const c = await code(K1);
    const extra = await person(A, "bc", "Wulan BC", A.b1); // no roster: an extra stay
    const both = await Promise.all([1, 2].map(() => why(as(extra, (db) => markAttendance(db, key(), "in", c)))));
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT:attendance_just_now", "ok"]);
    await clock.to(at(0, "17:03"));
    await mark(NIA, "out", K1);
    const rows = await rowsOf(MGR, A.b1, 0);
    expect(rows.map((r) => [r.staff, r.status, hm(r.came), hm(r.left), r.stays.length, r.stays[0].entries.length])).toEqual([
      ["Nia Terapis", "present", expect.stringMatching(/08:52$/), expect.stringMatching(/17:03$/), 1, 2], ["Dewi Perawat", "present", expect.stringMatching(/09:10$/), null, 1, 1],
      ["dr. Tara", "late", expect.stringMatching(/10:11$/), expect.stringMatching(/14:20$/), 1, 3], ["Wulan BC", "extra", expect.stringMatching(/14:20$/), null, 1, 1]]);
    expect(rows[1]).toMatchObject({ open: true, forgot: false });
    await clock.to(at(0, "21:01")); // Dewi's shift is over for four hours
    expect((await rowsOf(MGR, A.b1, 0, 0, DEW)).map(short)).toEqual([["present", 10, true, true, false]]);
    expect((await as(DEW, (db) => myAttendance(db, day(0), day(0)))).last).toBeNull(); // nothing to close now: tomorrow begins with Datang
  });

  it("Tuesday at a branch in WITA: the hours, the day and the correction are on the clock of the branch", async () => {
    await clock.to(at(1, "09:04", "+08:00"));
    expect(await mark(DEW, "in", K2)).toMatchObject({ ok: true, branch: "K2", timezone: "Asia/Makassar" });
    const [tue] = await rowsOf(MGR2, A.b2, 1);
    expect([tue.status, tue.late, tue.date, hm(tue.came, "Asia/Makassar")?.slice(-5)]).toEqual(["present", 4, day(1), "09:04"]);
    await clock.to(at(1, "17:30", "+08:00"));
    await mark(DEW, "out", K2);
    await fix(MGR2, { id: tue.stays[0].id, staffId: DEW.staffId, branchId: A.b2, date: day(1), came: "09:04", left: "17:00", reason: "Pulang jam 17, menunggu jemputan" });
    const [after] = await rowsOf(MGR2, A.b2, 1);
    expect([hm(after.came, "Asia/Makassar")?.slice(-5), hm(after.left, "Asia/Makassar")?.slice(-5), after.corrected, minutesOf(after)]).toEqual(["09:04", "17:00", true, 476]);
    expect(after.came).toEqual(tue.came); // an hour that was not changed keeps its seconds
    // the older entries stay, with who and why
    expect(after.stays[0].entries.map((e) => [e.by, e.as, e.reason, e.corrected])).toEqual([[null, null, null, false], [null, null, null, false], ["Budi Manajer", "manager", "Pulang jam 17, menunggu jemputan", true]]);
    // the doctor of Tuesday at K1 never came
    expect((await rowsOf(MGR, A.b1, 1)).map((r) => [r.staff, r.status])).toEqual([["dr. Tara", "absent"]]);
  });

  it("a shift over midnight is one shift of the day it began", async () => {
    await clock.to(at(2, "18:00"));
    expect((await rowsOf(MGR, A.b1, 2)).map((r) => [r.staff, r.status, hm(r.starts)?.slice(-5), hm(r.ends)?.slice(-5)])).toEqual([["dr. Tara", "absent", "10:00", "14:00"], ["Nia Terapis", "upcoming", "22:00", "06:00"]]);
    await clock.to(at(2, "22:25"));
    await mark(NIA, "in", K1);
    await clock.to(at(3, "00:30"));
    expect((await rowsOf(MGR, A.b1, 2, 3, NIA)).map((r) => [r.date, ...short(r)])).toEqual([[day(2), "late", 25, true, false, false]]);
    expect((await as(NIA, (db) => myAttendance(db, day(3), day(3)))).last).toMatchObject({ date: day(2), branch: "K1", left: null });
    await clock.to(at(3, "06:10"));
    await mark(NIA, "out", K1);
    const [night] = await rowsOf(MGR, A.b1, 2, 3, NIA);
    expect([night.date, minutesOf(night), night.early, night.open]).toEqual([day(2), 465, 0, false]);
    expect(await rowsOf(MGR, A.b1, 3, 3, NIA)).toEqual([]); // Thursday has no shift of its own
    // a correction of the night: 21.55 is before midnight, 00.20 is after it
    await fix(MGR, { id: night.stays[0].id, staffId: NIA.staffId, branchId: A.b1, date: day(2), came: "21:55", left: "06:10", reason: "Datang jam 21.55, layar mati" });
    let [fixed] = await rowsOf(MGR, A.b1, 2, 3, NIA);
    expect([hm(fixed.came), fixed.status, minutesOf(fixed)]).toEqual([hm(new Date(at(2, "21:55"))), "present", 495]);
    await fix(MGR, { id: night.stays[0].id, staffId: NIA.staffId, branchId: A.b1, date: day(2), came: "00:20", left: "06:10", reason: "Sebenarnya datang lewat tengah malam" });
    [fixed] = await rowsOf(MGR, A.b1, 2, 3, NIA);
    expect([hm(fixed.came), fixed.status, fixed.late]).toEqual([hm(new Date(at(3, "00:20"))), "late", 140]);
  });

  it("the tolerance of the day counts, not the one of today; leave is laid beside the roster", async () => {
    await clock.to(at(3, "08:00"));
    await as(MGR, (db) => setWeek(db, A.b1, day(0), [DOC.staffId, NIA.staffId], [work(NIA, 3, "00:00", "06:00"), work(DOC, 4, "10:00", "14:00"), work(NIA, 4, "09:00", "17:00"), work(NIA, 5, "09:00", "17:00")]));
    await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: DOC.staffId, kind: "sick", from: day(4), to: day(4), reason: "Demam" }));
    await as(MGR, (db) => db.query(`select setting_set('SET-50', $1, '0'::jsonb, now(), 'Tanpa toleransi', false)`, [A.b1]));
    expect((await rowsOf(MGR, A.b1, 0, 0, DEW)).map((r) => [r.status, r.late, r.tolerance])).toEqual([["present", 10, 10]]);
    await clock.to(at(4, "09:01:30"));
    await mark(NIA, "in", K1);
    const fri = await rowsOf(MGR, A.b1, 4);
    expect(fri.map((r) => [r.staff, r.status, r.leave, r.late, r.tolerance])).toEqual([["Nia Terapis", "late", null, 1, 0], ["dr. Tara", "leave", "sick", 0, 0]]);
  });
});

describe("who reads what", () => {
  it("everybody only their own; the manager her branch; finance without the kind of leave and without the reasons", async () => {
    const mine = await as(NIA, (db) => myAttendance(db, day(0), day(6)));
    expect(new Set(mine.rows.map((r) => r.staffId))).toEqual(new Set([NIA.staffId]));
    expect(mine.screens).toBe(1);
    for (const p of [NIA, DOC, DEW]) expect(await why(rowsOf(p, A.b1, 0))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(rowsOf(MGR2, A.b1, 0))).toMatch(/^ERR_NOT_FOUND/);
    const list = await as(FIN, (db) => attendanceList(db, A.b1, day(0), day(6)));
    expect(list.screens).toEqual([]); // not her work
    expect(list.rows.filter((r) => r.leave).map((r) => r.leave)).toEqual(["away"]);
    expect(list.rows.filter((r) => r.corrected).length).toBeGreaterThan(0);
    expect(list.rows.flatMap((r) => r.stays.flatMap((s) => s.entries.map((e) => e.reason))).filter(Boolean)).toEqual([]);
    const text = JSON.stringify(list);
    for (const secret of ["sick", "Demam", "layar mati"]) expect(text, secret).not.toContain(secret);
    expect(await why(as(OWN, (db) => attendanceList(db, A.b1, day(0), day(80))))).toBe("ERR_INVALID_INPUT:dates");
  });

  it("another clinic learns and changes nothing", async () => {
    const stay = (await rowsOf(OWN, A.b1, 0, 0, NIA))[0].stays[0].id;
    expect(await why(rowsOf(bOWN, A.b1, 0))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(fix(bOWN, { id: stay, staffId: NIA.staffId, branchId: A.b1, date: day(0), came: "09:00" }))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(fix(bOWN, { staffId: NIA.staffId, branchId: B.b1, date: day(0), came: "09:00" }))).toMatch(/^ERR_NOT_FOUND/);
    expect(await mark(bNIA, "in", K1)).toEqual({ ok: false, reason: "attendance_code" });
    const screen = (await as(MGR, (db) => attendanceList(db, A.b1, day(0), day(0)))).screens[0].id;
    expect(await why(as(bOWN, (db) => revokeScreen(db, key(), screen)))).toMatch(/^ERR_NOT_FOUND/);
    expect((await as(bNIA, (db) => myAttendance(db, day(0), day(6)))).rows).toEqual([]);
  });
});

describe("a correction", () => {
  it("needs a reason and the right person; is told to the person; the same one twice is refused, the same press answered", async () => {
    await clock.to(at(4, "10:00"));
    const [dew] = await rowsOf(MGR, A.b1, 0, 0, DEW);
    const c = { id: dew.stays[0].id, staffId: DEW.staffId, branchId: A.b1, date: day(0), came: "09:10", left: "17:00" };
    for (const reason of ["", " a "]) expect(await why(fix(MGR, { ...c, reason }))).toBe("ERR_INVALID_INPUT:reason");
    for (const p of [NIA, DEW, FIN]) expect(await why(fix(p, c))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(fix(MGR2, c))).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN)/);
    const k = key();
    const id = (await fix(MGR, c, k)).id;
    expect(await fix(MGR, c, k)).toEqual({ id, replayed: true });
    expect(await why(fix(MGR, c))).toBe("ERR_VERSION_CONFLICT:attendance_same");
    const [after] = await rowsOf(MGR, A.b1, 0, 0, DEW);
    expect([...short(after), after.stays[0].entries.length]).toEqual(["present", 10, false, false, true, 2]);
    const told = (await as(DEW, (db) => notifications(db, { limit: 50 }))).filter((x) => x.type === "attendance_corrected");
    expect(told.map((x) => x.subjectId)).toContain(id);
    expect((await as(NIA, (db) => notifications(db, { limit: 50 }))).filter((x) => x.subjectId === id)).toEqual([]);
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1`, [id])).rows.map((r) => r.reason_code)).toEqual(["attendance_corrected"]);
  });

  it("answers a day without any record: came after all, or not there; one answer each", async () => {
    const day1 = { staffId: DOC.staffId, branchId: A.b1, date: day(1) };
    await fix(MGR, { ...day1, came: null, reason: "Tidak datang tanpa kabar" });
    expect((await rowsOf(MGR, A.b1, 1)).map(short)).toEqual([["absent", 0, false, false, true]]);
    expect(await why(fix(AP, { ...day1, came: null, reason: "Kedua kali" }))).toBe("ERR_VERSION_CONFLICT:attendance_overlap");
    await fix(MGR, { staffId: DOC.staffId, branchId: A.b1, date: day(2), came: "10:05", left: "14:00", reason: "Lupa menekan, ada di ruang" });
    expect((await rowsOf(MGR, A.b1, 2, 2, DOC)).map(short)).toEqual([["present", 5, false, false, true]]);
    expect(await why(fix(MGR, { staffId: DOC.staffId, branchId: A.b1, date: day(2), came: "13:00", left: "15:00" }))).toBe("ERR_VERSION_CONFLICT:attendance_overlap");
    expect(await why(fix(MGR, { ...day1, came: null, left: "14:00" }))).toBe("ERR_INVALID_INPUT:attendance_came");
    expect(await why(fix(MGR, { staffId: DOC.staffId, branchId: A.b1, date: day(4), came: "11:00" }))).toBe("ERR_INVALID_INPUT:attendance_future");
    expect(await why(fix(MGR, { staffId: DOC.staffId, branchId: A.b1, date: day(5), came: "10:00" }))).toBe("ERR_INVALID_INPUT:attendance_date");
    expect(await why(fix(MGR, { staffId: DOC.staffId, branchId: A.b1, date: day(-100), came: "10:00" }))).toBe("ERR_INVALID_INPUT:attendance_date");
    expect(await why(fix(MGR, { staffId: DOC.staffId, branchId: A.b3, date: day(0), came: "10:00" }))).toMatch(/^ERR_NOT_FOUND/); // she does not work there
  });

  it("nobody corrects their own day, except the Owner, who has nobody above", async () => {
    await clock.to(at(4, "12:00"));
    await mark(MGR, "in", K1);
    const own = (await rowsOf(MGR, A.b1, 4, 4, MGR))[0];
    const c = { id: own.stays[0].id, staffId: MGR.staffId, branchId: A.b1, date: day(4), came: "09:00", reason: "Datang lebih pagi" };
    expect(await why(fix(MGR, c))).toBe("ERR_FORBIDDEN:own_attendance");
    expect(await why(fix(AP, c))).toBe("ok");
    await mark(OWN, "in", K1); // somebody without a branch may record at any branch
    const mine = (await rowsOf(OWN, A.b1, 4, 4, OWN))[0];
    expect(await why(fix(OWN, { id: mine.stays[0].id, staffId: OWN.staffId, branchId: A.b1, date: day(4), came: "11:00", reason: "Datang jam 11" }))).toBe("ok");
  });

  it("history cannot be changed or deleted, by no direct statement either", async () => {
    for (const sql of [`update attendance_entries set came_at = now()`, `delete from attendance_entries`, `delete from staff_attendance`, `truncate attendance_entries`, `update attendance_screens set token_hash = repeat('0', 64)`])
      expect(await why(h.admin.query(sql)), sql).toMatch(/^raw:/);
    for (const t of ["attendance_entries", "staff_attendance", "attendance_screens"]) expect(await why(as(OWN, (db) => db.query(`select * from ${t}`))), t).toBe("raw:42501");
  });
});

describe("guessing and revoking", () => {
  it("no function reads the whole Log Audit to look at its last minutes (0640: a volatile clock in the condition keeps the index out)", async () => {
    const slow = await h.admin.query(`select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'public\\.audit_events e\\M' and prosrc ~ '\\me\\.at >=? clock_timestamp\\(\\)'`);
    expect(slow.rows).toEqual([]);
  });

  it("ten wrong codes stop the person for a while, not the colleague", async () => {
    await clock.to(at(5, "08:55"));
    for (let i = 0; i < 10; i++) expect(await as(NIA, (db) => markAttendance(db, key(), "in", "00000"))).toEqual({ ok: false, reason: "attendance_code" });
    expect(await mark(NIA, "in", K1)).toEqual({ ok: false, reason: "attendance_codes" }); // even the right one
    expect(await mark(DEW, "in", K1)).toMatchObject({ ok: true });
    await clock.to(at(5, "09:06"));
    expect(await mark(NIA, "in", K1)).toMatchObject({ ok: true });
    expect((await h.admin.query(`select count(*)::int as n from audit_events where staff_id = $1 and reason_code = 'attendance_code_refused' and at > $2`, [NIA.staffId, new Date(at(5, "08:00"))])).rows[0].n).toBe(10);
  });

  it("a revoked screen shows nothing and its code counts no more; a later shift is not held against anybody", async () => {
    const screen = (await as(MGR, (db) => attendanceList(db, A.b1, day(5), day(5)))).screens[0].id;
    const c = await code(K1);
    for (const p of [NIA, FIN]) expect(await why(as(p, (db) => revokeScreen(db, key(), screen)))).toMatch(/^ERR_FORBIDDEN/);
    const k = key();
    await as(MGR, (db) => revokeScreen(db, k, screen));
    expect(await why(as(MGR, (db) => revokeScreen(db, k, screen)))).toBe("ok"); // the same press
    expect(await why(as(AP, (db) => revokeScreen(db, key(), screen)))).toBe("ERR_VERSION_CONFLICT:already_revoked");
    expect(await screenFeed(app, K1)).toBeNull();
    expect(await as(DOC, (db) => markAttendance(db, key(), "in", c))).toEqual({ ok: false, reason: "attendance_code" });
    await as(MGR, (db) => setWeek(db, A.b1, day(0), [DOC.staffId], [work(DOC, 6, "10:00", "14:00")]));
    await clock.to(at(6, "15:00"));
    expect(await rowsOf(MGR, A.b1, 6)).toEqual([]);
    expect((await as(MGR, (db) => attendanceList(db, A.b1, day(6), day(6)))).since).toBe(day(-1));
  });
});

describe("the month of a person", () => {
  it("adds up what the rows say", async () => {
    const all = await rowsOf(OWN, A.b1, 0, 6);
    const people = Object.fromEntries(perPerson(all).map((p) => [p.staff, p]));
    expect(people["dr. Tara"]).toMatchObject({ shifts: 4, attended: 2, late: 1, lateMinutes: 11, absent: 1, leave: 1, extra: 0 });
    expect(people["Nia Terapis"]).toMatchObject({ shifts: 4, attended: 4, late: 3, lateMinutes: 140 + 1 + 6, absent: 0 });
    expect(people["Wulan BC"]).toMatchObject({ shifts: 0, attended: 0, extra: 1, forgot: 1 });
    for (const p of perPerson(all)) expect(p.shifts, p.staff).toBe(p.attended + p.absent + p.leave);
    // somebody who came and has not left yet is counted by herself, not as no hours; a forgotten Pulang is something else
    const come = (o: object) => perPerson([{ ...all[0], staffId: "x", status: "present", stays: [], came: new Date(), left: null, open: true, forgot: false, ...o }])[0];
    expect([come({}).here, come({ forgot: true }).here, come({ open: false, left: new Date() }).here, come({}).minutes]).toEqual([1, 0, 0, 0]);
    expect(people["dr. Tara"].minutes).toBe(all.filter((r) => r.staff === "dr. Tara").reduce((s, r) => s + minutesOf(r), 0));
  });
});
