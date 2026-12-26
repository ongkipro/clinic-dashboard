// Rekap Bayaran (PF-2, PR-23, migration 0500): uang duduk of attended shifts, typed lines and the approved commission batch in one sheet; the owner approves, one
// press pays both; an attendance corrected afterwards comes back in the next sheet; the books per branch. Synthetic data only. Roster and attendance are written
// straight into this file's own database (their commands have their own tests); every pay and commission row comes from the commands.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { correctAttendance } from "../../src/modules/attendance/attendance";
import { createRule, getBatch, markBatchPaid, openBatch, sendBatch } from "../../src/modules/commission/commission";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { addItem, myPay, payMonth, payPerson, payRates, paySheet, paySlip, sendSheet, setRate, sheetOfBatch, voidItem } from "../../src/modules/pay/pay";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let worker: pg.Pool; let owner: pg.Pool; let n = 0;
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "auditor", "admin_pusat"];
const key = () => crypto.randomUUID();
const sql = async (q: string, args: unknown[] = []) => (await h.admin.query(q, args)).rows;
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
async function person(t: string, role: Role, name: string, ...branches: string[]): Promise<P> {
  const acc = (await sql(`insert into auth_user (name, email) values ('X', $1) returning id`, [`bayar${++n}@klinik-sintetis.test`]))[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
  if (!WIDE.includes(role)) for (const b of branches) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t, role, branch: WIDE.includes(role) ? undefined : branches[0] };
}
// The months of the story: M2 two months ago, M1 last month, M0 this month; day(m, d) is a day of them.
const wib = new Date(Date.now() + 7 * 3_600_000);
const monthOf = (back: number) => new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
const [M2, M1, M0] = [monthOf(2), monthOf(1), monthOf(0)];
const day = (m: string, d: number) => `${m}-${String(d).padStart(2, "0")}`;

type W = { t: string; b1: string; b2: string; OWN: P; FIN: P; AUD: P; AP: P; MGR: P; DOC: P; BC: P; rule: string };
async function world(name: string): Promise<W> {
  const t = (await sql(`insert into tenants_registry (lifecycle_state) values ('live') returning id`))[0].id as string;
  await sql(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [t, name]);
  const br = async (c: string) => (await sql(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [t, c]))[0].id as string;
  const b1 = await br("P1"); const b2 = await br("P2");
  const w = { t, b1, b2, OWN: await person(t, "owner", "Rina Owner"), FIN: await person(t, "finance", "Fitri Keuangan"), AUD: await person(t, "auditor", "Ari Auditor"), AP: await person(t, "admin_pusat", "Sari Pusat"),
    MGR: await person(t, "manager", "Maya Manajer", b1, b2), DOC: await person(t, "doctor", "dr. Tara", b1, b2), BC: await person(t, "bc", "Bela Konsultan", b1), rule: "" };
  w.rule = (await as(w.FIN, (db) => createRule(db, key(), { contributionType: "performer", name: "Uji", kind: "fixed", fixedAmount: 1 }))).versionId;
  for (const b of [b1, b2]) await sql(`insert into attendance_screens (tenant_id, branch_id, label, token_hash, created_by, created_at) values ($1, $2, 'Meja depan', md5(random()::text) || md5(random()::text), $3, now() - interval '200 days')`, [t, b, w.MGR.staffId]);
  return w;
}
/** A shift of 09.00 to 17.00, and the attendance of it unless the person stayed away. Answers the stay. */
async function shift(w: W, p: P, branch: string, d: string, came = true): Promise<string | null> {
  await sql(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, '09:00', '17:00', 'work', $5)`, [w.t, branch, p.staffId, d, w.MGR.staffId]);
  if (!came) return null;
  const id = (await sql(`insert into staff_attendance (tenant_id, branch_id, staff_id, work_date) values ($1, $2, $3, $4) returning id`, [w.t, branch, p.staffId, d]))[0].id as string;
  await sql(`insert into attendance_entries (tenant_id, attendance_id, came_at, left_at, screen_id, entered_by, entered_as, entered_at)
    select $1, $2, ($3 || ' 08:55')::timestamp at time zone 'Asia/Jakarta', ($3 || ' 17:01')::timestamp at time zone 'Asia/Jakarta', (select id from attendance_screens where tenant_id = $1 and branch_id = $4), $5, $6, ($3 || ' 17:01')::timestamp at time zone 'Asia/Jakarta'`,
    [w.t, id, d, branch, p.staffId, p.role]);
  return id;
}
async function earn(w: W, p: P, amount: number, d: string, branch = w.b1) {
  const c = (await sql(`insert into commission_contributions (tenant_id, branch_id, staff_id, contribution_type, source_kind, source_id, rule_version_id, sale_at)
    values ($1, $2, $3, 'performer', 'treatment_execution', gen_random_uuid(), $4, $5::date + time '10:00') returning id`, [w.t, branch, p.staffId, w.rule, d]))[0].id as string;
  await sql(`insert into commission_entitlements (tenant_id, branch_id, contribution_id, staff_id, amount, basis, fact_kind, fact_id, accrued_at)
    values ($1, $2, $3, $4, $5, 0, 'execution', gen_random_uuid(), $6::date + time '10:00')`, [w.t, branch, c, p.staffId, amount, d]);
}
const see = (w: W, m: string, p = w.FIN) => as(p, (db) => payMonth(db, m));
const send = async (w: W, m: string, seen?: string, k = key()) => { const s = seen ?? (await see(w, m)).seen; return (await as(w.FIN, (db) => sendSheet(db, k, m, s))).result; };
const of = async (w: W, m: string, p: P) => (await see(w, m)).people.find((x) => x.staff_id === p.staffId);
const approval = async (w: W, m: string) => (await see(w, m)).approval_id!;
async function batch(w: W, m: string) {
  const id = (await as(w.FIN, (db) => openBatch(db, key(), m))).batchId;
  const d = await as(w.FIN, (db) => getBatch(db, id));
  return { id, ask: await as(w.FIN, (db) => sendBatch(db, key(), id, { payOn: d.window!.suggested, seen: d.seen! })) };
}
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "pay", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
const entry = async (posting: string) => {
  await drain();
  return (await sql(`select a.key k, b.code c, l.debit::bigint d, l.credit::bigint cr from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id left join branches b on b.id = l.branch_id
     where e.posting_key = $1 order by b.code, a.key`, [posting])).map((x) => [x.k, x.c, Number(x.d), Number(x.cr)]);
};
const cash = async (w: W) => Number((await as(w.FIN, (db) => rollforward(db, { from: day(M2, 1), to: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) }))).ledgers.cash_bank!.terms.pay_sheet_paid ?? 0);

let A: W; let B: W; let sheet2: string; let batch2: string; let second: string | null; let bcFirst: string | null;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 }); worker = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await world("PT Bayaran Sintetis"); B = await world("PT Lain Sintetis");
  // shifts of past days cannot be planned any more; the guards of the roster are not under test here
  for (const x of await sql(`select tgname n from pg_trigger where tgrelid = 'staff_shifts'::regclass and not tgisinternal`)) await sql(`alter table staff_shifts disable trigger "${x.n}"`);
  // dr. Tara: three shifts at two branches in M2 and one she missed; Bela: five at one branch
  await shift(A, A.DOC, A.b1, day(M2, 5)); second = await shift(A, A.DOC, A.b1, day(M2, 6)); await shift(A, A.DOC, A.b2, day(M2, 7)); await shift(A, A.DOC, A.b1, day(M2, 8), false);
  bcFirst = await shift(A, A.BC, A.b1, day(M2, 5)); for (const d of [6, 7, 8, 9]) await shift(A, A.BC, A.b1, day(M2, d));
  await shift(A, A.DOC, A.b1, day(M1, 3)); await shift(A, A.DOC, A.b1, day(M1, 4));
  await earn(A, A.DOC, 1_000_000, day(M2, 10)); await earn(A, A.BC, 300_000, day(M2, 10));
  await shift(B, B.DOC, B.b1, day(M2, 5));
}, 300_000);
afterAll(async () => { await app?.end(); await worker?.end(); await owner?.end(); await h?.close(); });

describe("the rate of uang duduk", () => {
  it("is set by Owner and finance from a day on, for several people at once, and read by them and the auditor only", async () => {
    expect((await see(A, M2)).people.filter((p) => p.seat !== 0)).toEqual([]); // attended, but nobody has a rate
    const set = (p: P, who: P[], amount: number, basis: "plus" | "higher", from: string) => why(as(p, (db) => setRate(db, key(), { staffIds: who.map((x) => x.staffId), amount, basis, from })));
    expect(await set(A.OWN, [A.DOC], 150_000, "plus", day(M2, 1))).toBe("ok");
    expect(await set(A.FIN, [A.BC], 100_000, "higher", day(M2, 1))).toBe("ok");
    for (const p of [A.MGR, A.AP, A.AUD, A.DOC]) expect(await set(p, [A.DOC], 1, "plus", day(M2, 1))).toMatch(/^ERR_FORBIDDEN/);
    expect(await set(A.OWN, [B.DOC], 1, "plus", day(M2, 1))).toMatch(/^ERR_NOT_FOUND/);
    expect(await set(A.OWN, [A.DOC], 1, "plus", new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10))).toBe("ERR_INVALID_INPUT:rate_from");
    expect(await set(A.OWN, [A.DOC], -1, "plus", day(M2, 1))).toBe("ERR_INVALID_INPUT:rate");
    const list = await as(A.AUD, (db) => payRates(db));
    expect(list.people.find((p) => p.staff_id === A.DOC.staffId)).toMatchObject({ amount: 150_000, basis: "plus", history: [{ from: day(M2, 1), by: "Rina Owner" }] });
    for (const p of [A.MGR, A.AP, A.DOC]) expect(await why(as(p, (db) => payRates(db)))).toMatch(/^ERR_FORBIDDEN/);
  });
});

describe("the sheet of a month", () => {
  it("counts attended shifts only, compares with commission over the month, and takes typed lines with a reason", async () => {
    const add = (p: P, k: "bonus" | "deduction" | "tax", amount: number, reason: string, id = key(), who = A.FIN) => as(who, (db) => addItem(db, id, { period: M2, staffId: p.staffId, branchId: A.b1, kind: k, amount, reason }));
    const twice = key();
    expect(await add(A.DOC, "bonus", 50_000, "Bonus target Oktober", twice)).toBe(await add(A.DOC, "bonus", 50_000, "Bonus target Oktober", twice));
    await add(A.DOC, "tax", 20_000, "PPh 21 dari penghitung gaji");
    await add(A.BC, "deduction", 30_000, "Seragam kedua");
    const wrong = await add(A.BC, "bonus", 999_000, "Salah orang");
    await as(A.FIN, (db) => voidItem(db, key(), wrong));
    expect(await why(add(A.BC, "bonus", 1, "x"))).toBe("ERR_INVALID_INPUT:reason");
    expect(await why(add(A.BC, "bonus", 1_000, "Bukan peranku", key(), A.OWN))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(add(B.DOC, "bonus", 1_000, "Klinik lain"))).toMatch(/^ERR_NOT_FOUND/);
    expect(await of(A, M2, A.DOC)).toMatchObject({ shifts: 3, seat: 450_000, seat_paid: 450_000, bonus: 50_000, tax: 20_000, commission: 0, total: 480_000 });
    expect(await of(A, M2, A.BC)).toMatchObject({ shifts: 5, seat: 500_000, seat_paid: 500_000, deduction: 30_000, total: 470_000 }); // no commission is approved yet
  });

  it("waits for the commission of the month: first the batch, then its approval; and for the figures that were read", async () => {
    expect((await see(A, M2)).blocks).toEqual(["commission_open"]);
    expect(await why(send(A, M2))).toBe("ERR_VERSION_CONFLICT:commission_open");
    const b = await batch(A, M2); batch2 = b.id;
    expect((await see(A, M2)).blocks).toEqual(["commission_not_approved"]);
    const before = (await see(A, M2)).seen;
    await as(A.OWN, (db) => decideApproval(db, b.ask, true));
    expect(await why(send(A, M2, before))).toBe("ERR_VERSION_CONFLICT:amounts_changed");
    expect((await see(A, M0)).blocks).toContain("period_open");
    expect(await of(A, M2, A.DOC)).toMatchObject({ commission: 1_000_000, total: 1_480_000 });
    expect(await of(A, M2, A.BC)).toMatchObject({ seat: 500_000, seat_paid: 200_000, commission: 300_000, total: 470_000 }); // 500.000 is more than 300.000: the rest beside it
  });

  it("is approved by the owner, never by who sent it; sent back it is a draft that counts afresh", async () => {
    const both = await person(A.t, "finance", "Dua Peran"); await assignRole(h.admin, { tenantId: A.t, staffId: both.staffId, role: "owner" });
    const s = (await see(A, M2)).seen;
    await as(both, (db) => sendSheet(db, key(), M2, s));
    expect(await why(as({ ...both, role: "owner" }, async (db) => decideApproval(db, (await payMonth(db, M2)).approval_id!, true)))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    const ask = await approval(A, M2);
    for (const p of [A.FIN, A.MGR, A.AUD]) expect(await why(as(p, (db) => decideApproval(db, ask, true)))).not.toBe("ok");
    expect((await as(A.OWN, (db) => db.query(`select approval_subject($1) r`, [ask]))).rows[0].r).toMatchObject({ kind: "pay_sheet", period: M2, people: 2, seat: 650_000, bonus: 50_000, deduction: 30_000, tax: 20_000, commission: 1_300_000, amount: 1_950_000 });
    expect(await why(as(A.FIN, (db) => addItem(db, key(), { period: M2, staffId: A.DOC.staffId, branchId: A.b1, kind: "bonus", amount: 1_000, reason: "Terlambat" })))).toBe("ERR_VERSION_CONFLICT:not_draft");
    expect(await why(as(A.FIN, async (db) => paySheet(db, key(), (await payMonth(db, M2)).id!, "transfer")))).toBe("ERR_VERSION_CONFLICT:not_approved"); // sent, not yet approved: no money leaves
    await as(A.OWN, (db) => decideApproval(db, ask, false, "Cek lagi bonusnya"));
    expect(await see(A, M2)).toMatchObject({ state: "draft", sent_back: "Cek lagi bonusnya", blocks: [] });
    expect((await sql(`select count(*)::int c from pay_shifts where tenant_id = $1`, [A.t]))[0].c).toBe(0);
    const k = key(); const seen = (await see(A, M2)).seen;
    expect(await send(A, M2, seen, k)).toBe(await send(A, M2, seen, k)); // a double press is one request
    await as(A.OWN, async (db) => decideApproval(db, (await payMonth(db, M2)).approval_id!, true));
    const d = await see(A, M2);
    expect(d).toMatchObject({ state: "approved", batch: { id: batch2, apart: false } }); sheet2 = d.id!;
    expect(d.branches.map((x) => [x.branch, x.seat, x.items, x.cost])).toEqual([["P1", 500_000, 20_000, 520_000], ["P2", 150_000, 0, 150_000]]);
  });

  it("pays commission in one slip only: never beside the sheet, both with one press, and a second press pays nothing", async () => {
    expect(await why(as(A.FIN, (db) => markBatchPaid(db, key(), batch2, "transfer")))).toBe("ERR_VERSION_CONFLICT:in_pay_sheet");
    expect(await why(as(A.DOC, (db) => paySlip(db, sheet2)))).toMatch(/^ERR_NOT_FOUND/); // not before it is paid
    for (const p of [A.OWN, A.MGR, A.AUD]) expect(await why(as(p, (db) => paySheet(db, key(), sheet2, "transfer")))).toMatch(/^ERR_FORBIDDEN/);
    const k = key();
    await as(A.FIN, (db) => paySheet(db, k, sheet2, "transfer")); await as(A.FIN, (db) => paySheet(db, k, sheet2, "transfer")); await as(A.FIN, (db) => paySheet(db, key(), sheet2, "transfer"));
    expect(await why(as(A.FIN, (db) => paySheet(db, key(), sheet2, "cash")))).toBe("ERR_VERSION_CONFLICT:already_paid");
    expect((await as(A.FIN, (db) => getBatch(db, batch2))).batch.state).toBe("paid");
    const kinds = (await as(A.DOC, (db) => notifications(db))).map((x) => x.type);
    expect(kinds.filter((x) => ["pay_paid", "commission_paid"].includes(x))).toEqual(["pay_paid"]);
    expect(await entry(`pay_sheet_approved:${sheet2}`)).toEqual([["income_tax_payable", "P1", 0, 20_000], ["staff_pay_expense", "P1", 520_000, 0], ["wages_payable", "P1", 0, 500_000], ["staff_pay_expense", "P2", 150_000, 0], ["wages_payable", "P2", 0, 150_000]]);
    expect(await entry(`pay_sheet_paid:${sheet2}`)).toEqual([["bank", "P1", 0, 500_000], ["wages_payable", "P1", 500_000, 0], ["bank", "P2", 0, 150_000], ["wages_payable", "P2", 150_000, 0]]);
    expect(await cash(A)).toBe(-650_000); // the cash book says the same as the ledger
  });

  it("shows each person a slip whose rows add up, and nobody else's", async () => {
    const s = await as(A.DOC, (db) => paySlip(db, sheet2));
    expect(s).toMatchObject({ staff: "dr. Tara", clinic: "PT Bayaran Sintetis", paid_method: "transfer", batch_id: batch2, sums: { total: 1_480_000, commission: 1_000_000 } });
    expect(s.shifts.map((x) => [x.date, x.branch, x.shifts, x.amount])).toEqual([[day(M2, 5), "P1", 1, 150_000], [day(M2, 6), "P1", 1, 150_000], [day(M2, 7), "P2", 1, 150_000]]);
    expect(s.shifts.reduce((a, x) => a + x.amount, 0) + s.items.reduce((a, x) => a + (x.kind === "bonus" ? x.amount : -x.amount), 0) + s.sums.commission).toBe(s.sums.total);
    expect(await as(A.DOC, (db) => myPay(db))).toMatchObject([{ sheet_id: sheet2, period: M2, seat: 450_000, commission: 1_000_000, other: 30_000, total: 1_480_000 }]);
    for (const p of [A.DOC, A.MGR, A.AP]) expect(await why(as(p, (db) => paySlip(db, sheet2, A.BC.staffId)))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [A.DOC, A.MGR, A.AP]) expect(await why(as(p, (db) => payMonth(db, M2)))).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(A.AUD, (db) => paySlip(db, sheet2, A.BC.staffId))).sums.total).toBe(470_000);
    expect(await as(A.DOC, (db) => sheetOfBatch(db, batch2))).toMatchObject({ id: sheet2, state: "paid" });
  });
});

describe("a change after the approval", () => {
  it("comes back as a correction in the next sheet, for 'higher' too; somebody below zero waits for the sheet after it", async () => {
    const away = (id: string | null, p: P, d: string) => as(A.MGR, (db) => correctAttendance(db, key(), { id, branchId: A.b1, staffId: p.staffId, date: d, came: null, left: null, reason: "Ternyata tidak masuk" }));
    await away(second, A.DOC, day(M2, 6)); await away(bcFirst, A.BC, day(M2, 5));
    expect((await as(A.DOC, (db) => paySlip(db, sheet2))).sums.total).toBe(1_480_000); // a paid slip never changes
    expect(await of(A, M1, A.DOC)).toMatchObject({ shifts: 2, seat_paid: 300_000, correction: -150_000, total: 150_000 });
    expect(await of(A, M1, A.BC)).toMatchObject({ seat_paid: 0, correction: -100_000, total: -100_000, waits: true }); // 400.000 against 300.000: 100.000, and 200.000 was paid
    const d = await as(A.FIN, (db) => payPerson(db, M1, A.DOC.staffId));
    expect([d.corrections, d.shifts.filter((x) => x.for_period === M2).map((x) => [x.date, x.shifts, x.amount])]).toEqual([[{ period: M2, paid: -150_000 }], [[day(M2, 6), -1, -150_000]]]);
    const low = await as(A.FIN, (db) => addItem(db, key(), { period: M1, staffId: A.BC.staffId, branchId: A.b1, kind: "deduction", amount: 5_000, reason: "Uang makan" }));
    expect(await why(send(A, M1))).toBe("ERR_VERSION_CONFLICT:pay_below_zero");
    await as(A.FIN, (db) => voidItem(db, key(), low));
    await send(A, M1);
    expect((await see(A, M0)).blocks).toContain("earlier_sheet_open");
    await as(A.OWN, async (db) => decideApproval(db, (await payMonth(db, M1)).approval_id!, true));
    const s1 = await see(A, M1);
    expect(s1.people.map((x) => [x.staff_id, x.total])).toEqual([[A.DOC.staffId, 150_000]]);
    await as(A.FIN, (db) => paySheet(db, key(), s1.id!, "cash"));
    expect(await entry(`pay_sheet_approved:${s1.id}`)).toEqual([["staff_pay_expense", "P1", 150_000, 0], ["wages_payable", "P1", 0, 150_000]]);
    expect((await entry(`pay_sheet_paid:${s1.id}`)).map((x) => x[0])).toEqual(["petty_cash", "wages_payable"]);
    expect(await of(A, M0, A.DOC)).toBeUndefined(); // settled
    expect(await of(A, M0, A.BC)).toMatchObject({ correction: -100_000, waits: true }); // still to come
  });

  it("a batch paid on its own before the sheet is named, and not paid again", async () => {
    await earn(B, B.DOC, 400_000, day(M2, 6), B.b1);
    await as(B.OWN, (db) => setRate(db, key(), { staffIds: [B.DOC.staffId], amount: 100_000, basis: "plus", from: day(M2, 1) }));
    const b = await batch(B, M2);
    await as(B.OWN, (db) => decideApproval(db, b.ask, true));
    await as(B.FIN, (db) => markBatchPaid(db, key(), b.id, "transfer"));
    expect(await of(B, M2, B.DOC)).toMatchObject({ commission: 400_000, total: 100_000 });
    await send(B, M2);
    await as(B.OWN, async (db) => decideApproval(db, (await payMonth(db, M2)).approval_id!, true));
    const s = await see(B, M2);
    expect(s.batch).toMatchObject({ id: b.id, apart: true });
    await as(B.FIN, (db) => paySheet(db, key(), s.id!, "transfer"));
    expect(await cash(B)).toBe(-100_000);
  });
});

describe("another clinic", () => {
  it("reads and touches nothing", async () => {
    expect(await why(as(B.FIN, (db) => paySlip(db, sheet2, A.DOC.staffId)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(B.FIN, (db) => payPerson(db, M2, A.DOC.staffId)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(B.FIN, (db) => paySheet(db, key(), sheet2, "transfer")))).toMatch(/^ERR_NOT_FOUND/);
    expect(await as(B.FIN, (db) => sheetOfBatch(db, batch2))).toBeNull();
    const item = (await sql(`select id from pay_items where tenant_id = $1 limit 1`, [A.t]))[0].id as string;
    expect(await why(as(B.FIN, (db) => voidItem(db, key(), item)))).toMatch(/^ERR_NOT_FOUND/);
    expect((await see(B, M2)).people.map((p) => p.staff_id)).toEqual([B.DOC.staffId]);
  });
});
