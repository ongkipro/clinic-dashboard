// Third part of the outside review of the cashier (REVIEW-r-cash.md of the working notes; migrations 0357, 0379, 0403, 0418): each test is the failing sequence of one finding. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { getReceipt, issueKasirInvoice, type KasirLine, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { attachOpeningDeposit, openingDeposits } from "../../src/modules/cashier/deposits/deposits";
import { payRefund, requestRefund, type RefundInput } from "../../src/modules/cashier/receivables/receivables";
import { takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { publish } from "../../src/modules/catalog/catalog";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { addSpecialItem, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { changeSetting } from "../../src/modules/settings/settings";
import { markFreeCare, withdrawFreeCare } from "../../src/modules/treatment/free-care";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { interruptedToBalance } from "../../src/modules/packages/packages";
import { closeVisit } from "../../src/modules/visits/visits";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { before0634 } from "../support/before-0634";

let w: PackageWorld;
let serum: string;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const ALL = { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true };
type Asked = { refund_id: string; approval_id: string; state: string; kind: string };

async function bill(pid: string, ls: KasirLine[], o: { v?: string; pay?: number } = {}) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), o.v ? { patientId: pid, visitId: o.v } : { patientId: pid, counter: true }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, ls));
  if (o.pay) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: o.pay!, cashTendered: o.pay! }]));
  const lines = await sql(`select id, item_id, discount_approval_id a from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId]) as { id: string; item_id: string; a: string | null }[];
  return { invoiceId, line: lines[0].id, lines };
}
const refund = (p: P, line: string, r: RefundInput) => w.as(p, (db) => requestRefund(db, key(), line, r)) as unknown as Promise<Asked>;
const decide = (p: P, id: string | null, yes = true) => w.as(p, (db) => decideApproval(db, id!, yes, yes ? "Setuju" : "Tidak perlu"));
const start = (v: string, item: string) => w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: item, performerId: w.DOC.staffId, identityConfirmed: true }));
const finish = (id: string) => w.as(w.DOC, (db) => finishTreatment(db, key(), id, { outcome: "completed" }));
const complaint = async (pid: string) => (await w.as(w.DOC, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan uji" }))).taskId;

async function product(code: string, registrationNo: string | null) {
  const p = await w.as(w.OWN, (db) => publish(db, { kind: "product", code }, { name: `Produk ${code}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 500_000 } as never, "Produk"));
  const stock = (await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: p.itemId, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo }))).itemId;
  return { item: p.itemId, stock };
}

beforeAll(async () => {
  w = await packageWorld();
  const p = await product("RX-SRM", null);
  serum = p.item;
  const main = (await sql(`select id from depots where branch_id = $1 and is_default`, [w.A.b1]))[0].id as string;
  const apt = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Tinjau", kind: "apotek" }))).depotId;
  const batch = (await w.as(w.PH, (db) => receiveStock(db, key(), null, { itemId: p.stock, batchNo: "RX-1", expiry: dayAt(300), quantity: "50", reason: "stok_awal" }))).batchId;
  await w.as(w.PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: main, toDepotId: apt, lines: [{ batchId: batch, quantity: "50" }] }));
}, 300_000);
afterAll(() => w?.close());

// two treatments of one service on one bill, the second (or the first) with a discount of Rp60.000
async function twoPrices(cheapFirst = false) {
  const pid = await w.patient(w.A, w.A.b1);
  const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
  const cheap: KasirLine = { itemId: w.facial, quantity: 1, discount: 60_000, why: { reason: "hadiah", note: "Hadiah uji" } }; const full: KasirLine = { itemId: w.facial, quantity: 1 };
  const b = await bill(pid, cheapFirst ? [cheap, full] : [full, cheap], { v });
  await decide(w.OWN, b.lines.find((x) => x.a)!.a);
  await w.as(w.FO, (db) => receivePayment(db, key(), b.invoiceId, [{ method: "cash", amount: 1_140_000, cashTendered: 1_140_000 }]));
  return { pid, v, items, cheap: b.lines.find((x) => x.a)!.id, full: b.lines.find((x) => !x.a)!.id, invoiceId: b.invoiceId };
}
const revenue = async (v: string) => (await sql(`select p.amount::int a from subledger_performance($1) p join treatment_executions e on e.id = p.source_id where e.visit_id = $2 order by p.at`, [w.A.tenantId, v])).map((r) => -(r.a as number));
// what the ledger takes for the same deliveries: the revenue account of the entries of this visit
async function ledger(v: string) {
  const out: number[] = [];
  for (const e of await sql(`select id from treatment_executions where visit_id = $1 order by finished_at`, [v])) {
    const id = (await sql(`select ledger_rule_treatment_finished($1, $2, null) id`, [w.A.tenantId, e.id]))[0].id;
    out.push(Number((await sql(`select sum(credit) c from journal_lines where entry_id = $1`, [id]))[0].c));
  }
  return out;
}

describe("two treatments of one service at different prices", () => {
  it.each([[false, [600_000, 540_000]], [true, [540_000, 600_000]]])("each done one brings the price of its own line, in the reports and in the ledger (cheaper first: %s)", async (cheapFirst, prices) => {
    const s = await twoPrices(cheapFirst);
    for (const it of s.items) await finish((await start(s.v, it)).executionId);
    expect([await revenue(s.v), await ledger(s.v)]).toEqual([prices, prices]);
  });
  it("one done: what is left to give back is the price of the other one, not a rupiah more", async () => {
    const s = await twoPrices();
    await finish((await start(s.v, s.items[0])).executionId);
    const more = () => refund(w.FO, s.full, { amount: 600_000, reason: "Tidak jadi" });
    expect(await why(more())).toBe("ERR_VERSION_CONFLICT:refund_other_line"); // 0634: the unit left is on the other line, at another price
    expect(await refund(w.FO, s.cheap, { amount: 540_000, reason: "Tidak jadi" })).toMatchObject({ kind: "undelivered", state: "paid" });
    expect(await more()).toMatchObject({ kind: "goodwill", state: "requested" });
    expect([await w.balance(s.pid), await revenue(s.v)]).toEqual([540_000, [600_000]]);
  });
  it("one done, the other stopped by the clinic: the price of the stopped one goes to the balance by a refund", async () => {
    const s = await twoPrices();
    await finish((await start(s.v, s.items[0])).executionId);
    const e = (await start(s.v, s.items[1])).executionId;
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    expect(await why(w.as(w.FO, (db) => interruptedToBalance(db, key(), e)))).toBe("ERR_VERSION_CONFLICT:move_by_refund"); // 0634: at different prices by a refund on its line
    expect(await refund(w.FO, s.cheap, { amount: 540_000, reason: "Dihentikan klinik" })).toMatchObject({ kind: "undelivered", state: "paid" });
    expect(await w.balance(s.pid)).toBe(540_000);
    expect(await sql(`select gross_left::int g from line_group_state($1, $2, null, null, 'infinity')`, [w.A.tenantId, s.full])).toEqual([{ g: 0 }]);
  });
});

describe("goodwill before a return", () => {
  const handed = async (quantity: number) => {
    const pid = await w.patient(w.A, w.A.b1);
    const b = await bill(pid, [{ itemId: serum, quantity }], { pay: 500_000 * quantity });
    const d = (await sql(`select id from dispensings where invoice_line_id = $1`, [b.line]))[0].id as string;
    await w.as(w.PH, (db) => prepareDispensing(db, key(), d));
    await w.as(w.PH, (db) => handOver(db, key(), d, { checks: ALL }));
    return { pid, line: b.line };
  };
  it("a return that leaves the goodwill above the manager's limit on what stays is asked, and only the owner decides it", async () => {
    const s = await handed(2);
    expect(await refund(w.MGR, s.line, { amount: 100_000, reason: "Tanda maaf" })).toMatchObject({ kind: "goodwill", state: "paid" });
    const r = await refund(w.FO, s.line, { amount: 500_000, reason: "Satu kembali", returnedQuantity: 1 });
    expect(r).toMatchObject({ kind: "returned", state: "requested" });
    expect(await w.balance(s.pid)).toBe(100_000);
    expect(await why(decide(w.MGR, r.approval_id))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(decide(w.OWN, r.approval_id))).toBe("ok");
    expect(await w.balance(s.pid)).toBe(600_000);
  });
  it("nobody is asked when nothing stays, when the goodwill still fits what stays, or when there was none", async () => {
    const all = await handed(1);
    await refund(w.MGR, all.line, { amount: 50_000, reason: "Tanda maaf" });
    expect(await refund(w.FO, all.line, { amount: 450_000, reason: "Kembali", returnedQuantity: 1 })).toMatchObject({ kind: "returned", state: "paid" });
    const small = await handed(2);
    await refund(w.MGR, small.line, { amount: 50_000, reason: "Tanda maaf" });
    expect(await refund(w.FO, small.line, { amount: 500_000, reason: "Satu kembali", returnedQuantity: 1 })).toMatchObject({ kind: "returned", state: "paid" });
    expect(await refund(w.FO, (await handed(2)).line, { amount: 500_000, reason: "Satu kembali", returnedQuantity: 1 })).toMatchObject({ kind: "returned", state: "paid" });
  });
  it("the same for a treatment that was not done beside one that was", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 2 }], { v, pay: 1_200_000 });
    await finish((await start(v, items[0])).executionId);
    await refund(w.MGR, b.line, { amount: 100_000, reason: "Tanda maaf" });
    expect(await refund(w.FO, b.line, { amount: 600_000, reason: "Satu tidak jadi" })).toMatchObject({ state: "requested" });
    expect(await w.balance(pid)).toBe(100_000);
  });
});

describe("linked care that was marked and not given", () => {
  // Rulebook 25: a control because of a complaint about our treatment is free without counting, so the examination is free also when no care was needed.
  it("the examination of a complaint stays free; once the mark is taken back the fee is due", async () => {
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
    try {
      const seen = async (back: boolean) => {
        const pid = await w.patient(w.A, w.A.b1);
        const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
        const c = await complaint(pid);
        await w.as(w.DOC, (db) => markFreeCare(db, key(), v, items[0], { complaintId: c }));
        if (back) await w.as(w.DOC, (db) => withdrawFreeCare(db, key(), v, items[0]));
        await sql(`update visits set treatment = 'not_needed' where id = $1 and treatment <> 'done'`, [v]);
        return why(w.as(w.FO, (db) => closeVisit(db, key(), v)));
      };
      expect([await seen(false), await seen(true)]).toEqual(["ok", expect.stringMatching(/consultation_fee_due/)]);
    } finally { await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, restore: true, reason: "Kembali ke bawaan" })); }
  });
});

describe("the receipt after a change of the bill", () => {
  const pay = async (invoiceId: string, tenders: { method: "cash" | "transfer"; amount: number; cashTendered?: number }[]) =>
    (await w.as(w.FO, async (db) => getReceipt(db, (await receivePayment(db, key(), invoiceId, tenders as never)).receipt_id))).body;
  it("an item taken off is not in the total, nor in what was paid before; the figures add up", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: serum, quantity: 1 }], { v });
    await w.as(w.FO, (db) => takeOffLine(db, key(), b.lines.find((x) => x.item_id === serum)!.id, { quantity: 1, cause: "patient", reason: "Tidak jadi" }));
    const text = await pay(b.invoiceId, [{ method: "cash", amount: 200_000, cashTendered: 200_000 }, { method: "transfer", amount: 400_000 }]);
    expect(text).toMatch(/Subtotal Rp1\.100\.000\nItem dibatalkan Rp500\.000\nTotal tagihan Rp600\.000\n/);
    expect(text).toMatch(/Total dibayar Rp600\.000\n/);
    expect(text).toMatch(/Tunai Rp200\.000, Transfer/); // the comma between two ways to pay stays a comma
  });
});

describe("a DP of the old system", () => {
  it("is linked to a booking also after the price of the service has changed", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    let item = "";
    const priced = async (n: number) => {
      const v = await w.as(w.OWN, (db) => publish(db, item ? { itemId: item } : { kind: "service", code: "RX-DP" }, { name: "Laser Lama", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: n, category: "consultation",
        prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Harga"));
      if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
      item = v.itemId;
      return v.versionId;
    };
    const old = await priced(500_000);
    const bare = async (table: "booking_deposits" | "appointments", q: string, a: unknown[]) => { // rows no command makes here: an import batch, a booking
      await sql(`alter table ${table} disable trigger ${table}_guard`); await sql("set session_replication_role = replica");
      try { return (await sql(q, a))[0].id as string; } finally { await sql("set session_replication_role = origin"); await sql(`alter table ${table} enable always trigger ${table}_guard`); }
    };
    const d = await bare("booking_deposits", `insert into booking_deposits (tenant_id, branch_id, patient_id, is_opening, opening_batch_id, method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, cutoff_hours, command_key, received_by, received_as)
      values ($1, $2, $3, true, gen_random_uuid(), 'cash', 300000, 'exempt_medical', false, 300000, 0, 24, $4, $5, 'owner') returning id`, [w.A.tenantId, w.A.b1, pid, key(), w.OWN.staffId]);
    const apt = await bare("appointments", `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
      values ($1, $2, $3, $4, $5, now() + interval '4 days', now() + interval '4 days 30 minutes', 'booked', 'phone', $6, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, pid, old, w.DOC.staffId, w.FO.staffId]);
    await priced(550_000);
    expect(await sql(`select state from catalog_versions where id = $1`, [old])).toEqual([{ state: "superseded" }]);
    expect((await w.as(w.MGR, (db) => openingDeposits(db, pid)))[0].appointments.map((x) => x.id)).toEqual([apt]);
    expect(await why(w.as(w.MGR, (db) => attachOpeningDeposit(db, key(), d, apt)))).toBe("ok");
  });
});

// three treatments of one line for Rp1.000.000: a discount that the owner allowed
const three = async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV, w.facialV]);
  const b = await bill(pid, [{ itemId: w.facial, quantity: 3, discount: 800_000, why: { reason: "hadiah", note: "Hadiah uji" } }], { v });
  await decide(w.OWN, b.lines[0].a);
  await w.as(w.FO, (db) => receivePayment(db, key(), b.invoiceId, [{ method: "cash", amount: 1_000_000, cashTendered: 1_000_000 }]));
  return { pid, v, items, line: b.line };
};
// the clinic lets a manager decide refunds in money too (SET-11)
async function byManager(run: () => Promise<void>) {
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, value: "owner_manager", reason: "Uji persetujuan" }));
  try { await run(); } finally { await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, restore: true, reason: "Kembali ke bawaan" })); }
}
// migration 0379: the outside review of 0353 and 0357
describe("what is left of a line", () => {
  it("one of three given back at its price rounded down is gone: the other two bring all the money, a third does not start", async () => {
    const s = await three();
    expect(await refund(w.FO, s.line, { amount: 333_333, reason: "Satu tidak jadi" })).toMatchObject({ kind: "undelivered", state: "paid" });
    for (const it of s.items.slice(0, 2)) await finish((await start(s.v, it)).executionId);
    expect((await revenue(s.v)).reduce((x, y) => x + y, 0)).toBe(666_667);
    expect(await why(start(s.v, s.items[2]))).toMatch(/^ERR_/);
  });
  it("a stopped treatment whose money went back does not widen the manager's limit", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 2 }], { v, pay: 1_200_000 });
    const e = (await start(v, items[0])).executionId;
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    await w.as(w.FO, (db) => interruptedToBalance(db, key(), e));
    await finish((await start(v, items[1])).executionId);
    const sorry = await refund(w.MGR, b.line, { amount: 90_000, reason: "Tanda maaf" });
    expect(sorry).toMatchObject({ kind: "goodwill", state: "requested" });
    await decide(w.OWN, sorry.approval_id);
    expect(await refund(w.MGR, b.line, { amount: 60_000, reason: "Tanda maaf" })).toMatchObject({ kind: "goodwill", state: "requested" }); // with the Rp90.000 given
  });
  it("the rest of a line of which nothing was given is not asked, whatever was given away on it before", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], { v, pay: 600_000 });
    await refund(w.OWN, b.line, { amount: 350_000, reason: "Tanda maaf" });
    expect(await refund(w.FO, b.line, { amount: 250_000, reason: "Tidak jadi" })).toMatchObject({ kind: "undelivered", state: "paid" });
    expect(await w.balance(pid)).toBe(600_000);
  });
  it("two prices, the first one done and one price given back: what is left goes back on its own line", async () => {
    const s = await twoPrices(true);
    await finish((await start(s.v, s.items[0])).executionId);
    expect(await why(refund(w.FO, s.cheap, { amount: 540_000, reason: "Tidak jadi" }))).toBe("ERR_VERSION_CONFLICT:refund_other_line"); // it left Rp60.000 without a unit
    expect(await refund(w.FO, s.full, { amount: 600_000, reason: "Tidak jadi" })).toMatchObject({ kind: "undelivered", state: "paid" });
    expect(await sql(`select gross_left::int g from line_group_state($1, $2, null, null, 'infinity')`, [w.A.tenantId, s.full])).toEqual([{ g: 0 }]);
  });
  it("a stopped treatment never gives back the price of one that was done", async () => {
    const s = await twoPrices(); // Rp600.000, then Rp540.000
    await finish((await start(s.v, s.items[0])).executionId);
    const e = (await start(s.v, s.items[1])).executionId;
    const part = () => refund(w.FO, s.cheap, { amount: 50_000, destination: "cash", reason: "Minta uang" });
    expect(await why(part())).toBe("ERR_VERSION_CONFLICT:refund_under_way");
    await before0634(w.h.admin, part); // holds a part of the line of the second
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    expect(await why(w.as(w.FO, (db) => interruptedToBalance(db, key(), e)))).toBe("ERR_VERSION_CONFLICT:refund_first");
    expect(await w.balance(s.pid)).toBe(0);
  });
  it.each([false, true])("money asked back in cash for the last unit does not go to the balance as well (refund approved first: %s)", async (approved) => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 2 }], { v, pay: 1_200_000 });
    await finish((await start(v, items[0])).executionId);
    const e = (await start(v, items[1])).executionId;
    const ask = () => refund(w.FO, b.line, { amount: 600_000, destination: "cash", reason: "Minta uang" });
    expect(await why(ask())).toBe("ERR_VERSION_CONFLICT:refund_under_way");
    const r = await before0634(w.h.admin, ask);
    expect(r).toMatchObject({ kind: "undelivered", state: "requested" });
    if (approved) { expect(await why(decide(w.OWN, r.approval_id))).toBe("ERR_VERSION_CONFLICT:refund_under_way"); await before0634(w.h.admin, () => decide(w.OWN, r.approval_id)); }
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    expect(await why(w.as(w.FO, (db) => interruptedToBalance(db, key(), e)))).toBe("ERR_VERSION_CONFLICT:refund_first");
    expect(await w.balance(pid)).toBe(0);
    if (approved) return;
    await decide(w.OWN, r.approval_id, false); // turned down: the unit is free again
    expect((await w.as(w.FO, (db) => interruptedToBalance(db, key(), e))).amount).toBe(600_000);
  });
  it("a third unit is not held by the money asked back for the second, nor by money given away", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV, w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 3 }], { v, pay: 1_800_000 });
    await finish((await start(v, items[0])).executionId);
    const e = (await start(v, items[1])).executionId;
    const r = await refund(w.FO, b.line, { amount: 600_000, destination: "cash", reason: "Minta uang" });
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    expect(await why(w.as(w.FO, (db) => interruptedToBalance(db, key(), e)))).toBe("ERR_VERSION_CONFLICT:refund_first"); // 0634: one matter at a time
    await decide(w.OWN, r.approval_id);
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
    expect(await why(w.as(w.FO, (db) => interruptedToBalance(db, key(), e)))).toBe("ERR_VERSION_CONFLICT:move_by_refund");
    expect(await refund(w.FO, b.line, { amount: 600_000, reason: "Dihentikan klinik" })).toMatchObject({ kind: "undelivered", state: "paid" });
  });
  it("asked back while its treatment was under way, done while it waited: the owner decides it, and it counts as given away (0403, 0634)", async () => {
    await byManager(async () => {
      const pid = await w.patient(w.A, w.A.b1);
      const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
      const b = await bill(pid, [{ itemId: w.facial, quantity: 2 }], { v, pay: 1_200_000 });
      await finish((await start(v, items[0])).executionId);
      const second = (await start(v, items[1])).executionId; // running
      const rest = await before0634(w.h.admin, () => refund(w.FO, b.line, { amount: 600_000, destination: "cash", reason: "Tidak jadi" }));
      expect(rest).toMatchObject({ kind: "undelivered", state: "requested" });
      await finish(second);
      expect(await why(decide(w.MGR, rest.approval_id))).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(decide(w.OWN, rest.approval_id))).toBe("ok");
      expect((await sql(`select kind, state from refunds where id = $1`, [rest.refund_id]))[0]).toEqual({ kind: "goodwill", state: "approved" });
      expect((await before0634(w.h.admin, () => refund(w.MGR, b.line, { amount: 50_000, reason: "Tanda maaf" }))).state).toBe("requested"); // no room left for the manager
    });
  });
});

// migration 0403: the outside review of 0379 and of the billing functions
describe("the last round", () => {
  it("two asked back in cash, one done while they waited: the manager approves one, the second is the owner's", async () => {
    await byManager(async () => {
      const pid = await w.patient(w.A, w.A.b1);
      const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
      const b = await bill(pid, [{ itemId: w.facial, quantity: 2 }], { v, pay: 1_200_000 });
      const first = (await start(v, items[0])).executionId;
      const ask = () => refund(w.FO, b.line, { amount: 600_000, destination: "cash", reason: "Tidak jadi" });
      const [one, two] = await before0634(w.h.admin, async () => [await ask(), await ask()]);
      await finish(first);
      expect(await why(decide(w.MGR, one.approval_id))).toBe("ok");
      expect(await why(decide(w.MGR, two.approval_id))).toMatch(/^ERR_FORBIDDEN/);
    });
  });
  it("a treatment stopped by the clinic after goodwill, or after units given back at the price rounded up, gives the rest of its money back by a refund", async () => {
    const stopped = async (v: string, item: string, line: string, rest: number) => {
      const e = (await start(v, item)).executionId;
      await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
      expect(await why(w.as(w.FO, (db) => interruptedToBalance(db, key(), e)))).toBe("ERR_VERSION_CONFLICT:move_by_refund");
      expect(await refund(w.OWN, line, { amount: rest, reason: "Dihentikan klinik" })).toMatchObject({ state: "paid" }); // not the price of a unit any more: the owner's word
      return Number((await sql(`select gross_left from line_group_state($1, $2, null, null, 'infinity')`, [w.A.tenantId, line]))[0].gross_left);
    };
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV, w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 2 }], { v, pay: 1_200_000 });
    await finish((await start(v, items[0])).executionId);
    expect(await refund(w.MGR, b.line, { amount: 50_000, reason: "Kurang puas" })).toMatchObject({ kind: "goodwill", state: "paid" });
    expect(await stopped(v, items[1], b.line, 550_000)).toBe(0);
    const s = await three();
    for (let i = 0; i < 2; i++) expect((await refund(w.FO, s.line, { amount: 333_334, reason: "Satu tidak jadi" })).kind).toBe("undelivered");
    expect(await stopped(s.v, s.items[0], s.line, 333_332)).toBe(0);
  });
  it("a product is never the free touch-up a manager approves alone; a treatment is", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const o = await bill(pid, [{ itemId: w.facial, quantity: 1 }], { v, pay: 600_000 });
    await finish((await start(v, items[0])).executionId);
    const goods = await bill(pid, [{ itemId: serum, quantity: 1, discount: 500_000, why: { reason: "touch_up", originalLineId: o.line } }]);
    expect(await why(decide(w.MGR, goods.lines[0].a))).toMatch(/^ERR_FORBIDDEN/);
    const next = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const again = await bill(pid, [{ itemId: w.facial, quantity: 1, discount: 600_000, why: { reason: "touch_up", originalLineId: o.line } }], { v: next.v });
    expect(await why(decide(w.MGR, again.lines[0].a))).toBe("ok");
  });
  it("a product of the special list is not billed before the choice either", async () => {
    const special = await product("RX-SPC", null);
    await w.as(w.PH, (db) => addSpecialItem(db, key(), special.item, "Daftar khusus uji"));
    const pid = await w.patient(w.A, w.A.b1);
    const v = await w.visit(pid, w.A.b1);
    expect(await why(bill(pid, [{ itemId: special.item, quantity: 1 }], { v }))).toBe("ERR_INVALID_INPUT:special_item");
    expect(await why(bill(pid, [{ itemId: serum, quantity: 1 }], { v }))).toBe("ok");
  });
});
