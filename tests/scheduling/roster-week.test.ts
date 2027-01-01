// GAPS N06: "Salin Minggu Lalu" (fills the form, saves nothing, leaves days of leave empty), "Cetak Jadwal Dokter" (names and hours, never that
// somebody is on leave) and Daftar Tunggu at the active branch. Real PostgreSQL and the real pages; only the request layer is replaced. Synthetic data.
import { renderToStaticMarkup } from "react-dom/server";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

import { saveWeekAction } from "../../src/app/(app)/jadwal-staf/actions";
import CetakPage from "../../src/app/(app)/jadwal-staf/cetak/page";
import { loadJadwalDokter } from "../../src/app/(app)/jadwal-staf/cetak/data";
import { loadJadwal } from "../../src/app/(app)/jadwal-staf/data";
import { rosterRows } from "../../src/app/(app)/jadwal-staf/labels";
import { cellError, copyMessage, copyWeek, practiceHours } from "../../src/app/(app)/jadwal-staf/week-copy";
import { loadAppointments, loadWaitlist } from "../../src/app/(app)/jadwal/daftar/data";
import TungguPage from "../../src/app/(app)/jadwal/tunggu/page";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { addClosure, setHours } from "../../src/modules/org/branches/branches";
import { activeContext, renderedContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { addLeave, setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Jadwal Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("JW1"), b2: await br("JW2") };
}
async function person(t: T, role: Role, name: string, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`jw${++n}@klinik-sintetis.test`])).rows[0].id as string;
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
// The page's own server body: page() -> main -> Suspense -> Body.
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
const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const WEEK = plus(today, 14 - ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7)); // a Monday, wholly ahead
const DAYS = [0, 1, 2, 3, 4, 5, 6].map((i) => plus(WEEK, i));
const work = (staffId: string, date: string, starts = "09:00", ends = "17:00") => ({ staffId, date, starts, ends, kind: "work" as const });

let A: T; let B: T;
let OWN: P; let MGR: P; let FO: P; let FO2: P; let MGR12: P; let DOC: P; let DOC2: P; let NUR: P; let BOWN: P;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  [A, B] = [await tenant(), await tenant()];
  OWN = await person(A, "owner", "Owner Jadwal");
  MGR = await person(A, "manager", "Manajer Satu", A.b1);
  MGR12 = await person(A, "manager", "Manajer Dua Cabang", A.b1, A.b2);
  FO = await person(A, "fo_cashier", "Kasir Satu", A.b1);
  FO2 = await person(A, "fo_cashier", "Kasir Dua Cabang", A.b1, A.b2);
  DOC = await person(A, "doctor", "dr. Anggun", A.b1);
  DOC2 = await person(A, "doctor", "dr. Bima", A.b1);
  NUR = await person(A, "nurse", "Ners Citra", A.b1);
  BOWN = await person(B, "owner", "Owner Lain");
  await as(OWN, (db) => setHours(db, A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
  await as(MGR, (db) => setWeek(db, A.b1, plus(WEEK, -7), [DOC.staffId, DOC2.staffId, NUR.staffId], [
    ...[0, 1, 2].flatMap((i) => [work(DOC.staffId, plus(WEEK, i - 7)), { staffId: DOC.staffId, date: plus(WEEK, i - 7), starts: "12:00", ends: "13:00", kind: "break" as const }]),
    work(DOC2.staffId, plus(WEEK, -7)), work(NUR.staffId, plus(WEEK, -7), "10:00", "18:00"),
  ]));
  await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: DOC.staffId, kind: "sick", from: DAYS[1], to: DAYS[1], reason: "Demam berdarah" }));
}, 120_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

const input = (over: Partial<Parameters<typeof copyWeek>[0]> = {}) => ({
  staff: ["s"], days: DAYS, today, previous: [work("s", plus(WEEK, -7)), work("s", plus(WEEK, -6))], leave: [], closures: [], filled: () => false, ...over,
}) as Parameters<typeof copyWeek>[0];

describe("rosterRows (AU-front-20)", () => {
  it("puts the doctors first, a person once under the first of their roles, and one group without a heading", () => {
    const s = (id: string, ...roles: string[]) => ({ id, roles });
    const seen = (l: ReturnType<typeof s>[]) => rosterRows(l).map((r) => ("head" in r ? r.head : r.staff.id));
    const two = seen([s("n", "nurse"), s("d", "doctor"), s("both", "nurse", "doctor")]);
    expect(two.filter((x) => ["n", "d", "both"].includes(x))).toEqual(["d", "both", "n"]);
    expect(two).toHaveLength(5);
    expect(seen([s("d", "doctor")])).toEqual(["d"]);
  });
});

describe("copyWeek and practiceHours", () => {
  it("copies hours to the same weekday, and leaves a past day, a filled box, leave and a closed day alone, each with its word", () => {
    expect(Object.keys(copyWeek(input()).cells)).toEqual([`s|${DAYS[0]}`, `s|${DAYS[1]}`]);
    expect(copyWeek(input({ today: DAYS[1] })).copied).toBe(1);
    expect(copyWeek(input({ filled: (_s, d) => d === DAYS[0] }))).toMatchObject({ copied: 1, kept: 1 });
    expect(copyWeek(input({ leave: [{ staffId: "s", from: DAYS[0], to: DAYS[0] }] }))).toMatchObject({ copied: 1, leave: 1 });
    expect(copyWeek(input({ leave: [{ staffId: "s", from: DAYS[0], to: DAYS[0], cancelledAt: new Date() }] }))).toMatchObject({ copied: 2, leave: 0 });
    expect(copyWeek(input({ closures: [{ date: DAYS[0], from: null, until: null }] }))).toMatchObject({ copied: 1, closed: 1 });
    expect(copyWeek(input({ closures: [{ date: DAYS[0], from: "09:00", until: "10:00" }] })).copied).toBe(2); // closed for an hour is still a working day
    const gone = copyWeek(input({ until: { s: DAYS[0] } })); // the last working day is Monday
    expect(gone).toMatchObject({ copied: 1, gone: 1 });
    expect(copyMessage(gone)).toContain("1 hari setelah hari kerja terakhir dibiarkan kosong.");
    expect(copyMessage(copyWeek(input()))).toBe("2 hari kerja disalin dari minggu sebelumnya. Periksa dulu, lalu tekan Simpan Jadwal.");
    expect(copyMessage(copyWeek(input({ previous: [] })))).toBe("Tidak ada jam kerja yang bisa disalin dari minggu sebelumnya.");
  });
  it("hours on paper: without the break and a partial closure; a day off and a day of leave read the same", () => {
    const shifts = [work("s", WEEK), { staffId: "s", date: WEEK, starts: "12:00", ends: "13:00", kind: "break" as const }] as never;
    const on = (o: object) => practiceHours({ staffId: "s", date: WEEK, shifts, leave: [], closures: [], ...o });
    expect(on({})).toBe("09.00–12.00, 13.00–17.00");
    expect(on({ closures: [{ date: WEEK, from: "15:00", until: "20:00" }] })).toBe("09.00–12.00, 13.00–15.00");
    expect(on({ closures: [{ date: WEEK, from: null, until: null }] })).toBe("Klinik libur");
    expect(on({ leave: [{ staffId: "s", from: WEEK, to: WEEK }] })).toBe(on({ shifts: [] }));
    expect([on({ until: WEEK }), on({ until: plus(WEEK, -1) })]).toEqual([on({}), "Tidak praktik"]);
  });
});

describe("Salin Minggu Lalu on the roster", () => {
  it("the copy leaves the leave day empty, writes nothing by itself, and one Simpan stores it", async () => {
    const c = await signIn(MGR);
    const p = await loadJadwal({ minggu: WEEK });
    if (p.kind !== "ok") throw new Error(p.kind);
    expect(p.shifts).toEqual([]);
    const r = copyWeek({ staff: p.staff.map((s) => s.id), days: p.days, today: p.today, previous: p.previous, leave: p.leave, closures: p.closures, filled: () => false });
    expect(r).toMatchObject({ copied: 4, leave: 1, closed: 0, kept: 0 });
    expect(r.cells[`${DOC.staffId}|${DAYS[1]}`]).toBeUndefined();
    const stored = async () => (await h.admin.query(`select staff_id s, to_char(shift_date, 'YYYY-MM-DD') d, kind k from staff_shifts where branch_id = $1 and shift_date >= $2::date order by 2, 1, 3`, [A.b1, WEEK])).rows;
    expect(await stored()).toEqual([]);
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b ?? "", branch: A.b1, week: WEEK, key: crypto.randomUUID() })) f.set(k, v);
    for (const s of p.staff) f.append("staff", s.id);
    for (const [k, v] of Object.entries(r.cells)) { const [s, d] = k.split("|"); for (const [x, y] of Object.entries(v)) f.set(`s_${s}_${d}_${x}`, y); }
    expect(await saveWeekAction({}, f)).toMatchObject({ ok: expect.stringContaining("tersimpan") });
    const once = await stored();
    expect(once).toHaveLength(6); // four shifts and two breaks
    expect(once.some((x) => x.s === DOC.staffId && x.d === DAYS[1])).toBe(false);
    await saveWeekAction({}, f);
    expect(await stored()).toEqual(once);
  });
});

describe("two people plan the same week", () => {
  const W2 = plus(WEEK, 7);
  const day = (i: number) => plus(W2, i);
  type Box = { s: string; d: string; was: string; v: string }; // "starts|ends|bstart|bend"
  const save = async (p: P, boxes: Box[]) => {
    const c = await signIn(p);
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b ?? "", branch: A.b1, week: W2 })) f.set(k, v);
    for (const s of new Set(boxes.map((b) => b.s))) f.append("staff", s);
    for (const b of boxes) { b.v.split("|").forEach((x, i) => f.set(`s_${b.s}_${b.d}_${["starts", "ends", "bstart", "bend"][i]}`, x)); f.set(`s_${b.s}_${b.d}_was`, b.was); }
    return saveWeekAction({}, f);
  };
  const stored = async () => (await h.admin.query(`select staff_id || ' ' || to_char(shift_date, 'YYYY-MM-DD') || ' ' || to_char(starts, 'HH24:MI') || '-' || to_char(ends, 'HH24:MI') as x from staff_shifts where branch_id = $1 and shift_date between $2::date and $2::date + 6 and kind = 'work' order by 1`, [A.b1, W2])).rows.map((r) => r.x as string);
  const EMPTY = "|||", H9 = "09:00|17:00||", H10 = "10:00|18:00||", H11 = "11:00|19:00||";

  it("the second save keeps what the first one stored, for another person and for another day of the same person", async () => {
    const grid = (over: Record<string, string>) => [DOC, DOC2].flatMap((p) => [0, 1].map((i) => ({ s: p.staffId, d: day(i), was: EMPTY, v: over[`${p.staffId}|${i}`] ?? EMPTY })));
    expect((await save(MGR, grid({ [`${DOC.staffId}|0`]: H9 }))).ok).toContain("tersimpan");
    expect((await save(OWN, grid({ [`${DOC2.staffId}|0`]: H10, [`${DOC.staffId}|1`]: H10 }))).ok).toContain("tersimpan"); // drawn before the first save
    expect(await stored()).toEqual([`${DOC.staffId} ${day(0)} 09:00-17:00`, `${DOC.staffId} ${day(1)} 10:00-18:00`, `${DOC2.staffId} ${day(0)} 10:00-18:00`].sort());
    expect((await save(MGR, grid({}))).ok).toBe("Tidak ada jam yang berubah.");
  });
  it("hours the wrong way round are refused with the person and the day, and nothing of the week is stored", async () => {
    const before = await stored();
    const r = await save(MGR, [{ s: DOC.staffId, d: day(2), was: EMPTY, v: H9 }, { s: DOC2.staffId, d: day(3), was: EMPTY, v: "17:00|09:00||" }]);
    expect(r.error).toMatch(/Jam selesai harus setelah jam mulai\. Belum ada yang disimpan/);
    expect(r.error).toContain(String(Number(day(3).slice(8))));
    expect(await stored()).toEqual(before);
  });
  it("hours at another branch are named with the person, the day, the branch and its hours; without a right to that branch only the general sentence", async () => {
    await h.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, '15:00', '20:30', 'work', $5)`, [A.tenantId, A.b2, DOC2.staffId, day(4), MGR12.staffId]);
    const before = await stored();
    const box = [{ s: DOC2.staffId, d: day(4), was: EMPTY, v: H9 }];
    const r = await save(MGR12, box);
    expect(r.error).toMatch(/^dr\. Bima, .*: sudah bertugas di JW2 15\.00–20\.30\. Ubah dulu jadwalnya di cabang itu\. Belum ada yang disimpan\.$/);
    expect(r.values?.[`s_${DOC2.staffId}_${day(4)}_starts`]).toBe("09:00");
    expect((await save(MGR, box)).error).toBe("Staf ini sudah terjadwal di jam yang sama (di cabang ini atau cabang lain).");
    expect(await stored()).toEqual(before);
    await h.admin.query(`delete from staff_shifts where branch_id = $1 and staff_id = $2`, [A.b2, DOC2.staffId]);
  });
  it("one box that both changed is refused once with the colleague's hours, then replaced; clearing a box still works", async () => {
    const one = (was: string, v: string) => [{ s: DOC.staffId, d: day(0), was, v }];
    const before = await stored();
    const r = await save(OWN, one(EMPTY, H11));
    expect(r.error).toContain("dr. Anggun");
    expect(r.error).toContain("diubah orang lain menjadi 09.00–17.00");
    expect(r.values?.[`s_${DOC.staffId}_${day(0)}_starts`]).toBe("11:00");
    expect(await stored()).toEqual(before);
    expect((await save(OWN, one(H9, H11))).ok).toContain("tersimpan"); // drawn again over the colleague's hours
    // only the break moved: it is named, or the refusal would show the hours this person already sees
    expect((await save(MGR, one(H11, "11:00|19:00|13:00|14:00"))).ok).toContain("tersimpan");
    expect((await save(OWN, one(H11, H10))).error).toContain("menjadi 11.00–19.00, istirahat 13.00–14.00");
    expect((await save(MGR, one("11:00|19:00|13:00|14:00", H11))).ok).toContain("tersimpan");
    expect(await stored()).toContain(`${DOC.staffId} ${day(0)} 11:00-19:00`);
    expect((await save(MGR, one(H11, EMPTY))).ok).toContain("tersimpan");
    expect(await stored()).toEqual(before.filter((x) => !x.startsWith(`${DOC.staffId} ${day(0)}`)));
  });
});

describe("Cetak Jadwal Dokter", () => {
  it("prints names and hours of the doctors only, and never that somebody is on leave or why", async () => {
    await as(OWN, (db) => addClosure(db, A.b1, { date: DAYS[6], reason: "Fogging ruang" }));
    await signIn(MGR);
    const html = await body(CetakPage({ searchParams: Promise.resolve({ minggu: WEEK }) }));
    const paper = html.replace(/<ul class="[^"]*list-none[\s\S]*?<\/ul>/, ""); // the advice beside the sheet (FormGuide) stays on the screen
    for (const x of ["dr. Anggun", "dr. Bima", "09.00–12.00, 13.00–17.00", "Tidak praktik", "Klinik libur", "JW1"]) expect(html.replace(/<\/?span[^>]*>/g, "")).toContain(x);
    // a doctor without any hours this week stays off the paper and is named beside the tick; the tick puts them back (AU-front-20)
    await person(A, "doctor", "dr. Senggang", A.b1);
    const lean = await body(CetakPage({ searchParams: Promise.resolve({ minggu: WEEK }) }));
    expect(lean).toContain("Tidak ikut dicetak: dr. Senggang.");
    expect(lean.slice(lean.indexOf("<table"), lean.indexOf("</table>"))).not.toContain("dr. Senggang");
    const whole = await body(CetakPage({ searchParams: Promise.resolve({ minggu: WEEK, semua: "1" }) }));
    expect(whole.slice(whole.indexOf("<table"), whole.indexOf("</table>"))).toContain("dr. Senggang");
    for (const x of ["Ners Citra", "Demam", "Fogging", "sakit", "Sakit", "cuti", "Cuti", "izin"]) expect(paper).not.toContain(x);
  });
  it("refuses every role that does not write the roster; a manager keeps their own branch, another clinic reads its own", async () => {
    for (const p of [FO, DOC, NUR]) { await signIn(p); expect(await loadJadwalDokter({ minggu: WEEK }), p.role).toMatchObject({ kind: "forbidden" }); }
    await signIn(MGR);
    expect(await loadJadwalDokter({ cabang: A.b2, minggu: WEEK })).toMatchObject({ kind: "ok", branch: { id: A.b1 } });
    await signIn(BOWN);
    const other = await loadJadwalDokter({ cabang: A.b1, minggu: WEEK });
    if (other.kind !== "choose") throw new Error(other.kind); // a branch that is not theirs counts as none chosen: it asks, among their own only
    expect(other.branches.length).toBeGreaterThan(1);
    expect(await loadJadwalDokter({ cabang: other.branches[0].id, minggu: WEEK })).toMatchObject({ kind: "ok", doctors: [] });
    expect(JSON.stringify(other)).not.toContain(A.b1);
  });
});

it("under Semua Cabang a page of one branch asks which, and never opens the first one as if it were all", async () => {
  await signIn(OWN);
  const { loadAntrean } = await import("../../src/app/(app)/antrean/data");
  const { loadQueue } = await import("../../src/app/(app)/kasir/data");
  const { loadWaitlist } = await import("../../src/app/(app)/jadwal/daftar/data"); // nobody waits anywhere: no branch to open on
  const at = <T,>(name: string, load: (cabang?: string) => Promise<T>) => ({ name, load });
  for (const { name, load } of [at("jadwal staf", (cabang) => loadJadwal({ cabang })), at("daftar tunggu", (cabang) => loadWaitlist({ cabang })), at("antrean", (cabang) => loadAntrean({ cabang })), at("kasir", async (cabang) => { const d = await loadQueue(cabang); return d.kind === "ok" ? { ...d, branch: d.q.branch } : d; })]) {
    const p = await load();
    if (p.kind !== "choose") throw new Error(`${name} ${p.kind}`);
    expect(p.branches.map((b) => b.id)).toEqual(expect.arrayContaining([A.b1, A.b2]));
    expect(await load(A.b2), name).toMatchObject({ kind: "ok", branch: { id: A.b2 } });
  }
});

describe("an announced last working day, and an address typed by hand", () => {
  it("neither the copy nor the paper gives hours after the last day; the roster keeps what was stored", async () => {
    const x = await person(A, "doctor", "dr. Pamit", A.b1);
    await as(MGR, (db) => setWeek(db, A.b1, plus(WEEK, -7), [x.staffId], [0, 1, 2].map((i) => work(x.staffId, plus(WEEK, i - 7)))));
    await as(MGR, (db) => setWeek(db, A.b1, WEEK, [x.staffId], [0, 1, 2].map((i) => work(x.staffId, DAYS[i]))));
    await as(OWN, (db) => db.query(`select staff_end_membership_on($1, $2)`, [x.staffId, DAYS[1]]));
    await signIn(MGR);
    const p = await loadJadwal({ minggu: WEEK });
    if (p.kind !== "ok") throw new Error(p.kind);
    expect(p.staff.find((s) => s.id === x.staffId)?.until).toBe(DAYS[1]);
    expect(p.staff.find((s) => s.id === DOC.staffId)?.until).toBeNull();
    expect(p.shifts.filter((s) => s.staffId === x.staffId)).toHaveLength(3);
    const paper = await loadJadwalDokter({ minggu: WEEK });
    if (paper.kind !== "ok") throw new Error(paper.kind);
    expect(paper.doctors.find((d) => d.id === x.staffId)?.hours.slice(0, 3)).toEqual(["09.00–17.00", "09.00–17.00", "Tidak praktik"]);
    await as(OWN, (db) => db.query(`select staff_end_membership_withdraw($1)`, [x.staffId]));
  });
  it("a date that does not exist opens this week instead of an error", async () => {
    await signIn(MGR);
    for (const minggu of ["2026-13-45", "2026-02-30", "x"]) {
      const p = await loadJadwal({ minggu });
      expect(p.kind === "ok" && p.days.includes(p.today), minggu).toBe(true);
    }
    expect(await loadAppointments({ dari: "2026-13-45" })).toMatchObject({ kind: "ok", from: today });
  });
});

describe("Daftar Tunggu", () => {
  it("a cashier and a manager of two branches who ask for the other one get the active branch and the way to change it, not a refusal", async () => {
    for (const p of [FO2, MGR12]) {
      await signIn(p);
      expect(await loadWaitlist({ cabang: A.b2 }), p.role).toMatchObject({ kind: "ok", branch: { id: A.b1 }, others: true, branches: [{ id: A.b1 }] });
      const html = await body(TungguPage({ searchParams: Promise.resolve({ cabang: A.b2 }) }));
      expect(html).toContain("Daftar tunggu JW1, cabang yang sedang aktif.");
      expect(html).toContain('href="/saya/cabang"');
    }
    await signIn(FO);
    expect(await loadWaitlist({})).toMatchObject({ kind: "ok", others: false });
    await signIn(DOC);
    expect(await loadWaitlist({})).toMatchObject({ kind: "forbidden" });
  });
});

describe("hours that cannot be saved", () => {
  const cell = (starts: string, ends: string, bstart = "", bend = "") => ({ starts, ends, bstart, bend });
  it("the box says why; an empty box and a shift until midnight are fine", () => {
    for (const ok of [cell("", ""), cell("09:00", "17:00"), cell("09:00", "24:00", "12:00", "13:00"), cell("09:00", "17:00", "09:00", "17:00")]) expect(cellError(ok), JSON.stringify(ok)).toBeNull();
    for (const [v, why] of [[cell("17:00", "09:00"), /setelah jam mulai/], [cell("09:00", "09:00"), /setelah jam mulai/], [cell("09:00", ""), /jam mulai dan jam selesai/], [cell("", "", "12:00", "13:00"), /jam kerja dulu/],
      [cell("09:00", "17:00", "12:00", ""), /mulai dan selesai istirahat/], [cell("09:00", "17:00", "13:00", "12:00"), /setelah mulainya/], [cell("09:00", "17:00", "08:00", "09:30"), /di dalam jam kerja/]] as const) expect(cellError(v), JSON.stringify(v)).toMatch(why);
  });
});
