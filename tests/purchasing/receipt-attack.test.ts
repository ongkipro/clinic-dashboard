// b-stock-2 review (N09, P14): the attacks on 0234 that found something, and those that found nothing. A plan for the medicine rules that is replaced
// before it starts never holds; goods refused or not yet approved by the owner are not paid in advance either, before their invoice is there; a
// corrected receipt leaves no trace in the last price, the supplier's page and the home of the pharmacist; two people at once, a closed key, midnight
// in Jakarta, zero and very large amounts. Synthetic (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import {
  applyCredit, getPurchaseOrder, recordCreditNote, recordInvoice, recordPayment, savePurchaseOrder, sendPurchaseOrder,
} from "../../src/modules/purchasing/payables/payables";
import {
  askReceiptReview, getPayable, getReceipt, receivingFacts, recordLicence, reverseReceipt, setPurchasingRules, submitReceipt, supplierWeeks,
} from "../../src/modules/purchasing/rules/rules";
import { getSupplier, receiveFromSupplier, returnToSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay as day } from "../support/dates";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string; name: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Serang Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("R1"), b2: await br("R2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`atk${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const name = `Staf Terima ${n}`;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch, name };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code}:${e.message}`));
const key = () => crypto.randomUUID();
const one = async (sql: string, args: unknown[] = []) => (await h.admin.query(sql, args)).rows[0];

let A: T; // one clinic; the medicine rules start in b2
let OWN: P; let ADM: P; let FIN: P; let PUR: P; let PUR2: P; let PH: P; let PH2: P;
let kasa: string; let kapas: string; let obat: string; let SUP: string; let CASH: string;

async function sipa(p: P, branch: string, until = "2099-12-31") {
  const id = (await one(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
    values ($1, $2, 'sipa', $3, 'Dinas Kesehatan', 'apoteker', $4, '2024-01-01', $5, $6) returning id`, [p.tenantId, p.staffId, `SIPA-${++n}`, branch, until, ADM.staffId])).id as string;
  await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, OWN.staffId]);
}
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  OWN = await person(A, "owner"); ADM = await person(A, "admin_pusat"); FIN = await person(A, "finance"); PUR = await person(A, "purchasing"); PUR2 = await person(A, "purchasing");
  PH = await person(A, "pharmacist"); PH2 = await person(A, "pharmacist", A.b2);
  const stock = async (c: string, name: string, x: { storage?: string; registrationNo?: string } = {}) => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return { cat, id: (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true, ...x } as never))).itemId };
  };
  kasa = (await stock("RC-KSA", "Kasa Uji")).id; kapas = (await stock("RC-KPS", "Kapas Uji")).id;
  obat = (await stock("RC-OBT", "Salep Uji", { registrationNo: "DKL1234567890A1" })).id;
  const sup = async (name: string) => (await as(PUR, (db) => saveSupplier(db, key(), null, { name }))).supplierId;
  SUP = await sup("PT Umum Uji"); CASH = await sup("Pembelian Tunai");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

type L = { itemId: string; batchNo: string; expiry: string; quantity: string; unitCost?: number };
const ln = (itemId: string, q: string, unitCost?: number, batchNo = `L${++n}`): L => ({ itemId, batchNo, expiry: day(400), quantity: q, ...(unitCost === undefined ? {} : { unitCost }) });
const direct = (lines: L[], by = PUR, branch: string | null = by.branch ? null : A.b1, supplierId = SUP, extra = {}, k = key()) => as(by, (db) => submitReceipt(db, k, branch, { supplierId, lines, ...extra }));
const order = async (lines: { itemId: string; quantity: string; unitPrice: number }[], x: { by?: P; branch?: string; supplier?: string; send?: boolean } = {}) => {
  const po = (await as(x.by ?? PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: x.supplier ?? SUP, branchId: x.branch ?? A.b1, lines }))).poId;
  if (x.send !== false) await as(x.by ?? PUR, (db) => sendPurchaseOrder(db, key(), po));
  return po;
};
const batches = async (receipt: string) => (await h.admin.query(`select r.batch_id b, r.id from supplier_receipts r where r.source_id = $1 order by r.id`, [receipt])).rows as { b: string; id: string }[];
const invoice = async (receipt: string, number = `F-${++n}`, amount?: number) => {
  const lines = (await batches(receipt)).map((r) => ({ receiptId: r.id, ...(amount == null ? {} : { amount }) }));
  return (await as(PUR, (db) => recordInvoice(db, key(), A.b1, { supplierId: SUP, number, invoiceDate: day(0), lines }))).invoiceId;
};

const rulesAt = async (branch: string, at: string) => (await one(`select purchasing_rules_on($1, $2, $3::timestamptz) r`, [A.tenantId, branch, at])).r as boolean;
const noon = (d: number) => `${day(d)} 12:00:00+07`;
const review = async (receipt: string) => (await as(PUR, (db) => getReceipt(db, receipt))).review!;
const advance = (supplierId: string, amount = 5_000) => as(FIN, (db) => recordPayment(db, key(), A.b1, { supplierId, amount, method: "bank_transfer", paidOn: day(0) }));
const supplier = async (name: string) => (await as(PUR, (db) => saveSupplier(db, key(), null, { name }))).supplierId;

describe("the start date of the medicine rules", () => {
  const set = (p: P, d: number, on = true, k = key()) => as(p, (db) => setPurchasingRules(db, k, A.b1, day(d), on));
  const facts = () => as(PH, (db) => receivingFacts(db, null));
  it("a plan replaced or stopped before it starts never holds, and the page says what will happen", async () => {
    await set(OWN, 10); await set(OWN, 20);
    expect((await facts()).next).toEqual({ starts_on: day(20), active: true });
    expect([await rulesAt(A.b1, noon(15)), await rulesAt(A.b1, noon(25))]).toEqual([false, true]);
    await set(OWN, 0, false);
    expect(await facts()).toMatchObject({ rules_on: false, next: null });
    expect([await rulesAt(A.b1, noon(15)), await rulesAt(A.b1, noon(25))]).toEqual([false, false]);
  });
  it("the pharmacist does not postpone a planned start; an earlier one is allowed; it begins at midnight in Jakarta", async () => {
    await set(OWN, 5);
    expect(await why(set(PH, 30))).toBe("ERR_VERSION_CONFLICT:rules_planned");
    expect(await why(set(PH, 2))).toBe("ok");
    expect((await facts()).next).toEqual({ starts_on: day(2), active: true });
    expect([await rulesAt(A.b1, `${day(1)} 23:59:59.999+07`), await rulesAt(A.b1, `${day(2)} 00:00:00+07`)]).toEqual([false, true]);
    await set(OWN, 0, false);
  });
  it("a planned stop can be taken back while the rules still hold", async () => {
    await as(PH2, (db) => setPurchasingRules(db, key(), A.b2, day(0), true));
    await as(OWN, (db) => setPurchasingRules(db, key(), A.b2, day(7), false));
    expect((await one(`select purchasing_rules_on($1, $2, $3::timestamptz) r`, [A.tenantId, A.b2, noon(8)])).r).toBe(false);
    await as(PH2, (db) => setPurchasingRules(db, key(), A.b2, day(0), true));
    expect(await rulesAt(A.b2, noon(8))).toBe(true);
    expect((await as(PH2, (db) => receivingFacts(db, null)))).toMatchObject({ rules_on: true, next: null });
  });
});

describe("the owner's decision on goods without an order", () => {
  it("the supplier is not paid in advance before the invoice is there; after the approval, the return or the correction it is", async () => {
    const S = await supplier("PT Muka Uji");
    const r = await direct([ln(kasa, "100", 200_000)], PUR, A.b1, S);
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_pending");
    expect(await why(advance(SUP))).toBe("ok"); // another supplier is not held up
    const id = (await review(r.receiptId!)).approval_id;
    await as(OWN, (db) => decideApproval(db, id, false, "Tidak diminta"));
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_refused");
    const [{ b }] = await batches(r.receiptId!);
    await as(PUR, (db) => returnToSupplier(db, key(), A.b1, { supplierId: S, batchId: b, quantity: "100", reason: "wrong_item", note: "Ditolak Owner" } as never));
    expect(await why(advance(S))).toBe("ok");
    const S2 = await supplier("PT Muka Dua Uji");
    const x = await direct([ln(kasa, "100", 200_000)], PUR, A.b1, S2);
    await as(PUR, (db) => reverseReceipt(db, key(), x.receiptId!, "Salah pemasok"));
    expect(await why(advance(S2))).toBe("ok");
    const y = await direct([ln(kasa, "100", 200_000)], PUR, A.b1, S2);
    const yes = (await review(y.receiptId!)).approval_id;
    await as(OWN, (db) => decideApproval(db, yes, true));
    expect(await why(advance(S2))).toBe("ok");
  });

  it("refused goods sent back: the credit note settles their invoice, though it may not be paid", async () => {
    const S = await supplier("PT Tolak Uji");
    const r = await direct([ln(kasa, "100", 200_000)], PUR, A.b1, S);
    const lines = (await batches(r.receiptId!)).map((x) => ({ receiptId: x.id }));
    const inv = (await as(PUR, (db) => recordInvoice(db, key(), A.b1, { supplierId: S, number: "TLK-1", invoiceDate: day(0), lines }))).invoiceId;
    const no = (await review(r.receiptId!)).approval_id;
    await as(OWN, (db) => decideApproval(db, no, false, "Tidak diminta"));
    const [{ b }] = await batches(r.receiptId!);
    const ret = (await as(PUR, (db) => returnToSupplier(db, key(), A.b1, { supplierId: S, batchId: b, quantity: "100", reason: "wrong_item", note: "Ditolak Owner" } as never))).returnId;
    const note = (await as(PUR, (db) => recordCreditNote(db, key(), A.b1, { supplierId: S, number: "CN-TLK", amount: 20_000_000, issuedOn: day(0), returnId: ret }))).creditNoteId;
    await as(FIN, (db) => applyCredit(db, key(), note, inv));
    expect((await as(FIN, (db) => getPayable(db, inv))).invoice).toMatchObject({ state: "paid", outstanding: 0, blocked: null });
  });

  it("a request its sender took back is not called a refusal, and can be sent again", async () => {
    const S = await supplier("PT Tarik Uji");
    const r = await direct([ln(kasa, "100", 200_000)], PUR, A.b1, S);
    const id = (await review(r.receiptId!)).approval_id;
    await as(PUR, (db) => cancelApproval(db, id));
    expect((await review(r.receiptId!)).state).toBe("cancelled");
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_cancelled");
    expect(await why(as(PUR, (db) => askReceiptReview(db, key(), r.receiptId!, "Tetap perlu dibayar")))).toBe("ok");
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_pending");
  });

  it("a supplier's goods called opening stock are owed all the same, so the owner sees them too", async () => {
    const S = await supplier("PT Awal Uji");
    await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: S, itemId: kasa, batchNo: "AWL-1", expiry: day(300), quantity: "1", unitCost: 20_000_000, reason: "stok_awal" }));
    expect((await one(`select count(*)::int c from goods_receipt_reviews where supplier_id = $1 and state = 'pending'`, [S])).c).toBe(1);
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_pending");
    expect((await as(OWN, (db) => supplierWeeks(db, A.b1))).some((w) => w.supplier_id === S)).toBe(false); // one entry is no split purchase
  });
});

describe("a corrected receipt leaves nothing behind", () => {
  const cost = async (item: string) => (await one(`select quantity::float q, value::float v, last_unit_cost::float c from stock_costs where item_id = $1 and branch_id = $2`, [item, A.b1]));
  const fresh = async (code: string) => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code }, { name: `Barang ${code}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true } as never))).itemId;
  };
  it("the last price returns to the one before it, when the stock is empty again", async () => {
    const x = await fresh("ATK-1");
    const wrong = await direct([ln(x, "2", 900_000), ln(x, "3", 800_000)]);
    await as(PUR, (db) => reverseReceipt(db, key(), wrong.receiptId!, "Salah harga"));
    expect(await cost(x)).toEqual({ q: 0, v: 0, c: null });
    const good = await direct([ln(x, "2", 9_000)]);
    const [{ b }] = await batches(good.receiptId!);
    await as(PUR, (db) => returnToSupplier(db, key(), A.b1, { supplierId: SUP, batchId: b, quantity: "2", reason: "damaged", note: "Pecah semua" } as never));
    const again = await direct([ln(x, "2", 900_000)]);
    await as(PUR, (db) => reverseReceipt(db, key(), again.receiptId!, "Salah harga"));
    expect(await cost(x)).toEqual({ q: 0, v: 0, c: 9_000 });
  });
  it("the supplier's page marks it and the pharmacist's home does not count it", async () => {
    const S = await supplier("PT Koreksi Uji");
    const today = async () => Number(((await as(PH, (db) => db.query(`select dashboard_home(null) r`))).rows[0].r as { po_received_today: number }).po_received_today);
    const before = await today();
    const r = await direct([ln(kasa, "2", 1_000)], PUR, A.b1, S); const ok = await direct([ln(kasa, "3", 1_000)], PUR, A.b1, S);
    expect(await today()).toBe(before + 2);
    await as(PUR, (db) => reverseReceipt(db, key(), r.receiptId!, "Salah catat"));
    expect(await today()).toBe(before + 1);
    expect(ok.receiptId).toBeTruthy();
    expect((await as(PH, (db) => getSupplier(db, S))).receipts.map((x) => [Number(x.quantity), x.reversed]).sort()).toEqual([[2, true], [3, false]]);
  });
  it("a held batch and goods that cost nothing are corrected like any other", async () => {
    const free = await direct([ln(kasa, "2", 0)]);
    expect(await why(as(PUR, (db) => reverseReceipt(db, key(), free.receiptId!, "Bonus salah catat")))).toBe("ok");
    const S = await supplier("PT Tahan Uji");
    await as(PUR, (db) => recordLicence(db, key(), S, { kind: "distributor", licenceNo: "PBF-9", certificateNo: "CDOB-9", certificateUntil: day(90) }));
    await sipa(PH2, A.b2);
    const held = await as(PH2, (db) => submitReceipt(db, key(), null, { supplierId: S, check: { checked: true }, lines: [ln(obat, "3", 1_000)] }));
    expect((await as(PH2, (db) => getReceipt(db, held.receiptId!))).held).toBe(true);
    expect(await why(as(PH2, (db) => reverseReceipt(db, key(), held.receiptId!, "Tidak jelas asalnya")))).toBe("ok");
    expect((await one(`select quantity::float q from stock_batches where id = $1`, [(await batches(held.receiptId!))[0].b])).q).toBe(0);
  });
});

describe("two people at once, the same key, amounts", () => {
  it("a correction and an invoice, a return or another correction at the same moment: one of them wins", async () => {
    for (let i = 0; i < 4; i++) {
      const a = await direct([ln(kasa, "2", 1_000)]);
      const c = await Promise.all([why(as(PH, (db) => reverseReceipt(db, key(), a.receiptId!, "Salah satu"))), why(invoice(a.receiptId!))]);
      expect(c.filter((x) => x === "ok"), c.join()).toHaveLength(1);
      const b = await direct([ln(kasa, "2", 1_000)]);
      const [{ b: batch }] = await batches(b.receiptId!);
      const d = await Promise.all([why(as(PH, (db) => reverseReceipt(db, key(), b.receiptId!, "Salah satu"))),
        why(as(PUR, (db) => returnToSupplier(db, key(), A.b1, { supplierId: SUP, batchId: batch, quantity: "1", reason: "damaged", note: "Pecah" } as never)))]);
      expect(d.filter((x) => x === "ok"), d.join()).toHaveLength(1);
      expect(d.join()).not.toMatch(/raw:/); expect(c.join()).not.toMatch(/raw:/);
      const e = await direct([ln(kasa, "2", 1_000)]);
      const f = await Promise.all([PH, PUR].map((p) => why(as(p, (db) => reverseReceipt(db, key(), e.receiptId!, "Salah satu")))));
      expect(f.sort()).toEqual(["ERR_VERSION_CONFLICT:receipt_reversed", "ok"]);
    }
  });
  it("two receipts of the last goods on an order at the same moment: the order is never exceeded", async () => {
    const po = await order([{ itemId: kasa, quantity: "5", unitPrice: 1_000 }]);
    const x = await Promise.all([PUR2, PH].map((p) => why(as(p, (db) => submitReceipt(db, key(), p.branch ? null : A.b1, { supplierId: SUP, poId: po, lines: [ln(kasa, "4")] })))));
    expect(x.sort()).toEqual(["ERR_INVALID_INPUT:more_than_ordered", "ok"]);
    expect(Number((await as(PUR, (db) => getPurchaseOrder(db, po))).lines[0].received)).toBe(4);
  });
  it("the key of a receipt with other goods is refused, with the same goods it answers the same", async () => {
    const k = key(); const l = [ln(kasa, "1", 1_000)];
    const a = await direct(l, PUR, A.b1, SUP, {}, k);
    expect((await direct(l, PUR, A.b1, SUP, {}, k)).receiptId).toBe(a.receiptId);
    expect(await why(direct([ln(kasa, "2", 1_000)], PUR, A.b1, SUP, {}, k))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
  });
  it("zero, negative and very large quantities are refused with a reason, never with a fault", async () => {
    for (const q of ["0", "-1", "0.00001", "10000000001"]) expect(await why(direct([ln(kasa, q, 1_000)])), q).toMatch(/^ERR_INVALID_INPUT/);
    const big = Array.from({ length: 10 }, () => ln(kapas, "1000000000", 1_000_000_000));
    expect(await why(direct(big))).toMatch(/^ERR_INVALID_INPUT/);
  });
});

describe("purchasing with an order of its own", () => {
  it("other goods from Pembelian Tunai are prepared for a colleague, not refused as medicine", async () => {
    const po = await order([{ itemId: kapas, quantity: "3", unitPrice: 1_000 }], { branch: A.b2, supplier: CASH });
    const r = await as(PUR, (db) => submitReceipt(db, key(), A.b2, { supplierId: CASH, poId: po, lines: [ln(kapas, "3")] }));
    expect(r.draftId).toBeTruthy();
  });
});
