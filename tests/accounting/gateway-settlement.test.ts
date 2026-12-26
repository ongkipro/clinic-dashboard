// HYG-AUDIT-37 (a) Done-when (PR-24, PR-25, PR-26; migration 0174; spec 11 GatewaySettlementReceived; SET-14 MDR borne by the clinic):
// a finance "Setoran QRIS/EDC" clears Kliring gateway to Bank with the MDR fee as an expense, in integer rupiah, through the real posting
// rule and the real outbox consumer; it is keyed (replay = same row and one entry; another body under the key is a conflict), refused for
// every role but finance, above the open clearing of (branch, method), with a reused reference, a future date or received > gross, and
// refused across tenants (another tenant's branch is not found; its rows are invisible). Manual QRIS (DEC-150) and EDC both clear.
// The sub-ledger (Kewajiban) clears with the GL. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { settlementDesk } from "../../src/modules/accounting/cash/bank";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { type GatewaySettlement, recordGatewaySettlement, reverseGatewaySettlement, rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "auditor"];

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'ST1', 'Cabang Setoran', 'Asia/Jakarta', 'Jl. Uji 1') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`stl${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Setoran ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}${(e as { reason?: string }).reason ? `:${(e as { reason?: string }).reason}` : ""}` : `raw:${e.code ?? e.message}`));
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
let ref = 0;
const nextRef = () => `STL-${Date.now()}-${++ref}`;

let A: T; let B: T;
let OWN: P; let FIN: P; let FO: P; let AUD: P; let BOWN: P; let BFIN: P; let BFO: P;
let serumA: string; let serumB: string;

async function product(own: P, t: T, code: string) {
  const ph = await person(t, "pharmacist");
  const item = (await as(own, (db) => publish(db, { kind: "product", code }, { name: "Serum Setoran", tax_category: "non_object", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk"))).itemId;
  await as(ph, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  return item;
}
// An issued counter tagihan of `qty` serums (Rp100.000 each) paid in full by one tender at the cashier's branch.
async function paid(fo: P, item: string, qty: number, method: "qris_manual" | "edc") {
  const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { counter: true }));
  await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: qty }]));
  const details = method === "qris_manual" ? { reference: `${412_000_000_000 + ++ref}` } : { card_type: "debit", bank: "BCA", trace: `${100_000 + ++ref}`, approval_code: `AP${ref}X` };
  await as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method, amount: qty * 100_000, details }]));
}
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [x] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "stl", limit: 200, leaseSeconds: 5 });
    if (x.done + x.skipped + x.failed === 0) break;
  }
}
const journal = async (id: string) =>
  (await h.admin.query(`select a.key, l.branch_id, l.debit::bigint d, l.credit::bigint c, e.business_date::text bday, e.event from journal_entries e
     join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 order by a.key`, [`gateway_settlement:${id}`]))
    .rows.map((x) => [x.key, x.branch_id, Number(x.d), Number(x.c), x.bday, x.event]);
const balance = async (t: T, account: string) =>
  Number((await h.admin.query(`select coalesce(sum(l.debit - l.credit), 0)::bigint b from journal_lines l join ledger_accounts a on a.id = l.account_id
     where l.tenant_id = $1 and a.key = $2`, [t.tenantId, account])).rows[0].b);
const settle = (p: P, k: string, f: Partial<GatewaySettlement>) =>
  as(p, (db) => recordGatewaySettlement(db, k, { branchId: A.b1, method: "qris_manual", settledOn: today(), gross: 100_000, received: 99_300, reference: nextRef(), ...f }));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Setoran Sintetis");
  B = await tenant("PT Setoran Lain");
  OWN = await person(A, "owner"); FIN = await person(A, "finance"); FO = await person(A, "fo_cashier"); AUD = await person(A, "auditor");
  BOWN = await person(B, "owner"); BFIN = await person(B, "finance"); BFO = await person(B, "fo_cashier");
  serumA = await product(OWN, A, "ST-SRM");
  serumB = await product(BOWN, B, "ST-SRM");
  await paid(FO, serumA, 3, "qris_manual"); // Kliring gateway A/qris_manual 300,000
  await paid(FO, serumA, 5, "edc"); //         Kliring gateway A/edc 500,000
  await paid(BFO, serumB, 2, "qris_manual"); // B 200,000
  await drain();
}, 300_000);
afterAll(async () => {
  await app?.end();
  await worker?.end();
  await owner?.end();
  await h?.close();
});

describe("HYG-AUDIT-37 Setoran QRIS/EDC", () => {
  it("clears manual QRIS: Dr Bank (received) + Dr Beban biaya merchant (fee) / Cr Kliring gateway (gross), branch and bank date; the sub-ledger clears too", async () => {
    expect(await balance(A, "gateway_clearing")).toBe(800_000);
    const day = today();
    const k = key();
    const { id } = await settle(FIN, k, { gross: 300_000, received: 297_900, reference: "STL-QRM-0001", settledOn: day });
    const row = (await h.admin.query(`select method, gross, received, fee, recorded_as from gateway_settlements where id = $1`, [id])).rows[0];
    expect(row).toEqual({ method: "qris_manual", gross: "300000", received: "297900", fee: "2100", recorded_as: "finance" });
    await drain();
    expect(await journal(id)).toEqual([
      ["bank", A.b1, 297_900, 0, day, "GatewaySettlementReceived"],
      ["gateway_clearing", A.b1, 0, 300_000, day, "GatewaySettlementReceived"],
      ["merchant_fee_expense", A.b1, 2_100, 0, day, "GatewaySettlementReceived"],
    ]);
    expect(await balance(A, "gateway_clearing")).toBe(500_000); // only the EDC is left
    expect(await balance(A, "merchant_fee_expense")).toBe(2_100);
    const rf = await as(FIN, (db) => rollforward(db, { from: `${day.slice(0, 8)}01`, to: day }));
    expect(rf.ledgers.gateway_clearing.terms.gateway_settlement).toBe(-300_000);
    expect(rf.ledgers.gateway_clearing.by_dim.edc).toBe(500_000);
    expect(rf.ledgers.gateway_clearing.by_dim.qris_manual ?? 0).toBe(0);
    expect(rf.ledgers.gateway_clearing.closing).toBe(500_000);
    expect(rf.ledgers.cash_bank.terms.gateway_settlement).toBe(297_900);
    // the receipts identity of Kewajiban still holds (receipts are untouched by a settlement)
    expect(rf.checks.receipts.ledger_mismatch).toBe(false);
  });

  it("is keyed: a replay returns the same row and posts once; another body under the key is ERR_IDEMPOTENCY_CONFLICT", async () => {
    const k = key();
    const f = { method: "edc" as const, gross: 200_000, received: 196_000, reference: "STL-EDC-0001" };
    const one = await settle(FIN, k, f);
    const two = await settle(FIN, k, f);
    expect(two.id).toBe(one.id);
    expect(two.replayed).toBe(true);
    expect(await why(settle(FIN, k, { ...f, received: 195_000 }))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    await drain();
    expect((await h.admin.query(`select count(*)::int c from gateway_settlements where command_key = $1`, [k])).rows[0].c).toBe(1);
    expect((await h.admin.query(`select count(*)::int c from journal_entries where posting_key = $1`, [`gateway_settlement:${one.id}`])).rows[0].c).toBe(1);
    expect(await balance(A, "gateway_clearing")).toBe(300_000);
  });

  it("refuses above the open clearing of (branch, method), a reused reference (any case), received > gross, a future date, a non-gateway method, zero", async () => {
    // A/qris_manual is fully cleared (300,000 of 300,000); A/edc has 300,000 open
    expect(await why(settle(FIN, key(), { method: "qris_manual", gross: 1, received: 1 }))).toBe("ERR_INVALID_INPUT:above_open_clearing");
    expect(await why(settle(FIN, key(), { method: "edc", gross: 300_001, received: 300_000 }))).toBe("ERR_INVALID_INPUT:above_open_clearing");
    // a payout dated before the receipts cleared nothing yet
    expect(await why(settle(FIN, key(), { method: "edc", gross: 100_000, received: 99_000, settledOn: "2020-01-01" }))).toBe("ERR_INVALID_INPUT:above_open_clearing");
    expect(await why(settle(FIN, key(), { method: "edc", reference: "stl-edc-0001" }))).toBe("ERR_INVALID_INPUT:duplicate_reference");
    // the bank reference is unique per tenant across methods: the QRIS payout's reference cannot be booked again as EDC (A/edc has room)
    expect(await why(settle(FIN, key(), { method: "edc", gross: 1_000, received: 990, reference: " stl-qrm-0001 " }))).toBe("ERR_INVALID_INPUT:duplicate_reference");
    expect(await why(settle(FIN, key(), { method: "edc", gross: 100_000, received: 100_001 }))).toBe("ERR_INVALID_INPUT:received_above_gross");
    expect(await why(settle(FIN, key(), { method: "edc", settledOn: "2999-01-01" }))).toBe("ERR_INVALID_INPUT:date");
    expect(await why(settle(FIN, key(), { method: "cash" as never }))).toBe("ERR_INVALID_INPUT:settlement");
    expect(await why(settle(FIN, key(), { method: "edc", gross: 0, received: 0 }))).toBe("ERR_INVALID_INPUT:amount");
    // a fee of 100 % (received 0) never reaches the posting rule, which refuses fee >= gross
    expect(await why(as(FIN, (db) => db.query(`select gateway_settlement_record($1, $2::jsonb)`, [key(), JSON.stringify({ branch_id: A.b1, method: "edc", settled_on: today(), gross: 10, received: 0, reference: "STL-ZERO" })]))))
      .toBe("raw:22023");
    // received = gross (no MDR) is allowed
    await settle(FIN, key(), { method: "edc", gross: 1_000, received: 1_000 });
    await drain();
    expect(await balance(A, "gateway_clearing")).toBe(299_000);
  });

  it("finance only: owner, auditor and the cashier are refused (07: ledger and settlements are finance commands)", async () => {
    for (const p of [OWN, AUD, FO]) expect(await why(settle(p, key(), { method: "edc", gross: 1_000, received: 990 }))).toMatch(/^ERR_FORBIDDEN/);
    // the app cannot write the table or call the rule directly
    expect(await why(as(FIN, (db) => db.query(`insert into gateway_settlements (tenant_id, branch_id, method, settled_on, gross, received, reference, command_key, recorded_by, recorded_as)
      values ($1, $2, 'edc', current_date, 10, 9, 'STL-RAW', 'k-raw-00000001', $3, 'finance')`, [A.tenantId, A.b1, FIN.staffId])))).toMatch(/raw:42501/);
    expect(await why(as(FIN, (db) => db.query(`select ledger_rule_gateway_settlement($1, gen_random_uuid(), $2, current_date, 10, 1, null)`, [A.tenantId, A.b1])))).toMatch(/raw:42501/);
  });

  it("is insert-only: a recorded settlement is never updated or deleted", async () => {
    const id = (await h.admin.query(`select id from gateway_settlements where tenant_id = $1 limit 1`, [A.tenantId])).rows[0].id;
    expect(await h.admin.query(`update gateway_settlements set received = 1 where id = $1`, [id]).then(() => "ok", (e) => e.code)).toBe("42501");
    expect(await h.admin.query(`delete from gateway_settlements where id = $1`, [id]).then(() => "ok", (e) => e.code)).toBe("42501");
  });

  it("cross-tenant: another tenant's branch is not found and nothing is written there; each tenant reads only its own settlements", async () => {
    const before = await balance(B, "gateway_clearing");
    expect(await why(settle(FIN, key(), { branchId: B.b1, method: "qris_manual", gross: 100_000, received: 99_000 }))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(settle(BFIN, key(), { branchId: A.b1, method: "edc", gross: 1_000, received: 990 }))).toMatch(/^ERR_NOT_FOUND/);
    expect((await h.admin.query(`select count(*)::int c from gateway_settlements where tenant_id = $1`, [B.tenantId])).rows[0].c).toBe(0);
    await drain();
    expect(await balance(B, "gateway_clearing")).toBe(before);
    // B's own finance settles its own manual QRIS; A never sees it and B never sees A's
    const { id } = await settle(BFIN, key(), { branchId: B.b1, method: "qris_manual", gross: 200_000, received: 198_600, reference: "STL-B-0001" });
    expect((await as(FIN, (db) => db.query(`select id from gateway_settlements`))).rows.map((r) => r.id)).not.toContain(id);
    expect((await as(BFIN, (db) => db.query(`select tenant_id from gateway_settlements`))).rows.every((r) => r.tenant_id === B.tenantId)).toBe(true);
    // the cashier role cannot read the table at all (sub-ledger readers only)
    expect((await as(BFO, (db) => db.query(`select id from gateway_settlements`))).rows).toEqual([]);
    await drain();
    expect(await balance(B, "gateway_clearing")).toBe(0);
    expect(await balance(B, "bank")).toBe(198_600);
  });
  // MW-1: a payout typed wrong is taken back whole and recorded again; desk, journal and sub-ledger agree to the rupiah
  const undo = (p: P, id: string, k = key(), reason = "Salah ketik jumlah") => as(p, (db) => reverseGatewaySettlement(db, k, id, reason));
  const desk = async () => {
    const d = await as(FIN, (db) => settlementDesk(db, { from: today(), to: today(), branchId: A.b1 }));
    return { open: d.open.find((o) => o.method === "edc")?.amount ?? 0, rows: d.rows };
  };
  const agree = async (open: number) => {
    await drain();
    expect((await desk()).open).toBe(open);
    expect(await balance(A, "gateway_clearing")).toBe(open);
    const rf = await as(FIN, (db) => rollforward(db, { from: `${today().slice(0, 8)}01`, to: today() }));
    expect(rf.ledgers.gateway_clearing.closing).toBe(open);
    expect(rf.ledgers.cash_bank.by_dim.bank ?? 0).toBe(await balance(A, "bank"));
    return rf;
  };
  it("takes a wrong payout back with a reason: the row stays, both entries stand on the bank day, and the same bank reference is free again", async () => {
    const [bank, fees] = [await balance(A, "bank"), await balance(A, "merchant_fee_expense")];
    await agree(299_000);
    const wrong = { method: "edc" as const, gross: 200_000, received: 19_600, reference: "STL-SALAH-1" };
    const { id } = await settle(FIN, key(), wrong);
    await agree(99_000);
    const k = key();
    const one = await undo(FIN, id, k);
    expect(await undo(FIN, id, k)).toEqual({ id: one.id, replayed: true }); // a double press
    expect(await why(undo(FIN, id, k, "Alasan lain"))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    const rf = await agree(299_000);
    expect(rf.ledgers.gateway_clearing.terms.gateway_settlement_reversed).toBe(200_000);
    expect([await balance(A, "bank"), await balance(A, "merchant_fee_expense")]).toEqual([bank, fees]);
    const e = (await h.admin.query(`select kind, business_date::text as day, reverses_entry_id = (select id from journal_entries where posting_key = $1) as mirror from journal_entries where posting_key = $2`,
      [`gateway_settlement:${id}`, `gateway_settlement_reversed:${id}`])).rows;
    expect(e).toEqual([{ kind: "reversal", day: today(), mirror: true }]);
    expect((await desk()).rows.find((r) => r.id === id)).toMatchObject({ gross: 200_000, reverse_reason: "Salah ketik jumlah", reversed_at: expect.any(String), locked: false });
    // the right one, with the reference of the bank statement
    const right = await settle(FIN, key(), { ...wrong, received: 196_000 });
    await agree(99_000);
    expect(await why(settle(FIN, key(), { ...wrong, gross: 1_000, received: 990 }))).toBe("ERR_INVALID_INPUT:duplicate_reference");
    await undo(FIN, right.id);
    await agree(299_000);
  });
  it("posts the payout before its reversal when both events wait, whichever comes first", async () => {
    const { id } = await settle(FIN, key(), { method: "edc", gross: 5_000, received: 4_900 });
    await undo(FIN, id);
    const ev = (await h.admin.query(`select id from domain_events where type = 'GatewaySettlementReversed' and aggregate_id = $1`, [id])).rows[0].id;
    await h.admin.query("begin");
    await h.admin.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
    await h.admin.query(`select ledger_post_event($1)`, [ev]);
    await h.admin.query("commit");
    await agree(299_000);
    expect(await journal(id)).toHaveLength(3);
  });
  it("refuses: twice, without a reason, every other role, another clinic, a payout that does not exist; the record is insert-only", async () => {
    const { id } = await settle(FIN, key(), { method: "edc", gross: 1_000, received: 990 });
    for (const p of [OWN, AUD, FO]) expect(await why(undo(p, id))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(undo(BFIN, id))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(undo(FIN, crypto.randomUUID()))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(undo(FIN, id, key(), " x "))).toBe("ERR_INVALID_INPUT:reason");
    const both = await Promise.all([1, 2].map(() => why(undo(FIN, id)))); // two people at once
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT:settlement_reversed", "ok"]);
    expect((await as(BFIN, (db) => db.query(`select id from gateway_settlement_reversals`))).rows).toEqual([]);
    expect((await as(FO, (db) => db.query(`select id from gateway_settlement_reversals`))).rows).toEqual([]);
    for (const sql of [`update gateway_settlement_reversals set reason = 'lain'`, `delete from gateway_settlement_reversals`]) {
      expect(await h.admin.query(sql).then(() => "ok", (e) => e.code)).toBe("42501");
    }
    await agree(299_000);
  });
  it("two concurrent settlements cannot over-clear: the per-tenant lock serialises the open-clearing check (one ok, one refused)", async () => {
    // A/edc has 299,000 open (500,000 − 200,000 − 1,000); two 200,000 payouts in parallel on separate connections
    expect(await balance(A, "gateway_clearing")).toBe(299_000);
    const r = await Promise.all([1, 2].map((i) => why(settle(FIN, key(), { method: "edc", gross: 200_000, received: 198_000, reference: `STL-CONC-${i}` }))));
    expect(r.filter((x) => x === "ok").length).toBe(1);
    expect(r).toContain("ERR_INVALID_INPUT:above_open_clearing");
    await drain();
    expect(await balance(A, "gateway_clearing")).toBe(99_000);
  });

  it("a settlement dated in a locked month posts in the next open period with its own month as original_period", async () => {
    const day = today();
    const m = day.slice(0, 7);
    const [y, mo] = m.split("-").map(Number);
    const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
    await h.admin.query(`insert into ledger_periods (tenant_id, period, locked_by, command_key) values ($1, $2, $3, $4)`, [A.tenantId, m, OWN.staffId, `lock-${crypto.randomUUID()}`]);
    const { id } = await settle(FIN, key(), { method: "edc", gross: 1_000, received: 990, reference: "STL-LOCKED-0001", settledOn: day });
    await drain();
    const e = (await h.admin.query(`select period, original_period, business_date::text b from journal_entries where posting_key = $1`, [`gateway_settlement:${id}`])).rows;
    expect(e).toEqual([{ period: next, original_period: m, b: day }]);
  });

  it("a payout booked in the locked month cannot be taken back; one booked late in the next open month can", async () => {
    const at = async (reference: string) => (await h.admin.query(`select id from gateway_settlements where tenant_id = $1 and reference = $2`, [A.tenantId, reference])).rows[0].id as string;
    const [closed, late] = [await at("STL-EDC-0001"), await at("STL-LOCKED-0001")]; // the month was locked by the test above
    expect(await why(undo(FIN, closed))).toBe("ERR_VERSION_CONFLICT:settlement_month_locked");
    expect((await desk()).rows.filter((r) => r.id === closed || r.id === late).map((r) => [r.id === closed, r.locked]).sort()).toEqual([[false, false], [true, true]]);
    const before = await balance(A, "gateway_clearing");
    await undo(FIN, late);
    await agree(before + 1_000);
    const [o, r] = await Promise.all(["gateway_settlement", "gateway_settlement_reversed"].map(async (k) => (await h.admin.query(`select period from journal_entries where posting_key = $1`, [`${k}:${late}`])).rows[0].period));
    expect(r).toBe(o);
    expect(r > today().slice(0, 7)).toBe(true);
  });
});
