// P18 review (migration package_repairs): what the first build left open. The BC's closing value of a past month stays what it was when a
// session is corrected later; unopened material that a stock count has already found is not added a second time; days that do not exist are
// refused with a reason; each person of a correction is told when it is their turn, the manager 14 days before a package ends; the room sees no
// price and the auditor no free text; and two people at once get one result.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publish } from "../../src/modules/catalog/catalog";
import { attributeSale } from "../../src/modules/commission/commission";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { saveItem } from "../../src/modules/inventory/stock";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { extendPackage, packageExtension, restorePackage } from "../../src/modules/packages/extension";
import { answerReversal, decideReversal, requestReversal, sessionReversal } from "../../src/modules/packages/reversal";
import { code, dayAt, key, type P, type PackageWorld, packageWorld, why } from "./package-world";

let w: PackageWorld;
let item: string;
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("P18-X", 5_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());

const bought = async () => {
  const pid = await w.patient(w.A, w.A.b1);
  return { pid, ...(await w.sell(w.FO, pid, item, 5_000_000)) };
};
const ask = (s: string, p: P = w.FO) => w.as(p, (db) => requestReversal(db, key(), s, "Sesi tercatat pada pasien RM 000999"));
const answer = (id: string, yes = true, un: { lineId: string; quantity: number }[] = [], p: P = w.DOC) => w.as(p, (db) => answerReversal(db, key(), id, yes, "Saya merawat pasien lain", un));
const decide = (id: string, yes = true, k = key()) => w.as(w.OWN, (db) => decideReversal(db, k, id, yes, yes ? null : "Bukti belum cukup"));
const closeVisit = (v: string) => w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by, payment = 'done' where id = $1`, [v]);
const expire = async (pkg: string) => {
  await w.setEnd(pkg, `${dayAt(-1)} 12:00:00`);
  await runPackageExpiryScan(w.worker);
  expect((await w.pkgRow(pkg)).state).toBe("expired");
};
const now = async () => (await w.h.admin.query(`select clock_timestamp()::text t`)).rows[0].t as string;
const told = async (type: string, subject: string) => (await w.h.admin.query(
  `select recipient_role as role, recipient_staff_id as staff, branch_id as branch from notifications where type = $1 and subject_id = $2 order by created_at, recipient_role`, [type, subject])).rows;

describe("money of the past stays as it was", () => {
  it("the closing value of the BC: the window before the correction keeps its number, the correction takes the session off on its own day", async () => {
    const s = await bought();
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId, reason: "BC lupa dipilih saat bayar" }));
    const value = async (from: string, to: string) => Number((await w.h.admin.query(`select target_closing_value($1, $2, $3::timestamptz, $4::timestamptz) v`, [w.A.tenantId, w.BC.staffId, from, to])).rows[0].v);
    const start = "2020-01-01";
    expect(await value(start, "2100-01-01")).toBe(5_000_000);
    const e = await w.perform(s.pid, s.pkg);
    await closeVisit(e.visit);
    await expire(s.pkg);
    const before = await now();
    expect(await value(start, before)).toBe(1_000_000); // sold 5, one performed, four back to the balance
    const { reversalId } = await ask(e.sessionId);
    await answer(reversalId);
    await decide(reversalId);
    expect(await value(start, before)).toBe(1_000_000);
    expect(await value(start, "2100-01-01")).toBe(0);
  });
  it("corrected first and closed after: the value leaves once", async () => {
    const s = await bought();
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId, reason: "BC lupa dipilih saat bayar" }));
    const all = async () => Number((await w.h.admin.query(`select target_closing_value($1, $2, '2020-01-01', '2100-01-01') v`, [w.A.tenantId, w.BC.staffId])).rows[0].v);
    const base = await all();
    const a = await w.perform(s.pid, s.pkg); const b = await w.perform(s.pid, s.pkg);
    const { reversalId } = await ask(a.sessionId);
    await answer(reversalId);
    await decide(reversalId);
    expect(await all()).toBe(base); // the money is still in the package
    await closeVisit(b.visit);
    await expire(s.pkg);
    expect(await w.balance(s.pid)).toBe(4_000_000);
    expect(await all()).toBe(base - 4_000_000);
  });
});

describe("unopened material goes back once", () => {
  it("a stock count of the room after the treatment already found it: the correction leaves the stock alone and says so", async () => {
    const cat = (await w.as(w.OWN, (db) => publish(db, { kind: "material", code: "P18-X1" }, { name: "Ampul Uji", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    const serum = (await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "ampul", storage: "ruang", highValue: false, active: true } as never))).itemId;
    const main = (await w.h.admin.query(`select id from depots where branch_id = $1 and is_default`, [w.A.b1])).rows[0].id;
    const roomId = (await w.h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang X', 'treatment') returning id`, [w.A.tenantId, w.A.b1])).rows[0].id;
    const room = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Depot X", kind: "ruang", roomId }))).depotId;
    await w.as(w.PH, (db) => receiveCosted(db, key(), null, { itemId: serum, batchNo: "X-1", expiry: dayAt(300), quantity: "50", reason: "stok_awal", unitCost: 1_000 }));
    const held = async () => Number((await w.h.admin.query(`select coalesce(sum(quantity), 0) q from batch_holdings where depot_id = $1 and item_id = $2`, [room, serum])).rows[0].q);
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg, w.FO, w.DOC, { itemId: serum, quantity: "5", roomDepotId: room, fromDepotId: main });
    const { reversalId } = await ask(e.sessionId);
    const line = (await w.as(w.DOC, (db) => sessionReversal(db, e.sessionId))).materials[0];
    expect(line.recounted).toBe(false);
    await answer(reversalId, true, [{ lineId: line.line_id, quantity: 2 }]);
    // the count: 2 found where the book says 0
    const batch = (await w.h.admin.query(`select batch_id from batch_holdings where depot_id = $1 and item_id = $2`, [room, serum])).rows[0].batch_id;
    const c = (await w.h.admin.query(`insert into stock_counts (tenant_id, branch_id, blind, started_by, started_as) values ($1, $2, true, $3, 'pharmacist') returning id`, [w.A.tenantId, w.A.b1, w.PH.staffId])).rows[0].id;
    await w.h.admin.query(`insert into stock_count_lines (tenant_id, branch_id, count_id, item_id, batch_id, depot_id, system_qty) values ($1, $2, $3, $4, $5, $6, 0)`, [w.A.tenantId, w.A.b1, c, serum, batch, room]);
    await w.h.admin.query(`update stock_count_lines set counted_qty = 2, counted_at = clock_timestamp(), counted_by = $2 where count_id = $1`, [c, w.PH.staffId]);
    await w.h.admin.query(`select stock_move_depot($1, $2, $3, 'adjust', 2, 'Opname ruang', 'stock_count', $4, $5, 'pharmacist', null)`, [w.A.tenantId, batch, room, c, w.PH.staffId]);
    expect(await held()).toBe(2);
    expect((await w.as(w.OWN, (db) => sessionReversal(db, e.sessionId))).materials[0]).toMatchObject({ unopened: 2, recounted: true });
    await decide(reversalId);
    expect(await held()).toBe(2);
    expect((await w.sessions(s.pkg))[0].state).toBe("reversed");
  });
});

describe("days that cannot be", () => {
  it("a date that does not exist, a wrong form, a span longer than any package: refused with the reason, nothing written", async () => {
    const s = await bought();
    const lost = (from: string, until: string) => why(w.as(w.MGR, (db) => extendPackage(db, key(), s.pkg, { kind: "clinic", from, until, reason: "Alat rusak" })));
    for (const [a, b] of [["2026-02-30", "2026-03-02"], ["2026-13-01", "2026-13-02"], ["0000-00-00", "0000-00-00"], ["", ""], [dayAt(0), dayAt(-1)]]) expect(await lost(a, b), a).toBe("ERR_INVALID_INPUT:lost_days");
    await w.backdate(s.pkg, 1500);
    await w.setEnd(s.pkg, `${dayAt(5)} 10:00:00`);
    expect(await lost(dayAt(-1400), dayAt(0))).toBe("ERR_INVALID_INPUT:lost_days");
    expect((await w.h.admin.query(`select count(*)::int c from package_extensions where package_id = $1`, [s.pkg])).rows[0].c).toBe(0);
  });
});

describe("two people at once", () => {
  it("two extensions, two restores, two decisions: one of each", async () => {
    const s = await bought();
    const ext = await Promise.all([w.MGR, w.OWN].map((p) => why(w.as(p, (db) => extendPackage(db, key(), s.pkg, { kind: "patient", days: 5, reason: "Alasan pasien" })))));
    expect(ext.sort()).toEqual(["ERR_VERSION_CONFLICT:already_extended", "ok"]);
    const e = await w.perform(s.pid, s.pkg);
    const { reversalId } = await ask(e.sessionId);
    await answer(reversalId);
    expect((await Promise.all([why(decide(reversalId)), why(decide(reversalId))])).sort()).toEqual(["ERR_VERSION_CONFLICT:reversal_decided", "ok"]);
    expect((await w.sessions(s.pkg)).filter((x) => x.state === "available")).toHaveLength(5);
    const r = await bought();
    await w.backdate(r.pkg, 60);
    await expire(r.pkg);
    const x = { from: dayAt(-20), until: dayAt(-11), reason: "Cabang tutup", sessions: 5, value: 5_000_000 };
    expect((await Promise.all([w.MGR, w.OWN].map((p) => why(w.as(p, (db) => restorePackage(db, key(), r.pkg, x)))))).sort()).toEqual(["ERR_VERSION_CONFLICT:already_restored", "ok"]);
    expect(await w.balance(r.pid)).toBe(0);
  });
});

describe("everyone hears when it is their turn", () => {
  it("request to the performer, confirmation to the owner, the answer to the one who asked, the record to the doctor", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg);
    const { reversalId } = await ask(e.sessionId);
    expect(await told("session_reversal_asked", e.sessionId)).toEqual([{ role: null, staff: w.DOC.staffId, branch: w.A.b1 }]);
    await answer(reversalId);
    expect(await told("session_reversal_confirmed", e.sessionId)).toEqual([{ role: "owner", staff: null, branch: w.A.b1 }]);
    expect(await told("session_reversal_done", e.sessionId)).toEqual([]);
    await decide(reversalId);
    expect(await told("session_reversal_done", e.sessionId)).toEqual([{ role: null, staff: w.FO.staffId, branch: w.A.b1 }]);
    expect(await told("session_reversal_record", e.sessionId)).toEqual([{ role: null, staff: w.DOC.staffId, branch: w.A.b1 }]);
  });
  it("the answer got lost and the same key is sent again: one request, one answer, one notice of each", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg);
    const [k1, k2, k3] = [key(), key(), key()];
    const send = () => w.as(w.FO, (db) => requestReversal(db, k1, e.sessionId, "Salah pasien"));
    const { reversalId } = await send();
    expect((await send()).reversalId).toBe(reversalId);
    const reply = () => w.as(w.DOC, (db) => answerReversal(db, k2, reversalId, true, "Bukan pasien saya", []));
    expect([await reply(), await reply()]).toEqual(["confirmed", "confirmed"]);
    expect(await decide(reversalId, true, k3)).toEqual(await decide(reversalId, true, k3));
    for (const t of ["asked", "confirmed", "done", "record"]) expect(await told(`session_reversal_${t}`, e.sessionId), t).toHaveLength(1);
    expect((await w.h.admin.query(`select count(*)::int c from package_session_reversals where session_id = $1`, [e.sessionId])).rows[0].c).toBe(1);
  });
  it("a denial goes back to the one who asked; a performer who left is replaced by the facility head", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg);
    const a = await ask(e.sessionId, w.MGR);
    await answer(a.reversalId, false);
    expect(await told("session_reversal_done", e.sessionId)).toEqual([{ role: null, staff: w.MGR.staffId, branch: w.A.b1 }]);
    expect(await told("session_reversal_confirmed", e.sessionId)).toEqual([]);
    const gone = await w.person(w.A, "doctor", w.A.b1);
    await w.h.admin.query(`delete from staff_branches where staff_role_id in (select id from staff_roles where staff_id = $1)`, [gone.staffId]);
    await w.h.admin.query(`delete from staff_roles where staff_id = $1`, [gone.staffId]);
    await w.h.admin.query(`alter table treatment_executions disable trigger all`);
    await w.h.admin.query(`update treatment_executions set performer_staff_id = $2 where id = $1`, [e.executionId, gone.staffId]);
    await w.h.admin.query(`alter table treatment_executions enable trigger all`);
    await ask(e.sessionId);
    expect((await told("session_reversal_asked", e.sessionId)).at(-1)).toEqual({ role: "facility_head", staff: null, branch: w.A.b1 });
  });
  it("the manager of the selling branch is told once, 14 days before the last day, and again after an extension", async () => {
    const s = await bought(); const far = await bought(); const used = await bought();
    await w.setEnd(s.pkg, `${dayAt(14)} 10:00:00`);
    await w.setEnd(far.pkg, `${dayAt(16)} 10:00:00`);
    await w.setEnd(used.pkg, `${dayAt(3)} 10:00:00`);
    await w.h.admin.query(`alter table package_sessions disable trigger package_sessions_guard`);
    await w.h.admin.query(`update package_sessions set state = 'closed' where package_id = $1`, [used.pkg]); // nothing left to use
    await w.h.admin.query(`alter table package_sessions enable always trigger package_sessions_guard`);
    await runPackageExpiryScan(w.worker); await runPackageExpiryScan(w.worker);
    expect(await told("package_ending", s.pkg)).toEqual([{ role: "manager", staff: null, branch: w.A.b1 }]);
    expect([await told("package_ending", far.pkg), await told("package_ending", used.pkg)]).toEqual([[], []]);
    await w.as(w.MGR, (db) => extendPackage(db, key(), s.pkg, { kind: "patient", days: 30, reason: "Pasien dinas luar kota" }));
    await runPackageExpiryScan(w.worker);
    expect(await told("package_ending", s.pkg)).toHaveLength(1);
    await w.setEnd(s.pkg, `${dayAt(10)} 10:00:00`);
    await runPackageExpiryScan(w.worker);
    expect(await told("package_ending", s.pkg)).toHaveLength(2);
  });
});

describe("who reads what of a correction", () => {
  it("the treatment room sees no price, the auditor no free text, the cashier side both", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg);
    const { reversalId } = await ask(e.sessionId);
    await answer(reversalId);
    const get = (p: P) => w.as(p, (db) => sessionReversal(db, e.sessionId));
    expect(await get(w.DOC)).toMatchObject({ value: null, request: { reason: expect.stringContaining("RM 000999") } });
    expect(await get(w.AU)).toMatchObject({ value: 1_000_000, request: { reason: null, answer: null } });
    expect(await get(w.OWN)).toMatchObject({ value: 1_000_000, request: { reason: expect.stringContaining("RM 000999"), answer: "Saya merawat pasien lain" } });
    await decide(reversalId);
    expect((await get(w.DOC)).request).toMatchObject({ state: "approved", amount: null, to: "package" });
  });
  it("a package that does not exist opens nothing", async () => {
    expect(await code(w.as(w.MGR, (db) => packageExtension(db, crypto.randomUUID())))).toBe("ERR_NOT_FOUND");
  });
});
