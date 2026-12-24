// Findings of the outside review on stock and purchasing (r-stock), each as the sequence of calls that went wrong. Synthetic (MIG-2).
import { runMigrations } from "../../src/db/migrate";
import { migrationsUpTo } from "../db/migrations-up-to";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { addFoundBatch, noteCountLine } from "../../src/modules/inventory/counts/counts";
import { createDepot, sendToBranch, startDepotCount, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { disposeBatch, getCount, holdBatch, recordCount, saveItem, startCount, submitCount } from "../../src/modules/inventory/stock";
import { setProfile } from "../../src/modules/inventory/groups";
import { decideDifference, receiveChecked, releaseBatch } from "../../src/modules/inventory/transfers/transfers";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { applyCredit, recordCreditNote, recordInvoice, recordPayment, savePurchaseOrder, sendPurchaseOrder } from "../../src/modules/purchasing/payables/payables";
import { askReceiptReview, recordLicence, reverseReceipt, setPurchasingRules, signPurchaseOrder, submitReceipt } from "../../src/modules/purchasing/rules/rules";
import { returnToSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay as day } from "../support/dates";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "auditor"];
let A: T; let OWN: P; let FIN: P; let PUR: P; let PH: P; let PH2: P; let WORKER: P; let MGR: P; let MGR2: P;
let kasa: string; let kapas: string; let kapas2: string; let obat: string;
async function person(role: Role, branch = A.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`orv${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: A.tenantId, accountId: acc, displayName: `Staf Tinjau ${n}` });
  const rid = await assignRole(h.admin, { tenantId: A.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: A.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code}:${e.message}`));
const key = () => crypto.randomUUID();
const one = async (sql: string, args: unknown[] = []) => (await h.admin.query(sql, args)).rows[0];

beforeAll(async () => {
  h = await createHarness({ migrate: (u) => runMigrations(u, { folder: migrationsUpTo("0313_supplier_debt_after_refund") }) });
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const tenantId = (await one(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Tinjauan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await one(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).id as string;
  A = { tenantId, b1: await br("V1"), b2: await br("V2") };
  OWN = await person("owner"); FIN = await person("finance"); PUR = await person("purchasing"); PH = await person("pharmacist");
  PH2 = await person("pharmacist", A.b2); WORKER = await person("pharmacist", A.b2); MGR = await person("manager"); MGR2 = await person("manager");
  kasa = await stock("OR-KSA", "Kasa Tinjau"); kapas = await stock("OR-KPS", "Kapas Tinjau"); kapas2 = await stock("OR-KP2", "Kapas Dua"); obat = await stock("OR-OBT", "Salep Tinjau", { registrationNo: "DKL1234567890A1" });
  const id = (await one(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
    values ($1, $2, 'sipa', 'SIPA-1', 'Dinas Kesehatan', 'apoteker', $3, '2024-01-01', '2099-12-31', $4) returning id`, [tenantId, PH2.staffId, A.b2, PUR.staffId])).id as string;
  await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, OWN.staffId]);
  await as(PUR, async (db) => submitReceipt(db, key(), A.b1, { supplierId: (await saveSupplier(db, key(), null, { name: "PT Awal" })).supplierId, lines: [{ itemId: kapas2, batchNo: "K2", expiry: day(400), quantity: "3", unitCost: 1_000 }] }));
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

const stock = async (code: string, name: string, x: { registrationNo?: string } = {}) => {
  const cat = (await as(OWN, (db) => publish(db, { kind: "material", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true, ...x } as never))).itemId;
};
const supplier = async () => (await as(PUR, (db) => saveSupplier(db, key(), null, { name: `PT Tinjau ${++n}` }))).supplierId;
const receive = async (S: string, quantity: string, unitCost: number) => {
  const r = await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: S, lines: [{ itemId: kasa, batchNo: `OR${++n}`, expiry: day(400), quantity, unitCost }] }));
  return (await one(`select id, batch_id from supplier_receipts where source_id = $1`, [r.receiptId])) as { id: string; batch_id: string };
};
const invoice = async (S: string, receiptId: string, amount?: number) =>
  (await as(PUR, (db) => recordInvoice(db, key(), A.b1, { supplierId: S, number: `F-${++n}`, invoiceDate: day(0), lines: [{ receiptId, ...(amount ? { amount } : {}) }] }))).invoiceId;
const note = async (S: string, amount: number, on: { returnId?: string; invoiceId?: string }) =>
  (await as(PUR, (db) => recordCreditNote(db, key(), A.b1, { supplierId: S, number: `NK-${++n}`, amount, issuedOn: day(0), ...on }))).creditNoteId;
const sendBack = async (S: string, batchId: string, quantity: string) =>
  (await as(PUR, (db) => returnToSupplier(db, key(), A.b1, { supplierId: S, batchId, quantity, reason: "wrong_item", note: "Ditolak Owner" } as never))) as unknown as { returnId: string };
const apply = (c: string, i: string) => as(FIN, (db) => applyCredit(db, key(), c, i));
const advance = (S: string) => as(FIN, (db) => recordPayment(db, key(), A.b1, { supplierId: S, amount: 5_000, method: "bank_transfer", paidOn: day(0) }));

describe("goods the owner has not approved", () => {
  it("are not settled with a credit of something else, and a small invoice does not open payment in advance", async () => {
    const S = await supplier();
    const big = await receive(S, "100", 200_000);
    const I = await invoice(S, big.id, 1);
    expect(await why(apply(await note(S, 1, { invoiceId: I }), I))).toBe("ERR_FORBIDDEN:owner_review_pending");
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_pending");
    const old = await receive(S, "10", 1_000); // small, needs no approval
    const other = await note(S, 10_000, { returnId: (await sendBack(S, old.batch_id, "10")).returnId });
    expect(await why(apply(other, I))).toBe("ERR_FORBIDDEN:owner_review_pending");
  });
  it("sent back: their own credit note settles the invoice; what stays here still holds up payment in advance", async () => {
    const S = await supplier();
    const big = await receive(S, "100", 200_000);
    const I = await invoice(S, big.id);
    const ap = (await one(`select approval_id from goods_receipt_reviews where supplier_id = $1`, [S])).approval_id as string;
    await as(OWN, (db) => decideApproval(db, ap, false, "Tidak diminta"));
    const c = await note(S, 20_000_000, { returnId: (await sendBack(S, big.batch_id, "60")).returnId });
    expect(await why(apply(c, I))).toBe("ok");
    expect((await one(`select state from supplier_invoices where id = $1`, [I])).state).toBe("paid");
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_refused");
    await sendBack(S, big.batch_id, "40");
    expect(await why(advance(S))).toBe("ok");
  });
});

describe("reversing", () => {
  it("without a kind reverses nothing", async () => {
    const S = await supplier();
    const c = await note(S, 500, { invoiceId: await invoice(S, (await receive(S, "10", 1_000)).id) });
    expect(await why(as(FIN, (db) => db.query(`select supplier_payable_reverse(null, $1, 'Salah catat')`, [c])))).toMatch(/^raw:22023:ERR_INVALID_INPUT: reversal/);
    expect((await one(`select state from supplier_credit_notes where id = $1`, [c])).state).toBe("live");
  });
});

it("a tax amount that is no whole rupiah is refused, not taken as zero", async () => {
  const S = await supplier();
  const I = await invoice(S, (await receive(S, "10", 1_000)).id);
  for (const tax of ["-5", "10.5", `"10"`, "null"]) {
    const p = `{"supplier_id":"${S}","number":"NK-T${++n}","amount":500,"tax_amount":${tax},"issued_on":"${day(0)}","invoice_id":"${I}"}`;
    expect(await why(as(FIN, (db) => db.query(`select supplier_credit_note_record($1, $2, $3::jsonb)`, [key(), A.b1, p]))), tax).toMatch(/^raw:22023:ERR_INVALID_INPUT: credit note/);
  }
});

it("lines that together pass the largest number are refused in plain words", async () => {
  const S = await supplier();
  const ids: string[] = [];
  for (let i = 0; i < 10; i++) ids.push((await receive(S, "1", 1_000)).id);
  const p = `{"supplier_id":"${S}","number":"F-${++n}","invoice_date":"${day(0)}","lines":[${ids.map((r) => `{"receipt_id":"${r}","amount":999999999999999999}`).join(",")}]}`;
  expect(await why(as(FIN, (db) => db.query(`select supplier_invoice_record($1, $2, $3::jsonb)`, [key(), A.b1, p])))).toMatch(/^raw:22023:ERR_INVALID_INPUT/);
});

describe("receipts", () => {
  it("a line without a price takes the price prepared for its own batch, not the first of its item", async () => {
    const S = await supplier();
    await as(PUR, (db) => recordLicence(db, key(), S, { kind: "distributor", licenceNo: "PBF-1", certificateNo: "CDOB-1", certificateUntil: day(300) }));
    await as(OWN, (db) => setPurchasingRules(db, key(), A.b2, day(0), true));
    const line = (batchNo: string, days: number, unitCost?: number) => ({ itemId: obat, batchNo, expiry: day(days), quantity: "10", ...(unitCost ? { unitCost } : {}) });
    const d = await as(PUR, (db) => submitReceipt(db, key(), A.b2, { supplierId: S, lines: [line("OA", 400, 50_000), line("OB", 40, 30_000)] }));
    const r = await as(PH2, (db) => submitReceipt(db, key(), null, { supplierId: S, draftId: d.draftId, check: { checked: true }, lines: [line("OB", 40), line("OA", 400)] }));
    const rows = (await h.admin.query(`select b.batch_no, r.unit_cost::int c from supplier_receipts r join stock_batches b on b.id = r.batch_id where r.source_id = $1 order by 1`, [r.receiptId])).rows;
    expect(rows).toEqual([{ batch_no: "OA", c: 50_000 }, { batch_no: "OB", c: 30_000 }]);
    // a worker without SIPA or letter does not take it out again
    expect(await why(as(WORKER, (db) => reverseReceipt(db, key(), r.receiptId!, "Salah catat")))).toBe("ERR_FORBIDDEN:confirmer_paper");
    expect(await why(as(PH2, (db) => reverseReceipt(db, key(), r.receiptId!, "Salah catat")))).toBe("ok");
  });
  it("an id in capitals does not pass by the check of medicine; a batch that never expires is refused", async () => {
    const S = await supplier();
    const go = (itemId: string, expiry: string) => as(PH2, (db) => db.query(`select goods_receipt_submit($1, null, $2::jsonb)`, [key(), JSON.stringify({ supplier_id: S, lines: [{ item_id: itemId, batch_no: "CAP1", expiry, quantity: "1", unit_cost: 1_000 }] })]));
    expect(await why(go(obat.toUpperCase(), day(400)))).toMatch(/^raw:22023:ERR_INVALID_INPUT: receipt/);
    expect(await why(go(kasa, "infinity"))).toMatch(/^raw:22023:ERR_INVALID_INPUT/);
  });
  it("a refused request can be asked again after the owner's amount was raised", async () => {
    const S = await supplier();
    const r = await receive(S, "100", 200_000);
    const v = await one(`select approval_id, source_id from goods_receipt_reviews where supplier_id = $1`, [S]);
    await as(OWN, (db) => decideApproval(db, v.approval_id, false, "Tidak diminta"));
    const old = (await one(`select pg_get_functiondef('po_owner_from(timestamptz)'::regprocedure) d`)).d as string;
    await h.admin.query(`create or replace function po_owner_from(p_at timestamptz) returns bigint language sql stable set search_path to 'pg_catalog', 'pg_temp' as 'select 900000000::bigint'`);
    try {
      expect(await why(as(PUR, (db) => askReceiptReview(db, key(), v.source_id, "Sudah terpakai, mohon disetujui")))).toBe("ok");
      const again = await one(`select approval_id from goods_receipt_reviews where source_id = $1 and state = 'pending'`, [v.source_id]);
      await as(OWN, (db) => decideApproval(db, again.approval_id, true));
      expect(await why(as(FIN, (db) => recordPayment(db, key(), A.b1, { supplierId: S, amount: 1_000, method: "cash", paidOn: day(0) })))).toBe("ok");
    } finally { await h.admin.query(old); }
    expect(r.id).toBeTruthy();
  });
  it("two receipts taken back in the order they came leave the unit cost from before both", async () => {
    const S = await supplier();
    const go = async (unitCost: number) => (await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: S, lines: [
      { itemId: kapas, batchNo: `KP${++n}`, expiry: day(400), quantity: "5", unitCost }, { itemId: kapas, batchNo: `KP${++n}`, expiry: day(400), quantity: "5", unitCost: unitCost + 500 }] }))).receiptId!;
    const [r1, r2] = [await go(20_000), await go(30_000)];
    for (const r of [r1, r2]) await as(PUR, (db) => reverseReceipt(db, key(), r, "Salah catat"));
    expect((await one(`select quantity::int q, last_unit_cost c from stock_costs where branch_id = $1 and item_id = $2`, [A.b1, kapas]))).toEqual({ q: 0, c: null });
  });
});

describe("counting", () => {
  const start = async (p: P, items: string[], blind = false) => (await as(p, (db) => startCount(db, key(), blind, items))).countId;
  const lines = async (c: string) => (await h.admin.query(`select id, batch_id, depot_id, system_qty::text q from stock_count_lines where count_id = $1 order by id`, [c])).rows as { id: string; batch_id: string; depot_id: string; q: string }[];
  const count = (p: P, c: string, line: string, q: string) => as(p, (db) => recordCount(db, key(), c, line, q));
  it("found again without a known source: the batch is held also when its number was here before, and a manager does not add it", async () => {
    const S = await supplier();
    const r = await receive(S, "5", 1_000);
    const b = await one(`select batch_no, expiry::text from stock_batches where id = $1`, [r.batch_id]);
    await sendBack(S, r.batch_id, "5");
    await receive(S, "1", 1_000);
    const c = await start(PH, [kasa]);
    const found = { itemId: kasa, batchNo: b.batch_no, expiry: b.expiry, depotId: null, counted: "2", note: "Di belakang rak", sourceKnown: false };
    expect(await why(as(MGR, (db) => addFoundBatch(db, key(), c, found)))).toBe("ERR_INVALID_INPUT:only a pharmacist adds a batch of unknown source");
    await as(PH, (db) => addFoundBatch(db, key(), c, found));
    expect((await one(`select state from stock_batches where id = $1`, [r.batch_id])).state).toBe("quarantined");
    await as(PH, (db) => db.query(`select stock_count_cancel($1)`, [c]));
  });
  it("a batch that went out after the count started is refused when it is added, so the count itself goes on", async () => {
    const S = await supplier();
    const [r] = [await receive(S, "5", 1_000)]; await receive(S, "1", 1_000);
    const b = await one(`select batch_no, expiry::text from stock_batches where id = $1`, [r.batch_id]);
    const c = await start(PH, [kapas2]);
    await sendBack(S, r.batch_id, "5");
    expect(await why(as(PH, (db) => addFoundBatch(db, key(), c, { itemId: kasa, batchNo: b.batch_no, expiry: b.expiry, depotId: null, counted: "1", note: "Di laci", sourceKnown: true })))).toBe("ERR_VERSION_CONFLICT:the found batch moved");
    for (const l of await lines(c)) await count(PH, c, l.id, l.q);
    expect((await as(PH, (db) => submitCount(db, key(), c, "Hitung bulanan"))).state).toBe("applied");
  });
  it("a waiting count of another depot counts for the limit of the month", async () => {
    const S = await supplier();
    const item = await stock("OR-BLN", "Kapas Bulan");
    const r = await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: S, lines: [{ itemId: item, batchNo: "BLN1", expiry: day(400), quantity: "2000", unitCost: 100 }] }));
    const b = await one(`select batch_id from supplier_receipts where source_id = $1`, [r.receiptId]);
    const main = (await one(`select id from depots where branch_id = $1 and is_default`, [A.b1])).id as string;
    const d2 = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Lemari Bulan", kind: "gudang" as never }))).depotId;
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: main, toDepotId: d2, lines: [{ batchId: b.batch_id, quantity: "1000" }] } as never));
    const go = async (depot: string, q: string) => {
      const c = (await as(PH, (db) => startDepotCount(db, key(), false, [item], depot))).countId;
      const [l] = await lines(c);
      await count(PH, c, l.id, q);
      await as(PH, (db) => noteCountLine(db, key(), c, l.id, "Selisih saat dihitung"));
      return (await as(PH, (db) => submitCount(db, key(), c, "Hitung depot"))).state;
    };
    expect(await go(main, "800")).toBe("pending_approval");
    expect(await go(d2, "995")).toBe("pending_approval"); // half a percent on its own
  });
  it("blind: the approver who started it sees the numbers, and what he writes on a line stays from the counter until the decision", async () => {
    const S = await supplier();
    await receive(S, "10", 1_000);
    const c = await start(MGR, [kasa], true);
    const ls = await lines(c);
    for (const l of ls) await count(PH, c, l.id, l === ls[0] ? "0" : l.q);
    expect((await as(PH, (db) => submitCount(db, key(), c, "Hitung buta"))).state).toBe("pending_approval");
    const mgr = await as(MGR, (db) => getCount(db, c));
    expect((mgr as unknown as { hidden: boolean }).hidden).toBe(false);
    await as(MGR, (db) => noteCountLine(db, key(), c, ls[0].id, "Kurang banyak"));
    const seen = (await as(PH, (db) => getCount(db, c))) as unknown as { hidden: boolean; lines: { note: string | null }[] };
    expect([seen.hidden, seen.lines.filter((l) => l.note)]).toEqual([true, []]);
  });
});

it("a held batch is not released while its disposal waits: the approval would destroy fit goods", async () => {
  const r = await receive(await supplier(), "5", 1_000);
  await as(PH, (db) => holdBatch(db, key(), r.batch_id, "quarantined", "Kemasan penyok"));
  await as(PH, (db) => disposeBatch(db, key(), { batchId: r.batch_id, quantity: "5", witnessId: MGR.staffId, reason: "Diduga rusak" }));
  const release = () => as(PH, (db) => releaseBatch(db, key(), r.batch_id, "Hasil uji baik", { name: "uji.pdf", content: Buffer.from("%PDF-1.4 uji") }));
  expect(await why(release())).toBe("ERR_VERSION_CONFLICT:a disposal of this batch is waiting for approval");
  const ap = (await one(`select approval_id from stock_disposals where batch_id = $1`, [r.batch_id])).approval_id as string;
  await as(OWN, (db) => decideApproval(db, ap, false, "Tunggu hasil uji"));
  expect(await why(release())).toBe("ok");
});

it("who sent the transfer does not refuse the loss either, and above the owner's amount only the owner does", async () => {
  const S = await supplier();
  const r = await receive(S, "10", 100_000_000);
  const depot = (await one(`select id from depots where branch_id = $1 and is_default`, [A.b1])).id as string;
  const t = (await as(PH, (db) => sendToBranch(db, key(), { fromDepotId: depot, toBranchId: A.b2, lines: [{ batchId: r.batch_id, quantity: "5" }] }))).transferId;
  const l = (await one(`select id from depot_transfer_lines where transfer_id = $1`, [t])).id as string;
  const photo = { name: "p.png", content: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("x")]) };
  await as(PH2, (db) => receiveChecked(db, key(), t, { depotId: null, checked: true, temperature: null, reason: "Tidak ada di paket", photo, lines: [{ lineId: l, good: "0", damaged: "0" }] } as never));
  const f = (await one(`select id from depot_transfer_differences where transfer_id = $1`, [t])).id as string;
  expect(await as(MGR, (db) => decideDifference(db, key(), f, { lost: "5", reason: "Kurir tidak menemukan" } as never))).toMatchObject({ state: "pending_approval", level: "owner" });
  const ap = (await one(`select approval_id from depot_transfer_decisions where difference_id = $1`, [f])).approval_id as string;
  expect(await why(as(MGR2, (db) => decideApproval(db, ap, false, "Tidak setuju")))).toBe("ERR_FORBIDDEN:the owner approves this loss");
  // the sender is a manager too
  const rid = await assignRole(h.admin, { tenantId: A.tenantId, staffId: PH.staffId, role: "manager" });
  await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: rid, branchId: A.b1 });
  expect(await why(as({ ...PH, role: "manager" }, (db) => decideApproval(db, ap, false, "Tidak setuju")))).toMatch(/^ERR_FORBIDDEN:/);
  expect(await why(as(OWN, (db) => decideApproval(db, ap, false, "Cari dulu")))).toBe("ok");
});

describe("second look", () => {
  const item = async (code: string, x: { registrationNo?: string } = {}) => {
    const id = await stock(code, `Barang ${code}`, x);
    return { id, save: (p: P, registrationNo: string | null) => as(p, (db) => saveItem(db, key(), id, { unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo } as never)) };
  };
  it("a corrected batch number keeps the price prepared for that line, whatever order the form shows", async () => {
    const S = await supplier();
    await as(PUR, (db) => recordLicence(db, key(), S, { kind: "distributor", licenceNo: "PBF-2", certificateNo: "CDOB-2", certificateUntil: day(300) }));
    await as(OWN, (db) => setPurchasingRules(db, key(), A.b2, day(0), true));
    const line = (batchNo: string, unitCost?: number) => ({ itemId: obat, batchNo, expiry: day(400), quantity: "10", ...(unitCost ? { unitCost } : {}) });
    const d = await as(PUR, (db) => submitReceipt(db, key(), A.b2, { supplierId: S, lines: [line("SB2", 90_000), line("SB1", 20_000)] }));
    const shown = (await as(PH2, (db) => db.query(`select goods_receipt_draft_get($1) r`, [d.draftId]))).rows[0].r.lines as { batch_no: string }[];
    expect(shown.map((l) => l.batch_no)).toEqual(["SB1", "SB2"]);
    const r = await as(PH2, (db) => submitReceipt(db, key(), null, { supplierId: S, draftId: d.draftId, check: { checked: true }, lines: [line("SB1X"), line("SB2")] }));
    const rows = (await h.admin.query(`select b.batch_no, r.unit_cost::int c from supplier_receipts r join stock_batches b on b.id = r.batch_id where r.source_id = $1 order by 1`, [r.receiptId])).rows;
    expect(rows).toEqual([{ batch_no: "SB1X", c: 20_000 }, { batch_no: "SB2", c: 90_000 }]);
  });
  it("two corrected batch numbers and a corrected quantity keep their own prices, and the pharmacist's form sets no price", async () => {
    const S = await supplier();
    await as(PUR, (db) => recordLicence(db, key(), S, { kind: "distributor", licenceNo: "PBF-5", certificateNo: "CDOB-5", certificateUntil: day(300) }));
    const line = (batchNo: string, quantity: string, unitCost?: number) => ({ itemId: obat, batchNo, expiry: day(400), quantity, ...(unitCost ? { unitCost } : {}) });
    const d = await as(PUR, (db) => submitReceipt(db, key(), A.b2, { supplierId: S, lines: [line("QA1", "5", 10_000), line("QA2", "10", 20_000)] }));
    const r = await as(PH2, (db) => submitReceipt(db, key(), null, { supplierId: S, draftId: d.draftId, check: { checked: true }, lines: [line("QA1X", "10"), line("QA2X", "10", 1)] }));
    const rows = (await h.admin.query(`select b.batch_no, r.unit_cost::int c from supplier_receipts r join stock_batches b on b.id = r.batch_id where r.source_id = $1 order by 1`, [r.receiptId])).rows;
    expect(rows).toEqual([{ batch_no: "QA1X", c: 10_000 }, { batch_no: "QA2X", c: 20_000 }]);
  });
  it("goods that became fit after the request are not destroyed by its approval", async () => {
    const S = await supplier();
    const it1 = await item("OR-TNM");
    const r = await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: S, lines: [{ itemId: it1.id, batchNo: "TNM1", expiry: day(400), quantity: "5", unitCost: 1_000 }] }));
    const b = (await one(`select batch_id from supplier_receipts where source_id = $1`, [r.receiptId])).batch_id as string;
    await as(PH, (db) => setProfile(db, key(), it1.id, { group: "device", noPackNumber: true }));
    await as(PH, (db) => disposeBatch(db, key(), { batchId: b, quantity: "5", witnessId: MGR.staffId, reason: "Tanpa nomor izin" }));
    const ap = (await one(`select approval_id from stock_disposals where batch_id = $1`, [b])).approval_id as string;
    await it1.save(PH, "AKL12345678901");
    expect(await why(as(MGR2, (db) => decideApproval(db, ap, true)))).toBe("ERR_STOCK_INSUFFICIENT:the batch is fit again");
    expect((await one(`select quantity::int q from stock_batches where id = $1`, [b])).q).toBe(5);
    expect(await why(as(MGR2, (db) => decideApproval(db, ap, false, "Nomornya sudah ada")))).toBe("ok");
  });
  it("purchasing does not turn a medicine into ordinary goods, nor free a product the pharmacist found without a number", async () => {
    const S = await supplier();
    const med = await item("OR-MED", { registrationNo: "DKL9999999999A1" });
    expect(await why(med.save(PUR, null))).toBe("ERR_FORBIDDEN:pharmacist_number");
    expect(await why(med.save(PUR, "DKL9999999999A1"))).toBe("ok"); // the rest of the form stays open to purchasing
    const line = { itemId: med.id, batchNo: "MED1", expiry: day(400), quantity: "5", unitCost: 1_000 };
    await as(PUR, (db) => recordLicence(db, key(), S, { kind: "distributor", licenceNo: "PBF-3", certificateNo: "CDOB-3", certificateUntil: day(300) }));
    expect(await as(PUR, (db) => submitReceipt(db, key(), A.b2, { supplierId: S, lines: [line] }))).toMatchObject({ receiptId: null });
    const none = await item("OR-NON");
    await as(PH, (db) => setProfile(db, key(), none.id, { group: "device", noPackNumber: true }));
    expect(await why(none.save(PUR, "AKL12345678901"))).toBe("ERR_FORBIDDEN:pharmacist_number");
    // the toxin mark does not cover a changed number
    const mark = (registrationNo: string, toxin: boolean) => as(PUR, (db) => saveItem(db, key(), med.id, { unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo, toxin, ...(toxin ? {} : { markReason: "Salah tanda" }) } as never));
    expect(await why(mark("DKL9999999999A1", true))).toBe("ok");
    expect(await why(mark("NA12345678901", true))).toBe("ERR_FORBIDDEN:pharmacist_number");
    expect(await why(mark("NA12345678901", false))).toBe("ERR_FORBIDDEN:pharmacist_number");
    expect(await why(mark("DKL9999999999A1", false))).toBe("ok");
    expect(await why(none.save(PH, "AKL12345678901"))).toBe("ok");
    expect(await why(med.save(PH, null))).toBe("ok");
  });
  it("a prepared line without a price keeps the price of the order, not that of another line of its item", async () => {
    const S = await supplier();
    await as(PUR, (db) => recordLicence(db, key(), S, { kind: "distributor", licenceNo: "PBF-4", certificateNo: "CDOB-4", certificateUntil: day(300) }));
    const poId = (await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: S, branchId: A.b2, lines: [{ itemId: obat, quantity: "20", unitPrice: 10_000 }] } as never))).poId;
    const { version } = await one(`select po_version($1, $2) version`, [A.tenantId, poId]);
    await as(PH2, (db) => signPurchaseOrder(db, key(), poId, version));
    await as(PUR, (db) => sendPurchaseOrder(db, key(), poId));
    const line = (batchNo: string, unitCost?: number) => ({ itemId: obat, batchNo, expiry: day(400), quantity: "10", ...(unitCost ? { unitCost } : {}) });
    const d = await as(PUR, (db) => submitReceipt(db, key(), A.b2, { supplierId: S, poId, lines: [line("PO1", 12_000), line("PO2")] }));
    const r = await as(PH2, (db) => submitReceipt(db, key(), null, { supplierId: S, poId, draftId: d.draftId, check: { checked: true }, lines: [line("PO1"), line("PO2")] }));
    const rows = (await h.admin.query(`select b.batch_no, r.unit_cost::int c from supplier_receipts r join stock_batches b on b.id = r.batch_id where r.source_id = $1 order by 1`, [r.receiptId])).rows;
    expect(rows).toEqual([{ batch_no: "PO1", c: 12_000 }, { batch_no: "PO2", c: 10_000 }]);
    expect(await why(as(PH2, (db) => db.query(`select goods_receipt_submit($1, null, '123'::jsonb)`, [key()])))).toMatch(/^raw:22023:ERR_INVALID_INPUT: receipt/);
  });
  it("the unit cost from before a receipt taken back does not hold an earlier one that was taken back too", async () => {
    const S = await supplier();
    const it2 = (await item("OR-BIA")).id;
    const go = async (unitCost: number) => {
      const r = (await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: S, lines: [{ itemId: it2, batchNo: `BIA${++n}`, expiry: day(400), quantity: "10", unitCost }] }))).receiptId!;
      return { r, b: (await one(`select batch_id from supplier_receipts where source_id = $1`, [r])).batch_id as string };
    };
    const back = (r: string) => as(PUR, (db) => reverseReceipt(db, key(), r, "Salah catat"));
    const [g1, g2] = [await go(1_000), await go(5_000)];
    await back(g1.r);
    await sendBack(S, g2.b, "10");
    await back((await go(2_000)).r);
    expect(await one(`select quantity::int q, last_unit_cost::int c from stock_costs where branch_id = $1 and item_id = $2`, [A.b1, it2])).toEqual({ q: 0, c: 5_000 });
  });
  const lot = async (S: string, lines: { itemId: string; batchNo: string; quantity: string; unitCost: number }[]) => {
    const r = await as(PUR, (db) => submitReceipt(db, key(), A.b1, { supplierId: S, lines: lines.map((l) => ({ ...l, expiry: day(400) })) }));
    return (await h.admin.query(`select id, batch_id from supplier_receipts where source_id = $1 order by quantity`, [r.receiptId])).rows as { id: string; batch_id: string }[];
  };
  const refuse = async (S: string) => as(OWN, async (db) => decideApproval(db, (await one(`select approval_id from goods_receipt_reviews where supplier_id = $1`, [S])).approval_id, false, "Tidak diminta"));
  it("refused goods that went back no longer hold up payment in advance, though approved goods of the same batch came too", async () => {
    const S = await supplier();
    const L = (quantity: string, unitCost: number) => [{ itemId: kasa, batchNo: "SAMA1", quantity, unitCost }];
    const [first] = await lot(S, L("100", 100));
    await sendBack(S, first.batch_id, "100"); // before the refused goods came: no part of them
    await lot(S, L("100", 200_000));
    await refuse(S);
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_refused");
    await lot(S, L("5", 100));
    await sendBack(S, first.batch_id, "99");
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_refused");
    await sendBack(S, first.batch_id, "1");
    expect(await why(advance(S))).toBe("ok");
    await sendBack(S, first.batch_id, "5");
    await lot(S, L("100", 200_000)); // again, after everything went back
    expect(await why(advance(S))).toBe("ERR_FORBIDDEN:owner_review_pending");
  });
  it("the credit of a returned batch settles only that batch's part of an invoice the owner refused", async () => {
    const S = await supplier();
    const [own] = await lot(S, [{ itemId: kasa, batchNo: "CAP9", quantity: "10", unitCost: 100_000 }]);
    const two = await lot(S, [{ itemId: kasa, batchNo: "CAP9", quantity: "1", unitCost: 100_000 }, { itemId: kapas2, batchNo: "CAP8", quantity: "100", unitCost: 200_000 }]);
    await refuse(S);
    const I = (await as(PUR, (db) => recordInvoice(db, key(), A.b1, { supplierId: S, number: `F-${++n}`, invoiceDate: day(0), lines: two.map((l) => ({ receiptId: l.id })) }))).invoiceId;
    const c = await note(S, 1_000_000, { returnId: (await sendBack(S, own.batch_id, "10")).returnId });
    expect(await why(apply(c, I))).toBe("ok");
    expect((await one(`select credited_amount::int a from supplier_invoices where id = $1`, [I])).a).toBe(100_000);
    expect(await why(apply(c, I))).toBe("ERR_FORBIDDEN:owner_review_refused");
  });
  it("the credit of goods that went back before the refused ones of the same batch came settles nothing of them", async () => {
    const S = await supplier();
    const L = (unitCost: number) => [{ itemId: kasa, batchNo: "DULU1", quantity: "100", unitCost }];
    const [early] = await lot(S, L(10_000));
    const c = await note(S, 1_000_000, { returnId: (await sendBack(S, early.batch_id, "100")).returnId });
    const [late] = await lot(S, L(200_000));
    await refuse(S);
    expect(await why(apply(c, await invoice(S, late.id)))).toBe("ERR_FORBIDDEN:owner_review_refused");
  });
  it("a disposal for the owner is not refused by a manager, nor by its witness", async () => {
    const r = await receive(await supplier(), "5", 100_000_000);
    await as(PH, (db) => holdBatch(db, key(), r.batch_id, "quarantined", "Kemasan penyok"));
    await as(PH, (db) => disposeBatch(db, key(), { batchId: r.batch_id, quantity: "5", witnessId: MGR.staffId, reason: "Diduga rusak" }));
    const d = await one(`select approval_id, level from stock_disposals where batch_id = $1`, [r.batch_id]);
    expect(d.level).toBe("owner");
    for (const p of [MGR, MGR2]) expect(await why(as(p, (db) => decideApproval(db, d.approval_id, false, "Tidak setuju")))).toBe("ERR_FORBIDDEN:the owner approves this disposal");
    expect(await why(as(OWN, (db) => decideApproval(db, d.approval_id, false, "Tunggu hasil uji")))).toBe("ok");
  });
});
