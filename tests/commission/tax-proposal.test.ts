// T1 and T1b (DECIDED-q-tax.md, 0349): the proposed PPh 21 for somebody who is not an employee, the gross of a doctor, payments of one month together, and the
// correction of a wrong tax on a paid batch with its posting. Synthetic data only.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { correctTax, createRule, exportBatch, exportCsv, getBatch, getSlip, markBatchPaid, myCommission, openBatch, sendBatch, taxDue, taxSheet } from "../../src/modules/commission/commission";
import { setEmployment } from "../../src/modules/commission/employment";
import { proposedTax } from "../../src/modules/commission/tax";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { signGate } from "../support/gate";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let worker: pg.Pool; let owner: pg.Pool;
let n = 0;
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
type W = { t: string; b1: string; b2: string; own: P; fin: P; aud: P; mgr: P; bc: P; ap: P; version: string };
const TENANT_WIDE = ["owner", "finance", "auditor", "admin_pusat"];
const key = () => crypto.randomUUID();
const sql = async (q: string, args: unknown[] = []) => (await h.admin.query(q, args)).rows;
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));

async function person(t: string, role: Role, branches: string[]): Promise<P> {
  const acc = (await sql(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`slip${++n}@klinik-sintetis.test`]))[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: `Staf ${role} ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] };
}
async function world(): Promise<W> {
  const t = (await sql(`insert into tenants_registry (lifecycle_state) values ('live') returning id`))[0].id as string;
  await sql(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Slip Sintetis', 'emkm')`, [t]);
  const br = async (c: string) => (await sql(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [t, c]))[0].id as string;
  const b1 = await br("PT1"); const b2 = await br("PT2");
  const [own, fin, aud, mgr, bc] = [await person(t, "owner", []), await person(t, "finance", []), await person(t, "auditor", []), await person(t, "manager", [b1, b2]), await person(t, "bc", [b1, b2])];
  const ap = await person(t, "admin_pusat", []);
  const { versionId } = await as(fin, (db) => createRule(db, key(), { contributionType: "performer", name: "Uji", kind: "fixed", fixedAmount: 1 }));
  return { t, b1, b2, own, fin, aud, mgr, bc, ap, version: versionId };
}
const AGO = (m: number) => `(date_trunc('month', now() at time zone 'Asia/Jakarta') - make_interval(months => ${m}) + interval '10 days') at time zone 'Asia/Jakarta'`;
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
const open = async (w: W, m: number) => { const k = await period(m); return (await as(w.fin, (db) => openBatch(db, key(), k))).batchId; };
const see = (w: W, id: string, p = w.fin) => as(p, (db) => getBatch(db, id));
async function submit(w: W, m: number) {
  const batchId = await open(w, m);
  const d = await see(w, batchId);
  return { batchId, approval: await as(w.fin, (db) => sendBatch(db, key(), batchId, { payOn: d.window!.suggested, seen: d.seen! })) };
}
async function payout(w: W, m: number, method: "transfer" | "cash" = "transfer", taxes?: Record<string, number>, bases?: Record<string, number>) {
  const s = await submit(w, m);
  await as(w.own, (db) => decideApproval(db, s.approval, true));
  await as(w.fin, (db) => markBatchPaid(db, key(), s.batchId, method, taxes, bases));
  return s.batchId;
}
const tax = (w: W) => signGate(as, "commission_tax_advice", w.fin, w.own);
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p30", limit: 200, leaseSeconds: 5 });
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

/** Somebody's status since long ago. */
const status = (w: W, p: P, s: "independent" | "company" | "permanent") => as(w.own, (db) => setEmployment(db, key(), p.staffId, s, "2020-01-01"));
async function approved(w: W, m: number) {
  const s = await submit(w, m);
  await as(w.own, (db) => decideApproval(db, s.approval, true));
  return s.batchId;
}
const row = async (batch: string, p: P) => (await sql(`select withheld::bigint w, employment e, tax_base::bigint b, proposed::bigint p, rule_version r, tax_month m from payout_batch_taxes where batch_id = $1 and staff_id = $2`, [batch, p.staffId]))[0];

describe("T1: the proposal", () => {
  it("counts Pasal 17 on half of the gross, step by step; the page and the database count the same", async () => {
    const w = await world();
    await earn(w, 1_000_000, 2);
    const id = await approved(w, 2);
    const rule = (await as(w.fin, (db) => taxSheet(db, id))).rule!;
    expect([rule.version, rule.base_percent, rule.steps.map((s) => s.percent)]).toEqual(["PMK168-2023", 50, [5, 15, 25, 30, 35]]);
    // the examples of the decision: 4,000,000 and the doctor's 45,000,000 of PMK 168/2023
    for (const [gross, want] of [[4_000_000, 100_000], [45_000_000, 1_125_000], [0, 0], [1, 0], [120_000_000, 3_000_000], [120_000_100, 3_000_007], [600_000_000, 44_000_000], [20_000_000_000, 3_194_000_000]]) {
      expect([gross, Number((await sql(`select income_tax_on($1, '2026-12-01') t`, [gross]))[0].t)]).toEqual([gross, want]);
      expect([gross, proposedTax(gross, 0, rule)]).toEqual([gross, want]);
    }
    for (const g of [7, 33_333_333, 119_999_999, 500_000_001, 999_999_999]) expect(proposedTax(g, 70_000_001, rule)).toBe(Number((await sql(`select income_tax_on($1::bigint + 70000001, '2026-12-01') - income_tax_on(70000001, '2026-12-01') t`, [g]))[0].t));
    expect((await sql(`select income_tax_on(1000000, '2023-12-01') t`))[0].t).toBe("0"); // before the rule: none
  });
  it("is made for somebody who is not an employee only; the gross of a doctor is stored with the batch and never less than the commission; the slip and the file have it", async () => {
    const w = await world();
    await tax(w);
    const [emp, own] = [await person(w.t, "therapist", [w.b1]), await person(w.t, "doctor", [w.b1])];
    await earn(w, 4_000_000, 2); await earn(w, 2_000_000, 2, w.b1, emp); await earn(w, 9_000_000, 2, w.b1, own); await earn(w, 500_000, 2, w.b2, w.mgr);
    await status(w, w.bc, "independent"); await status(w, emp, "permanent"); await status(w, own, "company");
    const id = await approved(w, 2);
    const t = await as(w.fin, (db) => taxSheet(db, id));
    const of = (p: P) => t.people.find((x) => x.staff_id === p.staffId)!;
    expect([of(w.bc), of(emp), of(own), of(w.mgr)].map((x) => [x.employment, x.proposed === null ? null : Number(x.proposed)])).toEqual([["independent", 100_000], ["permanent", null], ["company", null], [null, null]]);
    const taxes = { [w.bc.staffId]: 250_000, [emp.staffId]: 15_000, [own.staffId]: 0, [w.mgr.staffId]: 0 };
    const pay = (tx: Record<string, number>, b?: Record<string, number>) => why(as(w.fin, (db) => markBatchPaid(db, key(), id, "transfer", tx, b)));
    expect(await pay(taxes, { [w.bc.staffId]: 3_999_999 })).toBe("ERR_INVALID_INPUT:tax_base");
    expect(await pay(taxes, { [emp.staffId]: 9_000_000 })).toBe("ERR_INVALID_INPUT:tax_base"); // an employee has no such gross
    expect(await pay({ ...taxes, [w.bc.staffId]: 4_000_001 })).toBe("ERR_INVALID_INPUT:tax_above_pay");
    expect(await pay(taxes, { [w.bc.staffId]: 10_000_000 })).toBe("ok");
    // outside review 026: a second click is answered only for the gross that was recorded; left out, it is the commission
    expect([await pay(taxes, { [w.bc.staffId]: 10_000_000 }), await pay(taxes, { [w.bc.staffId]: 9_000_000 }), await pay(taxes)]).toEqual(["ok", "ERR_VERSION_CONFLICT:already_paid", "ERR_VERSION_CONFLICT:already_paid"]);
    const m = t.month;
    expect(await row(id, w.bc)).toEqual({ w: "250000", e: "independent", b: "10000000", p: "250000", r: "PMK168-2023", m });
    expect(await row(id, emp)).toEqual({ w: "15000", e: "permanent", b: null, p: null, r: null, m });
    expect(await why(as(w.fin, (db) => taxSheet(db, id)))).toMatch(/^ERR_NOT_FOUND/); // paid: nothing to propose
    const csv = exportCsv(await as(w.aud, (db) => exportBatch(db, id)));
    expect(csv.split("\r\n")[0]).toContain("Masa Pajak,Dasar Bruto PPh 21,Pajak Dipotong,Koreksi Pajak,Diterima");
    expect(csv).toContain(`${m},10000000,250000,0,3750000`);
    expect(csv).toContain("Lewat PT/CV sendiri");
  });
  it("a second click names the commission itself as the gross, or leaves it out: the same payment", async () => {
    const w = await world();
    await tax(w);
    await earn(w, 4_000_000, 2);
    await status(w, w.bc, "independent");
    const id = await approved(w, 2);
    const pay = (b?: Record<string, number>) => why(as(w.fin, (db) => markBatchPaid(db, key(), id, "transfer", { [w.bc.staffId]: 100_000 }, b)));
    expect([await pay(), await pay(), await pay({ [w.bc.staffId]: 4_000_000 }), await pay({ [w.bc.staffId]: 5_000_000 })]).toEqual(["ok", "ok", "ok", "ERR_VERSION_CONFLICT:already_paid"]);
    expect(Number((await row(id, w.bc)).b)).toBe(4_000_000);
  });
  it("counts two payments of one month together, not the months of the year", async () => {
    const w = await world();
    await tax(w); await status(w, w.bc, "independent");
    await earn(w, 100_000_000, 3); await earn(w, 100_000_000, 2);
    const one = await approved(w, 3);
    expect(Number((await as(w.fin, (db) => taxSheet(db, one))).people[0].proposed)).toBe(2_500_000);
    await as(w.fin, (db) => markBatchPaid(db, key(), one, "transfer", { [w.bc.staffId]: 2_500_000 }));
    const two = await approved(w, 2);
    const p = (await as(w.fin, (db) => taxSheet(db, two))).people[0];
    expect([Number(p.gross_before), Number(p.proposed)]).toEqual([100_000_000, 3_000_000 + 6_000_000 - 2_500_000]); // half of 200 million: 60 at 5 %, 40 at 15 %
    // the first payment belongs to an earlier month: nothing carries over
    await unguarded(["payout_batch_taxes"], async () => { await sql(`update payout_batch_taxes set tax_month = '2026-01' where batch_id = $1`, [one]); });
    expect(Number((await as(w.fin, (db) => taxSheet(db, two))).people[0].proposed)).toBe(2_500_000);
  });
  it("somebody whose whole commission went to an old debt still has a gross and a tax: kept with the batch, counted in the month, and Koreksi Pajak takes it", async () => {
    const w = await world();
    await tax(w); await signGate(as, "commission_same_money_advice", w.own, w.own); await status(w, w.bc, "independent");
    const first = await earn(w, 100_000_000, 4);
    await payout(w, 4, "transfer", { [w.bc.staffId]: 2_500_000 });
    await unguarded(["payout_batch_taxes"], async () => { await sql(`update payout_batch_taxes set tax_month = '2026-01' where tenant_id = $1`, [w.t]); });
    expect(await takeBack(w, first, 100_000_000, 3)).toBe(true);
    await earn(w, 100_000_000, 3);
    // all of it is the same money coming back; how that is counted has its own tests (commission.test.ts)
    const def = (await sql(`select pg_get_functiondef('commission_same_money(uuid, uuid, uuid)'::regprocedure) d`))[0].d as string;
    await sql(`create or replace function public.commission_same_money(p_tenant uuid, p_staff uuid, p_batch uuid) returns bigint language sql stable set search_path = pg_catalog, pg_temp as 'select 100000000::bigint'`);
    let id: string;
    try { id = await approved(w, 3); } finally { await sql(def); }
    const p = (await as(w.fin, (db) => taxSheet(db, id))).people[0];
    expect([Number(p.net), Number(p.earned), Number(p.proposed)]).toEqual([0, 100_000_000, 2_500_000]);
    await as(w.fin, (db) => markBatchPaid(db, key(), id, "transfer", {}));
    await as(w.fin, (db) => markBatchPaid(db, key(), id, "transfer", {})); // the second press is the same answer, another gross is not
    expect(await why(as(w.fin, (db) => markBatchPaid(db, key(), id, "transfer", {}, { [w.bc.staffId]: 120_000_000 })))).toBe("ERR_VERSION_CONFLICT:already_paid");
    expect(await row(id, w.bc)).toMatchObject({ w: "0", b: "100000000", p: "2500000", m: await period(0) });
    expect((await see(w, id)).can_correct_tax).toBe(true);
    await as(w.fin, (db) => correctTax(db, key(), id, { staffId: w.bc.staffId, withheld: 2_500_000, seen: 0, method: "transfer", reason: "Pajak komisi yang habis untuk utang" }));
    expect((await books(w)).income_tax_payable).toBe(-5_000_000);
    await earn(w, 100_000_000, 2);
    const later = await approved(w, 2);
    const next = (await as(w.fin, (db) => taxSheet(db, later))).people[0];
    expect([Number(next.gross_before), Number(next.proposed)]).toEqual([100_000_000, 6_500_000]);
  });
  it("is read by owner, finance and auditor of the clinic only", async () => {
    const [w, o] = [await world(), await world()];
    await earn(w, 4_000_000, 2);
    const id = await approved(w, 2);
    for (const p of [w.own, w.fin, w.aud]) expect((await as(p, (db) => taxSheet(db, id))).people).toHaveLength(1);
    for (const p of [w.mgr, w.bc]) expect(await why(as(p, (db) => taxSheet(db, id)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(o.fin, (db) => taxSheet(db, id)))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("T1b: a wrong tax on a paid batch", () => {
  const fix = (w: W, id: string, p: P, withheld: number, seen: number, method: "transfer" | "petty_cash" | "salary" | "clinic" = "transfer", k = key(), by = w.fin, reason = "Jasa dokter salah isi") =>
    as(by, (db) => correctTax(db, k, id, { staffId: p.staffId, withheld, seen, method, reason }));
  it("is corrected by an entry that stays, posts the difference to Utang PPh 21 per branch and shows on the slip; the first amount is not changed; twice the same press is one entry", async () => {
    const w = await world();
    await tax(w); await status(w, w.bc, "independent");
    await earn(w, 3_000_000, 2); await earn(w, 1_000_000, 2, w.b2);
    const id = await payout(w, 2, "transfer", { [w.bc.staffId]: 100_000 });
    const before = await agree(w);
    expect(before.income_tax_payable).toBe(-100_000);
    const k = key();
    const c = await fix(w, id, w.bc, 160_000, 100_000, "transfer", k);
    expect(await fix(w, id, w.bc, 160_000, 100_000, "transfer", k)).toBe(c);
    expect(await entry(`commission_tax:${c}`)).toEqual([["bank", "PT1", 45_000, 0], ["income_tax_payable", "PT1", 0, 45_000], ["bank", "PT2", 15_000, 0], ["income_tax_payable", "PT2", 0, 15_000]]);
    const down = await fix(w, id, w.bc, 120_000, 160_000, "salary");
    expect((await entry(`commission_tax:${down}`)).map((x) => [x[0], x[2], x[3]])).toEqual([["income_tax_payable", 30_000, 0], ["wages_payable", 0, 30_000], ["income_tax_payable", 10_000, 0], ["wages_payable", 0, 10_000]]);
    const clinic = await fix(w, id, w.bc, 140_000, 120_000, "clinic");
    expect((await entry(`commission_tax:${clinic}`)).filter((x) => x[0] === "commission_expense").map((x) => x[2])).toEqual([15_000, 5_000]);
    const after = await agree(w);
    expect(after.income_tax_payable).toBe(-140_000);
    expect((after.bank ?? 0) - (before.bank ?? 0)).toBe(60_000);
    expect(Number((await row(id, w.bc)).w)).toBe(100_000);
    const s = await as(w.bc, (db) => getSlip(db, id));
    expect([Number(s.withheld), s.tax_corrections!.map((x) => [Number(x.amount), x.method])]).toEqual([100_000, [[60_000, "transfer"], [-40_000, "salary"], [20_000, "clinic"]]]);
    expect(Number((await as(w.bc, async (db) => myCommission(db, await period(0)))).lines[0].tax_corrected)).toBe(40_000);
    const d = await see(w, id);
    expect([d.can_correct_tax, d.tax_corrections!.length, Number(d.lines[0].tax_corrected)]).toEqual([true, 3, 40_000]);
    await expect(sql(`update payout_tax_corrections set amount = 1 where id = $1`, [c])).rejects.toThrow();
    expect((await sql(`select count(*)::int n from audit_events where tenant_id = $1 and reason_code = 'commission_tax_corrected'`, [w.t]))[0].n).toBe(3);
  });
  it("refuses what does not fit: another role or clinic, an old page, the same amount, more than the gross, no reason, the clinic paying back, a batch without tax or not paid", async () => {
    const [w, o] = [await world(), await world()];
    await tax(w);
    await earn(w, 4_000_000, 2);
    const id = await payout(w, 2, "transfer", { [w.bc.staffId]: 100_000 });
    for (const p of [w.own, w.aud, w.mgr, w.bc]) expect(await why(fix(w, id, w.bc, 160_000, 100_000, "transfer", key(), p))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(fix(w, id, w.bc, 160_000, 100_000, "transfer", key(), o.fin))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(fix(w, id, w.mgr, 160_000, 0))).toMatch(/^ERR_NOT_FOUND/); // not in the batch
    expect(await why(fix(w, id, w.bc, 160_000, 90_000))).toBe("ERR_VERSION_CONFLICT:tax_changed");
    expect(await why(fix(w, id, w.bc, 100_000, 100_000))).toBe("ERR_INVALID_INPUT:tax_right");
    expect(await why(fix(w, id, w.bc, 4_000_001, 100_000))).toBe("ERR_INVALID_INPUT:tax_right");
    expect(await why(fix(w, id, w.bc, 50_000, 100_000, "clinic"))).toBe("ERR_INVALID_INPUT:tax_method");
    expect(await why(fix(w, id, w.bc, 160_000, 100_000, "transfer", key(), w.fin, "x"))).toBe("ERR_INVALID_INPUT:tax_reason");
    await earn(w, 700_000, 1);
    const waits = await submit(w, 1);
    expect(await why(fix(w, waits.batchId, w.bc, 10_000, 0))).toBe("ERR_VERSION_CONFLICT:tax_not_paid");
    await earn(o, 4_000_000, 2);
    const plain = await payout(o, 2);
    expect(await why(fix(o, plain, o.bc, 10_000, 0))).toBe("ERR_VERSION_CONFLICT:tax_never");
    expect((await see(o, plain, o.fin)).can_correct_tax).toBe(false);
    expect(await sql(`select 1 from payout_tax_corrections where tenant_id = any($1::uuid[])`, [[w.t, o.t]])).toHaveLength(0);
    expect((await as(o.fin, (db) => db.query(`select 1 from payout_tax_corrections`))).rowCount).toBe(0);
  });
  it("reminds of the month before until the 20th, moved past a weekend; corrections count; never another role or clinic", async () => {
    const [w, o] = [await world(), await world()];
    await tax(w);
    await earn(w, 4_000_000, 2);
    const id = await payout(w, 2, "transfer", { [w.bc.staffId]: 100_000 });
    expect(await as(w.fin, (db) => taxDue(db))).toBeNull(); // withheld this month: due next month
    await unguarded(["payout_batch_taxes"], async () => { await sql(`update payout_batch_taxes set tax_month = $2 where batch_id = $1`, [id, await period(1)]); });
    await fix(w, id, w.bc, 130_000, 100_000);
    const due = (await sql(`select to_char(tax_due_day('2026-10', 15), 'YYYY-MM-DD') a, to_char(tax_due_day('2026-10', 20), 'YYYY-MM-DD') b, to_char(tax_due_day('2026-11', 20), 'YYYY-MM-DD') c`))[0];
    expect(due).toEqual({ a: "2026-11-16", b: "2026-11-20", c: "2026-12-21" }); // 15 November and 20 December 2026 are Sundays
    const last = (await sql(`select to_char(tax_due_day($1, 20), 'YYYY-MM-DD') d`, [await period(1)]))[0].d as string;
    const r = await as(w.fin, (db) => taxDue(db));
    if ((await today()) > last) expect(r).toBeNull();
    else expect([r!.month, Number(r!.amount), r!.return_by]).toEqual([await period(1), 130_000, last]);
    for (const p of [w.mgr, w.bc]) expect(await why(as(p, (db) => taxDue(db)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await as(o.fin, (db) => taxDue(db))).toBeNull();
  });
});
