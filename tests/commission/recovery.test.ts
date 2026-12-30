// P11 (0269; rulebook 56, 58, 66, 78, 79, 80, 105): a debt is taken from at most half of what a batch earns, the payout clears commission owed and staff debt
// per branch, the owner's decision on a debt is posted, and K17 is unpaid commission only. The earnings are written straight into the commission tables (one
// contribution each), the corrections by commission_reduce as every writer does; batches, decisions, postings and readers run as the app runs them.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { createRule, decideStaffDebt, exportBatch, exportCsv, getBatch, getStaffDebt, listBatches, markBatchPaid, myCommission, openBatch, runExitScan, submitBatch } from "../../src/modules/commission/commission";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let worker: pg.Pool; let owner: pg.Pool;
let n = 0;
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
type W = { t: string; b1: string; b2: string; own: P; fin: P; aud: P; mgr: P; bc: P; version: string };
const TENANT_WIDE = ["owner", "finance", "auditor"];
const key = () => crypto.randomUUID();
const sql = async (q: string, args: unknown[] = []) => (await h.admin.query(q, args)).rows;
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));

async function person(t: string, role: Role, branches: string[]): Promise<P> {
  const acc = (await sql(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rec${++n}@klinik-sintetis.test`]))[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: `Staf ${role} ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] };
}
async function world(): Promise<W> {
  const t = (await sql(`insert into tenants_registry (lifecycle_state) values ('live') returning id`))[0].id as string;
  await sql(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Potongan Sintetis', 'emkm')`, [t]);
  const br = async (c: string) => (await sql(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [t, c]))[0].id as string;
  const b1 = await br("PT1"); const b2 = await br("PT2");
  const [own, fin, aud, mgr, bc] = [await person(t, "owner", []), await person(t, "finance", []), await person(t, "auditor", []), await person(t, "manager", [b1, b2]), await person(t, "bc", [b1, b2])];
  const { versionId } = await as(fin, (db) => createRule(db, key(), { contributionType: "performer", name: "Uji", kind: "fixed", fixedAmount: 1 }));
  return { t, b1, b2, own, fin, aud, mgr, bc, version: versionId };
}
// The 11th of the month m months ago; of this month not later than now, or the first ten days of every month would date a fact in the future.
const AGO = (m: number) => `least(now(), (date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => ${m}) + interval '10 days') at time zone 'Asia/Jakarta')`;
/** One earning of `amount`, m months ago. */
async function earn(w: W, amount: number, m: number, branch = w.b1, who = w.bc): Promise<string> {
  const c = (await sql(`insert into commission_contributions (tenant_id, branch_id, staff_id, contribution_type, source_kind, source_id, rule_version_id, sale_at)
    values ($1, $2, $3, 'performer', 'treatment_execution', gen_random_uuid(), $4, ${AGO(m)}) returning id`, [w.t, branch, who.staffId, w.version]))[0].id as string;
  return (await sql(`insert into commission_entitlements (tenant_id, branch_id, contribution_id, staff_id, amount, basis, fact_kind, fact_id, accrued_at)
    values ($1, $2, $3, $4, $5, 0, 'execution', gen_random_uuid(), ${AGO(m)}) returning id`, [w.t, branch, c, who.staffId, amount]))[0].id as string;
}
/** Takes `amount` of an earning back, dated m months ago; answers after_payout. */
async function takeBack(w: W, ent: string, amount: number, m: number): Promise<boolean> {
  const fact = crypto.randomUUID();
  await sql(`select commission_reduce($1, (select contribution_id from commission_entitlements where id = $2), $3, 'refund', 'refund', $4)`, [w.t, ent, amount, fact]);
  await sql(`alter table commission_adjustments disable trigger commission_adjustments_insert_only`);
  try {
    return (await sql(`update commission_adjustments set adjusted_at = ${AGO(m)} where fact_id = $1 returning after_payout`, [fact]))[0].after_payout as boolean;
  } finally {
    await sql(`alter table commission_adjustments enable always trigger commission_adjustments_insert_only`);
  }
}
/** Facts moved to other days or an older shape: the guards of these tables are off only meanwhile. */
async function unguarded(tables: string[], fn: () => Promise<void>) {
  const on = await sql(`select tgrelid::regclass::text t, tgname n from pg_trigger where tgrelid = any($1::text[]::regclass[]) and not tgisinternal and tgenabled <> 'D'`, [tables]);
  for (const x of on) await sql(`alter table ${x.t} disable trigger "${x.n}"`);
  try {
    await fn();
  } finally {
    for (const x of on) await sql(`alter table ${x.t} enable always trigger "${x.n}"`);
  }
}
const period = async (m: number) => (await sql(`select to_char(date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => $1), 'YYYY-MM') k`, [m]))[0].k as string;
async function submit(w: W, m: number) {
  const k = await period(m);
  const { batchId } = await as(w.fin, (db) => openBatch(db, key(), k));
  return { batchId, approval: await as(w.fin, (db) => submitBatch(db, key(), batchId)) };
}
async function payout(w: W, m: number, method: "transfer" | "cash" = "transfer") {
  const s = await submit(w, m);
  await as(w.own, (db) => decideApproval(db, s.approval, true));
  await as(w.fin, (db) => markBatchPaid(db, key(), s.batchId, method));
  return s.batchId;
}
// [gross, lowered, recovered, paid, still owed]
const line = async (batch: string, who: P) => {
  const r = (await sql(`select gross, lowered, recovered, net_payable, carry_forward_out from payout_batch_lines where batch_id = $1 and staff_id = $2`, [batch, who.staffId]))[0];
  return r ? [r.gross, r.lowered, r.recovered, r.net_payable, r.carry_forward_out].map(Number) : null;
};
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p11", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
/** The books: debit less credit per account, zero left out; with a branch, of that branch. */
async function books(w: W, branch?: string) {
  await drain();
  const r = await sql(`select a.key k, sum(l.debit - l.credit)::bigint v from journal_lines l join ledger_accounts a on a.id = l.account_id
     where l.tenant_id = $1 and ($2::uuid is null or l.branch_id = $2) group by a.key having sum(l.debit - l.credit) <> 0`, [w.t, branch ?? null]);
  return Object.fromEntries(r.map((x) => [x.k as string, Number(x.v)]));
}
const entry = async (posting: string) => {
  await drain();
  const r = await sql(`select a.key k, b.code c, l.debit::bigint d, l.credit::bigint cr from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id left join branches b on b.id = l.branch_id
     where e.posting_key = $1 order by b.code, a.key, l.debit desc`, [posting]);
  return r.map((x) => [x.k, x.c, Number(x.d), Number(x.cr)]);
};
const today = async () => (await sql(`select to_char(now() at time zone 'Asia/Jakarta', 'YYYY-MM-DD') d`))[0].d as string;
type Kpi = { total: string | number | null; by_dim: Record<string, number>; by_branch: Record<string, Record<string, number>>; extra: Record<string, unknown> };
const k17 = async (w: W, from?: string, to?: string, branch: string | null = null) => {
  const d = await today();
  return as(w.own, async (db) => (await db.query(`select dashboard_kpi('k17', $1, $2, $3) r`, [from ?? `${d.slice(0, 7)}-01`, to ?? d, branch])).rows[0].r as Kpi);
};
const minus = (v: number | undefined) => (v ? -v : 0);
/** The sub-ledger answers like the books, and its own checks find nothing. */
async function agree(w: W) {
  const b = await books(w);
  const d = await today();
  const r = await as(w.fin, (db) => rollforward(db, { from: `${d.slice(0, 7)}-01`, to: d }));
  expect(Number(r.ledgers.commission_payable!.closing)).toBe(minus(b.commission_payable));
  expect(Number(r.ledgers.staff_receivable!.closing)).toBe(b.staff_receivable ?? 0);
  expect(Number(r.ledgers.inter_branch!.closing)).toBe(0);
  const c = r.checks as Record<string, { mismatches: number; carry_forward_mismatches?: number }>;
  expect([c.commission_payable.mismatches, c.commission_payable.carry_forward_mismatches, c.staff_receivable.mismatches]).toEqual([0, 0, 0]);
  for (const br of [w.b1, w.b2]) {
    const x = await books(w, br);
    const f = await as(w.fin, (db) => rollforward(db, { from: `${d.slice(0, 7)}-01`, to: d, branchId: br }));
    expect([f.ledgers.commission_payable!.closing, f.ledgers.staff_receivable!.closing, f.ledgers.inter_branch!.closing].map(Number)).toEqual([minus(x.commission_payable), x.staff_receivable ?? 0, minus(x.inter_branch_clearing)]);
    expect((f.checks as typeof c).commission_payable.mismatches).toBe(0);
  }
  return b;
}
const leave = (p: P) => sql(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [p.staffId]);
const cases = async (p: P) => (await sql(`select id, amount::bigint a, state, closed_as from staff_commission_receivables where staff_id = $1 order by created_at`, [p.staffId])).map((r) => ({ ...r, id: r.id as string, a: Number(r.a) }));

beforeAll(async () => {
  h = await createHarness();
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: login, max: 6 });
  worker = await openAppPool({ connectionString: login, max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
}, 300_000);
afterAll(async () => {
  await app?.end(); await worker?.end(); await owner?.end(); await h?.close();
});

describe("rule 58: at most half, after what was never paid is lowered in full", () => {
  it("1.000.000 taken back: 800.000 pays 400.000, 1.500.000 pays 900.000; then both accounts are zero", async () => {
    const w = await world();
    const e = await earn(w, 1_000_000, 3);
    expect(await line(await payout(w, 3), w.bc)).toEqual([1_000_000, 0, 0, 1_000_000, 0]);
    expect(await takeBack(w, e, 1_000_000, 2)).toBe(true);
    await earn(w, 800_000, 2);
    expect(await books(w)).toMatchObject({ staff_receivable: 1_000_000, commission_payable: -800_000 });
    const feb = await payout(w, 2);
    expect(await line(feb, w.bc)).toEqual([800_000, 0, 400_000, 400_000, 600_000]);
    expect(await entry(`commission_paid:${feb}`)).toEqual([["bank", "PT1", 0, 400_000], ["commission_payable", "PT1", 800_000, 0], ["staff_receivable", "PT1", 0, 400_000]]);
    await agree(w);
    await earn(w, 1_500_000, 1);
    expect(await line(await payout(w, 1), w.bc)).toEqual([1_500_000, 0, 600_000, 900_000, 0]);
    expect(await agree(w)).toEqual({ bank: -2_300_000, commission_expense: 2_300_000 }); // nothing owed on either side
  });
  it("800.000 with 500.000 lowered and a debt of 1.000.000: 150.000 is paid and 850.000 waits; an odd rupiah stays with the person", async () => {
    const w = await world();
    const e = await earn(w, 1_000_000, 3);
    await payout(w, 3);
    await takeBack(w, e, 1_000_000, 2);
    const f = await earn(w, 800_000, 2);
    expect(await takeBack(w, f, 500_000, 2)).toBe(false);
    expect(await line(await payout(w, 2), w.bc)).toEqual([800_000, 500_000, 150_000, 150_000, 850_000]);
    await earn(w, 101, 1);
    expect(await line(await payout(w, 1), w.bc)).toEqual([101, 0, 50, 51, 849_950]);
    await agree(w);
    // the table itself refuses more than half
    expect(await why(sql(`insert into payout_batch_lines (tenant_id, batch_id, staff_id, gross, adjustments, carry_forward_in, net_payable, carry_forward_out, lowered, recovered, set_off)
      select $1, id, $2, 100, 0, 60, 40, 0, 0, 60, 0 from payout_batches where tenant_id = $1 limit 1`, [w.t, w.own.staffId]))).toBe("raw:23514");
  });
  it("nothing earned: the debt waits, the batch pays nothing, and the entry of a batch without money is still posted when it moves something", async () => {
    const w = await world();
    const e = await earn(w, 300_000, 3);
    await payout(w, 3);
    const s = await earn(w, 200_000, 2);
    await takeBack(w, e, 300_000, 2);
    await takeBack(w, s, 200_000, 2);
    expect(await line(await payout(w, 2), w.bc)).toEqual([200_000, 200_000, 0, 0, 300_000]);
    expect(await agree(w)).toMatchObject({ staff_receivable: 300_000 });
  });
});

describe("rules 58 and 78: only a paid earning makes a debt", () => {
  it("a correction while the batch waits lowers what is owed; rejected, it lowers the next batch and there is no debt", async () => {
    const w = await world();
    const e = await earn(w, 400_000, 2);
    const s = await submit(w, 2);
    expect(await takeBack(w, e, 100_000, 1)).toBe(false);
    await as(w.own, (db) => decideApproval(db, s.approval, false, "Periksa lagi"));
    expect((await sql(`select count(*)::int c from payout_batch_branches where batch_id = $1`, [s.batchId]))[0].c).toBe(0);
    expect(await books(w)).toEqual({ commission_expense: 300_000, commission_payable: -300_000 });
    expect(await line(await payout(w, 2), w.bc)).toEqual([400_000, 100_000, 0, 300_000, 0]);
    expect(await agree(w)).toEqual({ bank: -300_000, commission_expense: 300_000 });
  });
  it("a correction between submit and payment becomes a debt in the entry of the payment, and the next batch takes at most half", async () => {
    const w = await world();
    const e = await earn(w, 400_000, 2);
    const s = await submit(w, 2);
    await as(w.own, (db) => decideApproval(db, s.approval, true));
    expect(await takeBack(w, e, 100_000, 1)).toBe(false);
    await earn(w, 120_000, 1);
    // the next batch, submitted before the first is paid: the correction waits
    const next = await submit(w, 1);
    expect(await line(next.batchId, w.bc)).toEqual([120_000, 0, 0, 120_000, 0]);
    await as(w.own, (db) => decideApproval(db, next.approval, false, "Tunggu"));
    await as(w.fin, (db) => markBatchPaid(db, key(), s.batchId, "cash"));
    expect(await entry(`commission_paid:${s.batchId}`)).toEqual([["commission_payable", "PT1", 300_000, 0], ["petty_cash", "PT1", 0, 400_000], ["staff_receivable", "PT1", 100_000, 0]]); // cash is petty cash since 0273 (P13)
    await agree(w);
    expect(await line(await payout(w, 1), w.bc)).toEqual([120_000, 0, 60_000, 60_000, 40_000]);
    expect(await agree(w)).toMatchObject({ staff_receivable: 40_000 });
  });
});

describe("rule 80: per branch", () => {
  it("what one branch takes back is met there first, then from the person's other branch through clearing; the branches add up to what was paid", async () => {
    const w = await world();
    const e = await earn(w, 900_000, 3, w.b1);
    await payout(w, 3);
    await takeBack(w, e, 900_000, 2);
    await earn(w, 100_000, 2, w.b1);
    await earn(w, 500_000, 2, w.b2);
    const b = await payout(w, 2);
    expect(await line(b, w.bc)).toEqual([600_000, 0, 300_000, 300_000, 600_000]);
    const rows = (await sql(`select b.code c, z.earned::int e, z.recovered::int r, z.paid::int p, z.debt_in::int i, z.debt_new::int n from payout_batch_branches z join branches b on b.id = z.branch_id where z.batch_id = $1 order by 1`, [b])).map((x) => [x.c, x.e, x.r, x.p, x.i, x.n]);
    expect(rows).toEqual([["PT1", 100_000, 300_000, 0, 0, 900_000], ["PT2", 500_000, 0, 300_000, 0, 0]]);
    expect(await entry(`commission_paid:${b}`)).toEqual([
      ["commission_payable", "PT1", 100_000, 0], ["inter_branch_clearing", "PT1", 200_000, 0], ["staff_receivable", "PT1", 0, 300_000],
      ["bank", "PT2", 0, 300_000], ["commission_payable", "PT2", 500_000, 0], ["inter_branch_clearing", "PT2", 0, 200_000]]);
    await agree(w);
    const d = await as(w.fin, (db) => getBatch(db, b));
    expect(d.branches.reduce((s, x) => s + x.paid, 0)).toBe(d.lines[0].net_payable);
    expect(d.branches.map((x) => x.between)).toEqual([-200_000, 200_000]);
  });
});

describe("rules 66 and 79: a person who left", () => {
  async function owing(split = false) {
    const w = await world();
    const a = await earn(w, 350_000, 3, w.b1); const b = await earn(w, 250_000, 3, split ? w.b2 : w.b1);
    await payout(w, 3);
    await takeBack(w, a, 350_000, 2); await takeBack(w, b, 250_000, 2);
    await payout(w, 2);
    await leave(w.bc);
    const [c] = await cases(w.bc);
    expect([c.a, c.state]).toEqual([600_000, "open"]);
    return { w, id: c.id as string };
  }
  it("Rp500.000 received and Rp100.000 waived, over two branches: posted, closed, and gone from K17; the same key twice is one decision", async () => {
    const { w, id } = await owing(true);
    const d = await as(w.own, (db) => getStaffDebt(db, id));
    expect([d.can_decide, d.waiting, d.debt.map((x) => [x.branch, x.amount]), d.instalments]).toEqual([true, false, [["PT1", 350_000], ["PT2", 250_000]], []]);
    const k = key(); const on = await today();
    const split = { collected: 500_000, waived: 100_000, method: "transfer" as const, receivedOn: on, reference: "TRF-77", reason: "Sesuai kesepakatan" };
    const one = await as(w.own, (db) => decideStaffDebt(db, k, id, split));
    expect(await as(w.own, (db) => decideStaffDebt(db, k, id, split))).toBe(one);
    expect(await why(as(w.own, (db) => decideStaffDebt(db, k, id, { ...split, collected: 400_000 })))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    expect(await why(as(w.own, (db) => decideStaffDebt(db, key(), id, split)))).toBe("ERR_VERSION_CONFLICT:decided");
    expect(await entry(`staff_debt_collected:${one}`)).toEqual([["bank", "PT1", 350_000, 0], ["staff_receivable", "PT1", 0, 350_000], ["bank", "PT2", 150_000, 0], ["staff_receivable", "PT2", 0, 150_000]]);
    expect(await entry(`staff_debt_waived:${one}`)).toEqual([["commission_expense", "PT2", 100_000, 0], ["staff_receivable", "PT2", 0, 100_000]]);
    expect(await agree(w)).toEqual({ bank: -100_000, commission_expense: 100_000 });
    expect((await cases(w.bc)).map((c) => [c.state, c.closed_as])).toEqual([["settled", "decided"]]);
    const kpi = await k17(w);
    expect([Number(kpi.total ?? 0), kpi.extra.staff_debt]).toEqual([0, 0]);
    // the event carries ids only
    expect(Object.keys((await sql(`select payload from domain_events where type = 'StaffDebtDecided' and tenant_id = $1`, [w.t]))[0].payload)).toEqual(["decision_id"]);
  });
  it("by salary: less salary to pay, no money in the bank; petty cash: into petty cash", async () => {
    for (const [method, account] of [["salary", "wages_payable"], ["petty_cash", "petty_cash"]] as const) {
      const { w, id } = await owing();
      const on = await today();
      const one = await as(w.own, (db) => decideStaffDebt(db, key(), id, { collected: 600_000, waived: 0, method, receivedOn: on, reference: "BKM/12" }));
      expect(await entry(`staff_debt_collected:${one}`)).toEqual([[account, "PT1", 600_000, 0], ["staff_receivable", "PT1", 0, 600_000]].sort());
      await agree(w);
      const r = await as(w.fin, (db) => rollforward(db, { from: on, to: on }));
      expect(r.ledgers.cash_bank!.terms.staff_debt_collected ?? 0).toBe(method === "salary" ? 0 : 600_000);
    }
  });
  it("refusals: the parts, the proof, the date, the role, another clinic, a batch on its way", async () => {
    const { w, id } = await owing();
    const x = await world();
    const on = await today();
    const ok = { collected: 600_000, waived: 0, method: "transfer" as const, receivedOn: on, reference: "TRF-1" };
    const no = (p: P, d: Parameters<typeof decideStaffDebt>[3]) => why(as(p, (db) => decideStaffDebt(db, key(), id, d)));
    expect(await no(w.own, { ...ok, collected: 0 })).toBe("ERR_INVALID_INPUT:debt_amounts");
    expect(await no(w.own, { ...ok, collected: 600_001 })).toBe("ERR_VERSION_CONFLICT:above_debt");
    expect(await no(w.own, { ...ok, collected: 500_000 })).toBe("ERR_VERSION_CONFLICT:rest_open");
    expect(await no(w.own, { ...ok, method: null })).toBe("ERR_INVALID_INPUT:debt_method");
    expect(await no(w.own, { ...ok, reference: " " })).toBe("ERR_INVALID_INPUT:debt_reference");
    expect(await no(w.own, { ...ok, receivedOn: "2099-01-01" })).toBe("ERR_INVALID_INPUT:debt_date");
    expect(await no(w.own, { ...ok, receivedOn: "2020-01-01" })).toBe("ERR_INVALID_INPUT:debt_date");
    expect(await no(w.own, { collected: 0, waived: 600_000, reason: "x" })).toBe("ERR_INVALID_INPUT:decision");
    for (const p of [w.fin, w.aud, w.mgr]) expect(await no(p, ok)).toMatch(/^ERR_FORBIDDEN/);
    expect(await no(x.own, ok)).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(x.fin, (db) => getStaffDebt(db, id)))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [w.mgr]) expect(await why(as(p, (db) => getStaffDebt(db, id)))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.fin, w.aud]) expect((await as(p, (db) => getStaffDebt(db, id))).can_decide).toBe(false);
    for (const tb of ["payout_batch_branches", "staff_debt_entries"]) expect((await as(x.fin, (db) => db.query(`select id from ${tb} where tenant_id = $1`, [w.t]))).rows).toEqual([]);
    // the earlier call: "settled" says nothing about the money
    expect(await why(as(w.own, (db) => db.query(`select staff_commission_receivable_decide($1, 'settled', 'Lunas')`, [id])))).toBe("raw:22023");
    await earn(w, 50_000, 1);
    const s = await submit(w, 1);
    expect(await no(w.own, ok)).toBe("ERR_VERSION_CONFLICT:batch_waiting");
    await as(w.own, (db) => decideApproval(db, s.approval, false, "Tunggu"));
    await as(w.own, (db) => db.query(`select staff_commission_receivable_decide($1, 'waived', 'Dihapuskan pemilik')`, [id]));
    expect((await cases(w.bc)).map((c) => [c.state, c.closed_as])).toEqual([["waived", "decided"]]);
    await agree(w);
  });
  it("a later instalment: 100.000 earned against 60.000 owed gives 50.000 and leaves 10.000; the next one closes the case", async () => {
    const w = await world();
    const e = await earn(w, 60_000, 4);
    await payout(w, 4);
    await takeBack(w, e, 60_000, 3);
    await payout(w, 3);
    await leave(w.bc);
    await earn(w, 100_000, 2);
    expect(await line(await payout(w, 2), w.bc)).toEqual([100_000, 0, 50_000, 50_000, 10_000]);
    const list = await as(w.own, (db) => listBatches(db));
    expect(list.receivables.map((r) => [r.amount, r.open, r.state])).toEqual([[60_000, 10_000, "open"]]);
    await earn(w, 100_000, 1);
    expect(await line(await payout(w, 1), w.bc)).toEqual([100_000, 0, 10_000, 90_000, 0]);
    expect((await cases(w.bc)).map((c) => [c.a, c.state, c.closed_as])).toEqual([[60_000, "settled", "recovered"]]);
    expect(await agree(w)).toEqual({ bank: -200_000, commission_expense: 200_000 });
  });
});

describe("a batch from before 0269", () => {
  it("has no split and no branches: its carried rest stays a debt at the branch of the correction, and the next batch takes it by the new rule", async () => {
    const w = await world();
    const e = await earn(w, 60_000, 4);
    await payout(w, 4);
    await takeBack(w, e, 60_000, 3);
    const old = await payout(w, 3);
    // the same batch, as the earlier submit wrote it
    await unguarded(["payout_batch_branches", "payout_batch_lines"], async () => {
      await sql(`delete from payout_batch_branches where batch_id = $1`, [old]);
      await sql(`update payout_batch_lines set lowered = null, recovered = null, set_off = null where batch_id = $1`, [old]);
    });
    expect((await sql(`select branch_id, amount::int a from commission_debt($1, $2)`, [w.t, w.bc.staffId])).map((r) => [r.branch_id, r.a])).toEqual([[w.b1, 60_000]]);
    expect((await as(w.fin, (db) => getBatch(db, old))).lines.map((l) => [l.lowered, l.recovered, l.carry_forward_out])).toEqual([[null, null, 60_000]]);
    expect(exportCsv(await as(w.fin, (db) => exportBatch(db, old))).split("\r\n")[0]).not.toContain("Potongan Utang");
    await earn(w, 100_000, 2);
    expect(await line(await payout(w, 2), w.bc)).toEqual([100_000, 0, 50_000, 50_000, 10_000]);
  });
});

describe("rule 105: K17", () => {
  it("paid 500.000, 100.000 taken back, 60.000 earned: 60.000 owed, 100.000 owed back beside it, per person and per branch, with the day of the new definition", async () => {
    const w = await world();
    const e = await earn(w, 500_000, 1);
    await payout(w, 1);
    await takeBack(w, e, 100_000, 0);
    await earn(w, 60_000, 0, w.b2);
    const d = await today();
    const last = (await sql(`select (date_trunc('month', now() at time zone 'Asia/Jakarta') + interval '1 month - 1 day')::date::text d`))[0].d as string;
    const k = await k17(w, `${d.slice(0, 7)}-01`, last);
    expect([Number(k.total), k.extra.staff_debt, k.extra.staff_debt_by_staff, k.extra.since]).toEqual([60_000, 100_000, { [w.bc.staffId]: 100_000 }, "2026-12-24"]);
    expect(k.by_dim).toEqual({ accrued: 560_000, paid_net: -500_000 });
    expect(k.extra.earned_net).toBe(-40_000); // what the month earned less what it took back, apart from what is owed
    expect(k.by_branch["-"]).toBeUndefined();
    const b1 = await k17(w, `${d.slice(0, 7)}-01`, last, w.b1);
    expect([Number(b1.total), b1.extra.staff_debt]).toEqual([0, 100_000]);
  });
  it("a period that ends before the new definition reads as it did: one figure, the debt taken off; the file of corrections adds up the same", async () => {
    const w = await world();
    const e = await earn(w, 500_000, 1);
    const batch = await payout(w, 1);
    await takeBack(w, e, 100_000, 0);
    // the facts on fixed days, all before the new definition
    await unguarded(["commission_entitlements", "payout_batches", "commission_adjustments"], async () => {
      await sql(`update commission_entitlements set accrued_at = '2026-10-10 10:00+07' where id = $1`, [e]);
      await sql(`update payout_batches set paid_at = '2026-11-05 10:00+07' where id = $1`, [batch]);
      await sql(`update commission_adjustments set adjusted_at = '2026-11-20 10:00+07' where entitlement_id = $1`, [e]);
    });
    const old = await k17(w, "2026-10-01", "2026-12-23");
    expect([Number(old.total), old.extra.since, old.extra.staff_debt]).toEqual([-100_000, undefined, undefined]);
    const now = await k17(w, "2026-10-01", "2026-12-24");
    expect([Number(now.total), now.extra.since, now.extra.staff_debt]).toEqual([0, "2026-12-24", 100_000]);
    const file = async (kind: string, to: string) => as(w.fin, async (db) => (await db.query(`select * from subledger_export($1, '2026-10-01', $2, null, null)`, [kind, to])).rows.map((r) => Object.values(r) as string[]));
    for (const to of ["2026-12-23", "2026-12-24"]) {
      const rows = await file("commissions", to);
      expect(rows.find((r) => r.includes("total"))!.map(Number).filter((n) => !Number.isNaN(n) && n !== 0), to).toContain(-100_000);
    }
    expect((await file("staff_receivable", "2026-12-24")).flat().join("|")).toContain("100000");
    await expect(as(w.mgr, (db) => db.query(`select * from subledger_export('staff_receivable', '2026-10-01', '2026-12-24', null, null)`))).rejects.toThrow(/ERR_FORBIDDEN/);
  });
});

describe("the slip, the draft and the file", () => {
  it("shows gross, lowering, recovery and what is still owed; a draft shows names and amounts before it is submitted", async () => {
    const w = await world();
    const e = await earn(w, 200_000, 2);
    await payout(w, 2);
    await takeBack(w, e, 200_000, 1);
    const f = await earn(w, 100_000, 1);
    await takeBack(w, f, 20_000, 1);
    const k = await period(1);
    const { batchId } = await as(w.fin, (db) => openBatch(db, key(), k));
    const draft = await as(w.fin, (db) => getBatch(db, batchId));
    const nums = (l: { gross: number; lowered: number | null; recovered: number | null; net_payable: number; carry_forward_out: number }) => [l.gross, l.lowered, l.recovered, l.net_payable, l.carry_forward_out];
    expect([draft.lines, draft.preview.map(nums)]).toEqual([[], [[100_000, 20_000, 40_000, 40_000, 160_000]]]);
    await payout(w, 1);
    const done = await as(w.fin, (db) => getBatch(db, batchId));
    expect([done.preview, done.lines.map(nums)]).toEqual([[], [[100_000, 20_000, 40_000, 40_000, 160_000]]]);
    const mine = await as(w.bc, (db) => myCommission(db, k));
    expect([mine.debt, nums(mine.lines[0])]).toEqual([160_000, [100_000, 20_000, 40_000, 40_000, 160_000]]);
    // a recipient reads the own branch rows only
    expect((await as(w.bc, (db) => db.query(`select distinct staff_id from payout_batch_branches`))).rows).toEqual([{ staff_id: w.bc.staffId }]);
    expect((await as(w.mgr, (db) => db.query(`select id from payout_batch_branches`))).rows).toEqual([]);
    const DAY = await today();
    const FIRST = `${DAY.slice(0, 7)}: 40000`; // both batches are paid today
    const csv = exportCsv(await as(w.fin, (db) => exportBatch(db, batchId))).split("\r\n");
    expect([csv[0], csv[1].split(",").slice(2)]).toEqual(["Periode,Penerima,Status Kerja,Kotor,Penurunan,Utang Masuk,Potongan Utang,Potongan Pertama Dibayar,Sebelum Pajak,Utang Dibawa,Tanggal Disetujui,Tanggal Dibayar",
      ["Belum dicatat", "100000", "20000", "200000", "40000", FIRST, "40000", "160000", DAY, DAY]]);
  });
});

describe("rule 66: guiding", () => {
  it("a guiding BC who has left earns nothing on a new bill; before that day the plan's BC stays", async () => {
    const w = await world();
    const p = (await sql(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
      values ($1, 'RM-1234567890123', 'Pasien Pendampingan', '1990-01-01', 'female', 'nik', 'v1.1.a.b.c', $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`, [w.t, w.b1, w.bc.staffId, "x".repeat(43)]))[0].id;
    const at = async (d: string) => (await sql(`select commission_guiding_at($1, $2, now() + $3::interval) s`, [w.t, p, d]))[0].s;
    const plan = (await sql(`select id from care_plans where patient_id = $1`, [p]))[0]?.id;
    if (!plan) {
      // a plan needs an examination; the guard is off only for this row
      await sql(`set session_replication_role = replica`);
      try {
        const cols = (await sql(`select column_name c, data_type t from information_schema.columns where table_name = 'care_plans' and is_nullable = 'NO' and column_default is null`)).map((r) => [r.c, r.t]);
        const val = (c: string, t: string) => (c === "tenant_id" ? w.t : c === "patient_id" ? p : c === "branch_id" ? w.b1 : /created_by|author/.test(c) ? w.bc.staffId : t === "uuid" ? crypto.randomUUID() : "uji");
        await sql(`insert into care_plans (${cols.map(([c]) => c).join()}) values (${cols.map((_, i) => `$${i + 1}`).join()})`, cols.map(([c, t]) => val(c, t)));
        await sql(`insert into guiding_bc_assignments (tenant_id, care_plan_id, staff_id, state, source, effective_from)
          select $1, id, $2, 'active', 'selection', now() - interval '10 days' from care_plans where patient_id = $3`, [w.t, w.bc.staffId, p]);
      } finally {
        await sql(`set session_replication_role = origin`);
      }
    }
    expect(await at("0")).toBe(w.bc.staffId);
    await leave(w.bc);
    expect([await at("-1 day"), await at("1 minute")]).toEqual([w.bc.staffId, null]);
  });
});

// Found by attacking 0269.
describe("0274: repairs of recovery and staff debt", () => {
  const open = async (w: W) => (await as(w.own, (db) => listBatches(db))).receivables.map((r) => [Number(r.open), r.state, r.deferred]);
  async function owing(w: W, amount = 600_000) {
    const a = await earn(w, amount, 4);
    await payout(w, 4);
    await takeBack(w, a, amount, 3);
    await payout(w, 3);
    await leave(w.bc);
    return (await cases(w.bc))[0].id as string;
  }
  const all = async () => ({ collected: 600_000, waived: 0, method: "transfer" as const, receivedOn: await today(), reference: "TRF-1" });
  it("a reason of one or two characters beside money received is refused by name, and nothing is recorded", async () => {
    const w = await world();
    const id = await owing(w);
    const d = await all();
    expect(await why(as(w.own, (db) => decideStaffDebt(db, key(), id, { ...d, reason: "ok" })))).toBe("ERR_INVALID_INPUT:decision");
    expect((await sql(`select count(*)::int c from staff_debt_entries where receivable_id = $1`, [id]))[0].c).toBe(0);
    expect(await why(as(w.own, (db) => decideStaffDebt(db, key(), id, d)))).toBe("ok");
    expect((await agree(w)).staff_receivable).toBeUndefined();
  });
  it("two owners at once: one decides, the other hears it is decided; the same key three times at once records one decision", async () => {
    const w = await world();
    const id = await owing(w);
    const own2 = await person(w.t, "owner", []);
    const d = await all();
    expect((await Promise.all([w.own, own2].map((p) => why(as(p, (db) => decideStaffDebt(db, key(), id, d)))))).sort()).toEqual(["ERR_VERSION_CONFLICT:decided", "ok"]);
    const w2 = await world();
    const id2 = await owing(w2);
    const k = key();
    expect(await Promise.all([1, 2, 3].map(() => why(as(w2.own, (db) => decideStaffDebt(db, k, id2, d)))))).toEqual(["ok", "ok", "ok"]);
    expect((await sql(`select count(*)::int c from staff_debt_entries where receivable_id = $1`, [id2]))[0].c).toBe(1);
  });
  it("two open cases of one person from before 0269 share one debt: deciding it closes both", async () => {
    const w = await world();
    const a = await earn(w, 600_000, 4);
    const b = await earn(w, 100_000, 4);
    await payout(w, 4);
    await takeBack(w, a, 600_000, 3);
    const l1 = await payout(w, 3);
    await takeBack(w, b, 100_000, 2);
    const l2 = await payout(w, 2);
    await unguarded(["staff_commission_receivables"], async () => {
      await sql(`insert into staff_commission_receivables (tenant_id, staff_id, source_batch_line_id, amount) select tenant_id, staff_id, id, carry_forward_out from payout_batch_lines where batch_id = any($1)`, [[l1, l2]]);
    });
    const two = await cases(w.bc);
    expect(two.map((c) => c.state)).toEqual(["open", "open"]);
    await as(w.own, async (db) => decideStaffDebt(db, key(), two[0].id, { collected: 700_000, waived: 0, method: "transfer", receivedOn: await today(), reference: "TRF-2" }));
    expect((await cases(w.bc)).map((c) => [c.state, c.closed_as])).toEqual([["settled", "decided"], ["settled", "decided"]]);
    expect((await agree(w)).staff_receivable).toBeUndefined();
  });
  it("Komisi Saya says at once what was taken back of paid commission; a draft names what was earned", async () => {
    const w = await world();
    const a = await earn(w, 600_000, 2);
    await payout(w, 2);
    await earn(w, 100_000, 1);
    const { batchId } = await as(w.fin, async (db) => openBatch(db, key(), await period(1)));
    expect((await as(w.fin, (db) => getBatch(db, batchId))).preview.map((l) => l.types)).toEqual([["performer"]]);
    await takeBack(w, a, 200_000, 0);
    const debt = async () => Number((await as(w.bc, async (db) => myCommission(db, await period(0)))).debt);
    expect(await debt()).toBe(200_000);
    expect((await k17(w)).extra.staff_debt).toBe(200_000);
    const own = await earn(w, 50_000, 0);
    await takeBack(w, own, 50_000, 0); // never paid: no debt
    expect(await debt()).toBe(200_000);
  });
  it("months at random over two branches, corrections before, during and after a batch, rejected batches: the books, the sub-ledger, the branches and K17 agree", async () => {
    let seed = 20261224;
    const rnd = (k: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % k;
    for (let round = 0; round < 3; round++) {
      const w = await world();
      const live: { id: string; left: number }[] = [];
      for (let m = 6; m >= 1; m--) {
        const back = async () => {
          const e = live[rnd(Math.max(1, live.length))];
          if (!e || e.left === 0) return;
          const x = 1 + rnd(e.left);
          e.left -= x;
          await takeBack(w, e.id, x, m);
        };
        for (let i = rnd(3); i > 0; i--) { const v = 1 + rnd(1_000_000); live.push({ id: await earn(w, v, m, rnd(2) ? w.b1 : w.b2), left: v }); }
        await back();
        let s = await submit(w, m);
        if (rnd(3) === 0) { await back(); await as(w.own, (db) => decideApproval(db, s.approval, false, "Tolak")); s = await submit(w, m); }
        if (rnd(2) === 0) await back();
        await as(w.own, (db) => decideApproval(db, s.approval, true));
        await as(w.fin, (db) => markBatchPaid(db, key(), s.batchId, rnd(2) ? "cash" : "transfer"));
      }
      const b = await agree(w);
      expect(await sql(`select l.id from payout_batch_lines l where l.tenant_id = $1 and l.net_payable <> (select sum(q.paid) from payout_batch_branches q where q.tenant_id = l.tenant_id and q.batch_id = l.batch_id and q.staff_id = l.staff_id)`, [w.t])).toEqual([]);
      const [t, x, y] = [await k17(w), await k17(w, undefined, undefined, w.b1), await k17(w, undefined, undefined, w.b2)];
      expect(Number(t.total)).toBe(minus(b.commission_payable));
      expect(Number(x.total) + Number(y.total)).toBe(Number(t.total));
      expect(Number(t.extra.staff_debt)).toBe(b.staff_receivable ?? 0);
      expect(Number(x.extra.staff_debt) + Number(y.extra.staff_debt)).toBe(Number(t.extra.staff_debt));
    }
  }, 90_000);
  it("a rest left waiting for a bill still paid in instalments: allowed only then, and Rekap stops asking the owner", async () => {
    const w = await world();
    const id = await owing(w);
    const part = async () => ({ collected: 100_000, waived: 0, method: "transfer" as const, receivedOn: await today(), reference: "TRF-3" });
    expect(await why(as(w.own, async (db) => decideStaffDebt(db, key(), id, await part())))).toBe("ERR_VERSION_CONFLICT:rest_open");
    expect(await open(w)).toEqual([[600_000, "open", false]]);
    // the bills themselves are proven in commission.test.ts; here one stands in for them, in this database only
    const def = (await sql(`select pg_get_functiondef('staff_open_instalments(uuid,uuid)'::regprocedure) d`))[0].d as string;
    await sql(`create or replace function public.staff_open_instalments(p_tenant uuid, p_staff uuid) returns table (invoice_id uuid, number text, branch_id uuid, unpaid bigint, may_earn bigint)
      language sql stable set search_path = pg_catalog, pg_temp as $$ select p_staff, 'INV-1'::text, b.id, 1000000::bigint, 50000::bigint from public.branches b where b.tenant_id = p_tenant and b.code = 'PT1' $$`);
    try {
      expect(await open(w)).toEqual([[600_000, "open", false]]); // nothing decided yet
      await as(w.own, async (db) => decideStaffDebt(db, key(), id, await part()));
      expect(await open(w)).toEqual([[500_000, "open", true]]);
      const c = await as(w.own, (db) => getStaffDebt(db, id));
      expect([c.state, c.instalments.length, c.entries.length, Number(c.debt[0].amount)]).toEqual(["open", 1, 1, 500_000]);
      await earn(w, 50_000, 2); // the instalment arrives: half of it is taken
      expect(await line(await payout(w, 2), w.bc)).toEqual([50_000, 0, 25_000, 25_000, 475_000]);
    } finally {
      await sql(def);
    }
    expect(await open(w)).toEqual([[475_000, "open", false]]); // no bill left: it asks again
    await agree(w);
  });
  it("two tabs partially deciding a staff debt: the stale tab refuses with debt_changed; replay succeeds and non-owners still get forbidden", async () => {
    const w = await world();
    const id = await owing(w);
    const on = await today();
    const def = (await sql(`select pg_get_functiondef('staff_open_instalments(uuid,uuid)'::regprocedure) d`))[0].d as string;
    await sql(`create or replace function public.staff_open_instalments(p_tenant uuid, p_staff uuid) returns table (invoice_id uuid, number text, branch_id uuid, unpaid bigint, may_earn bigint)
      language sql stable set search_path = pg_catalog, pg_temp as $$ select p_staff, 'INV-1'::text, b.id, 1000000::bigint, 50000::bigint from public.branches b where b.tenant_id = p_tenant and b.code = 'PT1' $$`);
    try {
      const k1 = key();
      const first = { collected: 200_000, waived: 0, method: "transfer" as const, receivedOn: on, reference: "TRF-T1" };
      await as(w.own, (db) => decideStaffDebt(db, k1, id, first, 600_000));
      // replay of the first tab's key still returns its stored answer even though the remaining debt moved to 400_000
      expect(await why(as(w.own, (db) => decideStaffDebt(db, k1, id, first, 600_000)))).toBe("ok");
      // second tab still showing 600_000 tries to record another 200_000 with a fresh key -> refused
      expect(await why(as(w.own, (db) => decideStaffDebt(db, key(), id, { ...first, reference: "TRF-T2" }, 600_000)))).toBe("ERR_VERSION_CONFLICT:debt_changed");
      // non-owner with stale seen still gets ERR_FORBIDDEN, never ERR_VERSION_CONFLICT
      expect(await why(as(w.fin, (db) => decideStaffDebt(db, key(), id, { ...first, reference: "TRF-T3" }, 600_000)))).toMatch(/^ERR_FORBIDDEN/);
      const c = await as(w.own, (db) => getStaffDebt(db, id));
      expect([c.entries.length, Number(c.debt[0].amount)]).toEqual([1, 400_000]);
    } finally {
      await sql(def);
    }
    await agree(w);
  });
  it("a locked month: a payout and money received dated in it are posted into the next open month, once, and both accounts still close", async () => {
    const w = await world();
    const id = await owing(w);
    await drain();
    const last = await period(1);
    await sql(`insert into ledger_periods (tenant_id, period, locked_by, command_key) values ($1, $2, $3, $4)`, [w.t, last, w.fin.staffId, `lock-${key()}`]);
    await as(w.own, (db) => decideStaffDebt(db, key(), id, { collected: 600_000, waived: 0, method: "transfer", receivedOn: `${last}-15`, reference: "TRF-4" }));
    expect((await books(w)).staff_receivable).toBeUndefined();
    const e = await sql(`select period from journal_entries where tenant_id = $1 and posting_key like 'staff_debt_collected:%'`, [w.t]);
    expect(e.map((x) => x.period)).toEqual([await period(0)]);
  });
  it("midnight WIB: earned one millisecond before the month ends is in its batch, at midnight in the next", async () => {
    const w = await world();
    const end = `(date_trunc('month', now() at time zone 'Asia/Jakarta') - interval '1 month') at time zone 'Asia/Jakarta'`;
    const [a, b] = [await earn(w, 300, 2), await earn(w, 7_000, 2)];
    await unguarded(["commission_entitlements"], async () => {
      await sql(`update commission_entitlements set accrued_at = ${end} - interval '1 millisecond' where id = $1`, [a]);
      await sql(`update commission_entitlements set accrued_at = ${end} where id = $1`, [b]);
    });
    expect(await line(await payout(w, 2), w.bc)).toEqual([300, 0, 0, 300, 0]);
    expect(await line(await payout(w, 1), w.bc)).toEqual([7_000, 0, 0, 7_000, 0]);
    await agree(w);
  });
  it("very large amounts stay exact; a debt decision above the debt, of zero or with a minus records nothing", async () => {
    const w = await world();
    const big = 900_000_000_001;
    const id = await owing(w, big);
    const on = await today();
    const d = (collected: number) => why(as(w.own, (db) => decideStaffDebt(db, key(), id, { collected, waived: 0, method: "transfer", receivedOn: on, reference: "TRF-5" })));
    expect([await d(big + 1), await d(0), await d(-1)]).toEqual(["ERR_VERSION_CONFLICT:above_debt", "ERR_INVALID_INPUT:debt_amounts", "ERR_INVALID_INPUT:debt_amounts"]);
    expect(await d(big)).toBe("ok");
    expect(await books(w)).toEqual({}); // paid out and received back through the same bank
  });
});

describe("repairs after the outside review (migrations commission_review, commission_review_2)", () => {
  it("a batch rejected after an earlier one was paid: the case of who left opens, and closes, without waiting for another batch", async () => {
    const w = await world();
    const e = await earn(w, 100_000, 5);
    await payout(w, 5);
    await leave(w.bc);
    await takeBack(w, e, 100_000, 4);
    const four = await submit(w, 4);
    await as(w.own, (db) => decideApproval(db, four.approval, true));
    const three = await submit(w, 3); // allowed: the earlier one is approved
    await as(w.fin, (db) => markBatchPaid(db, key(), four.batchId, "transfer"));
    expect(await cases(w.bc)).toEqual([]); // the next batch still has a line of this person
    await as(w.own, (db) => decideApproval(db, three.approval, false, "Tunggu dulu"));
    expect((await cases(w.bc)).map((c) => [c.a, c.state])).toEqual([[100_000, "open"]]);
    await payout(w, 3);
    await earn(w, 200_000, 2);
    const two = await submit(w, 2); // takes the 100.000
    await as(w.own, (db) => decideApproval(db, two.approval, true));
    await earn(w, 10_000, 1);
    const last = await submit(w, 1);
    await as(w.fin, (db) => markBatchPaid(db, key(), two.batchId, "transfer"));
    await as(w.own, (db) => decideApproval(db, last.approval, false, "Tunggu dulu"));
    expect((await cases(w.bc)).map((c) => [c.a, c.state, c.closed_as])).toEqual([[100_000, "settled", "recovered"]]);
  });
  it("a month before one already submitted is not opened: its commission is in that batch", async () => {
    const w = await world();
    await earn(w, 100_000, 3);
    const s = await submit(w, 2);
    const early = await period(3);
    expect(await why(as(w.fin, (db) => openBatch(db, key(), early)))).toBe("ERR_VERSION_CONFLICT:later_batch_exists");
    expect(await line(s.batchId, w.bc)).toEqual([100_000, 0, 0, 100_000, 0]);
    await as(w.own, (db) => decideApproval(db, s.approval, false, "Bulan sebelumnya dulu")); // a draft does not block
    await as(w.fin, (db) => openBatch(db, key(), early));
  });
  it("batches from before 0269: a correction between submit and payment of one is not booked again by the next", async () => {
    const w = await world();
    const e = await earn(w, 100_000, 3);
    const a = await submit(w, 3);
    expect(await takeBack(w, e, 40_000, 2)).toBe(false);
    await as(w.own, (db) => decideApproval(db, a.approval, true));
    await as(w.fin, (db) => markBatchPaid(db, key(), a.batchId, "transfer"));
    await earn(w, 100_000, 2);
    const b = await payout(w, 2);
    await unguarded(["payout_batch_branches", "payout_batch_lines"], async () => {
      await sql(`delete from payout_batch_branches where batch_id = any($1)`, [[a.batchId, b]]);
      await sql(`update payout_batch_lines set lowered = null, recovered = null, set_off = null where batch_id = any($1)`, [[a.batchId, b]]);
    });
    expect(await books(w)).toEqual({ bank: -160_000, commission_expense: 160_000 });
  });
  it("a last day set beforehand: the daily run opens the case once that day is over, once", async () => {
    const w = await world();
    const e = await earn(w, 100_000, 4);
    await payout(w, 4);
    await takeBack(w, e, 100_000, 3);
    await payout(w, 3);
    const end = (at: string) => sql(`update memberships set effective_from = now() - interval '1 day', effective_to = ${at} where id = (select membership_id from staff where id = $1)`, [w.bc.staffId]);
    await end(`now() + interval '2 days'`);
    expect([await runExitScan(worker), await cases(w.bc)]).toEqual([0, []]);
    await unguarded(["memberships"], () => end(`now() - interval '1 minute'`).then(() => {})); // the day passes: no command, no trigger
    expect(await cases(w.bc)).toEqual([]);
    expect(await runExitScan(worker)).toBe(1);
    expect(await runExitScan(worker)).toBe(0);
    expect((await cases(w.bc)).map((c) => [c.a, c.state])).toEqual([[100_000, "open"]]);
    for (const p of [w.own, w.fin]) expect(await why(as(p, (db) => db.query(`select commission_exit_scan_tenant($1)`, [w.t])))).toBe("raw:42501");
  });
  it("two cases of one person from before 0269: money received on the one and the rest waived on the other reads as settled", async () => {
    const w = await world();
    const a = await earn(w, 400_000, 4); const b = await earn(w, 100_000, 4);
    await payout(w, 4);
    await takeBack(w, a, 400_000, 3);
    const l1 = await payout(w, 3);
    await takeBack(w, b, 100_000, 2);
    const l2 = await payout(w, 2);
    await unguarded(["staff_commission_receivables"], async () => {
      await sql(`insert into staff_commission_receivables (tenant_id, staff_id, source_batch_line_id, amount) select tenant_id, staff_id, id, carry_forward_out from payout_batch_lines where batch_id = any($1)`, [[l1, l2]]);
    });
    const [one, two] = await cases(w.bc);
    const def = (await sql(`select pg_get_functiondef('staff_open_instalments(uuid,uuid)'::regprocedure) d`))[0].d as string;
    await sql(`create or replace function public.staff_open_instalments(p_tenant uuid, p_staff uuid) returns table (invoice_id uuid, number text, branch_id uuid, unpaid bigint, may_earn bigint)
      language sql stable set search_path = pg_catalog, pg_temp as $$ select p_staff, 'INV-1'::text, b.id, 1000000::bigint, 50000::bigint from public.branches b where b.tenant_id = p_tenant and b.code = 'PT1' $$`);
    try {
      await as(w.own, async (db) => decideStaffDebt(db, key(), one.id, { collected: 300_000, waived: 0, method: "transfer", receivedOn: await today(), reference: "TRF-9" }));
    } finally {
      await sql(def);
    }
    await as(w.own, (db) => decideStaffDebt(db, key(), two.id, { collected: 0, waived: 200_000, reason: "Sisanya dihapuskan" }));
    expect((await cases(w.bc)).map((c) => c.state)).toEqual(["settled", "settled"]);
    await agree(w);
  });
  it("marked paid a second time: the same method is a repeat, another one hears that it is paid", async () => {
    const w = await world();
    await earn(w, 100_000, 2);
    const b = await payout(w, 2, "transfer");
    expect(await why(as(w.fin, (db) => markBatchPaid(db, key(), b, "transfer")))).toBe("ok");
    expect(await why(as(w.fin, (db) => markBatchPaid(db, key(), b, "cash")))).toBe("ERR_VERSION_CONFLICT:already_paid");
    expect((await sql(`select paid_method m from payout_batches where id = $1`, [b]))[0].m).toBe("transfer");
  });
});
