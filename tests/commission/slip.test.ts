// P30 with N10 point 5 (0278; rulebook 67, 71, 72, 99): the pay date, a submit with the amounts that were read, the slip, the file for the tax adviser, the
// working status and tax withheld with its posting. Synthetic data only.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { createRule, exportBatch, exportCsv, getBatch, getSlip, listBatches, markBatchPaid, myCommission, openBatch, sendBatch } from "../../src/modules/commission/commission";
import { employmentOf, setEmployment } from "../../src/modules/commission/employment";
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
async function payout(w: W, m: number, method: "transfer" | "cash" = "transfer", taxes?: Record<string, number>) {
  const s = await submit(w, m);
  await as(w.own, (db) => decideApproval(db, s.approval, true));
  await as(w.fin, (db) => markBatchPaid(db, key(), s.batchId, method, taxes));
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

const plus = async (days: number, from?: string) => (await sql(`select to_char($1::date + $2::int, 'YYYY-MM-DD') d`, [from ?? await today(), days]))[0].d as string;

describe("N10 point 5: a draft shows names and amounts, and what is submitted is what was read", () => {
  it("the draft total equals the submitted total when nothing changed", async () => {
    const w = await world();
    await earn(w, 700_000, 2); await earn(w, 55_000, 2, w.b2, w.mgr);
    const id = await open(w, 2);
    const d = await see(w, id);
    expect(d.preview.map((l) => [l.staff_id, Number(l.net_payable)]).sort()).toEqual([[w.bc.staffId, 700_000], [w.mgr.staffId, 55_000]].sort());
    await as(w.fin, (db) => sendBatch(db, key(), id, { payOn: d.window!.suggested, seen: d.seen! }));
    const after = await see(w, id);
    expect(after.lines.map((l) => [l.staff_id, Number(l.net_payable)]).sort()).toEqual(d.preview.map((l) => [l.staff_id, Number(l.net_payable)]).sort());
    expect([after.batch.state, after.batch.pay_on, after.window, after.seen]).toEqual(["pending_approval", d.window!.suggested, null, null]);
  });
  it("an earning that came after the draft was read refuses the submit and nothing is left behind; read again, it passes; twice the same press is one submit", async () => {
    const w = await world();
    await earn(w, 700_000, 2);
    const id = await open(w, 2);
    const old = await see(w, id);
    await earn(w, 10_000, 2);
    expect(await why(as(w.fin, (db) => sendBatch(db, key(), id, { payOn: old.window!.suggested, seen: old.seen! })))).toBe("ERR_VERSION_CONFLICT:amounts_changed");
    expect((await sql(`select state, pay_on, (select count(*)::int from payout_batch_lines where batch_id = b.id) n from payout_batches b where id = $1`, [id]))[0]).toEqual({ state: "draft", pay_on: null, n: 0 });
    const d = await see(w, id);
    const k = key();
    const send = () => as(w.fin, (db) => sendBatch(db, k, id, { payOn: d.window!.suggested, seen: d.seen! }));
    expect(await send()).toBe(await send());
    expect((await sql(`select count(*)::int n from approvals where tenant_id = $1 and type = 'commission_batch'`, [w.t]))[0].n).toBe(1);
  });
});

describe("rule 67: the pay date", () => {
  it("is wanted when there is something to pay, lies in the month after closing, is frozen after the submit and suggested from the batch before", async () => {
    const w = await world();
    await earn(w, 700_000, 1);
    const id = await open(w, 1);
    const d = await see(w, id);
    const { first, last, suggested, late } = d.window!;
    expect([late, first, suggested >= first && suggested <= last]).toEqual([false, await today(), true]);
    // the month closed on its last day, so the last day is the end of this month
    expect(last).toBe((await sql(`select to_char(date_trunc('month', now() at time zone 'Asia/Jakarta') + interval '1 month - 1 day', 'YYYY-MM-DD') d`))[0].d);
    const send = (payOn: string | null) => why(as(w.fin, (db) => sendBatch(db, key(), id, { payOn, seen: d.seen! })));
    expect(await send(null)).toBe("ERR_INVALID_INPUT:pay_date_missing");
    expect(await send(await plus(-1, first))).toBe("ERR_INVALID_INPUT:pay_date");
    expect(await send(await plus(1, last))).toBe("ERR_INVALID_INPUT:pay_date");
    expect(await send(last)).toBe("ok");
    expect((await as(w.own, (db) => listBatches(db))).batches[0].pay_on).toBe(last);
    expect((await as(w.bc, (db) => myCommission(db, last.slice(0, 7)))).lines[0].pay_on).toBe(last);
    await expect(sql(`update payout_batches set pay_on = pay_on + 1 where id = $1`, [id])).rejects.toThrow(/a batch moves/);
  });
  it("a batch whose month has passed says so and gets two weeks; without anything to pay no date is needed", async () => {
    const w = await world();
    const id = await open(w, 3);
    const d = await see(w, id);
    expect([d.window!.late, d.window!.first, d.window!.last]).toEqual([true, await today(), await plus(14)]);
    expect(await why(as(w.fin, (db) => sendBatch(db, key(), id, { payOn: null, seen: d.seen! })))).toBe("ok");
  });
});

describe("rule 71: the slip", () => {
  it("adds up to the amount paid, names the month of what was taken back, and is there only for a paid batch", async () => {
    const w = await world();
    const e = await earn(w, 400_000, 3);
    await payout(w, 3);
    await takeBack(w, e, 400_000, 2);
    const f = await earn(w, 800_000, 2);
    await takeBack(w, f, 100_000, 2);
    const s = await submit(w, 2);
    expect(await why(as(w.bc, (db) => getSlip(db, s.batchId)))).toBe("ERR_NOT_FOUND:slip not found");
    await as(w.own, (db) => decideApproval(db, s.approval, true));
    await as(w.fin, (db) => markBatchPaid(db, key(), s.batchId, "transfer"));
    const slip = await as(w.bc, (db) => getSlip(db, s.batchId));
    const paid = await today();
    expect(slip).toMatchObject({ clinic: "PT Slip Sintetis", paid_on: paid, paid_method: "transfer", withheld: null, types: [{ type: "performer", count: 1, amount: 800_000 }] });
    expect([slip.gross, slip.lowered, slip.recovered, slip.net_payable, slip.carry_forward_out].map(Number)).toEqual([800_000, 100_000, 350_000, 350_000, 50_000]);
    expect(Number(slip.gross) - Number(slip.lowered) - Number(slip.recovered)).toBe(Number(slip.net_payable));
    expect(slip.recovered_months).toEqual([{ month: paid.slice(0, 7), amount: 350_000 }]);
    for (const p of [w.own, w.fin, w.aud]) expect((await as(p, (db) => getSlip(db, s.batchId, w.bc.staffId))).staff).toBe(slip.staff);
  });
  it("nobody reads another person's slip but owner, finance and auditor; not Admin Pusat, not another clinic", async () => {
    const w = await world(); const x = await world();
    await earn(w, 400_000, 2);
    const id = await payout(w, 2);
    expect(await why(as(w.mgr, (db) => getSlip(db, id, w.bc.staffId)))).toBe("ERR_NOT_FOUND:slip not found");
    expect(await why(as(w.mgr, (db) => getSlip(db, id)))).toBe("ERR_NOT_FOUND:slip not found");
    expect(await why(as(w.ap, (db) => getSlip(db, id, w.bc.staffId)))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [x.own, x.fin, x.bc]) expect(await why(as(p, (db) => getSlip(db, id, w.bc.staffId)))).toBe("ERR_NOT_FOUND:slip not found");
  });
});

describe("rule 99: tax withheld, switched off until the accountant answered", () => {
  it("closed: no tax is taken and a batch is paid as before", async () => {
    const w = await world();
    await earn(w, 500_000, 2);
    const s = await submit(w, 2);
    await as(w.own, (db) => decideApproval(db, s.approval, true));
    expect((await see(w, s.batchId)).tax_on).toBe(false);
    expect(await why(as(w.fin, (db) => markBatchPaid(db, key(), s.batchId, "transfer", { [w.bc.staffId]: 10_000 })))).toBe("ERR_VERSION_CONFLICT:tax_off");
    await as(w.fin, (db) => markBatchPaid(db, key(), s.batchId, "transfer"));
    expect(await agree(w)).toEqual({ bank: -500_000, commission_expense: 500_000 });
    expect((await sql(`select count(*)::int n from payout_batch_taxes where tenant_id = $1`, [w.t]))[0].n).toBe(0);
  });
  it("open: 12.000.000 with 300.000 tax leaves 11.700.000 from the bank and 300.000 owed to the state, over two branches to the rupiah", async () => {
    const w = await world();
    await tax(w);
    await earn(w, 7_000_001, 2); await earn(w, 4_999_999, 2, w.b2);
    const s = await submit(w, 2);
    await as(w.own, (db) => decideApproval(db, s.approval, true));
    expect((await see(w, s.batchId)).tax_on).toBe(true);
    const pay = (taxes: Record<string, unknown> | undefined, k = key(), p = w.fin) => why(as(p, (db) => markBatchPaid(db, k, s.batchId, "transfer", taxes as Record<string, number>)));
    expect(await pay(undefined)).toBe("ERR_INVALID_INPUT:tax_missing");
    for (const v of [-1, 1.5, "", null]) expect(await pay({ [w.bc.staffId]: v }), String(v)).toBe("ERR_INVALID_INPUT:tax_amount");
    expect(await pay({ [w.bc.staffId]: 12_000_001 })).toBe("ERR_INVALID_INPUT:tax_above_pay"); // 0349: named apart
    expect(await pay({ [w.bc.staffId]: 0, [w.mgr.staffId]: 0 })).toBe("ERR_INVALID_INPUT:tax_amount");
    for (const p of [w.own, w.aud, w.mgr, w.bc]) expect(await pay({ [w.bc.staffId]: 300_000 }, key(), p)).toMatch(/^ERR_FORBIDDEN/);
    const k = key();
    expect([await pay({ [w.bc.staffId]: 300_000 }, k), await pay({ [w.bc.staffId]: 300_000 }, k)]).toEqual(["ok", "ok"]);
    expect(await sql(`select withheld::int w from payout_batch_taxes where batch_id = $1`, [s.batchId])).toEqual([{ w: 300_000 }]);
    expect(await agree(w)).toEqual({ bank: -11_700_000, commission_expense: 12_000_000, income_tax_payable: -300_000 });
    // each branch owes its share of the tax; which of the two carries the odd rupiah does not matter
    const lines = await entry(`commission_paid:${s.batchId}`);
    const of = (b: string, k: string) => lines.filter((l) => l[0] === k && l[1] === b).reduce((a, l) => a + (l[2] as number) - (l[3] as number), 0);
    expect(["PT1", "PT2"].map((b) => [of(b, "commission_payable"), of(b, "bank") + of(b, "income_tax_payable")])).toEqual([[7_000_001, -7_000_001], [4_999_999, -4_999_999]]);
    expect([-175_000, -175_001]).toContain(of("PT1", "income_tax_payable"));
    const slip = await as(w.bc, (db) => getSlip(db, s.batchId));
    expect([Number(slip.net_payable), Number(slip.withheld)]).toEqual([12_000_000, 300_000]);
    // the recipient and the readers of commission see it, a colleague and the other clinic do not
    const rows = (p: P) => as(p, async (db) => (await db.query(`select withheld from payout_batch_taxes`)).rows.length);
    expect(await Promise.all([w.bc, w.own, w.mgr, (await world()).fin].map(rows))).toEqual([1, 1, 0, 0]);
    await expect(sql(`update payout_batch_taxes set withheld = 1`)).rejects.toThrow(/insert-only/);
  });
});

describe("rule 72: the file for the tax adviser and the working status", () => {
  it("has the status, the months, the amount before tax and both dates; it stays as it was when the status is corrected after the payment", async () => {
    const w = await world();
    const e = await earn(w, 400_000, 3);
    await payout(w, 3);
    await takeBack(w, e, 100_000, 2);
    await earn(w, 800_000, 2);
    await as(w.own, (db) => setEmployment(db, key(), w.bc.staffId, "permanent", "2020-01-01"));
    const id = await payout(w, 2, "cash");
    const day = await today();
    const read = async () => exportCsv(await as(w.fin, (db) => exportBatch(db, id))).split("\r\n");
    const csv = await read();
    expect(csv[0]).toBe("Periode,Penerima,Status Kerja,Kotor,Penurunan,Utang Masuk,Potongan Utang,Potongan Pertama Dibayar,Sebelum Pajak,Utang Dibawa,Tanggal Disetujui,Tanggal Dibayar");
    expect(csv[1].split(",").slice(2)).toEqual(["Pegawai tetap", "800000", "0", "100000", "100000", `${day.slice(0, 7)}: 100000`, "700000", "0", day, day]);
    await as(w.own, (db) => setEmployment(db, key(), w.bc.staffId, "independent", "2020-01-01"));
    expect(await read()).toEqual(csv);
    expect(csv.join()).not.toMatch(/NPWP|NIK/);
    expect((await sql(`select count(*)::int n from audit_events where tenant_id = $1 and action = 'export' and object_id = $2`, [w.t, id]))[0].n).toBe(2);
    for (const p of [w.mgr, w.bc, w.ap]) expect(await why(as(p, (db) => exportBatch(db, id)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as((await world()).fin, (db) => exportBatch(db, id)))).toBe("ERR_NOT_FOUND:batch not found");
  });
  it("the status is recorded by the owner, or by Admin Pusat for who they manage; from a date; one press is one row; old rows stay", async () => {
    const w = await world(); const x = await world();
    const set = (p: P, who: P, status = "permanent", from = "2026-01-01", k = key()) => why(as(p, (db) => setEmployment(db, k, who.staffId, status as never, from)));
    expect([await set(w.ap, w.bc), await set(w.own, w.fin)]).toEqual(["ok", "ok"]);
    expect(await set(w.ap, w.fin)).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.fin, w.aud, w.mgr, w.bc]) expect(await set(p, w.bc)).toMatch(/^ERR_FORBIDDEN/);
    expect(await set(x.own, w.bc)).toMatch(/^ERR_NOT_FOUND/);
    expect([await set(w.own, w.bc, "boss"), await set(w.own, w.bc, "permanent", "1900-01-01")]).toEqual(["ERR_INVALID_INPUT:employment_status", "ERR_INVALID_INPUT:employment_from"]);
    const k = key();
    expect([await set(w.own, w.bc, "independent", "2026-06-01", k), await set(w.own, w.bc, "independent", "2026-06-01", k)]).toEqual(["ok", "ok"]);
    expect((await as(w.own, (db) => employmentOf(db, w.bc.staffId))).map((r) => [r.status, r.from])).toEqual([["independent", "2026-06-01"], ["permanent", "2026-01-01"]]);
    expect([(await as(w.bc, (db) => employmentOf(db, w.bc.staffId))).length, (await as(w.mgr, (db) => employmentOf(db, w.bc.staffId))).length, (await as(x.own, (db) => employmentOf(db, w.bc.staffId))).length]).toEqual([2, 0, 0]);
    await expect(sql(`delete from staff_employments`)).rejects.toThrow(/insert-only/);
  });
});

describe("repairs after the attack on 0278", () => {
  const approved = async (w: W, m: number) => { const s = await submit(w, m); await as(w.own, (db) => decideApproval(db, s.approval, true)); return s.batchId; };
  const withheld = async (id: string) => (await sql(`select withheld::int w from payout_batch_taxes where batch_id = $1`, [id])).map((r) => r.w);
  it("the owner reads the pay date in the request that is approved", async () => {
    const w = await world();
    await earn(w, 500_000, 1);
    const s = await submit(w, 1);
    const want = (await see(w, s.batchId, w.own)).batch.pay_on;
    const subject = await as(w.own, async (db) => (await db.query(`select approval_subject($1) as r`, [s.approval])).rows[0].r);
    expect([subject.kind, Number(subject.net), subject.pay_on]).toEqual(["payout_batch", 500_000, want]);
  });
  it("while tax is recorded no way around it pays without an answer per person, also not the command of the earlier app version", async () => {
    const w = await world();
    await tax(w);
    await earn(w, 500_000, 2);
    const id = await approved(w, 2);
    expect(await why(as(w.fin, async (db) => { try { await db.query(`select commission_batch_mark_paid($1, 'transfer')`, [id]); } catch (e) { throw Object.assign(new Error((e as Error).message), { code: (e as Error).message }); } }))).toBe("raw:ERR_INVALID_INPUT: tax_missing");
    expect((await see(w, id)).batch.state).toBe("approved");
    await as(w.fin, (db) => markBatchPaid(db, key(), id, "transfer", { [w.bc.staffId]: 0 }));
    expect(await agree(w)).toEqual({ bank: -500_000, commission_expense: 500_000 });
    // a batch that pays nobody needs no answer
    const none = await approved(w, 1);
    await as(w.fin, (db) => markBatchPaid(db, key(), none, "transfer"));
    expect((await see(w, none)).batch.state).toBe("paid");
  });
  it("two finance people at once: one tax is recorded and the other hears that the batch is paid", async () => {
    const w = await world();
    const fin2 = await person(w.t, "finance", []);
    await tax(w);
    await earn(w, 500_000, 2);
    const id = await approved(w, 2);
    const press = (p: P, amount: number) => why(as(p, (db) => markBatchPaid(db, key(), id, "transfer", { [w.bc.staffId]: amount })));
    const both = await Promise.all([press(w.fin, 10_000), press(fin2, 20_000)]);
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT:already_paid", "ok"]);
    expect(await withheld(id)).toHaveLength(1);
    expect((await sql(`select count(*)::int n from domain_events where type = 'CommissionPaid' and aggregate_id = $1`, [id]))[0].n).toBe(1);
  });
  it("cash from petty cash, everything withheld, and a batch submitted before 0269: the books and the sub-ledger agree", async () => {
    const w = await world();
    await tax(w);
    await earn(w, 300_000, 3);
    await payout(w, 3, "cash", { [w.bc.staffId]: 300_000 });
    expect(await agree(w)).toEqual({ commission_expense: 300_000, income_tax_payable: -300_000 });
    await earn(w, 100_000, 2); await earn(w, 50_000, 2, w.b2);
    await payout(w, 2, "cash", { [w.bc.staffId]: 7 });
    expect(await agree(w)).toEqual({ commission_expense: 450_000, income_tax_payable: -300_007, petty_cash: -149_993 });
    await earn(w, 80_000, 1);
    const old = await approved(w, 1);
    // the same batch, as the submit from before 0269 wrote it
    await unguarded(["payout_batch_branches", "payout_batch_lines"], async () => {
      await sql(`delete from payout_batch_branches where batch_id = $1`, [old]);
      await sql(`update payout_batch_lines set lowered = null, recovered = null, set_off = null where batch_id = $1`, [old]);
    });
    await as(w.fin, (db) => markBatchPaid(db, key(), old, "transfer", { [w.bc.staffId]: 5_000 }));
    expect(await agree(w)).toMatchObject({ bank: -75_000, income_tax_payable: -305_007 });
    const slip = await as(w.bc, (db) => getSlip(db, old));
    expect([Number(slip.net_payable), Number(slip.withheld), slip.recovered]).toEqual([80_000, 5_000, null]);
  });
  it("a rejected batch asks for the date again and keeps the earlier choice as its suggestion", async () => {
    const w = await world();
    await earn(w, 500_000, 1);
    const id = await open(w, 1);
    const d = await see(w, id);
    const approval = await as(w.fin, (db) => sendBatch(db, key(), id, { payOn: d.window!.last, seen: d.seen! }));
    await as(w.own, (db) => decideApproval(db, approval, false, "Tanggalnya terlalu lama"));
    const again = await see(w, id);
    expect([again.batch.state, again.window!.suggested, again.seen]).toEqual(["draft", d.window!.last, d.seen]);
    expect(await why(as(w.fin, (db) => sendBatch(db, key(), id, { payOn: again.window!.first, seen: again.seen! })))).toBe("ok");
    expect((await see(w, id)).batch.pay_on).toBe(d.window!.first);
  });
  it("the month of what was taken back: the oldest debt first, over two batches, and an old file does not change", async () => {
    const w = await world();
    const e = [await earn(w, 100_000, 6), await earn(w, 100_000, 5)];
    const paid = [await payout(w, 6), await payout(w, 5)];
    await unguarded(["payout_batches"], async () => { // paid in the month after each closed
      await sql(`update payout_batches set paid_at = ${AGO(5)} where id = $1`, [paid[0]]);
      await sql(`update payout_batches set paid_at = ${AGO(4)} where id = $1`, [paid[1]]);
    });
    await takeBack(w, e[0], 100_000, 4); await takeBack(w, e[1], 100_000, 4);
    await earn(w, 160_000, 4);
    const one = await payout(w, 4);
    const months = async (id: string) => (await as(w.fin, (db) => exportBatch(db, id))).rows[0].recovered_months.map((m) => [m.month, Number(m.amount)]);
    expect(await months(one)).toEqual([[await period(5), 80_000]]);
    await earn(w, 300_000, 3);
    const two = await payout(w, 3);
    // 20.000 left of the first month, then 100.000 of the second
    expect(await months(two)).toEqual([[await period(5), 20_000], [await period(4), 100_000]]);
    expect(await months(one)).toEqual([[await period(5), 80_000]]);
  });
  it("two records of a working status at once are two rows, one key with another answer is refused, and a slip of the own needs no other right", async () => {
    const w = await world();
    const set = (status: string, k: string) => why(as(w.own, (db) => setEmployment(db, k, w.bc.staffId, status as never, "2026-01-01")));
    const k = key();
    expect(await Promise.all([set("permanent", key()), set("independent", key()), set("permanent", k)])).toEqual(["ok", "ok", "ok"]);
    expect(await set("non_permanent", k)).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    expect(await as(w.own, (db) => employmentOf(db, w.bc.staffId))).toHaveLength(3);
  });
});
