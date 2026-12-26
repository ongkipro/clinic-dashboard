// Closing a branch, its code and its history (0588, AU-people-settings-16 and -26): a last day stops new work after it, work left stops the closing, what is there stays, both can be undone;
// a manager, another clinic and the last open branch are refused; a code moves only while nothing carries it; the history says before and after.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommandError } from "../../src/lib/command";
import {
  addClosure, branchHistory, closeBranch, closingOf, createBranch, getBranch, isOpen, listBranches, planClosing, removeClosure, reopenBranch, setCode, setHours, setServices, upsertRoom, updateProfile,
} from "../../src/modules/org/branches/branches";
import { packageWorld } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
type P = import("../packages/package-world").P;
let AP: P; let k = 0;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${e.reason}` : (e as Error).message));
const fresh = () => w.as(w.OWN, (db) => createBranch(db, { code: `CL${++k}`, name: `Cabang Tutup ${k}`, timezone: "Asia/Jakarta" }));
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
const week = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }));
const history = (b: string) => w.as(w.OWN, (db) => branchHistory(db, b));

beforeAll(async () => { w = await packageWorld(); AP = await w.person(w.A, "admin_pusat"); }, 120_000);
afterAll(async () => { await w?.close(); });

describe("Tutup Cabang", () => {
  it("after the last day the branch takes no new appointment or shift; before it nothing changes; the plan can be taken back", async () => {
    const b = await fresh();
    await w.as(w.OWN, (db) => setHours(db, b, week));
    await w.as(w.OWN, (db) => updateProfile(db, b, { publish_from: new Date(Date.now() - 86_400_000).toISOString() }));
    expect(await why(w.as(w.OWN, (db) => planClosing(db, b, day(-1))))).toBe("ERR_INVALID_INPUT:last_day");
    for (let i = 0; i < 2; i++) await w.as(AP, (db) => planClosing(db, b, day(3))); // a double press
    expect(await w.as(w.OWN, (db) => getBranch(db, b))).toMatchObject({ closesOn: day(3), closedAt: null });
    const [{ until }] = await sql(`select (publish_until at time zone 'Asia/Jakarta')::text as until from branches where id = $1`, [b]);
    expect(until).toBe(`${day(4)} 00:00:00`);
    const at = (n: number) => new Date(`${day(n)}T10:00:00+07:00`);
    expect(await w.as(w.OWN, (db) => isOpen(db, b, at(3)))).toBe(true);
    expect(await w.as(w.OWN, (db) => isOpen(db, b, at(4)))).toBe(false);
    const shift = (n: number) => why(sql(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, '09:00', '12:00', 'work', $3)`, [w.A.tenantId, b, w.OWN.staffId, day(n)]));
    expect(await shift(3)).toBe("ok");
    expect(await shift(4)).toContain("branch_closed");
    await w.as(w.OWN, (db) => planClosing(db, b, null));
    expect(await sql(`select closes_on, publish_until from branches where id = $1`, [b])).toEqual([{ closes_on: null, publish_until: null }]);
    expect(await shift(4)).toBe("ok");
    const said = (await history(b)).filter((x) => x.section === "profile" && x.changes?.some((c) => c.key === "closes_on"));
    expect(said.map((x) => x.changes!.find((c) => c.key === "closes_on"))).toEqual([{ key: "closes_on", before: day(3), after: null }, { key: "closes_on", before: null, after: day(3) }]);
  });

  it("work left stops it and is named; finished, it closes once, takes no visit, keeps its rows, and opens again", async () => {
    const b = await fresh();
    const [{ id: visit }] = await sql(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $4, 'walk_in', $3) returning id`, [w.A.tenantId, b, w.OWN.staffId, await w.patient(w.A, w.A.b1)]);
    expect((await w.as(AP, (db) => closingOf(db, b))).left).toContainEqual({ kind: "visits", n: 1, after: 0, stops: true });
    expect(await why(w.as(AP, (db) => closeBranch(db, b)))).toBe("ERR_VERSION_CONFLICT:work_left");
    await w.h.admin.query(`alter table visits disable trigger user`);
    await sql(`update visits set closed_at = now(), closed_by = $2 where id = $1`, [visit, w.OWN.staffId]);
    await w.h.admin.query(`alter table visits enable trigger user`);
    for (let i = 0; i < 2; i++) await w.as(AP, (db) => closeBranch(db, b));
    const closed = (await w.as(w.OWN, (db) => getBranch(db, b)))!;
    expect(closed.closedAt).toBeInstanceOf(Date);
    expect(closed.closesOn).toBe(day(0));
    expect((await w.as(w.OWN, listBranches)).at(-1)?.closedAt).not.toBeNull(); // closed ones stand last
    expect((await history(b)).filter((x) => x.section === "closed")).toHaveLength(1);
    expect(await sql(`select count(*)::int as n from visits where branch_id = $1`, [b])).toEqual([{ n: 1 }]);
    expect(await why(sql(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) select tenant_id, branch_id, patient_id, 'walk_in', checked_in_by from visits where id = $1`, [visit]))).toContain("branch_closed");
    expect(await why(w.as(w.OWN, (db) => planClosing(db, b, day(5))))).toBe("ERR_VERSION_CONFLICT:already_closed");
    await w.as(w.OWN, (db) => reopenBranch(db, b));
    expect(await w.as(w.OWN, (db) => getBranch(db, b))).toMatchObject({ closedAt: null, closesOn: null });
  });

  it("a refund that waits stops it; cash still in the petty cash box or on its way to the bank is told and does not stop it", async () => {
    const b = await fresh();
    const left = async () => (await w.as(AP, (db) => closingOf(db, b))).left;
    expect(await left()).toEqual([]);
    const pt = await w.patient(w.A, w.A.b1);
    await w.h.admin.query(`set session_replication_role = replica; alter table refunds disable trigger user`); // the row alone: how a refund is asked for is in tests/cashier
    const refund = (await sql(`insert into refunds (tenant_id, branch_id, patient_id, amount, destination, state, delivered, reason, approval_id, requested_by, requested_as, command_key, cause, kind)
      values ($1, $2, $3, 50000, 'cash', 'requested', false, 'Pasien pindah kota', gen_random_uuid(), $4, 'owner', 'tutup-refund-1', 'patient', 'balance') returning id`, [w.A.tenantId, b, pt, w.OWN.staffId]))[0].id;
    expect(await left()).toEqual([{ kind: "refunds", n: 1, after: 0, stops: true }]);
    expect(await why(w.as(AP, (db) => closeBranch(db, b)))).toBe("ERR_VERSION_CONFLICT:work_left");
    await sql(`update refunds set state = 'failed', failure_code = 'withdrawn' where id = $1`, [refund]);
    await w.h.admin.query(`alter table refunds enable trigger user; set session_replication_role = default`);
    await sql(`insert into petty_cash_counts (id, tenant_id, branch_id, counted, book, reason, threshold, state, command_key, counted_by, counted_as, closed_at)
      values (gen_random_uuid(), $1, $2, 200000, null, null, null, 'start', 'tutup-kas-1', $3, 'owner', now())`, [w.A.tenantId, b, w.OWN.staffId]);
    expect(await left()).toEqual([{ kind: "money", n: 1, after: 0, stops: false }]);
    await w.as(AP, (db) => closeBranch(db, b));
    expect((await w.as(w.OWN, (db) => getBranch(db, b)))!.closedAt).toBeInstanceOf(Date);
  });

  it("refuses a manager, another clinic, and the last open branch", async () => {
    const b = await fresh();
    const M = await w.person(w.A, "manager", b);
    for (const act of [(db: never) => closingOf(db, b), (db: never) => planClosing(db, b, day(2)), (db: never) => closeBranch(db, b), (db: never) => reopenBranch(db, b), (db: never) => setCode(db, b, "XX9"), (db: never) => branchHistory(db, b)]) {
      expect(await why(w.as(M, act as never))).toMatch(/^ERR_FORBIDDEN/);
      const other = await why(w.as(w.BOWN, act as never).then((x) => (JSON.stringify(x) === "[]" ? Promise.reject(new CommandError("ERR_NOT_FOUND", "branch not found")) : x)));
      expect(other).toBe("ERR_NOT_FOUND:branch not found");
    }
    expect(await why(w.as(w.BOWN, async (db) => { const own = await listBranches(db); for (const x of own) await planClosing(db, x.id, day(2)); }))).toBe("ERR_VERSION_CONFLICT:last_branch");
  });
});

describe("the code of a branch", () => {
  it("is corrected while nothing carries it, never to one in use, and stays once a bill does", async () => {
    const b = await fresh(), other = await fresh();
    const { code } = (await w.as(w.OWN, (db) => getBranch(db, other)))!;
    expect(await why(w.as(w.OWN, (db) => setCode(db, b, code)))).toBe("ERR_VERSION_CONFLICT:code already used");
    expect(await why(w.as(w.OWN, (db) => setCode(db, b, "a b")))).toBe("ERR_INVALID_INPUT:code");
    await w.as(w.OWN, (db) => setCode(db, b, "bnr"));
    expect((await w.as(w.OWN, (db) => getBranch(db, b)))!.code).toBe("BNR");
    await w.as(w.OWN, (db) => updateProfile(db, b, { publish_from: new Date(Date.now() - 60_000).toISOString() })); // its public address carries it
    expect(await why(w.as(w.OWN, (db) => setCode(db, b, "BNX")))).toBe("ERR_VERSION_CONFLICT:code_in_use");
    expect(await why(sql(`update branches set code = 'BNX' where id = $1`, [b]))).toContain("code_in_use");
  });
});

describe("the history of a branch", () => {
  it("says what changed, before and after: hours by day, a removed holiday, rooms and services by name", async () => {
    const b = await fresh();
    await w.as(w.OWN, (db) => setHours(db, b, [{ weekday: 1, opens: "09:00", closes: "17:00" }]));
    await w.as(w.OWN, (db) => setHours(db, b, [{ weekday: 1, opens: "09:00", closes: "20:00" }, { weekday: 2, opens: "09:00", closes: "24:00" }]));
    const c = await w.as(w.OWN, (db) => addClosure(db, b, { date: day(9), reason: "Renovasi" }));
    await w.as(w.OWN, (db) => removeClosure(db, c));
    const room = await w.as(w.OWN, (db) => upsertRoom(db, b, { name: "Ruang A", kind: "treatment" }));
    await w.as(w.OWN, (db) => upsertRoom(db, b, { id: room, name: "Ruang Anggrek", kind: "treatment" }));
    await w.as(w.OWN, (db) => setServices(db, b, [w.facial]));
    await w.as(w.OWN, (db) => setServices(db, b, [w.facial])); // changes nothing, so it says nothing
    const h = await history(b);
    expect(h.map((x) => x.section)).toEqual(["services", "services", "rooms", "rooms", "closures", "closures", "hours", "hours", "created"]);
    expect(h[0].changes).toBeNull();
    expect(h[1].changes).toEqual([{ key: w.facial, before: null, after: expect.any(String) }]);
    expect(h[2].changes).toEqual([{ key: room, before: expect.objectContaining({ name: "Ruang A" }), after: expect.objectContaining({ name: "Ruang Anggrek" }) }]);
    expect(h[4].changes).toEqual([{ key: c, before: expect.objectContaining({ date: day(9), reason: "Renovasi" }), after: null }]);
    expect(h[6].changes).toEqual([{ key: "1", before: "09.00–17.00", after: "09.00–20.00" }, { key: "2", before: null, after: "09.00–24.00" }]);
    expect(await why(sql(`delete from branch_changes`))).not.toBe("ok");
  });
});
