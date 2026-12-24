// q-market-6 (migration branch_targets): one sales target per branch and month. Progress is K3 as the dashboard gives it, per day the branch is still open (today
// included, closures out). Only the owner sets; the owner and the manager of the branch read. History stays. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice } from "../../src/modules/cashier/kasir/kasir";
import { SALES_BASIS, targetShare, targetWords } from "../../src/modules/commission/targets/branch-words";
import { branchTargets, setBranchTarget } from "../../src/modules/commission/targets/targets";
import { kpi } from "../../src/modules/reporting/dashboards/dashboards";
import { addDays, dayAt, key, type P, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
let item: string;
const month = () => dayAt().slice(0, 7);
const endOf = (m: string) => { const [y, x] = m.split("-").map(Number); return new Date(Date.UTC(y, x, 0)).toISOString().slice(0, 10); };
const nextMonth = () => addDays(endOf(month()), 1).slice(0, 7);
const lastMonth = () => addDays(`${month()}-01`, -1).slice(0, 7);
const set = (p: P, branch: string, amount: number, m = month(), k = key()) => w.as(p, (db) => setBranchTarget(db, k, branch, m, amount));
const read = (p: P, branchId?: string, m?: string) => w.as(p, (db) => branchTargets(db, { branchId, month: m }));
const q = async (sql: string, a: unknown[]) => (await w.h.admin.query(sql, a)).rows;
async function sale() {
  const pid = await w.patient(w.A, w.A.b1);
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
}

beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("BT-PKT", 3_000_000, [{ serviceItemId: w.facial, count: 2 }]);
}, 300_000);
afterAll(() => w?.close());

describe("target cabang", () => {
  it("no target is said, not Rp0; the owner sets, a new amount replaces it and the old one stays", async () => {
    const before = (await read(w.OWN))!;
    expect(before).toMatchObject({ month: month(), can_set: true, over: false });
    expect(before.rows.map((r) => r.branch_id).sort()).toEqual([w.A.b1, w.A.b2, w.A.b3].sort());
    expect(before.rows.every((r) => r.target === null && r.per_day === null)).toBe(true);
    expect(targetWords(before.rows[0], false)).toBe("Belum ada target");
    const k = key();
    const a = await set(w.OWN, w.A.b1, 10_000_000, month(), k);
    expect((await set(w.OWN, w.A.b1, 10_000_000, month(), k)).targetId).toBe(a.targetId);
    expect(await why(set(w.OWN, w.A.b1, 11_000_000, month(), k))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    await set(w.OWN, w.A.b1, 12_000_000);
    expect((await q(`select amount::bigint v, state from branch_targets where branch_id = $1 order by set_at`, [w.A.b1])).map((r) => [Number(r.v), r.state])).toEqual([[10_000_000, "superseded"], [12_000_000, "active"]]);
    await expect(w.h.admin.query(`delete from branch_targets where id = $1`, [a.targetId])).rejects.toThrow(/never deleted/);
    await expect(w.h.admin.query(`update branch_targets set amount = 1 where branch_id = $1`, [w.A.b1])).rejects.toThrow(/keeps its value/);
  });
  it("sales are K3 of the dashboard; what is left is shared over the days still open, a full closure out, a half day in", async () => {
    await sale();
    const k3 = await w.as(w.OWN, (db) => kpi(db, { kpi: "k3", from: `${month()}-01`, to: dayAt(), branchId: w.A.b1 }));
    await w.h.admin.query(`delete from branch_hours where branch_id = $1`, [w.A.b1]);
    const row = async () => (await read(w.OWN, w.A.b1))!.rows[0];
    expect(await row()).toMatchObject({ days_left: null, per_day: null });
    expect(targetWords(await row(), false)).toContain("Jam buka cabang belum diisi");
    for (let d = 0; d < 7; d++) await w.h.admin.query(`insert into branch_hours (tenant_id, branch_id, weekday, opens, closes) values ($1, $2, $3, '09:00', '20:00')`, [w.A.tenantId, w.A.b1, d]);
    const all = Math.round((Date.parse(endOf(month())) - Date.parse(dayAt())) / 86_400_000) + 1;
    const r = await row();
    expect(r).toMatchObject({ target: 12_000_000, actual: Number(k3.total), days_left: all, remaining: 12_000_000 - Number(k3.total) });
    expect(Number(k3.total)).toBeGreaterThan(0);
    expect(r.per_day! * all).toBeGreaterThanOrEqual(r.remaining!);
    expect((r.per_day! - 1) * all).toBeLessThan(r.remaining!);
    const close = (from: string | null, until: string | null) => w.h.admin.query(
      `insert into branch_closures (tenant_id, branch_id, closed_on, from_time, until_time, reason, created_by) values ($1, $2, $3, $4, $5, 'Renovasi', $6)`, [w.A.tenantId, w.A.b1, dayAt(), from, until, w.OWN.staffId]);
    await close("09:00", "12:00");
    expect((await row()).days_left).toBe(all);
    await w.h.admin.query(`delete from branch_closures where branch_id = $1`, [w.A.b1]);
    await close(null, null);
    expect((await row()).days_left).toBe(all - 1);
  });
  it("reached is said in words, never a negative remainder", async () => {
    await set(w.OWN, w.A.b1, 1_000_000);
    const r = (await read(w.MGR))!.rows[0];
    expect(r).toMatchObject({ remaining: 0, per_day: null });
    expect(targetWords(r, false)).toBe("Target tercapai");
    expect(targetShare(r)).toBe(100);
    expect(targetShare({ target: 1000, actual: 999 })).toBe(99);
    expect(targetShare({ target: 1000, actual: -50 })).toBe(0);
    expect(SALES_BASIS).toBe("Penjualan setelah diskon, tanpa PPN");
  });
  it("next month may be set, a month that is over may not", async () => {
    expect(await why(set(w.OWN, w.A.b1, 5_000_000, nextMonth()))).toBe("ok");
    expect((await read(w.OWN, w.A.b1, nextMonth()))!.rows[0]).toMatchObject({ target: 5_000_000, actual: 0 });
    expect(await why(set(w.OWN, w.A.b1, 5_000_000, lastMonth()))).toBe("ERR_VERSION_CONFLICT:month_over");
    expect(await read(w.OWN, w.A.b1, lastMonth())).toMatchObject({ can_set: false, over: true });
    for (const [a, m] of [[0, month()], [-1, month()], [5, "2026-13"]] as const) expect(await why(set(w.OWN, w.A.b1, a, m))).toMatch(/^ERR_INVALID_INPUT/);
  });
  it("a manager reads the own branch and sets nothing; FO, CS, BC, finance and another clinic get nothing", async () => {
    expect((await read(w.MGR))!.rows.map((r) => r.branch_id)).toEqual([w.A.b1]);
    expect((await read(w.MGR))!.can_set).toBe(false);
    expect(await why(read(w.MGR, w.A.b2))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(set(w.MGR, w.A.b1, 1))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.FO, w.BC, w.DOC, w.FIN, w.AU]) {
      expect(await why(read(p))).toMatch(/^ERR_FORBIDDEN/);
      expect((await w.as(p, (db) => db.query(`select count(*)::int n from branch_targets`))).rows[0].n).toBe(0);
    }
    expect(await why(read(w.BOWN, w.A.b1))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(set(w.BOWN, w.A.b1, 9_000_000))).toMatch(/^ERR_NOT_FOUND/);
    expect((await w.as(w.BOWN, (db) => db.query(`select count(*)::int n from branch_targets`))).rows[0].n).toBe(0);
    expect((await w.as(w.MGR2, (db) => db.query(`select count(*)::int n from branch_targets`))).rows[0].n).toBe(0);
  });
});
