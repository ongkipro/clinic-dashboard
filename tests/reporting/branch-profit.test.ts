// Laba per Cabang (PF-4, 0526; Scenario PR-79 result of a branch): every month and branch is compared with ledger_report of the same month and branch, to the rupiah.
// Expenses are recorded and reversed by the real commands; the other bookings are journal entries of the posting function. Synthetic data (MIG-2).
import type { ProfitRow } from "../../src/modules/reporting/profit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
process.env.DEPLOY_ENV = "local";
const { recordExpense, reverseExpense, saveExpenseCategory } = await import("../../src/modules/expenses/expenses");
const { CommandError } = await import("../../src/lib/command");
const { resolveContext } = await import("../../src/modules/org/identity");
const { branchProfit, clinicWide, missing, monthsOf, profitOf, statement, unmarked } = await import("../../src/modules/reporting/profit");
const { asked, loadProfit, monthTable, yearTable } = await import("../../src/app/(app)/laporan/laba-cabang/data");
const { GET } = await import("../../src/app/(app)/laporan/laba-cabang/unduh/route");
const { dayAt, key, packageWorld } = await import("../packages/package-world");
type P = import("../packages/package-world").P;

let w: Awaited<ReturnType<typeof packageWorld>>;
let AUD: P; let BOWN: P; let salary: string; let rent: string; let ads: string; let power: string;
const now = dayAt().slice(0, 7);
const back = (n: number) => { const [y, m] = now.split("-").map(Number); return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7); };
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const entry = (kind: string, date: string, lines: [string, string | null, number, number][]) =>
  sql(`select ledger_post($1, 'auto', $2, 'TestPosted', $3, uuid_generate_v7(), null, $4, (select jsonb_agg(jl(x->>0, (x->>1)::uuid, (x->>2)::bigint, (x->>3)::bigint)) from jsonb_array_elements($5::jsonb) x), 'Uji', null, null)`,
    [w.A.tenantId, `test:${key()}`, kind, date, JSON.stringify(lines)]);
const book = (id: string, reversed = false) => sql(`select ledger_rule_expense($1, $2, $3, null)`, [w.A.tenantId, id, reversed]);
async function spend(branch: string, categoryId: string, amount: number, date: string) {
  const { expenseId } = await w.as(w.FIN, (db) => recordExpense(db, key(), branch, { categoryId, businessDate: date, amount, funding: "bank", description: "Biaya uji" } as never));
  await book(expenseId);
  return expenseId;
}
const ledger = async (month: string, branch: string | null) => {
  const last = new Date(Date.parse(`${month}-28T00:00:00Z`) + 4 * 86_400_000); last.setUTCDate(0);
  return Number((await w.as(w.OWN, (db) => db.query(`select ledger_report($1, $2, $3) r`, [`${month}-01`, last.toISOString().slice(0, 10), branch]))).rows[0].r.net_income);
};
const read = (p: P, to = now) => w.as(p, (db) => branchProfit(db, to));
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : String(e)));

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  AUD = await w.person(w.A, "auditor"); BOWN = await w.person(w.B, "owner");
  const cat = async (name: string, meaning: "salary" | "rent" | "clinic" | null) => (await w.as(w.FIN, (db) => saveExpenseCategory(db, key(), null, { name, meaning }))).categoryId;
  [salary, rent, ads, power] = [await cat("Gaji Staf", "salary"), await cat("Sewa Ruko", "rent"), await cat("Iklan", "clinic"), await cat("Listrik", null)];
  const { b1, b2 } = w.A;
  await sql(`update branches set timezone = 'Asia/Jakarta' where id = $1`, [b2]); // PK2 is in WITA: in the last hour of a month its reversal would fall into the next one
  for (let i = 0; i < 12; i++) {
    const d = `${back(i)}-01`;
    await entry("treatment_execution", d, [["liability_paid_not_delivered", b1, 9_000_000 + i, 0], ["revenue_treatment", b1, 0, 9_000_000 + i]]);
    await entry("dispensing", d, [["cash_shift", b2, 1_250_001, 0], ["revenue_product", b2, 0, 1_250_001], ["cogs", b2, 700_003, 0], ["inventory", b2, 0, 700_003]]);
    await entry("material_consumption", d, [["materials_cost", b1, 1_111_111, 0], ["inventory", b1, 0, 1_111_111]]);
    await entry("commission_entitlement", d, [["commission_expense", b1, 900_000, 0], ["commission_payable", b1, 0, 900_000]]);
  }
  // a transfer between branches: goods and the clearing account, never income or cost
  await entry("transfer_decision", `${now}-01`, [["inventory", b2, 500_000, 0], ["inter_branch_clearing", b2, 0, 500_000], ["inter_branch_clearing", b1, 500_000, 0], ["inventory", b1, 0, 500_000]]);
  await entry("gateway_settlement", `${now}-01`, [["merchant_fee_expense", null, 45_000, 0], ["bank", null, 0, 45_000]]);
  await entry("cash_shift_count", `${now}-01`, [["branch_expense", b1, 7_000, 0], ["cash_shift", b1, 0, 7_000]]);
  await spend(b1, salary, 4_000_000, `${now}-01`); await spend(b1, rent, 2_000_000, `${now}-01`); await spend(b1, ads, 600_000, `${now}-01`); await spend(b2, power, 150_000, `${now}-01`);
  const wrong = await spend(b2, power, 999_999, `${now}-01`);
  await w.as(w.OWN, (db) => reverseExpense(db, key(), wrong, "Salah catat"));
  await book(wrong, true);
}, 300_000);
afterAll(async () => { await w?.close?.(); });

describe("Scenario: PR-79 result of a branch", () => {
  it("equals the ledger to the rupiah in every month, per branch and for the clinic", async () => {
    const p = await read(w.OWN);
    expect(monthsOf(p)).toHaveLength(12);
    expect([p.from, p.to]).toEqual([back(11), now]);
    for (const m of monthsOf(p)) {
      const rows = p.rows.filter((r) => r.month === m);
      expect(profitOf(rows), m).toBe(await ledger(m, null));
      for (const b of p.branches) expect(profitOf(rows.filter((r) => r.branch === b.id)), `${m} ${b.name}`).toBe(await ledger(m, b.id));
    }
  });
  it("sets the branches beside each other, the costs of the whole clinic apart, and the columns add up", async () => {
    const p = await read(w.FIN), t = monthTable(p, now);
    expect(t.columns.map((c) => c.id)).toEqual([...p.branches.filter((b) => [w.A.b1, w.A.b2].includes(b.id)).map((b) => b.id), "klinik", "semua"]);
    const line = (id: string) => t.lines.find((l) => l.id === id)!.values, col = (id: string) => t.columns.findIndex((c) => c.id === id);
    for (const l of t.lines) expect(l.values.slice(0, -1).reduce((a, b) => a + b, 0), l.label).toBe(l.values.at(-1));
    expect([line("salary")[col(w.A.b1)], line("rent")[col(w.A.b1)], line("clinic:Iklan")[col("klinik")], line("clinic:Iklan")[col(w.A.b1)]]).toEqual([4_000_000, 2_000_000, 600_000, 0]);
    expect(line("account:Selisih kas dan jurnal manual")[col(w.A.b1)]).toBe(7_000);
    expect(line("category:Listrik")[col(w.A.b2)]).toBe(150_000); // the reversed one is taken off again
    expect(line("profit")[col(w.A.b1)]).toBe(9_000_000 - 1_111_111 - 900_000 - 6_000_000 - 7_000);
    expect(t.gaps.map((g) => [g.branch.id, g.kinds])).toEqual([[w.A.b2, ["salary", "rent"]]]); // the branch that worked without them says so
  });
  it("does not call rent missing when its category only lacks the mark", () => {
    const row = (kind: ProfitRow["kind"], name: string | null, amount: number): ProfitRow => ({ month: now, branch: "b", kind, name, amount });
    const rows = [row("treatment", null, 9_000), row("category", "Sewa Tempat", 3_000), row("category", "Sewa Alat Laser", 500)];
    expect(unmarked(rows)).toEqual([{ kind: "rent", name: "Sewa Tempat" }]);
    expect(missing(rows)).toEqual(["salary"]);
    expect([missing([rows[0], rows[2]]), unmarked([...rows, row("rent", null, 1)])]).toEqual([["salary", "rent"], []]);
  });
  it("shows twelve months of a branch and says what it paid for the whole clinic", async () => {
    const p = await read(AUD), t = yearTable(p, w.A.b1);
    expect(t.columns.map((c) => c.id)).toEqual(monthsOf(p));
    expect(t.paidHere).toBe(600_000);
    expect(t.lines.some((l) => l.id.startsWith("clinic"))).toBe(false);
    expect(yearTable(p, null).lines.at(-1)!.values.at(-1)).toBe(await ledger(now, null));
    expect(missing([])).toEqual([]);
    expect(statement([{ id: "x", rows: p.rows.filter((r) => r.month === now && !clinicWide(r)) }]).at(-1)!.look).toBe("head");
  });
  it("follows a category that changes its meaning and keeps it when only the name changes", async () => {
    await w.as(w.OWN, (db) => saveExpenseCategory(db, key(), power, { name: "Listrik & Air" }));
    await w.as(w.OWN, (db) => saveExpenseCategory(db, key(), ads, { name: "Iklan", meaning: null }));
    const p = await read(w.OWN);
    expect(p.rows.some((r) => r.name === "Listrik & Air" && r.kind === "category")).toBe(true);
    expect(p.rows.find((r) => r.name === "Iklan")!.kind).toBe("category");
    await w.as(w.OWN, (db) => saveExpenseCategory(db, key(), ads, { name: "Iklan", meaning: "clinic" }));
    await w.as(w.OWN, (db) => saveExpenseCategory(db, key(), ads, { name: "Iklan" }));
    expect((await read(w.OWN)).rows.find((r) => r.name === "Iklan")!.kind).toBe("clinic");
    expect(await why(w.as(w.OWN, (db) => saveExpenseCategory(db, key(), ads, { name: "Iklan", meaning: "bonus" as never })))).toBe("ERR_INVALID_INPUT");
  });
});

describe("who and when", () => {
  it("is read by owner, finance and auditor only, and never shows another clinic", async () => {
    expect(await why(read(w.MGR))).toBe("ERR_FORBIDDEN");
    expect(await why(read(w.FO))).toBe("ERR_FORBIDDEN");
    expect((await read(BOWN)).rows).toEqual([]);
    expect(await why(read(w.OWN, "2026-13"))).toBe("ERR_INVALID_INPUT");
    expect(asked({ bulan: "2999-01" }).month).toBe(asked({}).month);
    io.ctx = await resolveContext(w.app, BOWN.acc, { tenantId: BOWN.tenantId, actingRole: "owner" } as never);
    expect((await loadProfit({ month: now, year: true, branch: w.A.b1 })).kind).toBe("not-found");
  });
  it("gives the table as a file to its readers and refuses the manager", async () => {
    const get = async (p: P, q = "") => { io.ctx = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch } as never); return GET(new Request(`http://x/laporan/laba-cabang/unduh?bulan=${now}${q}`)); };
    expect((await get(w.MGR)).status).toBe(403);
    const r = await get(w.OWN);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Belum dicatat");
    expect((await get(w.OWN, `&tampil=tahun&cabang=${w.B.b1}`)).status).toBe(404);
  });
});

describe("official books", () => {
  it("leaves out what the official start replaced, as Buku Besar does", async () => {
    await sql(`set session_replication_role = replica`);
    await sql(`insert into ledger_activations (tenant_id, map_version, starts_on, activated_by, opening_draft_id, command_key) values ($1, 'uji', $2, $3, uuid_generate_v7(), $4)`, [w.A.tenantId, `${now}-01`, w.OWN.staffId, key()]);
    await sql(`set session_replication_role = origin`);
    const p = await read(w.OWN);
    expect(p.starts_on).toBe(`${now}-01`);
    for (const m of [now, back(1), back(5)]) expect(profitOf(p.rows.filter((r) => r.month === m)), m).toBe(await ledger(m, null));
  });
});
