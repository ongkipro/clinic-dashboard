// P02 and P05 (rulebook 24, 28 to 32; migration 0249): an undelivered item leaves an issued, part-paid bill; a balance is paid out after a second person
// approved it; the way money leaves follows the way it came; goodwill counts against the discount limit; goods a patient brings back are never sold again.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { loadAuditInternalIn } from "../../src/app/(app)/audit/internal/data";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail } from "../../src/modules/approvals/inbox";
import { patientBalance } from "../../src/modules/balance/balance";
import { issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment, type KasirLine } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, piutang, refundOptions, requestRefund, type RefundInput } from "../../src/modules/cashier/receivables/receivables";
import { refundDeadline } from "../../src/modules/cashier/refunds/deadline";
import { payoutOptions, refundDetail, requestPayout, takeOffLine, takeOffOwed, withdrawRefund, type TakeOff } from "../../src/modules/cashier/refunds/refunds";
import { takeOffSplit, takeOffValue } from "../../src/modules/cashier/refunds/value";
import { publish } from "../../src/modules/catalog/catalog";
import { flagComplaint, resolveComplaint, takeComplaint } from "../../src/modules/clinical/complaints/complaints";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { releaseBatch } from "../../src/modules/inventory/transfers/transfers";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { topUpBalance } from "../../src/modules/packages/packages";
import { prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { closeVisit } from "../../src/modules/visits/visits";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Aturan Refund', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("RF1"), b2: await br("RF2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`refund${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Refund ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? ""}:${e.message}`));
const PNG = { name: "cek.png", content: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(72)]) };
const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

async function patient(t: T, branch: string): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Refund', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
}
const visit = async (pid: string) => (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
  [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;

let A: T; let B: T;
let OWN: P; let FH: P; let MGR: P; let FO: P; let FOB2: P; let FIN: P; let AU: P; let PH: P; let NUR: P; let BFO: P; let ADM: P;
let laser: string; let peel: string; let serum: string; let serumStock: string;

type Pay = { method: "cash" | "edc" | "transfer" | "balance"; amount: number };
const EDC = { card_type: "debit", bank: "BCA", trace: "123456", approval_code: "A1B2C3" };
const pay = (inv: string, ...ps: Pay[]) => as(FO, (db) => receivePayment(db, key(), inv, ps.map((p) => ({ method: p.method, amount: p.amount,
  ...(p.method === "cash" ? { cashTendered: p.amount } : p.method === "edc" ? { details: EDC } : p.method === "transfer" ? { details: { bank: "BCA", reference: "TRF1" } } : {}) })) as never));
/** A bill of a visit or, without one, a counter sale to a known patient. */
async function bill(ls: KasirLine[], ps: Pay[] = [], o: { visit?: boolean; pid?: string } = {}) {
  const pid = o.pid ?? await patient(A, A.b1);
  const v = o.visit === false ? null : await visit(pid);
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), v ? { patientId: pid, visitId: v } : { counter: true, patientId: pid }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, ls));
  if (ps.length) await pay(invoiceId, ...ps);
  const lines = (await h.admin.query(`select id, item_id from invoice_lines where invoice_id = $1`, [invoiceId])).rows as { id: string; item_id: string }[];
  return { pid, v, inv: invoiceId, line: (item: string) => lines.find((l) => l.item_id === item)!.id };
}
const row = async (id: string) => (await h.admin.query(`select line_total::int total, cancelled_amount::int cancelled, moved_to_balance::int moved, kasir_line_paid(tenant_id, id)::int paid from invoice_lines where id = $1`, [id])).rows[0];
const owed = async (inv: string) => Number((await h.admin.query(`select kasir_outstanding(tenant_id, id) o from invoices where id = $1`, [inv])).rows[0].o);
const balance = async (pid: string) => (await as(FO, (db) => patientBalance(db, pid))).balance;
const refund = (p: P, line: string, r: RefundInput, k = key()) => as(p, (db) => requestRefund(db, k, line, r));
const off = (p: P, line: string, t: Partial<TakeOff> = {}, k = key()) => as(p, (db) => takeOffLine(db, k, line, { quantity: 1, cause: "patient", reason: "Pasien batal satu tindakan", ...t }));
const approve = (p: P, id: string | null) => as(p, (db) => decideApproval(db, id!, true, "Setuju"));
const topUp = (pid: string, method: "cash" | "transfer" | "edc", amount: number) => as(FO, (db) => topUpBalance(db, key(), pid, null, { method, amount, ...(method === "cash" ? { cashTendered: amount } : { details: method === "edc" ? EDC : { bank: "BCA", reference: "T1" } }) } as never));
const payout = (p: P, pid: string, amount: number, o: Partial<Parameters<typeof requestPayout>[4]> = {}, k = key()) =>
  as(p, (db) => requestPayout(db, k, pid, p.branch ? null : A.b1, { amount, cause: "patient", reason: "Pasien pindah kota", ...o }));
const settle = (p: P, id: string, method: "cash" | "transfer" | "split", k = key()) => as(p, (db) => payRefund(db, k, id, method, method === "cash" ? undefined : { bank: "BCA", reference: "OUT1" }));

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); MGR = await person(A, "manager"); FO = await person(A, "fo_cashier"); FOB2 = await person(A, "fo_cashier", A.b2);
  FIN = await person(A, "finance"); AU = await person(A, "auditor"); PH = await person(A, "pharmacist"); NUR = await person(A, "nurse"); ADM = await person(A, "admin_pusat"); BFO = await person(B, "fo_cashier");
  const service = async (c: string, name: string, price: number) => {
    const f = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (f.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [f.approvalId]));
    return f.itemId;
  };
  laser = await service("RF-LAS", "Laser Wajah", 600_000);
  peel = await service("RF-PEL", "Peeling Ringan", 400_000);
  serum = (await as(OWN, (db) => publish(db, { kind: "product", code: "RF-SRM" }, { name: "Serum Uji", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 180_000 } as never, "Produk"))).itemId;
  serumStock = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: null }))).itemId;
  const main = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id as string;
  const apt = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Refund", kind: "apotek" }))).depotId;
  const batch = (await as(PH, (db) => receiveStock(db, key(), null, { itemId: serumStock, batchNo: "RF-1", expiry: day(300), quantity: "50", reason: "stok_awal" }))).batchId;
  await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: main, toDepotId: apt, lines: [{ batchId: batch, quantity: "50" }] }));
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await worker?.end();
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("an undelivered item leaves an issued, part-paid bill (rulebook 30)", () => {
  it("laser and peel, Rp600.000 paid: the peel's unpaid part is cancelled and its paid part pays the laser", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }, { itemId: peel, quantity: 1 }], [{ method: "cash", amount: 600_000 }]);
    expect([await row(b.line(laser)), await row(b.line(peel))]).toMatchObject([{ paid: 360_000 }, { paid: 240_000 }]);
    const k = key();
    const [r, again] = await Promise.all([off(FO, b.line(peel), {}, k), off(FO, b.line(peel), {}, k)]);
    expect(again).toEqual(r);
    expect(r).toMatchObject({ cancelled: 160_000, moved: 240_000, covered: 240_000, payout_id: null });
    expect(await row(b.line(peel))).toEqual({ total: 400_000, cancelled: 160_000, moved: 240_000, paid: 240_000 });
    expect(await row(b.line(laser))).toMatchObject({ paid: 600_000 });
    expect([await owed(b.inv), await balance(b.pid)]).toEqual([0, 0]);
    expect((await h.admin.query(`select payment from visits where id = $1`, [b.v])).rows[0].payment).toBe("done");
    // 0250: every list and print reads the bill without the item
    expect(await as(FO, (db) => kasirInvoice(db, b.inv))).toMatchObject({ total: 600_000, received: 600_000, outstanding: 0, taken_off: 400_000 });
    // a second click with a new key: nothing is left to take off
    expect(await why(off(FO, b.line(peel)))).toBe("ERR_VERSION_CONFLICT:line_paid");
  });

  it("the doctor stops the treatment of a DP visit: the patient chooses money or balance, and the visit closes", async () => {
    const big = await bill([{ itemId: laser, quantity: 1 }], [{ method: "transfer", amount: 300_000 }]);
    expect(await why(off(FO, big.line(laser), { cause: "doctor" }))).toBe("ERR_INVALID_INPUT:patient_agreed"); // asked, not assumed
    expect(await row(big.line(laser))).toMatchObject({ cancelled: 0, moved: 0 });
    const money = await off(FO, big.line(laser), { cause: "doctor", destination: "cash", reason: "Dokter menghentikan", account: { bank: "BCA", holder: "Pasien Refund", number: "1234567890" } });
    expect(money).toMatchObject({ cancelled: 300_000, moved: 300_000, covered: 0 });
    expect(await why(as(FO, (db) => closeVisit(db, key(), big.v!)))).toBe("ok");
    const open = await as(FO, (db) => refundDetail(db, money.payout_id!));
    expect(open).toMatchObject({ kind: "balance", state: "requested", amount: 300_000, money: 300_000, cash: 0, account: { last4: "7890" } });
    await approve(OWN, open.approval_id);
    expect(await why(settle(FO, open.id, "cash"))).toBe("ERR_VERSION_CONFLICT:not_paid_in_cash");
    await settle(FIN, open.id, "transfer");
    expect(await balance(big.pid)).toBe(0);
    const kept = await bill([{ itemId: laser, quantity: 1 }], [{ method: "transfer", amount: 300_000 }]);
    await off(FO, kept.line(laser), { cause: "doctor", patientAgreed: true });
    expect(await balance(kept.pid)).toBe(300_000);
    expect(await as(FO, (db) => kasirInvoice(db, kept.inv))).toMatchObject({ total: 0, received: 0, outstanding: 0, taken_off: 600_000 });
    expect(await why(as(FO, (db) => closeVisit(db, key(), kept.v!)))).toBe("ok");
  });

  it("one of three units; the rest stays whole and is paid as it was", async () => {
    const b = await bill([{ itemId: peel, quantity: 3 }], [{ method: "cash", amount: 900_000 }]);
    const o = (await as(FO, (db) => refundOptions(db, b.inv))).lines[0];
    expect(o).toMatchObject({ units_left: 3, take_off: null, blocked: "line_unpaid", methods: { cash: 900_000 } });
    expect(takeOffValue(o, 1)).toEqual({ cancelled: 300_000, paid: 100_000 });
    const r = await off(FO, b.line(peel));
    expect(r).toMatchObject({ cancelled: 300_000, moved: 100_000, covered: 0 });
    expect([await owed(b.inv), await balance(b.pid)]).toEqual([0, 100_000]);
    expect((await as(FO, (db) => refundOptions(db, b.inv))).lines[0]).toMatchObject({ units_left: 2, take_off: "line_paid" });
  });

  it("two pages each cancel one of three unpaid units: only one unit leaves", async () => {
    const b = await bill([{ itemId: peel, quantity: 3 }]);
    const cancel = (k: string) => as(FO, (db) => takeOffLine(db, k, b.line(peel), { quantity: 1, cause: "patient", reason: "Batal satu" },
      { invoiceId: b.inv, units: 3, paid: 0, cancelled: 0, moved: 0, total: 1_200_000, owed: 1_200_000 }));
    const k = key();
    const first = await cancel(k);
    expect(await cancel(k)).toEqual(first);
    expect(await why(cancel(key()))).toBe("ERR_VERSION_CONFLICT:line_moved");
    expect(await owed(b.inv)).toBe(800_000);
  });

  const form = async (inv: string, line: string) => {
    const o = await as(FO, (db) => refundOptions(db, inv));
    const l = o.lines.find((x) => x.id === line)!;
    const seen = { invoiceId: inv, units: l.units_left, paid: l.paid, cancelled: l.cancelled, moved: l.moved, total: l.line_total, owed: await as(FO, (db) => takeOffOwed(db, o)) };
    return { seen, told: takeOffSplit(l, 1, seen.owed), send: (k = key()) => as(FO, (db) => takeOffLine(db, k, line, { quantity: 1, cause: "patient", reason: "Batal laser", destination: "balance" }, seen)) };
  };
  it("another item changed since the form was drawn: the other sum does not go back to the patient; the form drawn again does what it says", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }, { itemId: peel, quantity: 6 }], [{ method: "cash", amount: 2_460_000 }]);
    const old = await form(b.inv, b.line(laser));
    expect(old.told).toEqual({ cancelled: 108_000, covered: 432_000, rest: 60_000 });
    await off(MGR, b.line(peel)); // another screen: one unpaid peel leaves, the laser itself does not move
    const fresh = await form(b.inv, b.line(laser));
    expect([fresh.seen.paid, fresh.seen.units, fresh.seen.cancelled]).toEqual([old.seen.paid, old.seen.units, old.seen.cancelled]);
    expect(await why(old.send())).toBe("ERR_VERSION_CONFLICT:take_off_moved");
    expect([await row(b.line(laser)), await balance(b.pid)]).toMatchObject([{ cancelled: 0, moved: 0 }, 0]);
    expect(fresh.told).toEqual({ cancelled: 108_000, covered: 32_000, rest: 460_000 });
    const k = key();
    const done = await fresh.send(k);
    expect(done).toMatchObject({ cancelled: 108_000, moved: 492_000, covered: 32_000 });
    expect(await fresh.send(k)).toEqual(done); // a resend is answered, not compared again
    expect(await balance(b.pid)).toBe(460_000);
  });
  it("a refund or a new total of the item itself since the form was drawn is a change; the same figures are not", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }], [{ method: "cash", amount: 492_000 }]);
    const f = await form(b.inv, b.line(laser));
    const send = (x: object) => as(FO, (db) => takeOffLine(db, key(), b.line(laser), { quantity: 1, cause: "patient", reason: "Batal laser", destination: "balance" }, { ...f.seen, ...x }));
    for (const x of [{ moved: f.seen.moved + 50_000 }, { total: f.seen.total + 50_000 }, { moved: NaN }]) expect(await why(send(x))).toBe("ERR_VERSION_CONFLICT:line_moved");
    expect(await balance(b.pid)).toBe(0);
    expect(await send({})).toMatchObject({ cancelled: f.told.cancelled, covered: 0, moved: f.told.rest });
  });
  it("an item whose discount waits takes no money yet: the form says so, and a decision in between is a change", async () => {
    const lines = [{ itemId: laser, quantity: 1 }, { itemId: peel, quantity: 1, discount: 200_000, why: { reason: "setia" } }] as KasirLine[];
    const [a, b] = [await bill(lines, [{ method: "cash", amount: 300_000 }]), await bill(lines, [{ method: "cash", amount: 300_000 }])];
    const still = await form(a.inv, a.line(laser));
    expect(still.told).toEqual({ cancelled: 300_000, covered: 0, rest: 300_000 });
    expect(await still.send()).toMatchObject({ cancelled: 300_000, moved: 300_000, covered: 0 });
    const old = await form(b.inv, b.line(laser));
    await approve(OWN, (await h.admin.query(`select discount_approval_id id from invoice_lines where id = $1`, [b.line(peel)])).rows[0].id);
    expect(await why(old.send())).toBe("ERR_VERSION_CONFLICT:take_off_moved");
    expect((await form(b.inv, b.line(laser))).told).toEqual({ cancelled: 300_000, covered: 200_000, rest: 100_000 });
  });

  it("two clicks at once take one unit once; other roles, branches and clinics are refused", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }, { itemId: peel, quantity: 1 }], [{ method: "cash", amount: 100_000 }]);
    const both = await Promise.all([why(off(FO, b.line(peel))), why(off(FO, b.line(peel)))]);
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT:line_paid", "ok"]);
    for (const [p, x] of [[NUR, "ERR_FORBIDDEN"], [ADM, "ERR_FORBIDDEN"], [AU, "ERR_FORBIDDEN"], [FOB2, "ERR_NOT_FOUND"], [BFO, "ERR_NOT_FOUND"]] as const) expect(await why(off(p, b.line(laser)))).toContain(x);
    expect(await why(off(FO, b.line(laser), { quantity: 2 }))).toBe("ERR_VERSION_CONFLICT:quantity_left");
  });

  it("the sale report loses what was never sold", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }, { itemId: peel, quantity: 1 }], [{ method: "cash", amount: 600_000 }]);
    await off(FO, b.line(peel));
    const f = (await h.admin.query(`select kind, sum(amount)::int a from report_sale_facts($1) where invoice_id = $2 group by kind order by kind`, [A.tenantId, b.inv])).rows;
    expect(f).toEqual([{ kind: "invoice", a: 1_000_000 }, { kind: "reduction", a: 400_000 }]);
  });
});

describe("a refund: the cause, the kind and the way the money leaves (rulebook 28, 30)", () => {
  it("what was paid by card or transfer never leaves in cash; cash may; a split bill gives back in proportion", async () => {
    const card = await bill([{ itemId: laser, quantity: 1 }], [{ method: "edc", amount: 600_000 }]);
    const r = await refund(FO, card.line(laser), { amount: 600_000, destination: "cash", reason: "Alat rusak", cause: "clinic" });
    await approve(OWN, r.approval_id);
    expect(await why(settle(FO, r.refund_id, "cash"))).toBe("ERR_VERSION_CONFLICT:not_paid_in_cash");
    await settle(FO, r.refund_id, "transfer");
    const mix = await bill([{ itemId: laser, quantity: 1 }], [{ method: "cash", amount: 200_000 }, { method: "transfer", amount: 400_000 }]);
    const m = await refund(FO, mix.line(laser), { amount: 600_000, destination: "cash", reason: "Alat rusak", cause: "clinic" });
    await approve(OWN, m.approval_id);
    expect(await as(FO, (db) => refundDetail(db, m.refund_id))).toMatchObject({ money: 600_000, cash: 200_000, kind: "undelivered" });
    expect(await why(settle(FO, m.refund_id, "cash"))).toBe("ERR_VERSION_CONFLICT:cash_part_only");
    const k = key();
    await Promise.all([settle(FO, m.refund_id, "split", k), settle(FO, m.refund_id, "split", k)]);
    const legs = (await h.admin.query(`select dim, amount::int from subledger_movements($1, array['cash_bank']) where source_id = $2 order by dim`, [A.tenantId, m.refund_id])).rows;
    expect(legs).toEqual([{ dim: "bank", amount: -400_000 }, { dim: "cash", amount: -200_000 }]);
    expect(await balance(mix.pid)).toBe(0);
  });

  it("the part paid from balance goes back to balance when she changed her mind, and may leave when the clinic caused it", async () => {
    const own = async (cause: "clinic" | "patient") => {
      const pid = await patient(A, A.b1);
      await topUp(pid, "cash", 200_000);
      const b = await bill([{ itemId: laser, quantity: 1 }], [{ method: "balance", amount: 200_000 }, { method: "transfer", amount: 400_000 }], { pid });
      const r = await refund(FO, b.line(laser), { amount: 600_000, destination: "cash", reason: "Tidak jadi", cause });
      return as(FO, (db) => refundDetail(db, r.refund_id));
    };
    expect(await own("patient")).toMatchObject({ money: 400_000, cash: 0 });
    expect(await own("clinic")).toMatchObject({ money: 600_000, cash: 200_000 });
  });

  it("two refunds of 10% in two days need the owner; the front desk gives nothing alone", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }], [{ method: "cash", amount: 600_000 }]);
    const first = await refund(MGR, b.line(laser), { amount: 60_000, reason: "Pasien kecewa" });
    expect(first).toMatchObject({ state: "paid", kind: "goodwill", approval_id: null });
    const second = await refund(MGR, b.line(laser), { amount: 60_000, reason: "Pasien kecewa lagi" });
    expect(second).toMatchObject({ state: "requested", kind: "goodwill" });
    const MG2 = await person(A, "manager");
    expect(await why(approve(MG2, second.approval_id))).toContain("ERR_FORBIDDEN");
    await approve(OWN, second.approval_id);
    expect(await balance(b.pid)).toBe(120_000); // settled by the approval, no second step
    const c = await bill([{ itemId: laser, quantity: 1 }], [{ method: "cash", amount: 600_000 }]);
    const fo = await refund(FO, c.line(laser), { amount: 60_000, reason: "Pasien kecewa" });
    expect(fo.state).toBe("requested");
    await approve(MGR, fo.approval_id);
    expect(await balance(c.pid)).toBe(60_000);
  });

  it("harm needs a complaint with a finding of this patient and the owner", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }], [{ method: "cash", amount: 600_000 }]);
    const task = async (found: boolean, pid = b.pid) => {
      const { taskId } = await as(FO, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan sintetis" }));
      if (!found) return taskId;
      await as(FH, (db) => takeComplaint(db, key(), taskId));
      await as(FH, (db) => resolveComplaint(db, key(), taskId, "edukasi", "Sudah dinilai"));
      return taskId;
    };
    const raw = await task(false);
    const seen = await task(true);
    const other = await task(true, await patient(A, A.b1));
    for (const id of [raw, other]) expect(await why(refund(MGR, b.line(laser), { amount: 300_000, reason: "Iritasi", complaintId: id }))).toBe("ERR_NOT_FOUND:complaint not found");
    expect((await as(FO, (db) => refundOptions(db, b.inv))).complaints.map((c) => c.id)).toEqual([seen]);
    const r = await refund(MGR, b.line(laser), { amount: 300_000, reason: "Iritasi", complaintId: seen });
    expect(r).toMatchObject({ state: "requested", kind: "harm" });
    expect(await why(approve(await person(A, "manager"), r.approval_id))).toContain("ERR_FORBIDDEN");
    await approve(OWN, r.approval_id);
    expect(await balance(b.pid)).toBe(300_000);
  });

  it("what the clinic did not deliver goes to balance only with the patient's yes", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }], [{ method: "cash", amount: 600_000 }]);
    expect(await why(refund(FO, b.line(laser), { amount: 600_000, reason: "Alat rusak", cause: "clinic" }))).toBe("ERR_INVALID_INPUT:patient_agreed");
    expect(await refund(FO, b.line(laser), { amount: 600_000, reason: "Alat rusak", cause: "clinic", patientAgreed: true })).toMatchObject({ state: "paid", kind: "undelivered" });
  });
});

describe("goods a patient brings back (rulebook 31)", () => {
  it("stand in a held batch of their own: the sold batch does not change and the returned bottle is never sold", async () => {
    const b = await bill([{ itemId: serum, quantity: 2 }], [{ method: "cash", amount: 360_000 }], { visit: false });
    const d = (await h.admin.query(`select id from dispensings where invoice_line_id = $1`, [b.line(serum)])).rows[0].id as string;
    await as(PH, (db) => prepareDispensing(db, key(), d));
    await as(PH, (db) => handOver(db, key(), d, { checks: { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true } }));
    const sold = async () => Number((await h.admin.query(`select quantity q from stock_batches where item_id = $1 and batch_no = 'RF-1'`, [serumStock])).rows[0].q);
    const before = await sold();
    const r = await refund(FO, b.line(serum), { amount: 180_000, reason: "Tidak cocok", returnedQuantity: 1 });
    expect(r).toMatchObject({ state: "paid", kind: "returned" });
    expect(await sold()).toBe(before);
    const held = (await h.admin.query(`select id, quantity::int q, state, returned_left from stock_batches where item_id = $1 and returned_from is not null`, [serumStock])).rows;
    expect(held).toMatchObject([{ q: 1, state: "quarantined", returned_left: true }]);
    expect(await why(as(PH, (db) => releaseBatch(db, key(), held[0].id, "Sudah diperiksa", PNG)))).toBe("ERR_VERSION_CONFLICT:returned_goods");
    // changed her mind at the counter: the pharmacist may put it back after a check
    await refund(FO, b.line(serum), { amount: 180_000, reason: "Batal di kasir", returnedQuantity: 1, goodsLeft: false });
    const counter = (await h.admin.query(`select id from stock_batches where item_id = $1 and returned_left = false`, [serumStock])).rows[0].id as string;
    expect(await why(as(PH, (db) => releaseBatch(db, key(), counter, "Segel utuh, belum keluar", PNG)))).toBe("ok");
    expect(await why(refund(FO, b.line(serum), { amount: 1_000, reason: "Lagi", returnedQuantity: 1 }))).toContain("ERR_");
  });
});

describe("a balance is paid out (rulebook 32)", () => {
  it("cash counts as spent first: Rp500.000 cash and Rp500.000 by transfer, Rp500.000 used, nothing left in cash", async () => {
    const pid = await patient(A, A.b1);
    await topUp(pid, "cash", 500_000);
    await topUp(pid, "transfer", 500_000);
    expect(await as(FO, (db) => payoutOptions(db, pid))).toMatchObject({ balance: 1_000_000, cash: 500_000, room: 1_000_000 });
    await bill([{ itemId: laser, quantity: 1 }], [{ method: "balance", amount: 500_000 }, { method: "cash", amount: 100_000 }], { pid });
    expect(await as(FO, (db) => payoutOptions(db, pid))).toMatchObject({ balance: 500_000, cash: 0 });
    const r = await payout(FO, pid, 500_000);
    expect(await why(approve(FO, r.approval_id))).toContain("ERR_");
    await approve(OWN, r.approval_id);
    expect(await why(settle(FO, r.refund_id, "cash"))).toBe("ERR_VERSION_CONFLICT:not_paid_in_cash");
    const done = await Promise.all([why(settle(FO, r.refund_id, "transfer")), why(settle(FO, r.refund_id, "transfer"))]);
    expect(done.filter((x) => x === "ok")).toHaveLength(1);
    const b = await as(FO, (db) => patientBalance(db, pid));
    expect([b.balance, b.entries[0].kind, b.entries[0].source_kind]).toEqual([0, "cash_refund", "refund"]);
  });

  it("two pages request the same partial payout: one approval even when both fit", async () => {
    const pid = await patient(A, A.b1);
    await topUp(pid, "cash", 300_000);
    const ask = (k: string) => as(FO, (db) => requestPayout(db, k, pid, null, { amount: 100_000, cause: "patient", reason: "Pindah kota" }, 300_000));
    const k = key();
    const first = await ask(k);
    expect(await ask(k)).toEqual(first);
    expect(await why(ask(key()))).toBe("ERR_VERSION_CONFLICT:payout_moved");
    expect(await as(FO, (db) => payoutOptions(db, pid))).toMatchObject({ waiting: 100_000, room: 200_000 });
  });

  it("never more than the balance, also with two requests at once; the owner approves and does not ask", async () => {
    const pid = await patient(A, A.b1);
    await topUp(pid, "cash", 300_000);
    const two = await Promise.all([why(payout(FO, pid, 200_000)), why(payout(MGR, pid, 200_000))]);
    expect(two.sort()).toEqual(["ERR_BALANCE_INSUFFICIENT:above_balance", "ok"]);
    expect(await why(payout(OWN, pid, 50_000))).toBe("ERR_FORBIDDEN:owner_payout");
    const k = key();
    const [a, b] = [await payout(FO, pid, 100_000, {}, k), await payout(FO, pid, 100_000, {}, k)];
    expect(b).toEqual(a);
    await approve(OWN, a.approval_id);
    await bill([{ itemId: laser, quantity: 1 }], [{ method: "balance", amount: 300_000 }], { pid }); // she spends it meanwhile
    expect(await why(settle(FO, a.refund_id, "transfer"))).toContain("ERR_BALANCE_INSUFFICIENT");
    expect(await as(FO, (db) => withdrawRefund(db, key(), a.refund_id))).toMatchObject({ state: "failed" });
    expect(await balance(pid)).toBe(0);
  });

  it("other roles, branches and clinics are refused; the account number is for who transfers and goes once it is paid", async () => {
    const pid = await patient(A, A.b1);
    await topUp(pid, "transfer", 100_000);
    for (const p of [NUR, ADM, AU]) expect(await why(payout(p, pid, 1_000))).toContain("ERR_FORBIDDEN");
    expect(await why(as(BFO, (db) => requestPayout(db, key(), pid, null, { amount: 1_000, cause: "patient", reason: "Coba" })))).toBe("ERR_NOT_FOUND:patient not found");
    expect(await why(as(BFO, (db) => payoutOptions(db, pid)))).toBe("ERR_NOT_FOUND:patient not found");
    const r = await payout(FO, pid, 100_000, { account: { bank: "BCA", holder: "Pasien Refund", number: "12 3456-7890" } });
    for (const p of [FOB2, BFO]) {
      expect(await why(as(p, (db) => refundDetail(db, r.refund_id)))).toContain("ERR_NOT_FOUND");
      expect(await why(as(p, (db) => withdrawRefund(db, key(), r.refund_id)))).toContain("ERR_NOT_FOUND");
    }
    expect((await as(FO, (db) => refundDetail(db, r.refund_id))).account).toEqual({ bank: "BCA", last4: "7890" });
    expect((await as(AU, (db) => refundDetail(db, r.refund_id))).account).toBeNull();
    expect((await as(FIN, (db) => refundDetail(db, r.refund_id))).account).toMatchObject({ number: "1234567890", holder: "Pasien Refund" });
    await approve(OWN, r.approval_id);
    await settle(FIN, r.refund_id, "transfer");
    expect((await as(FIN, (db) => refundDetail(db, r.refund_id))).account).toMatchObject({ number: null, last4: "7890" });
    expect((await as(FIN, (db) => piutang(db, null))).refunds.find((x) => x.id === r.refund_id)).toMatchObject({ kind: "payout", state: "paid" });
  });

  it("the books and the balance total stay equal after a split payout", async () => {
    const pid = await patient(A, A.b1);
    await topUp(pid, "cash", 100_000);
    await topUp(pid, "transfer", 150_000);
    const r = await payout(FO, pid, 250_000);
    await approve(OWN, r.approval_id);
    await settle(FO, r.refund_id, "split");
    for (let i = 0; i < 40; i++) {
      const [x] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "refund", limit: 200, leaseSeconds: 5 });
      expect(x.failed).toBe(0);
      if (x.done + x.skipped === 0) break;
    }
    const books = (await h.admin.query(`select a.key, sum(l.debit - l.credit)::int v from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
                                         where e.tenant_id = $1 and e.source_kind = 'refund' and e.source_id = $2 group by a.key order by a.key`, [A.tenantId, r.refund_id])).rows;
    expect(books).toEqual([{ key: "bank", v: -150_000 }, { key: "cash_shift", v: -100_000 }, { key: "liability_patient_balance", v: 250_000 }]);
    const total = (await h.admin.query(`select (select coalesce(sum(balance), 0) from balance_accounts where tenant_id = $1)::int accounts,
      (select coalesce(sum(m.amount), 0) from subledger_movements($1, array['patient_balance']) m)::int ledger`, [A.tenantId])).rows[0];
    expect(total.ledger).toBe(total.accounts);
  });
});

describe("what the approver reads (0250)", () => {
  const subject = async (p: P, id: string) => (await as(p, async (db) => (await db.query(`select approval_subject($1) s`, [id])).rows[0].s));
  it("a payout shows the balance and how it leaves; goodwill shows what was given before; another branch and clinic read nothing", async () => {
    const pid = await patient(A, A.b1);
    await topUp(pid, "cash", 100_000);
    await topUp(pid, "transfer", 200_000);
    const first = await payout(FO, pid, 50_000);
    const r = await payout(FO, pid, 250_000, { cause: "clinic" });
    expect(await subject(OWN, r.approval_id!)).toMatchObject({ kind: "refund", type: "balance", number: null, item: null, line_total: null, cause: "clinic", destination: "cash", held: 250_000, money: 250_000 });
    expect(await as(OWN, (db) => inboxDetail(db, { ...OWN, tenantId: A.tenantId } as never, r.approval_id!))).toBeTruthy();
    for (const p of [FOB2, BFO, NUR]) expect(await subject(p, r.approval_id!)).toBeNull();
    expect(first.approval_id).not.toBe(r.approval_id);
    const b = await bill([{ itemId: laser, quantity: 1 }], [{ method: "cash", amount: 600_000 }]);
    const g = await refund(FO, b.line(laser), { amount: 100_000, destination: "cash", cause: "patient", reason: "Sebagian uang kembali" });
    expect(await subject(OWN, g.approval_id!)).toMatchObject({ type: "goodwill", given: 0, held: 600_000, line_total: 600_000, money: 100_000, cash: 100_000 }); // a part of one item, not a whole one;
  });
});

describe("what the reports and the limits read afterwards (0252)", () => {
  const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  it("K4 stays complete after items left a bill in steps and the visit closed", async () => {
    const b = await bill([{ itemId: laser, quantity: 1 }, { itemId: peel, quantity: 3 }], [{ method: "cash", amount: 600_000 }]);
    await off(FO, b.line(peel));
    await off(FO, b.line(peel));
    await pay(b.inv, { method: "cash", amount: await owed(b.inv) });
    await as(FO, (db) => closeVisit(db, key(), b.v!));
    const r = (await as(OWN, (db) => db.query(`select dashboard_kpi('k4', $1::date, $1::date, null, true) r`, [today()]))).rows[0].r;
    expect(r.extra).toMatchObject({ undated_cancellations: 0, complete: true });
    expect(r.rows.filter((x: { source_id: string }) => [b.line(laser), b.line(peel)].includes(x.source_id))).toEqual([]);
  });

  it("K23: of a split payout only the cash part left the drawer", async () => {
    const pid = await patient(A, A.b1);
    await topUp(pid, "cash", 110_000);
    await topUp(pid, "transfer", 170_000);
    const r = await payout(FO, pid, 280_000);
    await approve(OWN, r.approval_id);
    await settle(FO, r.refund_id, "split");
    const shift = (await h.admin.query(`select shift_id from refunds where id = $1`, [r.refund_id])).rows[0].shift_id;
    expect(shift).toBeTruthy();
    const parts = (await as(OWN, (db) => db.query(`select report_k23($1::date, $1::date, null) r`, [today()]))).rows[0].r.cash_refunds as { amount: number; shift_id: string | null }[];
    expect(parts.filter((x) => [110_000, 170_000, 280_000].includes(x.amount)).map((x) => [x.amount, x.shift_id]).sort()).toEqual([[110_000, shift], [170_000, null]]);
  });

  it("Audit Internal counts the refund once: the payout of the balance it filled stands apart", async () => {
    const totals = async () => (await as(AU, (db) => loadAuditInternalIn(db, { from: today(), to: today(), branchId: null }))).totals;
    const before = await totals();
    const b = await bill([{ itemId: laser, quantity: 1 }], [{ method: "transfer", amount: 600_000 }]);
    await refund(FO, b.line(laser), { amount: 600_000, reason: "Alat rusak", cause: "clinic", patientAgreed: true });
    const r = await payout(FO, b.pid, 600_000);
    await approve(OWN, r.approval_id);
    await settle(FIN, r.refund_id, "transfer");
    const after = await totals();
    expect([after.paidRefundTotal - before.paidRefundTotal, after.payoutTotal - before.payoutTotal]).toEqual([-600_000, -600_000]);
  });

  it("the discount limit is measured on what is left of the line, not on units that were taken off or refunded", async () => {
    const b = await bill([{ itemId: peel, quantity: 5 }], [{ method: "cash", amount: 1_600_000 }]);
    await off(MGR, b.line(peel), { quantity: 1 });
    await refund(MGR, b.line(peel), { amount: 1_200_000, reason: "Tidak jadi", cause: "patient" });
    const big = await refund(MGR, b.line(peel), { amount: 100_000, reason: "Pasien kecewa" });
    expect(big).toMatchObject({ kind: "goodwill", state: "requested" }); // 25% of the one unit left
    expect(await why(approve(await person(A, "manager"), big.approval_id))).toContain("ERR_FORBIDDEN");
    const c = await bill([{ itemId: peel, quantity: 5 }], [{ method: "cash", amount: 2_000_000 }]);
    expect(await refund(MGR, c.line(peel), { amount: 200_000, reason: "Pasien kecewa" })).toMatchObject({ kind: "goodwill", state: "paid" });
  });

  it("a paid or withdrawn refund keeps the bank and four digits, not the name and the number", async () => {
    const pid = await patient(A, A.b1);
    await topUp(pid, "transfer", 100_000);
    const account = { bank: "BCA", holder: "Pasien Refund", number: "1234567890" };
    const paid = await payout(FO, pid, 40_000, { account });
    await approve(OWN, paid.approval_id);
    await settle(FIN, paid.refund_id, "transfer");
    const gone = await payout(FO, pid, 30_000, { account });
    await approve(OWN, gone.approval_id);
    await as(FO, (db) => withdrawRefund(db, key(), gone.refund_id));
    for (const id of [paid.refund_id, gone.refund_id]) {
      expect((await as(FIN, (db) => refundDetail(db, id))).account).toEqual({ bank: "BCA", last4: "7890", holder: null, number: null });
      expect((await h.admin.query(`select holder, number, cleared_at is not null c from refund_accounts where refund_id = $1`, [id])).rows).toEqual([{ holder: null, number: null, c: true }]);
      expect(await h.admin.query(`update refund_accounts set holder = 'X Y' where refund_id = $1`, [id]).then(() => "ok", (e) => e.code)).toBe("42501");
    }
  });
});

describe("the deadline (rulebook 29)", () => {
  it("day 0 is the day of the request: decide by day 3, pay by day 7, late on day 8", () => {
    const at = "2027-01-04T10:00:00+07:00";
    const on = (d: string) => refundDeadline(at, new Date(`${d}T09:00:00+07:00`));
    expect(on("2027-01-04")).toEqual({ decideBy: "2027-01-07", payBy: "2027-01-11", state: "berjalan" });
    expect([on("2027-01-06").state, on("2027-01-07").state, on("2027-01-11").state, on("2027-01-12").state]).toEqual(["berjalan", "ingatkan", "ingatkan", "terlambat"]);
    expect(refundDeadline("2027-01-04T18:00:00Z", new Date("2027-01-05T00:00:00Z")).decideBy).toBe("2027-01-08"); // 01.00 in Jakarta is the next day
  });
});
