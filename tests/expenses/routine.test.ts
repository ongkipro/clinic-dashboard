// Biaya Rutin and Uang Keluar 30 Hari (migration 0372): a cost books nothing by itself; one month is booked once, also by two people at the same moment, and again only
// after its expense was reversed; the rules of expense_record hold; who may write and read per role, branch and clinic; what goes out per week. Synthetic data.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { type ExpenseInput, listExpenses, readExpense, recordExpense, reverseExpense, saveExpenseCategory } from "../../src/modules/expenses/expenses";
import { type CashOut, cashOut, confirmRoutine, ended, ready, routineCosts, type RoutineInput, saveRoutine, skipRoutine, upcoming, weeks } from "../../src/modules/expenses/routine";
import { saveBankAccount, saveBankBalance } from "../../src/modules/accounting/cash/bank";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string; cat: string };
type P = { acc: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "auditor", "purchasing", "admin_pusat"];
async function person(t: Omit<T, "cat">, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rutin${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Rutin ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
async function tenant(): Promise<[T, P]> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Rutin Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  const t = { tenantId, b1: await br("R1"), b2: await br("R2") };
  const own = await person(t, "owner");
  return [{ ...t, cat: (await as(own, (db) => saveExpenseCategory(db, key(), null, { name: "Sewa" }))).categoryId }, own];
}
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const plus = (days: number) => new Date(Date.parse(today()) + days * 86_400_000).toISOString().slice(0, 10);
const month = (by = 0) => { const [y, m] = today().split("-").map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7); };

let A: T; let B: T; let OWN: P; let FIN: P; let MGR: P; let MGR2: P; let AU: P; let BOWN: P;
const pay = (more: Partial<ExpenseInput> = {}) => ({ businessDate: today(), amount: 5_000_000, funding: "bank" as const, description: "Sewa ruko", ...more });
// due on day 1 of last month: always open on every day of a year
const cost = async (p: P, branch: string, more: Partial<RoutineInput> = {}) =>
  (await as(p, (db) => saveRoutine(db, key(), branch, { categoryId: A.cat, name: `Sewa ${++n}`, amount: 5_000_000, day: 1, firstMonth: month(-1), ...more } as RoutineInput))).costId;
const confirm = (p: P, id: string, m = month(-1), k = key(), branch: string | null = p.branch ?? A.b1, more: Partial<ExpenseInput> = {}) => as(p, (db) => confirmRoutine(db, k, branch, id, m, pay(more)));
const one = async (p: P, id: string) => (await as(p, (db) => routineCosts(db, null))).costs.find((c) => c.id === id)!;
const reads: ((db: pg.ClientBase, b: string | null) => Promise<unknown>)[] = [routineCosts, cashOut];
const booked = (id: string) => h.admin.query(`select count(*)::int as n from routine_cost_months where cost_id = $1 and expense_id is not null`, [id]).then((r) => r.rows[0].n as number);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  [A, OWN] = await tenant(); [B, BOWN] = await tenant();
  FIN = await person(A, "finance"); MGR = await person(A, "manager"); MGR2 = await person(A, "manager", A.b2); AU = await person(A, "auditor");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("one month, once", () => {
  it("books nothing by itself; a person books it with the amount of that month, in the category of the cost", async () => {
    const id = await cost(FIN, A.b1);
    expect(await booked(id)).toBe(0);
    expect((await one(FIN, id)).open.map((m) => m.month)).toContain(month(-1));
    const { expenseId } = await confirm(FIN, id, month(-1), key(), A.b1, { amount: 5_250_000 });
    expect((await as(FIN, (db) => readExpense(db, expenseId))).e).toMatchObject({ amount: 5_250_000, funding: "bank", state: "recorded", category: { id: A.cat }, branch: { id: A.b1 } });
    const c = await one(FIN, id);
    expect(c.open.map((m) => m.month)).not.toContain(month(-1));
    expect(c.done[0]).toMatchObject({ month: month(-1), expense_id: expenseId, amount: 5_250_000 });
    expect(c.amount).toBe(5_000_000);
  });
  it("the same key twice, a second press with a new key, and two people at once: one expense", async () => {
    const id = await cost(FIN, A.b1); const k = key();
    const a = await confirm(FIN, id, month(-1), k); const b = await confirm(FIN, id, month(-1), k);
    expect([b.expenseId, b.replayed]).toEqual([a.expenseId, true]);
    expect(await why(confirm(FIN, id))).toBe("ERR_VERSION_CONFLICT:month_done");
    const other = await cost(FIN, A.b1);
    const both = await Promise.all([why(confirm(FIN, other)), why(confirm(MGR, other)), why(as(OWN, (db) => skipRoutine(db, key(), A.b1, other, month(-1), "Sudah dicatat")))]);
    expect(both.filter((x) => x === "ok")).toHaveLength(1);
    expect((await h.admin.query(`select count(*)::int as n from routine_cost_months where cost_id = $1`, [other])).rows[0].n).toBe(1);
  });
  it("after its expense is reversed the month waits again; a skipped month does not", async () => {
    const id = await cost(FIN, A.b1);
    const { expenseId } = await confirm(FIN, id);
    await as(FIN, (db) => reverseExpense(db, key(), expenseId, "Salah jumlah"));
    expect((await one(FIN, id)).open.map((m) => m.month)).toContain(month(-1));
    await confirm(FIN, id);
    expect(await booked(id)).toBe(2);
    expect((await one(FIN, id)).done.map((d) => d.reversed ?? false)).toEqual([false, true]);
    const s = await cost(FIN, A.b1);
    await as(FIN, (db) => skipRoutine(db, key(), A.b1, s, month(-1), "Gratis bulan ini"));
    expect(await why(confirm(FIN, s))).toBe("ERR_VERSION_CONFLICT:month_done");
    expect((await one(FIN, s)).done[0]).toMatchObject({ month: month(-1), skip_reason: "Gratis bulan ini" });
  });
  it("a month that Uang Keluar 30 Hari already counts can be marked without a cost; booking it waits until 7 days before", async () => {
    const [t, own] = await tenant(); const due = plus(20);
    const { costId } = await as(own, (db) => saveRoutine(db, key(), t.b1, { categoryId: t.cat, name: "Internet", amount: 400_000, day: Number(due.slice(8)), firstMonth: due.slice(0, 7), lastMonth: due.slice(0, 7) }));
    expect(weeks(await as(own, (db) => cashOut(db, t.b1))).total).toBe(400_000);
    expect(await why(confirm(own, costId, due.slice(0, 7), key(), t.b1))).toBe("ERR_INVALID_INPUT:month_early");
    await as(own, (db) => skipRoutine(db, key(), t.b1, costId, due.slice(0, 7), "Sudah dicatat sebagai faktur"));
    expect(weeks(await as(own, (db) => cashOut(db, t.b1))).total).toBe(0);
    const { costId: far } = await as(own, (db) => saveRoutine(db, key(), t.b1, { categoryId: t.cat, name: "Sewa", amount: 1, day: 1, firstMonth: month(3) }));
    expect(await why(as(own, (db) => skipRoutine(db, key(), t.b1, far, month(3), "Belum waktunya")))).toBe("ERR_INVALID_INPUT:month_early");
  });
  it("a refused expense leaves the month open: petty cash without a receipt, a date to come, a month too early or outside", async () => {
    const id = await cost(FIN, A.b1, { lastMonth: month(3) });
    expect(await why(confirm(FIN, id, month(-1), key(), A.b1, { funding: "petty_cash" }))).toBe("ERR_INVALID_INPUT:receipt_required");
    expect(await why(confirm(FIN, id, month(-1), key(), A.b1, { businessDate: plus(1) }))).toBe("ERR_INVALID_INPUT:business_date");
    expect(await why(confirm(FIN, id, month(2)))).toBe("ERR_INVALID_INPUT:month_early");
    expect(await why(confirm(FIN, id, month(-2)))).toBe("ERR_INVALID_INPUT:month");
    expect(await why(confirm(FIN, id, month(4)))).toBe("ERR_INVALID_INPUT:month");
    expect((await one(FIN, id)).open.map((m) => m.month)).toContain(month(-1));
    expect(await booked(id)).toBe(0);
  });
});

describe("who", () => {
  it("a manager works at the active branch only; the auditor reads; nobody else, and no other clinic", async () => {
    const at1 = await cost(MGR, A.b1); const at2 = await cost(FIN, A.b2);
    expect(await why(confirm(MGR, at2))).toBe("ERR_NOT_FOUND:routine cost not found");
    expect(await why(confirm(MGR, at2, month(-1), key(), A.b2))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(cost(MGR, A.b2))).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(MGR2, (db) => routineCosts(db, null))).costs.map((c) => c.id)).toEqual([at2]);
    expect(await why(as(MGR, (db) => routineCosts(db, A.b2)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(MGR, (db) => cashOut(db, A.b2)))).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(AU, (db) => routineCosts(db, null))).can_write).toBe(false);
    for (const p of [AU, await person(A, "fo_cashier"), await person(A, "purchasing"), await person(A, "admin_pusat"), await person(A, "nurse")]) {
      expect(await why(confirm(p, at1)), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(cost(p, A.b1)), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => skipRoutine(db, key(), A.b1, at1, month(-1), "Coba saja"))), p.role).toMatch(/^ERR_FORBIDDEN/);
      if (p !== AU) for (const read of reads) expect(await why(as(p, (db) => read(db, null))), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const branch of [A.b1, B.b1]) expect(await why(confirm(BOWN, at1, month(-1), key(), branch))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BOWN, (db) => skipRoutine(db, key(), B.b1, at1, month(-1), "Coba lintas")))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BOWN, (db) => saveRoutine(db, key(), B.b1, { id: at1, version: 1, categoryId: B.cat, name: "Lintas", amount: 1, day: 1 })))).toBe("ERR_NOT_FOUND:routine cost not found");
    expect(await why(as(BOWN, (db) => saveRoutine(db, key(), B.b1, { categoryId: A.cat, name: "Lintas", amount: 1, day: 1, firstMonth: month() })))).toBe("ERR_NOT_FOUND:category not found");
    for (const read of reads) expect(await why(as(BOWN, (db) => read(db, A.b1)))).toBe("ERR_NOT_FOUND:branch not found");
    expect((await as(BOWN, (db) => routineCosts(db, null))).costs).toEqual([]);
    expect(await booked(at1)).toBe(0);
  });
  it("the tables are closed to the app and keep their rows", async () => {
    const id = await cost(FIN, A.b1); await confirm(FIN, id);
    for (const t of ["routine_costs", "routine_cost_months"]) {
      expect(await why(as(OWN, (db) => db.query(`select 1 from ${t}`)))).toBe("raw:42501");
      expect(await why(h.admin.query(`delete from ${t} where tenant_id = $1`, [A.tenantId]))).toBe("raw:42501");
    }
    expect(await why(h.admin.query(`update routine_cost_months set month = $2 where cost_id = $1`, [id, month()]))).toBe("raw:42501");
    expect(await why(h.admin.query(`update routine_costs set branch_id = $2 where id = $1`, [id, A.b2]))).toBe("raw:42501");
  });
});

describe("a cost", () => {
  it("is changed with its version, checked, and stopped with a last month", async () => {
    const id = await cost(FIN, A.b1);
    const change = (version: number, more: object = {}) => as(FIN, (db) => saveRoutine(db, key(), A.b1, { id, version, categoryId: A.cat, name: "Sewa baru", amount: 6_000_000, day: 31, ...more }));
    await change(1);
    expect(await one(FIN, id)).toMatchObject({ name: "Sewa baru", amount: 6_000_000, day: 31, version: 2, first_month: month(-1) });
    expect(await why(change(1))).toBe("ERR_VERSION_CONFLICT:routine_changed");
    for (const [more, reason] of [[{ day: 32 }, "day"], [{ amount: 0 }, "amount"], [{ name: "ab" }, "name"], [{ lastMonth: month(-3) }, "last_month"]] as const)
      expect(await why(change(2, more))).toBe(`ERR_INVALID_INPUT:${reason}`);
    expect(await why(cost(FIN, A.b1, { firstMonth: month(-2) }))).toBe("ERR_INVALID_INPUT:first_month");
    await change(2, { lastMonth: month(-2) });
    const c = await one(FIN, id);
    expect([c.open, ended(c)]).toEqual([[], true]);
    const later = await cost(FIN, A.b1, { firstMonth: month(3), lastMonth: month(2) }); // stopped before it began
    expect(ended(await one(FIN, later))).toBe(true);
  });
  it("day 31 is the last day of a shorter month", async () => {
    const due = async (m: string, d: number) => (await h.admin.query(`select routine_due_on($1, $2)::text as d`, [m, d])).rows[0].d;
    expect([await due("2027-02", 31), await due("2028-02", 30), await due("2027-04", 31), await due("2027-01", 31), await due("2027-01", 5)]).toEqual(["2027-02-28", "2028-02-29", "2027-04-30", "2027-01-31", "2027-01-05"]);
  });
  it("stands ready from seven days before its day, the latest first", async () => {
    const l = await as(FIN, (db) => routineCosts(db, A.b1));
    const r = ready(l);
    expect(r.length).toBeGreaterThan(0);
    const u = upcoming(l);
    expect(r.length + u.length).toBe(l.costs.reduce((t, c) => t + c.open.length, 0)); // every open month stands in one of the two lists
    expect(u.every((x) => x.late < -7 && x.late >= -30)).toBe(true);
    expect(r.every((x, i) => x.late >= -7 && (i === 0 || r[i - 1].late >= x.late))).toBe(true);
  });
});

describe("uang keluar 30 hari", () => {
  it("adds open routine months, open supplier invoices, approved commission and the last typed bank balance; what is settled leaves", async () => {
    const [t, own] = await tenant();
    const save = (branch: string, amount: number) => as(own, (db) => saveRoutine(db, key(), branch, { categoryId: t.cat, name: "Internet", amount, day: Number(today().slice(8)), firstMonth: month(), lastMonth: month() }));
    const { costId } = await save(t.b1, 700_000); await save(t.b2, 50_000);
    const { supplierId } = await as(own, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Uji", paymentTermsDays: 14 }));
    await as(own, (db) => recordExpense(db, key(), t.b1, { categoryId: t.cat, businessDate: today(), amount: 300_000, funding: "unpaid", description: "Servis alat", supplierId }));
    const all = await as(own, (db) => cashOut(db, null));
    expect(all.routine.map((r) => [r.amount, r.due_on]).sort()).toEqual([[50_000, today()], [700_000, today()]].sort());
    expect(all.invoices.map((r) => [r.amount, r.name])).toEqual([[300_000, "PT Pemasok Uji"]]);
    expect([all.commission, all.bank?.balance, all.bank?.accounts]).toEqual([[], null, 0]);
    expect(weeks(all)).toMatchObject({ total: 1_050_000, byKind: { routine: 750_000, invoice: 300_000, commission: 0 } });
    const b1 = await as(own, (db) => cashOut(db, t.b1));
    expect([b1.commission, b1.bank, weeks(b1).total]).toEqual([null, null, 1_000_000]);
    await as(own, (db) => confirmRoutine(db, key(), t.b1, costId, month(), pay({ amount: 710_000 })));
    expect(weeks(await as(own, (db) => cashOut(db, t.b1))).total).toBe(300_000);
    expect((await as(own, (db) => listExpenses(db, { from: today(), to: today() }))).rows).toHaveLength(2);
  });
  it("an approved batch counts until it is paid, and the last typed balance stands beside it", async () => {
    const [t] = await tenant(); const fin = await person(t, "finance");
    const c = h.admin;
    try { // the rows of a batch without its long way through earnings and approval: only their reading is asked here
      await c.query("begin"); await c.query("set local session_replication_role = 'replica'");
      const guards = (await c.query(`select tgrelid::regclass::text as t, tgname as g from pg_trigger where tgrelid in ('payout_batches'::regclass, 'payout_batch_lines'::regclass) and tgenabled = 'A'`)).rows;
      for (const x of guards) await c.query(`alter table ${x.t} disable trigger ${x.g}`);
      const staff = (await c.query(`select id from staff where tenant_id = $1 limit 1`, [t.tenantId])).rows[0].id;
      for (const [period, state, on, net] of [["2026-10", "paid", plus(2), 1], ["2026-11", "approved", plus(2), 900_000], ["2026-12", "pending_approval", plus(2), 7]] as const) {
        const id = (await c.query(`insert into payout_batches (tenant_id, period_key, period_start, period_end, closing_day, state, pay_on, approval_id, submitted_by, submitted_at, paid_by, paid_at, created_by, command_key)
          values ($1, $2, now() - interval '30 days', now(), '25', $3, $4, gen_random_uuid(), $5, now(), $5, case when $3 = 'paid' then now() end, $5, 'batch-' || $2) returning id`, [t.tenantId, period, state, on, staff])).rows[0].id;
        await c.query(`insert into payout_batch_lines (tenant_id, batch_id, staff_id, gross, adjustments, carry_forward_in, net_payable, carry_forward_out) values ($1, $2, $3, $4, 0, 0, $4, 0)`, [t.tenantId, id, staff, net]);
      }
      for (const x of guards) await c.query(`alter table ${x.t} enable always trigger ${x.g}`);
      await c.query("commit");
    } catch (e) { await c.query("rollback"); throw e; }
    const { accountId } = await as(fin, (db) => saveBankAccount(db, key(), { name: "Bank Uji", last4: "1234" }));
    await as(fin, (db) => saveBankAccount(db, key(), { name: "Bank Dua", last4: "5678" }));
    await as(fin, (db) => saveBankBalance(db, key(), { accountId, month: month(-1), balance: 2_000_000 }));
    const out = await as(fin, (db) => cashOut(db, null));
    expect(out.commission?.map((x) => [x.period, Number(x.amount), x.due_on])).toEqual([["2026-11", 900_000, plus(2)]]);
    expect(out.bank).toMatchObject({ accounts: 2, typed: 1, newest: month(-1) });
    expect(Number(out.bank?.balance)).toBe(2_000_000);
    expect(weeks(out).byKind.commission).toBe(900_000);
  });
  it("groups per week from today; the last week ends on day 30; late and undated stand apart", () => {
    const c: CashOut = {
      role: "owner", branch_id: null, today: "2026-12-24", until: "2027-01-23", bank: null,
      routine: [{ id: "a", name: "Sewa", branch: "R1", month: "2026-12", due_on: "2026-12-20", amount: 1 }, { id: "b", name: "Listrik", branch: "R1", month: "2027-01", due_on: "2027-01-23", amount: 20 }],
      invoices: [{ id: "c", name: "PT X", number: "F1", branch: "R1", due_on: "2026-12-30", amount: 300 }, { id: "d", name: "PT Y", number: "F2", branch: "R1", due_on: "2026-12-31", amount: 4000 }],
      commission: [{ id: "e", period: "2026-12", due_on: null, amount: 50_000 }],
    };
    const w = weeks(c);
    expect(w.groups.map((g) => [g.key, g.from, g.to, g.total])).toEqual([["late", null, null, 1], ["w1", "2026-12-24", "2026-12-30", 300], ["w2", "2026-12-31", "2027-01-06", 4000],
      ["w3", "2027-01-07", "2027-01-13", 0], ["w4", "2027-01-14", "2027-01-20", 0], ["w5", "2027-01-21", "2027-01-23", 20], ["undated", null, null, 50_000]]);
    expect(w.total).toBe(54_321);
  });
});
