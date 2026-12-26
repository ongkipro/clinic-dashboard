// Findings of the outside review of the cashier (REVIEW-r-cash.md of the working notes): each test is the failing sequence of one finding. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { countPettyCash, handOver as divide, recordMove, reverseMove, shiftCash, undivided } from "../../src/modules/accounting/cash/cash";
import { attachOpeningDeposit, openingDeposits, refundDepositForClinic } from "../../src/modules/cashier/deposits/deposits";
import { issueKasirInvoice, type KasirLine, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { requestRefund, type RefundInput } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { addSpecialItem, confirmSelection, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { declineProduct, withdrawDecline } from "../../src/modules/pharmacy/product-bill";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { changeSetting } from "../../src/modules/settings/settings";
import { markFreeCare } from "../../src/modules/treatment/free-care";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { closeVisit } from "../../src/modules/visits/visits";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { before0634 } from "../support/before-0634";

let w: PackageWorld;
let serum: string; let serumV: string; let serumStock: string;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const ALL = { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true };

async function bill(pid: string, ls: KasirLine[], o: { v?: string; pay?: number } = {}) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, ...(o.v ? { visitId: o.v } : {}) }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, ls));
  if (o.pay) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: o.pay!, cashTendered: o.pay! }]));
  const lines = await sql(`select id, item_id from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId]) as { id: string; item_id: string }[];
  return { invoiceId, line: lines[0].id, lines };
}
const refund = (p: P, line: string, r: RefundInput, k = key()) => w.as(p, (db) => requestRefund(db, k, line, r));
const approve = (p: P, id: string | null) => w.as(p, (db) => decideApproval(db, id!, true, "Setuju"));
const start = (v: string, item: string) => w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: item, performerId: w.DOC.staffId, identityConfirmed: true }));
const finish = (id: string) => w.as(w.DOC, (db) => finishTreatment(db, key(), id, { outcome: "completed" }));
const choose = (v: string, items: ({ planItemId: string } | { catalogVersionId: string; quantity: string })[]) => w.as(w.BC, (db) => confirmSelection(db, key(), v, { items }));

beforeAll(async () => {
  w = await packageWorld();
  const p = await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "RV-SRM" }, { name: "Serum Tinjau", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 180_000 } as never, "Produk"));
  serum = p.itemId; serumV = p.versionId;
  serumStock = (await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: null }))).itemId;
  const main = (await sql(`select id from depots where branch_id = $1 and is_default`, [w.A.b1]))[0].id as string;
  const apt = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Tinjau", kind: "apotek" }))).depotId;
  const batch = (await w.as(w.PH, (db) => receiveStock(db, key(), null, { itemId: serumStock, batchNo: "RV-1", expiry: dayAt(300), quantity: "50", reason: "stok_awal" }))).batchId;
  await w.as(w.PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: main, toDepotId: apt, lines: [{ batchId: batch, quantity: "50" }] }));
}, 300_000);
afterAll(() => w?.close());

describe("the bill", () => {
  it("a package named in capital letters still opens its package, and is refused on a visit bill", async () => {
    const pkg = await w.packageItem("RV-PK", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1);
    await bill(pid, [{ itemId: pkg.toUpperCase(), quantity: 1 }]);
    expect((await sql(`select count(*)::int c from packages where patient_id = $1`, [pid]))[0].c).toBe(1);
    const v = await w.visit(await w.patient(w.A, w.A.b1), w.A.b1);
    const of = (await sql(`select patient_id from visits where id = $1`, [v]))[0].patient_id as string;
    expect(await why(bill(of, [{ itemId: pkg.toUpperCase(), quantity: 1 }], { v }))).toBe("ERR_INVALID_INPUT:package_invoice");
  });
  it("one waiting product is not billed by its choice and by itself on the same bill", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await choose(v, [{ catalogVersionId: serumV, quantity: "1" }]);
    const d = (await sql(`select id, selection_item_id s from dispensings where visit_id = $1`, [v]))[0];
    expect(await why(bill(pid, [{ itemId: serum, quantity: 1, selectionItemId: d.s }, { itemId: serum, quantity: 1, dispensingId: d.id }], { v }))).toBe("ERR_INVALID_INPUT:selection_link_repeated");
    expect(await why(bill(pid, [{ itemId: serum, quantity: 1, dispensingId: d.id }], { v }))).toBe("ok");
  });
  it("a product nobody can hand over is not billed on the first bill after the choice", async () => {
    const bare = await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "RV-BARE" }, { name: "Tanpa Stok", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Produk"));
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await choose(v, [{ planItemId: items[0] }]);
    const of = () => why(bill(pid, [{ itemId: w.facial, quantity: 1 }, { itemId: bare.itemId, quantity: 1 }], { v }));
    expect(await of()).toBe("ERR_INVALID_INPUT:product_without_stock_item");
    await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: bare.itemId, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: null }));
    await w.as(w.PH, (db) => addSpecialItem(db, key(), bare.itemId, "Daftar khusus uji"));
    expect(await of()).toBe("ERR_INVALID_INPUT:special_item");
  });
  it("two of a product, one not taken: the one she pays leaves the pharmacy; taken back, the no is unpaid again", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await choose(v, [{ catalogVersionId: serumV, quantity: "1" }, { catalogVersionId: serumV, quantity: "1" }]);
    const ds = (await sql(`select id from dispensings where visit_id = $1 order by queued_at, id`, [v])).map((x) => x.id as string);
    await w.as(w.FO, (db) => declineProduct(db, key(), ds[0]));
    await bill(pid, [{ itemId: serum, quantity: 1 }], { v, pay: 180_000 });
    const open = async () => (await sql(`select product_units_open(d) o from dispensings d where visit_id = $1 order by queued_at, id`, [v])).map((x) => x.o);
    expect(await open()).toEqual([1, 0]);
    await w.as(w.PH, (db) => prepareDispensing(db, key(), ds[1]));
    await w.as(w.PH, (db) => handOver(db, key(), ds[1], { checks: ALL }));
    await w.as(w.FO, (db) => withdrawDecline(db, key(), ds[0]));
    expect(await open()).toEqual([1, 0]);
    expect(await why(w.as(w.PH, (db) => prepareDispensing(db, key(), ds[0])))).toBe("ERR_VERSION_CONFLICT:not_billed");
  });
});

describe("the refund", () => {
  it("money for the one unit not done is asked: the price of the done one is goodwill, not a second undelivered unit", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 2 }], { v, pay: 1_200_000 });
    await finish((await start(v, items[0])).executionId);
    expect(await refund(w.FO, b.line, { amount: 600_000, destination: "cash", reason: "Minta uang" })).toMatchObject({ kind: "undelivered", state: "requested" });
    const more = () => refund(w.FO, b.line, { amount: 600_000, reason: "Ke saldo" });
    expect(await why(more())).toBe("ERR_VERSION_CONFLICT:refund_first");
    expect(await before0634(w.h.admin, more)).toMatchObject({ kind: "goodwill", state: "requested" }); // FO gives nothing away alone
    expect(await w.balance(pid)).toBe(0);
  });
  it("a treatment done while the refund to balance waited: the refund says so when it is approved", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], { v, pay: 600_000 });
    const r = await refund(w.FO, b.line, { amount: 100_000, reason: "Tanda maaf" }) as { refund_id: string; approval_id: string };
    await finish((await start(v, items[0])).executionId);
    await approve(w.OWN, r.approval_id);
    expect(await sql(`select state, delivered from refunds where id = $1`, [r.refund_id])).toEqual([{ state: "paid", delivered: true }]);
  });
  it("money the clinic owes for its own fault is not taken by the consultation fee of a later refund", async () => {
    const k = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "RV-KON" }, { name: "Konsultasi Tinjau", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 99_000,
      category: "consultation", prep_min: 0, treatment_min: 15, buffer_min: 0, indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
    if (k.approvalId) await w.as(w.FH, (db) => db.query(`select approval_decide($1, true, null)`, [k.approvalId]));
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
    const state = async (cause: "clinic" | "patient") => {
      const pid = await w.patient(w.A, w.A.b1);
      const { v } = await w.visitWith(pid, w.A.b1, [w.facialV]);
      const b = await bill(pid, [{ itemId: serum, quantity: 1 }], { v, pay: 180_000 });
      for (const d of await sql(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [b.invoiceId])) {
        await w.as(w.PH, (db) => prepareDispensing(db, key(), d.id)); await w.as(w.PH, (db) => handOver(db, key(), d.id, { checks: ALL }));
      }
      await sql(`update visits set treatment = 'not_needed' where id = $1 and treatment = 'in_progress'`, [v]).catch(() => null);
      expect(await why(w.as(w.FO, (db) => closeVisit(db, key(), v)))).toBe("ok");
      expect(await sql(`select waiver from consultation_fees where visit_id = $1`, [v])).toEqual([{ waiver: "purchase" }]);
      const m = await refund(w.FO, b.line, { amount: 60_000, destination: "cash", reason: "Produk rusak", cause }) as { refund_id: string; approval_id: string };
      await approve(w.OWN, m.approval_id);
      await before0634(w.h.admin, () => refund(w.OWN, b.line, { amount: 120_000, reason: "Sisanya ke saldo" }));
      return (await sql(`select state from refunds where id = $1`, [m.refund_id]))[0].state;
    };
    try {
      expect([await state("patient"), await state("clinic")]).toEqual(["failed", "approved"]);
    } finally {
      await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, restore: true, reason: "Kembali ke bawaan" }));
    }
  });
});

describe("a free touch-up beside a refund, and a DP of the old system", () => {
  it("a treatment whose refund is waiting is not repeated for free by the manager alone", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const free = async (original: string) => {
      const b = await bill(pid, [{ itemId: w.facial, quantity: 1, discount: 600_000, why: { reason: "touch_up", originalLineId: original } }]);
      return (await sql(`select discount_approval_id a from invoice_lines where id = $1`, [b.line]))[0].a as string;
    };
    const o = await bill(pid, [{ itemId: w.facial, quantity: 1 }], { pay: 600_000 });
    await refund(w.FO, o.line, { amount: 600_000, destination: "cash", reason: "Batal" });
    const a = await free(o.line);
    expect(await why(approve(w.MGR, a))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(approve(w.OWN, a))).toBe("ok");
    const p = await bill(pid, [{ itemId: w.facial, quantity: 1 }], { pay: 600_000 });
    expect(await why(approve(w.MGR, await free(p.line)))).toBe("ok");
  });
  it("a treatment whose money went back in full may then be linked care: it starts without money, earns nothing, and the visit closes", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], { v, pay: 600_000 });
    const { taskId } = await w.as(w.DOC, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan uji" }));
    const mark = () => why(w.as(w.DOC, (db) => markFreeCare(db, key(), v, items[0], { complaintId: taskId })));
    expect(await mark()).toBe("ERR_VERSION_CONFLICT:already_billed");
    await refund(w.OWN, b.line, { amount: 600_000, reason: "Akibat tindakan sebelumnya" });
    expect(await mark()).toBe("ok");
    const e = (await start(v, items[0])).executionId;
    await finish(e);
    expect(await sql(`select coalesce(sum(amount), 0)::int a from subledger_performance($1) where source_id = $2`, [w.A.tenantId, e])).toEqual([{ a: 0 }]);
    expect(await why(w.as(w.FO, (db) => closeVisit(db, key(), v)))).toBe("ok");
    expect(await w.balance(pid)).toBe(600_000);
  });
  it("it is linked to a booked appointment, never to a hold that may run out; no one pays it out alone", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const bare = async <T,>(table: "booking_deposits" | "appointments", fn: () => Promise<T>) => { // rows no command makes here: an import batch, a hold
      await sql(`alter table ${table} disable trigger ${table}_guard`); await sql("set session_replication_role = replica");
      try { return await fn(); } finally { await sql("set session_replication_role = origin"); await sql(`alter table ${table} enable always trigger ${table}_guard`); }
    };
    const d = await bare("booking_deposits", async () => (await sql(`insert into booking_deposits (tenant_id, branch_id, patient_id, is_opening, opening_batch_id, method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, cutoff_hours, command_key, received_by, received_as)
      values ($1, $2, $3, true, gen_random_uuid(), 'cash', 300000, 'exempt_medical', false, 300000, 0, 24, $4, $5, 'owner') returning id`, [w.A.tenantId, w.A.b1, pid, key(), w.OWN.staffId]))[0].id as string);
    const apt = (state: "held" | "booked", days: number) => bare("appointments", async () => (await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as)
      values ($1, $2, $3, $4, $5, now() + make_interval(days => $6), now() + make_interval(days => $6, mins => 30), $7, $8, 'phone', $9, 'fo_cashier') returning id`,
      [w.A.tenantId, w.A.b1, pid, w.facialV, w.DOC.staffId, days, state, state === "held" ? new Date(Date.now() + 3_600_000) : null, w.FO.staffId]))[0].id as string);
    const held = await apt("held", 3), booked = await apt("booked", 4);
    const link = (id: string) => why(w.as(w.MGR, (db) => attachOpeningDeposit(db, key(), d, id)));
    expect((await w.as(w.MGR, (db) => openingDeposits(db, pid)))[0].appointments.map((x) => x.id)).toEqual([booked]);
    expect(await link(held)).toBe("ERR_VERSION_CONFLICT:appointment does not match opening deposit scope");
    expect(await link(booked)).toBe("ok");
    expect(await why(w.as(w.MGR, (db) => refundDepositForClinic(db, key(), d, { method: "cash", reason: "Dokter cuti" })))).toBe("ERR_VERSION_CONFLICT:opening_to_balance");
    expect(await sql(`select state from booking_deposits where id = $1`, [d])).toEqual([{ state: "held" }]);
  });
});

describe("the drawer and petty cash", () => {
  const today = () => dayAt(0);
  const close = async (p: P, shiftId: string, cash: number, reason: string | null = null) => (await w.as(p, (db) => submitShiftCount(db, key(), shiftId, { countedCash: cash, reason }))).countId;
  const open = async (p: P, float = 0) => (await w.as(p, (db) => openShift(db, key(), { openingFloat: float }))).shiftId;
  const state = async (id: string) => (await sql(`select state from cash_shifts where id = $1`, [id]))[0].state as string;
  const box = async () => Number((await sql(`select petty_cash_book($1, $2) b`, [w.A.tenantId, w.A.b1]))[0].b);
  const move = (kind: "fill" | "drawer", amount: number, to?: P) => w.as(w.MGR, (db) => recordMove(db, key(), null, { kind, amount, date: today(), drawerOf: to?.staffId ?? null }));
  let F: P;
  beforeAll(async () => { await w.as(w.MGR, (db) => countPettyCash(db, key(), null, { counted: 500_000, start: true })); });

  it("change put in before a shift is opened by hand with Rp0 is expected in the drawer", async () => {
    F = await w.person(w.A, "fo_cashier", w.A.b1);
    await move("drawer", 200_000, F);
    const s = await open(F);
    await close(F, s, 0);
    expect(await state(s)).toBe("recount"); // Rp200.000 short: somebody decides it
    const G = await w.person(w.A, "fo_cashier", w.A.b1);
    await move("drawer", 50_000, G);
    const t = await open(G, 80_000); // Rp30.000 of its own and the change
    await close(G, t, 80_000);
    expect(await state(t)).toBe("closed");
  });
  it("above the limit: an empty second count is refused; a difference that still waits asks for the second person, too", async () => {
    const G = await w.person(w.A, "fo_cashier", w.A.b1);
    const s = await open(G, 1_000_000);
    await close(G, s, 800_000);
    await close(G, s, 960_000, "Ketemu seratus enam puluh ribu");
    expect((await w.as(G, (db) => shiftCash(db, s))).needs_second).toBe(true);
    const give = (p: P, o: { countedAgain?: number | null } = {}) => w.as(p, (db) => divide(db, key(), s, { toBank: 0, toPetty: 0, receivedBy: null, note: null, ...o }));
    expect(await why(give(G))).toBe("ERR_FORBIDDEN:second_person");
    expect(await why(give(w.MGR))).toBe("ERR_INVALID_INPUT:counted_again");
    expect(await why(w.as(w.MGR, (db) => db.query(`select cash_shift_hand_over($1, $2, '{"to_bank":0,"to_petty":0,"counted_again":null}')`, [key(), s])))).toMatch(/ERR_INVALID_INPUT: amounts/);
    expect(await why(give(w.MGR, { countedAgain: 960_000 }))).toBe("ok");
  });
  it("money that the next, closed shift never held is not left behind in words; it stays on the list of undivided cash", async () => {
    const G = await w.person(w.A, "fo_cashier", w.A.b1);
    const s = await open(G, 500_000);
    await close(G, s, 500_000);
    const t = await open(G);
    await close(G, t, 0);
    expect(await state(t)).toBe("closed");
    const give = (toBank: number) => w.as(G, (db) => divide(db, key(), s, { toBank, toPetty: 0, receivedBy: toBank ? w.MGR.staffId : null, note: null }));
    expect(await why(give(0))).toBe("ERR_INVALID_INPUT:next_without");
    expect(JSON.stringify(await w.as(w.MGR, (db) => undivided(db, null)))).toContain(s);
    expect(await why(give(500_000))).toBe("ok");
  });
  it("a fill whose money is already spent is not taken back below nothing; a key of a take-back never answers for a new move", async () => {
    const m = await move("fill", 100_000);
    const had = await box();
    const G = await w.person(w.A, "fo_cashier", w.A.b1);
    await move("drawer", had - 40_000, G);
    expect(await why(w.as(w.MGR, (db) => reverseMove(db, key(), m.moveId, "Salah catat")))).toBe("ERR_INVALID_INPUT:above_petty");
    expect(await box()).toBe(40_000);
    await move("fill", 100_000);
    const k = key();
    expect(await why(w.as(w.MGR, (db) => reverseMove(db, k, m.moveId, "Salah catat")))).toBe("ok");
    const slip = { fileName: "slip.png", content: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.alloc(64, 1)]) };
    expect(await why(w.as(w.MGR, (db) => recordMove(db, k, null, { kind: "return", amount: 100_000, date: today(), reference: null, receipt: slip })))).toBe("ERR_IDEMPOTENCY_CONFLICT:a move with this key exists");
  });
});
