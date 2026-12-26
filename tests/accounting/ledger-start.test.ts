// P12 (0261): the official start of the books and the turnover of the book year (rulebook 77, 95). The Coretax part of 0261 is in coretax.test.ts. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { CommandError } from "../../src/lib/command";
import { setAccountNumbers } from "../../src/modules/accounting/file/numbers";
import { exportJournal, journal, lockPeriod, postManual, report } from "../../src/modules/accounting/ledger/ledger";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { activateLedger, ledgerStart, saveOpening } from "../../src/modules/accounting/start/start";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { topUpBalance } from "../../src/modules/packages/packages";
import { getTaxProfile, recordTurnoverOpening } from "../../src/modules/tax/tax";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";
import { signGate } from "../support/gate";

process.env.DEPLOY_ENV = "local";
let h: Harness;
let app: pg.Pool; let owner: pg.Pool; let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing"];
const key = () => crypto.randomUUID();
const today = wibDay(0);
const START = `${today.slice(0, 8)}01`;
const back = (days: number) => new Date(Date.parse(`${START}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
const LAST = back(1); // the last day before the start

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("ST1"), b2: await br("ST2") };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`ls${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Mulai ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${(e as Error).message}`));
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p12s", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
async function patient(t: T): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Mulai Sintetis', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, t.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
}
// A cash top-up; `before`: as if it was paid on the last day before the start (only the dates are moved, before it is posted).
async function topUp(t: T, fo: P, amount: number, before: boolean, post = true) {
  const pid = await patient(t);
  await as(fo, (db) => topUpBalance(db, key(), pid, null, { method: "cash", amount, cashTendered: amount }));
  if (before) {
    const e = (await h.admin.query(`select b.id, b.source_id from balance_entries b join balance_accounts a on a.id = b.account_id where a.patient_id = $1`, [pid])).rows[0];
    const y = (await h.admin.query(`select payment_id id from payment_allocations where top_up_id = $1`, [e.source_id])).rows[0].id;
    for (const [table, col, where] of [["balance_entries", "created_at", "id = $1"], ["payments", "received_at", "id = $2"], ["domain_events", "occurred_at", "payload::text like '%' || $1 || '%' or payload::text like '%' || $2 || '%'"]] as const) {
      await h.admin.query(`alter table ${table} disable trigger user`);
      try { await h.admin.query(`update ${table} set ${col} = ($3::date + time '12:00') at time zone 'Asia/Jakarta' where ($1::text is not null and $2::text is not null) and (${where.replace("id = $1", "id = $1::text::uuid").replace("id = $2", "id = $2::text::uuid")})`, [e.id, y, LAST]); }
      finally { await h.admin.query(`alter table ${table} enable trigger user`); }
    }
  }
  if (post) await drain();
}
const amount = (r: Awaited<ReturnType<typeof report>>, k: string) => r.trial_balance.find((x) => x.key === k) ?? { opening: 0, debit: 0, credit: 0, closing: 0 };

let A: T; let B: T;
let OWN: P; let FIN: P; let AUD: P; let FO: P; let MGR: P; let BFIN: P; let BOWN: P; let ACC: P;
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Mulai Sintetis"); B = await tenant("PT Mulai Lain");
  OWN = await person(A, "owner"); FIN = await person(A, "finance"); ACC = await person(A, "finance"); AUD = await person(A, "auditor"); FO = await person(A, "fo_cashier"); MGR = await person(A, "manager");
  BFIN = await person(B, "finance"); BOWN = await person(B, "owner");
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end(); await worker?.end(); await owner?.end(); await h?.close();
});

const opening = (cash: number) => ({ startsOn: START, source: "Buku lama per akhir bulan, saldo bank", lines: [{ account: "cash_shift", branchId: A.b1, amount: cash }, { account: "bank", amount: 85_000_000 }] });

describe("the official start of the books (rulebook 77)", () => {
  let draft: string;
  it("stays a preview: the page says what is missing, step by step, and nobody but the owner may start", async () => {
    await topUp(A, FO, 300_000, true);
    expect((await as(FIN, (db) => report(db, { from: START, to: today }))).status).toMatchObject({ state: "preview", activated: false, starts_on: null });
    // no signature and no opening yet
    expect((await as(OWN, (db) => ledgerStart(db, START))).block).toBe("map_unsigned");
    await signGate(as, "posting_map_signoff", OWN, ACC);
    const s = await as(FIN, (db) => ledgerStart(db, START));
    expect(s).toMatchObject({ block: "no_opening", map_signed: true, opening_signed: false, waiting: 0, differences: [], draft: null, activated: null });
    // the patient's money comes from the detailed list, not from a hand
    expect(s.lines.filter((l) => l.account === "liability_patient_balance")).toMatchObject([{ branch_id: A.b1, amount: -300_000, own: false }]);
    expect(s.accounts.map((a) => a.key)).toEqual(expect.arrayContaining(["cash_shift", "bank", "petty_cash"]));
    expect(s.accounts.map((a) => a.key)).not.toContain("liability_patient_balance");

    const k = key();
    const first = await as(FIN, (db) => saveOpening(db, k, opening(300_000)));
    expect(await as(FIN, (db) => saveOpening(db, k, opening(300_000)))).toEqual({ draftId: first.draftId, replayed: true });
    draft = first.draftId;
    expect((await as(OWN, (db) => ledgerStart(db))).block).toBe("opening_unsigned");
    expect(await why(as(OWN, (db) => activateLedger(db, key(), draft)))).toBe("ERR_GATE_CLOSED:opening_unsigned");
    for (const p of [FIN, AUD, MGR, FO]) expect(await why(as(p, (db) => activateLedger(db, key(), draft)))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [OWN, AUD, MGR, FO]) expect(await why(as(p, (db) => saveOpening(db, key(), opening(1))))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [MGR, FO]) expect(await why(as(p, (db) => ledgerStart(db)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BOWN, (db) => activateLedger(db, key(), draft)))).toBe("ERR_VERSION_CONFLICT:opening_changed");
    expect((await as(BFIN, (db) => ledgerStart(db))).draft).toBeNull();
  });

  it("refuses an account that has a list, a day that is not the first, a future month, and income", async () => {
    const one = (l: { account: string; amount: number }, startsOn = START) => why(as(FIN, (db) => saveOpening(db, key(), { ...opening(1), startsOn, lines: [l] })));
    for (const account of ["liability_packages", "inventory", "opening_balance_equity", "revenue_treatment", "cogs", "tidak_ada"]) expect(await one({ account, amount: 5 }), account).toBe("ERR_INVALID_INPUT:opening_line");
    expect(await one({ account: "bank", amount: 1.5 })).toBe("ERR_INVALID_INPUT:opening_line");
    expect(await one({ account: "bank", amount: 5 }, LAST)).toBe("ERR_INVALID_INPUT:opening");
    const future = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10);
    expect(await one({ account: "bank", amount: 5 }, future)).toBe("ERR_INVALID_INPUT:start_date");
  });

  it("the accountant's approval holds for these figures alone; a posting that still waits stops the start", async () => {
    await signGate(as, "ledger_opening_signoff", FIN, ACC);
    expect((await as(OWN, (db) => ledgerStart(db))).block).toBeNull();
    // finance changes the opening: the approval is gone
    draft = (await as(FIN, (db) => saveOpening(db, key(), opening(250_000)))).draftId;
    expect((await as(OWN, (db) => ledgerStart(db))).block).toBe("opening_unsigned");
    // the approved figures again: the approval holds again
    draft = (await as(FIN, (db) => saveOpening(db, key(), opening(300_000)))).draftId;
    expect((await as(OWN, (db) => ledgerStart(db))).block).toBeNull();
    await topUp(A, FO, 50_000, false, false); // in the queue, this month
    expect(await why(as(OWN, (db) => activateLedger(db, key(), draft)))).toBe("ERR_VERSION_CONFLICT:postings_waiting");
    await drain();
    // a fact of before the start that arrives after the opening was prepared changes the lists
    await topUp(A, FO, 25_000, true);
    expect(await why(as(OWN, (db) => activateLedger(db, key(), draft)))).toBe("ERR_VERSION_CONFLICT:opening_changed");
    draft = (await as(FIN, (db) => saveOpening(db, key(), opening(325_000)))).draftId;
    await signGate(as, "ledger_opening_signoff", FIN, ACC);
  });

  it("opening balance not doubled; activation twice refused; a double click starts once", async () => {
    const before = await as(FIN, (db) => report(db, { from: back(20), to: LAST }));
    expect(amount(before, "liability_patient_balance").closing).toBe(-325_000);
    const k = key();
    const [x, y] = await Promise.all([as(OWN, (db) => activateLedger(db, k, draft)), as(OWN, (db) => activateLedger(db, k, draft))]);
    expect(x.activationId).toBe(y.activationId);
    expect(await why(as(OWN, (db) => activateLedger(db, key(), draft)))).toBe("ERR_VERSION_CONFLICT:already_active");
    expect(await why(as(FIN, (db) => saveOpening(db, key(), opening(1))))).toBe("ERR_VERSION_CONFLICT:already_active");
    expect((await h.admin.query(`select count(*)::int c from journal_entries where tenant_id = $1 and event = 'LedgerOpened'`, [A.tenantId])).rows[0].c).toBe(1);

    const r = await as(FIN, (db) => report(db, { from: START, to: today }));
    expect(r).toMatchObject({ official: true, balanced: true, net_income: 0, status: { state: "active", starts_on: START } });
    // 325.000 of last month once, as opening; 50.000 of this month as movement. The preview of last month is not added.
    expect(amount(r, "liability_patient_balance")).toMatchObject({ opening: -325_000, credit: 50_000, closing: -375_000 });
    expect(amount(r, "cash_shift")).toMatchObject({ opening: 325_000, debit: 50_000, closing: 375_000 });
    expect(amount(r, "bank")).toMatchObject({ opening: 85_000_000, debit: 0, closing: 85_000_000 });
    expect(r.cash_flow).toEqual({ liability: 50_000 });
    // a period that begins earlier shows the official part; one that ends earlier is still a preview, unchanged
    expect(await as(FIN, (db) => report(db, { from: back(20), to: today }))).toEqual(r);
    const old = await as(FIN, (db) => report(db, { from: back(20), to: LAST }));
    expect(old.official).toBe(false);
    expect(old.trial_balance).toEqual(before.trial_balance);
    // one branch: its opening balances by itself
    expect((await as(FIN, (db) => report(db, { from: START, to: today, branchId: A.b1 }))).balanced).toBe(true);
    const j = await as(AUD, (db) => journal(db, { from: back(20), to: today }));
    expect(j.entries.filter((e) => !e.official).map((e) => e.business_date)).toEqual([LAST, LAST]);
  });

  it("a late fact of an earlier month posts in the first official month and shows its own date; earlier months take nothing", async () => {
    await topUp(A, FO, 40_000, true);
    const j = await as(FIN, (db) => journal(db, { from: START, to: today }));
    const late = j.entries.find((e) => e.business_date === LAST && e.official);
    expect(late).toMatchObject({ period: START.slice(0, 7), original_period: LAST.slice(0, 7), official: true });
    expect(amount(await as(FIN, (db) => report(db, { from: START, to: today })), "liability_patient_balance").closing).toBe(-415_000);
    const m = (date: string) => why(as(FIN, (db) => postManual(db, key(), { date, memo: "Jurnal uji bulan tertutup", lines: [{ account: "bank", debit: 10 }, { account: "other_income", credit: 10 }] })));
    expect(await m(LAST)).toMatch(/^ERR_PERIOD_LOCKED/);
    expect(await why(as(FIN, (db) => lockPeriod(db, key(), LAST.slice(0, 7))))).toBe("ERR_VERSION_CONFLICT:period_locked");
  });

  it("a correction of the opening stands in the opening, and only for accounts without a list", async () => {
    const fix = (o: { date?: string; account?: string }) => as(FIN, (db) => postManual(db, key(), { date: o.date ?? START, memo: "Koreksi saldo bank awal", opening: true,
      lines: [{ account: o.account ?? "bank", debit: 1_000_000 }, { account: "opening_balance_equity", credit: 1_000_000 }] }));
    expect(await why(fix({ account: "inventory" }))).toBe("ERR_INVALID_INPUT:opening_line");
    expect(await why(fix({ account: "branch_expense" }))).toBe("ERR_INVALID_INPUT:opening_line");
    if (today !== START) expect(await why(fix({ date: today }))).toBe("ERR_INVALID_INPUT:opening_date");
    await fix({});
    expect(amount(await as(FIN, (db) => report(db, { from: START, to: today })), "bank")).toMatchObject({ opening: 86_000_000, debit: 0, closing: 86_000_000 });
  });

  it("the export carries the official months only", async () => {
    expect(await as(FIN, (db) => exportJournal(db, { from: back(20), to: LAST }))).toEqual({ ok: false, refused: "ledger_not_activated" });
    const r = await as(FIN, (db) => exportJournal(db, { from: back(20), to: today }));
    if (!r.ok) throw new Error(r.refused);
    const rows = r.csv.trim().split("\r\n").slice(1).map((l) => l.split(","));
    expect(rows.every((x) => x[0] >= START)).toBe(true);
    expect(rows.filter((x) => x[2] === "liability_patient_balance").map((x) => Number(x[4])).sort((a, b) => a - b)).toEqual([40_000, 50_000, 325_000]);
    // MF-9: the number of the clinic's bookkeeper stands beside the account
    await as(FIN, (db) => setAccountNumbers(db, key(), { liability_patient_balance: "2104" }));
    const numbered = await as(FIN, (db) => exportJournal(db, { from: back(20), to: today }));
    if (!numbered.ok) throw new Error(numbered.refused);
    expect(numbered.csv.split("\r\n")[0].endsWith("tanggal_transaksi,nomor_akun")).toBe(true);
    expect(numbered.csv.trim().split("\r\n").map((l) => l.split(",")).filter((x) => x[2] === "liability_patient_balance").every((x) => x[7] === "2104")).toBe(true);
    await as(FIN, (db) => setAccountNumbers(db, key(), { liability_patient_balance: null }));
    // a later map version changes how new facts are booked; what is official already stays in the file
    const map = (await h.admin.query(`select ledger_map_version() v`)).rows[0].v as string;
    const remap = async (from: string, to: string) => {
      await h.admin.query("alter table journal_entries disable trigger journal_entries_append_only");
      try { await h.admin.query(`update journal_entries set map_version = $3 where tenant_id = $1 and kind = 'auto' and map_version = $2`, [A.tenantId, from, to]); }
      finally { await h.admin.query("alter table journal_entries enable always trigger journal_entries_append_only"); }
    };
    await remap(map, "draft-11-uji-versi-lama");
    try { expect(await as(FIN, (db) => exportJournal(db, { from: back(20), to: today }))).toMatchObject({ ok: true, csv: r.csv }); }
    finally { await remap("draft-11-uji-versi-lama", map); }
  });

  it("a month is not locked while one of its postings waits", async () => {
    await topUp(B, await person(B, "fo_cashier"), 10_000, true, false);
    expect(await why(as(BFIN, (db) => lockPeriod(db, key(), LAST.slice(0, 7))))).toBe("ERR_POSTING_INCOMPLETE:postings_waiting");
    await drain();
    expect(await why(as(BFIN, (db) => lockPeriod(db, key(), LAST.slice(0, 7))))).toBe("ok");
  });
});

describe("turnover of the book year (rulebook 95)", () => {
  it("finance adds one figure with its source; the page counts it, says since when it has data, and warns above 4.8 billion", async () => {
    const p0 = await as(FIN, (db) => getTaxProfile(db));
    expect(p0).toMatchObject({ book_year: Number(today.slice(0, 4)), turnover_year: 0, turnover_opening: null, data_since: null, year_over: false, can_add_turnover: true });
    const k = key();
    const a = await as(FIN, (db) => recordTurnoverOpening(db, k, { amount: 4_800_000_000, source: "Buku lama sampai Oktober" }));
    expect(await as(FIN, (db) => recordTurnoverOpening(db, k, { amount: 4_800_000_000, source: "Buku lama sampai Oktober" }))).toEqual({ ...a, replayed: true });
    expect(await as(AUD, (db) => getTaxProfile(db))).toMatchObject({ turnover_year: 4_800_000_000, year_over: false, can_add_turnover: false, turnover_12m: 4_800_000_000, warning: "over" });
    await as(FIN, (db) => recordTurnoverOpening(db, key(), { amount: 4_800_000_001, source: "Koreksi dari akuntan" }));
    expect(await as(OWN, (db) => getTaxProfile(db))).toMatchObject({ turnover_year: 4_800_000_001, year_over: true, warning: "over", turnover_opening: { source: "Koreksi dari akuntan" } });
    expect((await h.admin.query(`select count(*)::int c from tax_turnover_openings where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(2); // the first one stays
    // the early warning counts it too, and only in its own clinic
    await as(FIN, (db) => recordTurnoverOpening(db, key(), { amount: 4_000_000_000, source: "Koreksi kedua dari akuntan" }));
    expect(await as(OWN, (db) => getTaxProfile(db))).toMatchObject({ year_over: false, warning: "near", turnover_12m: 4_000_000_000 });
    expect(await as(BFIN, (db) => getTaxProfile(db))).toMatchObject({ warning: "none", turnover_12m: 0 });
    for (const p of [OWN, AUD, MGR, FO]) expect(await why(as(p, (db) => recordTurnoverOpening(db, key(), { amount: 1, source: "Tidak boleh" })))).toMatch(/^ERR_FORBIDDEN/);
    expect(await as(BFIN, (db) => getTaxProfile(db))).toMatchObject({ turnover_opening: null });
  });
});
