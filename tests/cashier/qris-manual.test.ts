// HYG-AUDIT-35 Done-when (PR-24, BILL-17, BILL-18; migration 0161): the manual QRIS tender `qris_manual` — a static QRIS sticker the
// cashier confirms in the merchant app, recorded with the amount and the reference (RRN / transaction id), no gateway. It settles an
// invoice like EDC (same payment_receive path, allocation, Kliring gateway posting), splits with cash, refuses a reused reference
// (case-insensitive, per tenant; also through the unique index), replays idempotently, shows as its own expected line on the shift
// close, is refused across tenants and takes integer rupiah only. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { getReceipt, issueKasirInvoice, kasirInvoice, KasirError, openKasirInvoice, receivePayment, type Tender } from "../../src/modules/cashier/kasir/kasir";
import { getShift, openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { setPackageContents } from "../../src/modules/packages/packages";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { changeSetting } from "../../src/modules/settings/settings";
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
const TENANT_WIDE = ["owner", "finance"];

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'QR1', 'QR1', 'Asia/Jakarta', 'Jl. Uji 1') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`qrm${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf QRIS ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof KasirError ? `${e.code}:${e.reason}` : e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const raw = (sql: string, args: unknown[]) => h.admin.query(sql, args).then(() => "ok", (e) => `raw:${e.code}`);
const qris = (amount: number, reference: string): Tender => ({ method: "qris_manual", amount, details: { reference } });
let ref = 412_345_678_900;
const rrn = () => String(++ref); // a 12-digit RRN, unique per call

let A: T; let B: T;
let OWN: P; let FO: P; let FO2: P; let FOB2: P; let BOWN: P; let BFO: P;
let b2: string;
let serumA: string; let serumB: string;

async function product(own: P, code: string) {
  const ph = await person({ tenantId: own.tenantId, b1: (await h.admin.query(`select id from branches where tenant_id = $1`, [own.tenantId])).rows[0].id }, "pharmacist");
  const item = (await as(own, (db) => publish(db, { kind: "product", code }, { name: "Serum QRIS", tax_category: "non_object", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk"))).itemId;
  await as(ph, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  return item;
}
// An issued counter tagihan of `qty` serums (Rp100.000 each) at the actor's branch.
async function tagihan(by: P, item: string, qty: number) {
  const { invoiceId } = await as(by, (db) => openKasirInvoice(db, key(), { counter: true }));
  await as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: qty }]));
  return invoiceId;
}
const paymentsOf = async (invoiceId: string) =>
  (await h.admin.query(`select p.method, p.amount, p.details, p.shift_id, (select coalesce(sum(a.amount), 0) from payment_allocations a where a.payment_id = p.id) allocated
                          from payments p where p.invoice_id = $1 order by p.seq`, [invoiceId])).rows;

// Drains the ledger outbox (the real consumer) and returns the PaymentAllocated entry of the tagihan's one allocation as [account, debit, credit].
async function posted(invoiceId: string) {
  for (let i = 0; i < 20; i++) {
    const [x] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "qris", limit: 200, leaseSeconds: 5 });
    if (x.done + x.skipped + x.failed === 0) break;
  }
  const alloc = (await h.admin.query(`select a.id from payment_allocations a join payments p on p.id = a.payment_id where p.invoice_id = $1`, [invoiceId])).rows;
  expect(alloc.length).toBe(1);
  return (await h.admin.query(`select a.key, l.debit::bigint d, l.credit::bigint c from journal_entries e join journal_lines l on l.entry_id = e.id
     join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 order by a.key`, [`payment_allocated:${alloc[0].id}`])).rows.map((x) => [x.key, Number(x.d), Number(x.c)]);
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT QRIS Sintetis");
  B = await tenant("PT QRIS Lain");
  OWN = await person(A, "owner"); FO = await person(A, "fo_cashier"); FO2 = await person(A, "fo_cashier");
  BOWN = await person(B, "owner"); BFO = await person(B, "fo_cashier");
  // A second branch of tenant A with its own cashier (review F6: cross-branch reuse).
  b2 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'QR2', 'QR2', 'Asia/Jakarta', 'Jl. Uji 2') returning id`, [A.tenantId])).rows[0].id;
  FOB2 = await person({ tenantId: A.tenantId, b1: b2 }, "fo_cashier");
  serumA = await product(OWN, "QR-SRM");
  serumB = await product(BOWN, "QR-SRM");
}, 300_000);
afterAll(async () => {
  await app?.end();
  await worker?.end();
  await owner?.end();
  await h?.close();
});

describe("HYG-AUDIT-35 manual QRIS tender", () => {
  it("is offered at Kasir without a port (SET-14 QRIS on) and follows the SET-14 QRIS switch", async () => {
    const inv = await tagihan(FO, serumA, 1);
    const t = (await as(FO, (db) => kasirInvoice(db, inv))).tenders;
    expect(t.map((x) => x.method)).toEqual(["cash", "qris", "qris_manual", "edc", "transfer", "payment_link", "balance"]);
    expect(t.find((x) => x.method === "qris_manual")).toEqual({ method: "qris_manual", available: true, blocked: null });
    expect(t.find((x) => x.method === "qris")).toEqual({ method: "qris", available: false, blocked: "payment_port" }); // the gateway QRIS still waits for the port
    await as(OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "edc", "transfer", "saldo"], provider: "mock", link_jam: 24 }, reason: "Uji tanpa QRIS" }));
    try {
      expect((await as(FO, (db) => kasirInvoice(db, inv))).tenders.find((x) => x.method === "qris_manual")).toEqual({ method: "qris_manual", available: false, blocked: "method_disabled" });
      expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [qris(100_000, rrn())])))).toBe("ERR_NOT_AVAILABLE:method_disabled");
    } finally {
      await as(OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "qris", "edc", "transfer", "saldo"], provider: "mock", link_jam: 24 }, reason: "Kembali" }));
    }
  });

  it("pays and settles a tagihan, allocates like EDC, names the reference on the receipt and posts Dr Kliring gateway", async () => {
    const inv = await tagihan(FO, serumA, 3);
    const r = rrn();
    const out = await as(FO, (db) => receivePayment(db, key(), inv, [qris(300_000, r)]));
    expect([out.paid, out.change, out.outstanding, out.replayed]).toEqual([300_000, 0, 0, false]);
    expect(await paymentsOf(inv)).toMatchObject([{ method: "qris_manual", amount: "300000", details: { reference: r }, allocated: "300000" }]);
    expect((await h.admin.query(`select distinct a.method from payment_allocations a join payments p on p.id = a.payment_id where p.invoice_id = $1`, [inv])).rows).toEqual([{ method: "qris_manual" }]);
    const receipt = await as(FO, (db) => getReceipt(db, out.receipt_id));
    expect(receipt.body).toContain(`QRIS (Ref ${r}) Rp300.000`);
    // Posting (spec 11 :67, the real outbox consumer): Dr Kliring gateway / Cr paid-not-delivered, like EDC.
    expect(await posted(inv)).toEqual([["gateway_clearing", 300_000, 0], ["liability_paid_not_delivered", 0, 300_000]]);
  });

  it("splits with cash (change on the cash row only) and settles", async () => {
    const inv = await tagihan(FO, serumA, 2);
    const out = await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 50_000, cashTendered: 100_000 }, qris(150_000, rrn())]));
    expect([out.paid, out.change, out.outstanding]).toEqual([200_000, 50_000, 0]);
    const rows = await paymentsOf(inv);
    expect(rows.map((x) => [x.method, Number(x.amount), Number(x.allocated)])).toEqual([["cash", 50_000, 50_000], ["qris_manual", 150_000, 150_000]]);
  });

  it("refuses a missing, malformed or reused reference (case-insensitive, per tenant; also at the unique index)", async () => {
    const inv = await tagihan(FO, serumA, 2);
    expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [{ method: "qris_manual", amount: 100_000 }])))).toBe("ERR_INVALID_INPUT:qris_reference");
    expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [qris(100_000, "12 34")])))).toBe("ERR_INVALID_INPUT:qris_reference");
    expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [qris(100_000, "12345")])))).toBe("ERR_INVALID_INPUT:qris_reference"); // under 6
    expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [{ method: "qris_manual", amount: 100_000, details: { reference: rrn(), bank: "BCA" } }]))))
      .toBe("ERR_INVALID_INPUT:qris_reference");
    // The same reference twice in one Terima.
    const twice = "TRX-ABC-0001";
    expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [qris(100_000, twice), qris(100_000, twice.toLowerCase())])))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    // Used once, then again on another tagihan (other case) and by another cashier: refused; nothing was recorded by the refusals.
    await as(FO, (db) => receivePayment(db, key(), inv, [qris(100_000, twice)]));
    const other = await tagihan(FO2, serumA, 1);
    expect(await why(as(FO2, (db) => receivePayment(db, key(), other, [qris(100_000, twice.toLowerCase())])))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    expect(await paymentsOf(other)).toEqual([]);
    // The race path: the unique index refuses a second row with the same reference whatever the writer.
    const p = (await h.admin.query(`select * from payments where invoice_id = $1`, [inv])).rows[0];
    expect(await raw(`insert into payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, details, environment, received_by, received_as)
                      values ($1, $2, $3, 2, $4, null, 'qris_manual', 1, $5, 'production', $6, 'fo_cashier')`,
      [p.tenant_id, p.branch_id, p.receipt_id, inv, JSON.stringify({ reference: twice.toLowerCase() }), FO.staffId])).toBe("raw:23505");
    // The table check: a manual QRIS row always carries a well-formed reference.
    expect(await raw(`insert into payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, environment, received_by, received_as)
                      values ($1, $2, $3, 2, $4, null, 'qris_manual', 1, 'production', $5, 'fo_cashier')`,
      [p.tenant_id, p.branch_id, p.receipt_id, inv, FO.staffId])).toBe("raw:23514");
  });

  it("replays idempotently: the same key returns the same receipt and records nothing twice; another body under the key is a conflict", async () => {
    const inv = await tagihan(FO, serumA, 2);
    const k = key();
    const r = rrn();
    const first = await as(FO, (db) => receivePayment(db, k, inv, [qris(100_000, r)]));
    const again = await as(FO, (db) => receivePayment(db, k, inv, [qris(100_000, r)]));
    expect(again).toMatchObject({ receipt_id: first.receipt_id, number: first.number, paid: 100_000, replayed: true });
    expect((await paymentsOf(inv)).length).toBe(1);
    expect(await why(as(FO, (db) => receivePayment(db, k, inv, [qris(100_000, rrn())])))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    expect((await paymentsOf(inv)).length).toBe(1);
  });

  it("shows as its own expected line on Tutup Kasir (non-cash: expected, not counted) and the shift total includes it", async () => {
    const { shiftId } = await as(FO2, (db) => openShift(db, key(), { openingFloat: 50_000 }));
    const i1 = await tagihan(FO2, serumA, 2);
    const r = rrn();
    await as(FO2, (db) => receivePayment(db, key(), i1, [qris(200_000, r)]));
    const i2 = await tagihan(FO2, serumA, 1);
    await as(FO2, (db) => receivePayment(db, key(), i2, [{ method: "cash", amount: 100_000, cashTendered: 100_000 }]));
    expect((await paymentsOf(i1))[0].shift_id).toBe(shiftId);
    const live = await as(OWN, (db) => getShift(db, shiftId)); // the cashier of an open shift is not told the cash (0197)
    expect(live.expected).toEqual([
      { method: "cash", payments: 1, received: 100_000, paid_out: 0, expected: 150_000 },
      { method: "qris_manual", payments: 1, received: 200_000, paid_out: 0, expected: 200_000 },
    ]);
    expect(live.k23.received).toBe(300_000);
    expect(live.payments.find((x) => x.method === "qris_manual")?.reference).toBe(r);
    const { countId } = await as(FO2, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 150_000 }));
    expect((await h.admin.query(`select state from cash_shifts where id = $1`, [shiftId])).rows[0].state).toBe("closed");
    expect((await h.admin.query(`select method, payments, received::bigint r, expected::bigint e, counted from cash_shift_count_lines where count_id = $1 order by method`, [countId])).rows
      .map((x) => [x.method, x.payments, Number(x.r), Number(x.e), x.counted])).toEqual([["cash", 1, 100_000, 150_000, "150000"], ["qris_manual", 1, 200_000, 200_000, null]]);
    expect((await as(FO2, (db) => getShift(db, shiftId))).expected.find((e) => e.method === "qris_manual")).toMatchObject({ received: 200_000, expected: 200_000, counted: null });
  });

  it("is refused across tenants; the reference is unique per tenant, not across tenants", async () => {
    const inv = await tagihan(FO, serumA, 1);
    const r = rrn();
    expect(await why(as(BFO, (db) => receivePayment(db, key(), inv, [qris(100_000, r)])))).toBe("ERR_NOT_FOUND:invoice not found");
    expect(await why(as(BOWN, (db) => receivePayment(db, key(), inv, [qris(100_000, r)])))).toBe("ERR_NOT_FOUND:invoice not found");
    expect(await paymentsOf(inv)).toEqual([]);
    await as(FO, (db) => receivePayment(db, key(), inv, [qris(100_000, r)]));
    // B never sees A's payment, and its own sticker may produce the same RRN without colliding with A's.
    expect((await as(BFO, (db) => db.query(`select count(*)::int c from payments where method = 'qris_manual'`))).rows[0].c).toBe(0);
    const binv = await tagihan(BFO, serumB, 1);
    expect((await as(BFO, (db) => receivePayment(db, key(), binv, [qris(100_000, r)]))).outstanding).toBe(0);
  });

  it("review F5: two cashiers racing on one reference — one Terima succeeds, the other gets qris_reference_used and leaves nothing", async () => {
    const i1 = await tagihan(FO, serumA, 1);
    const i2 = await tagihan(FO2, serumA, 1);
    const r = rrn();
    const k2 = key();
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    let firstDone!: () => void;
    const firstIn = new Promise<void>((res) => { firstDone = res; });
    // Cashier 1 records the payment and holds its transaction open.
    const one = as(FO, async (db) => { const x = await receivePayment(db, key(), i1, [qris(100_000, r)]); firstDone(); await gate; return x; });
    await firstIn;
    // Cashier 2 starts while cashier 1 is uncommitted; it must wait (a lock not granted), not pass.
    const two = why(as(FO2, (db) => receivePayment(db, k2, i2, [qris(100_000, r)])));
    let waiting = 0;
    for (let i = 0; i < 100 && waiting === 0; i++) {
      await new Promise((res) => setTimeout(res, 50));
      waiting = (await h.admin.query(`select count(*)::int c from pg_locks l join pg_stat_activity a on a.pid = l.pid where not l.granted and a.query like '%payment_receive%'`)).rows[0].c;
    }
    expect(waiting).toBeGreaterThan(0);
    release();
    expect((await one).outstanding).toBe(0);
    expect(await two).toBe("ERR_INVALID_INPUT:qris_reference_used");
    expect(await paymentsOf(i2)).toEqual([]);
    expect((await h.admin.query(`select count(*)::int c from receipts where invoice_id = $1`, [i2])).rows[0].c).toBe(0);
    expect((await h.admin.query(`select count(*)::int c from payments where method = 'qris_manual' and upper(details ->> 'reference') = upper($1)`, [r])).rows[0].c).toBe(1);
  });

  it("review F6: a reference used at one branch is refused at another branch of the same tenant", async () => {
    const r = rrn();
    const first = await tagihan(FO, serumA, 1);
    await as(FO, (db) => receivePayment(db, key(), first, [qris(100_000, r)]));
    const other = await tagihan(FOB2, serumA, 1);
    expect((await h.admin.query(`select branch_id from invoices where id = $1`, [other])).rows[0].branch_id).toBe(b2);
    expect(await why(as(FOB2, (db) => receivePayment(db, key(), other, [qris(100_000, r)])))).toBe("ERR_INVALID_INPUT:qris_reference_used");
    expect(await paymentsOf(other)).toEqual([]);
    expect((await as(FOB2, (db) => receivePayment(db, key(), other, [qris(100_000, rrn())]))).outstanding).toBe(0); // a fresh reference passes there
  });

  it("review F6: a package paid by manual QRIS posts to the package liability first (Dr Kliring gateway / Cr liability_packages)", async () => {
    const fh = await person(A, "facility_head");
    const svc = await as(OWN, (db) => publish(db, { kind: "service", code: "QR-FAC" }, {
      name: "Facial QRIS", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat persetujuan Facial QRIS.", delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (svc.approvalId) await as(fh, (db) => db.query(`select approval_decide($1, true, null)`, [svc.approvalId]));
    const pv = await as(OWN, (db) => publish(db, { kind: "package", code: "QR-PKG" }, { name: "Paket QRIS", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 2_000_000, installments_allowed: true } as never, "Paket baru"));
    await as(OWN, (db) => setPackageContents(db, key(), pv.versionId, [{ serviceItemId: svc.itemId, count: 4 }]));
    const id = crypto.randomUUID().replace(/-/g, "");
    const pid = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                             marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien QRIS', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
               $5, 'fo_cashier') returning id`, [A.tenantId, A.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), FO.staffId])).rows[0].id as string;
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: pv.itemId, quantity: 1 }]));
    expect((await as(FO, (db) => receivePayment(db, key(), invoiceId, [qris(2_000_000, rrn())]))).outstanding).toBe(0);
    expect((await h.admin.query(`select count(*)::int c from packages where invoice_id = $1`, [invoiceId])).rows[0].c).toBe(1);
    expect(await posted(invoiceId)).toEqual([["gateway_clearing", 2_000_000, 0], ["liability_packages", 0, 2_000_000]]);
  });

  it("takes integer rupiah only (no fractions, no strings, no zero, never above the tagihan)", async () => {
    const inv = await tagihan(FO, serumA, 1);
    for (const amount of [100_000.5, 0, -1] as number[]) {
      expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [qris(amount, rrn())])))).toBe("ERR_INVALID_INPUT:tenders");
    }
    expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [qris("100000" as never, rrn())])))).toBe("ERR_INVALID_INPUT:tenders");
    expect(await why(as(FO, (db) => receivePayment(db, key(), inv, [qris(100_001, rrn())])))).toBe("ERR_INVALID_INPUT:overpayment");
    await as(FO, (db) => receivePayment(db, key(), inv, [qris(40_000, rrn())]));
    const row = (await paymentsOf(inv))[0];
    expect([typeof row.amount, row.amount]).toEqual(["string", "40000"]); // bigint column, exact
    expect((await as(FO, (db) => kasirInvoice(db, inv))).outstanding).toBe(60_000);
  });
});
