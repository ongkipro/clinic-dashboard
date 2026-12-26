// MF-6 (0529) Voucher Platform: a code of a platform pays a bill, waits in Kliring until finance records the payout with its fee, and goes back only through the platform.
// The price of an offer comes with its code, so nobody types a discount. Synthetic data (MIG-2); no platform is called.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { settlementDesk } from "../../src/modules/accounting/cash/bank";
import { recordGatewaySettlement, rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { cancelPayment } from "../../src/modules/cashier/corrections/corrections";
import { getReceipt, issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment, type Tender } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, refundOptions, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { refundDetail } from "../../src/modules/cashier/refunds/refunds";
import { getShift, myShift } from "../../src/modules/cashier/shifts/shifts";
import { promoBill, promoOffers } from "../../src/modules/promo/offers";
import { addPlatform, createOffer, endOffer, switchPlatform, voucherPlatforms } from "../../src/modules/promo/platforms";
import { createPromoCode, listPromoCodes, setPromoCode } from "../../src/modules/promo/promo";
import { changeSetting } from "../../src/modules/settings/settings";
import { runOutboxBatch } from "../../src/workers/outbox";
import { dayAt, key, type P, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
let MK: P, AP: P, traveloka: string, offer: string;
let n = 0;
const ref = () => `TVL-${Date.now()}-${++n}`;
const voucher = (amount: number, reference = ref(), provider = "Traveloka"): Tender => ({ method: "voucher", amount, details: { provider, reference } });
const cash = (amount: number): Tender => ({ method: "cash", amount, cashTendered: amount });
const pay = (inv: string, tenders: Tender[], by = w.FO, k = key()) => w.as(by, (db) => receivePayment(db, k, inv, tenders));
const bill = async (lines: Parameters<typeof issueKasirInvoice>[3]) => {
  const pid = await w.patient(w.A, w.A.b1);
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines));
  return invoiceId;
};
const get = (inv: string) => w.as(w.FO, (db) => kasirInvoice(db, inv));
const code = async () => (await w.as(w.FO, (db) => promoOffers(db, w.A.b1))).find((o) => o.platform)?.code;
const q = async (sql: string, args: unknown[]) => (await w.h.admin.query(sql, args)).rows;
const clearing = async () => Number((await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt() }))).ledgers.gateway_clearing.by_dim.voucher ?? 0);
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [x] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "vch", limit: 200, leaseSeconds: 5 });
    if (x.done + x.skipped + x.failed === 0) break;
  }
}
beforeAll(async () => {
  w = await packageWorld();
  MK = await w.person(w.A, "marketing"); AP = await w.person(w.A, "admin_pusat");
}, 300_000);
afterAll(() => w?.close());

describe("platform and offer", () => {
  it("Kasir shows no voucher until the owner adds a platform; pressed twice is one; a name once", async () => {
    const inv = await bill([{ itemId: w.facial, quantity: 1 }]);
    const offered = async () => (await get(inv)).tenders.map((t) => t.method);
    expect(await offered()).not.toContain("voucher");
    expect(await why(pay(inv, [voucher(600_000)]))).toBe("ERR_NOT_AVAILABLE:method_disabled");
    for (const p of [MK, AP, w.FO, w.FIN, w.MGR]) expect(await why(w.as(p, (db) => addPlatform(db, key(), "Traveloka")))).toContain("ERR_FORBIDDEN");
    const k = key();
    traveloka = await w.as(w.OWN, (db) => addPlatform(db, k, "Traveloka"));
    expect(await w.as(w.OWN, (db) => addPlatform(db, k, "Traveloka"))).toBe(traveloka);
    expect(await why(w.as(w.OWN, (db) => addPlatform(db, key(), " traveloka ")))).toBe("ERR_VERSION_CONFLICT:platform_exists");
    expect(await why(w.as(w.OWN, (db) => addPlatform(db, key(), "T")))).toBe("ERR_INVALID_INPUT:platform_name");
    expect(await offered()).toContain("voucher");
    expect(await w.as(w.BOWN, (db) => voucherPlatforms(db))).toEqual([]);
    expect(await why(w.as(w.BOWN, (db) => switchPlatform(db, traveloka, false)))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(w.NUR, (db) => voucherPlatforms(db)))).toContain("ERR_FORBIDDEN");
  });
  it("Marketing makes an offer; the same one twice is refused; another clinic's treatment and platform are not found", async () => {
    const o = { platformId: traveloka, name: "Facial 60 menit", itemId: w.facial, price: 250_000 };
    const k = key();
    offer = await w.as(MK, (db) => createOffer(db, k, o));
    expect(await w.as(MK, (db) => createOffer(db, k, o))).toBe(offer);
    expect(await why(w.as(AP, (db) => createOffer(db, key(), o)))).toBe("ERR_VERSION_CONFLICT:platform_offer_exists");
    expect(await why(w.as(w.FO, (db) => createOffer(db, key(), o)))).toContain("ERR_FORBIDDEN");
    expect(await why(w.as(w.BOWN, (db) => createOffer(db, key(), o)))).toContain("ERR_NOT_FOUND");
    for (const bad of [{ price: 0 }, { price: 1.5 }, { name: "ab" }]) expect(await why(w.as(MK, (db) => createOffer(db, key(), { ...o, ...bad })))).toContain("ERR_INVALID_INPUT");
    expect(await w.as(MK, (db) => voucherPlatforms(db))).toMatchObject([{ name: "Traveloka", active: true, offers: [{ name: "Facial 60 menit", price: 250_000, active: true, used: 0 }] }]);
    expect(await code()).toMatch(/^V-TRAVELOKA-/);
  });
  it("its price code is not on the marketing page and nobody makes one there", async () => {
    expect((await w.as(MK, (db) => listPromoCodes(db))).filter((c) => c.code.startsWith("V-"))).toEqual([]);
    const id = (await q(`select promo_id from platform_offers where id = $1`, [offer]))[0].promo_id as string;
    expect(await why(w.as(MK, (db) => setPromoCode(db, key(), id, { active: false })))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(MK, (db) => createPromoCode(db, key(), "PAKAIVCR", 5, { validFrom: dayAt(), validTo: dayAt(5), discountKind: "price", discountValue: 1, itemIds: [w.facial], payMethod: "voucher", payBank: "Traveloka" })))).toContain("ERR_INVALID_INPUT");
    for (const [t, id2] of [["platform_offers", offer], ["voucher_platforms", traveloka]]) expect(await w.h.admin.query(`update ${t} set name = 'Lain' where id = $1`, [id2]).then(() => "ok", (e) => e.code)).toBe("42501");
  });
});

describe("paying", () => {
  it("the offer price with its voucher and the rest in cash, on one receipt; the voucher pays its own item", async () => {
    const c = (await code())!;
    const inv = await bill([{ itemId: w.laser, quantity: 1 }, { itemId: w.facial, quantity: 1, promoCode: c }]);
    expect(Number((await get(inv)).outstanding)).toBe(1_450_000);
    expect((await w.as(w.FO, (db) => promoBill(db, inv))).due).toMatchObject([{ pay_method: "voucher", pay_bank: "Traveloka", amount: 250_000 }]);
    expect(await why(pay(inv, [cash(1_450_000)]))).toBe("ERR_VERSION_CONFLICT:promo_payment"); // that price is only for the voucher
    expect(await why(pay(inv, [voucher(300_000), cash(1_150_000)]))).toBe("ERR_INVALID_INPUT:voucher_amount");
    const k = key(), t = [cash(1_200_000), voucher(250_000, "TVL-SATU-01")];
    const r = await pay(inv, t, w.FO, k);
    expect((await pay(inv, t, w.FO, k)).receipt_id).toBe(r.receipt_id);
    expect(r.outstanding).toBe(0);
    expect((await w.as(w.FO, (db) => getReceipt(db, r.receipt_id))).body).toContain("Voucher Traveloka (Kode TVL-SATU-01)");
    const al = await q(`select al.method, al.amount::int a, l.item_id from payment_allocations al join invoice_lines l on l.id = al.invoice_line_id where l.invoice_id = $1 order by al.amount`, [inv]);
    expect(al).toEqual([{ method: "voucher", a: 250_000, item_id: w.facial }, { method: "cash", a: 1_200_000, item_id: w.laser }]);
    expect((await w.as(MK, (db) => voucherPlatforms(db)))[0].offers[0].used).toBe(1);
  });
  it("a code pays once per platform; no unknown platform, no broken code, no paylater beside it", async () => {
    const inv = await bill([{ itemId: w.facial, quantity: 1 }]);
    expect(await why(pay(inv, [voucher(600_000, "tvl-satu-01")]))).toBe("ERR_INVALID_INPUT:voucher_used");
    expect(await why(pay(inv, [voucher(300_000, "TVL-DUA"), voucher(300_000, "TVL-DUA")]))).toBe("ERR_INVALID_INPUT:voucher_used");
    expect(await why(pay(inv, [voucher(600_000, "ab")]))).toBe("ERR_INVALID_INPUT:voucher_code");
    expect(await why(pay(inv, [voucher(600_000, ref(), "Shopee")]))).toBe("ERR_INVALID_INPUT:voucher_platform");
    expect(await why(pay(inv, [{ method: "voucher", amount: 600_000 }]))).toBe("ERR_INVALID_INPUT:voucher_platform");
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "qris", "edc", "transfer", "saldo", "paylater"], provider: "mock", link_jam: 24 }, reason: "Uji" }));
    expect(await why(pay(inv, [voucher(300_000), { method: "paylater", amount: 300_000, details: { provider: "Kredivo", reference: "KRD-0001" } }]))).toBe("ERR_INVALID_INPUT:voucher_with_paylater");
    expect(await why(pay(inv, [voucher(600_000)], w.FO2))).toContain("ERR_NOT_FOUND"); // the other branch
    expect(await why(pay(inv, [voucher(600_000)]))).toBe("ok"); // without an offer it pays the normal price
  });
  it("two people at once with one code: one is taken", async () => {
    const [a, b] = [await bill([{ itemId: w.facial, quantity: 1 }]), await bill([{ itemId: w.facial, quantity: 1 }])];
    const out = await Promise.all([a, b].map((i) => why(pay(i, [voucher(600_000, "TVL-BERSAMA")]))));
    expect(out.sort()).toEqual(["ERR_INVALID_INPUT:voucher_used", "ok"]);
  });
  it("Tutup Kas has its own line, not in the drawer", async () => {
    const s = (await w.as(w.FO, (db) => myShift(db, w.A.b1)))!;
    const l = (await w.as(w.MGR, (db) => getShift(db, s.id))).expected.find((x) => x.method === "voucher")!;
    expect(l).toMatchObject({ payments: 3, paid_out: 0 });
  });
  it("Batalkan Pembayaran frees the code", async () => {
    const inv = await bill([{ itemId: w.facial, quantity: 1 }]);
    const r = await pay(inv, [voucher(600_000, "TVL-SALAH")]);
    const c = await w.as(w.FO, (db) => cancelPayment(db, key(), r.receipt_id, "Kode salah ketik"));
    const [{ approval_id }] = await q(`select approval_id from payment_cancellations where id = $1`, [c.cancellationId]);
    await w.as(w.MGR, (db) => decideApproval(db, approval_id as string, true));
    expect(Number((await get(inv)).outstanding)).toBe(600_000);
    expect(await why(pay(inv, [voucher(600_000, "TVL-SALAH")]))).toBe("ok");
  });
});

describe("payout and refund", () => {
  it("Finance records what the platform paid, less its fee; not more than is open", async () => {
    await drain();
    const open = await clearing();
    expect(open).toBe(250_000 + 600_000 * 3);
    const rec = (gross: number, received: number, by = w.FIN) => w.as(by, (db) => recordGatewaySettlement(db, key(), { branchId: w.A.b1, method: "voucher", settledOn: dayAt(), gross, received, reference: `TVL-CAIR-${++n}` }));
    expect(await why(rec(open + 1, open))).toMatch(/ERR_/);
    expect(await why(rec(250_000, 200_000, w.FO))).toContain("ERR_FORBIDDEN");
    await rec(250_000, 200_000);
    expect(await clearing()).toBe(open - 250_000);
    const desk = await w.as(w.FIN, (db) => settlementDesk(db, { from: dayAt(), to: dayAt(), branchId: null }));
    expect(desk.split).toContainEqual(expect.objectContaining({ method: "voucher", label: "Traveloka" }));
    expect(desk.rows).toContainEqual(expect.objectContaining({ method: "voucher", gross: 250_000, fee: 50_000 }));
  });
  it("goes back through the platform with its reference, never as cash or Saldo", async () => {
    const inv = await bill([{ itemId: w.facial, quantity: 1, promoCode: (await code())! }]);
    await pay(inv, [voucher(250_000)]);
    const l = (await w.as(w.FO, (db) => refundOptions(db, inv))).lines[0];
    expect(l).toMatchObject({ paylater: 250_000, methods: { voucher: 250_000 }, room: 250_000 });
    const ask = (destination: "cash" | "balance") => w.as(w.FO, (db) => requestRefund(db, key(), l.id, { amount: 250_000, destination, cause: "patient", reason: "Pasien batal" }));
    expect(await why(ask("balance"))).toBe("ERR_VERSION_CONFLICT:paylater_not_to_balance");
    const r = await ask("cash");
    await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
    expect(await w.as(w.FO, (db) => refundDetail(db, r.refund_id))).toMatchObject({ by_paylater: true, provider_method: "voucher" });
    expect(await why(w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash")))).toBe("ERR_VERSION_CONFLICT:paylater_back");
    const before = (await drain(), await clearing());
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "voucher", { reference: "TVL-BALIK-01" }));
    await drain();
    expect(await w.as(w.FO, (db) => refundDetail(db, r.refund_id))).toMatchObject({ state: "paid", paid_method: "voucher" });
    expect(await clearing()).toBe(before - 250_000);
  });
});

describe("two providers on one bill", () => {
  const later = (amount: number, reference = `KRD-${++n}000`): Tender => ({ method: "paylater", amount, details: { provider: "Kredivo", reference } });
  it("paylater does not follow a voucher on the same bill either; a voucher that was cancelled does not count", async () => {
    const inv = await bill([{ itemId: w.facial, quantity: 1 }]);
    const first = await pay(inv, [voucher(200_000)]);
    expect(await why(pay(inv, [later(400_000)]))).toBe("ERR_INVALID_INPUT:voucher_with_paylater");
    const c = await w.as(w.FO, (db) => cancelPayment(db, key(), first.receipt_id, "Kode salah tagihan"));
    const [{ approval_id }] = await q(`select approval_id from payment_cancellations where id = $1`, [c.cancellationId]);
    await w.as(w.MGR, (db) => decideApproval(db, approval_id as string, true));
    expect(await why(pay(inv, [later(600_000)]))).toBe("ok");
    const [l] = await q(`select l.id, i.patient_id from invoice_lines l join invoices i on i.id = l.invoice_id where l.invoice_id = $1`, [inv]);
    // the money goes back by the provider that paid, for the item and for Saldo
    expect((await q(`select provider_method($1, $2, $3) as p`, [w.A.tenantId, l.id, l.patient_id]))[0].p).toBe("paylater");
    const other = await bill([{ itemId: w.facial, quantity: 1 }]);
    const wrong = await pay(other, [later(600_000)]);
    const c2 = await w.as(w.FO, (db) => cancelPayment(db, key(), wrong.receipt_id, "Salah penyedia"));
    await w.as(w.MGR, async (db) => decideApproval(db, (await q(`select approval_id from payment_cancellations where id = $1`, [c2.cancellationId]))[0].approval_id as string, true));
    await pay(other, [voucher(600_000)]);
    const [o] = await q(`select patient_id from invoices where id = $1`, [other]);
    expect((await q(`select provider_method($1, null, $2) as p`, [w.A.tenantId, o.patient_id]))[0].p).toBe("voucher");
  });
});

describe("cancelled after a payout", () => {
  it("money that already went back and money that was paid out are not there to cancel", async () => {
    const [a, b] = [await bill([{ itemId: w.facial, quantity: 1 }]), await bill([{ itemId: w.facial, quantity: 1 }])];
    await pay(a, [voucher(600_000)]);
    const rb = await pay(b, [voucher(600_000)]);
    const l = (await w.as(w.FO, (db) => refundOptions(db, a))).lines[0];
    const r = await w.as(w.FO, (db) => requestRefund(db, key(), l.id, { amount: 600_000, destination: "cash", cause: "patient", reason: "Pasien batal" }));
    await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "voucher", { reference: "TVL-BALIK-02" }));
    const desk = await w.as(w.FIN, (db) => settlementDesk(db, { from: dayAt(), to: dayAt(), branchId: null }));
    const open = Number(desk.open.find((x) => x.method === "voucher" && x.branch_id === w.A.b1)!.amount);
    await w.as(w.FIN, (db) => recordGatewaySettlement(db, key(), { branchId: w.A.b1, method: "voucher", settledOn: dayAt(), gross: open, received: open, reference: `TVL-CAIR-${++n}` }));
    expect(await why(w.as(w.FO, (db) => cancelPayment(db, key(), rb.receipt_id, "Salah tagihan")))).toBe("ERR_VERSION_CONFLICT:settled");
  });
});

describe("off again", () => {
  it("an ended offer and a platform switched off are not taken any more; what was paid stays", async () => {
    const c = (await code())!;
    expect(await why(w.as(w.FO, (db) => endOffer(db, offer)))).toContain("ERR_FORBIDDEN");
    expect(await why(w.as(w.BOWN, (db) => endOffer(db, offer)))).toContain("ERR_NOT_FOUND");
    await w.as(MK, (db) => endOffer(db, offer)); await w.as(MK, (db) => endOffer(db, offer));
    expect(await code()).toBeUndefined();
    expect(await why(bill([{ itemId: w.facial, quantity: 1, promoCode: c }]))).toMatch(/promo_/);
    expect(await why(w.as(MK, (db) => switchPlatform(db, traveloka, false)))).toContain("ERR_FORBIDDEN");
    await w.as(w.OWN, (db) => switchPlatform(db, traveloka, false));
    const inv = await bill([{ itemId: w.facial, quantity: 1 }]);
    expect((await get(inv)).tenders.map((t) => t.method)).not.toContain("voucher");
    expect(await why(pay(inv, [voucher(600_000)]))).toBe("ERR_NOT_AVAILABLE:method_disabled");
    await w.as(w.OWN, (db) => switchPlatform(db, traveloka, true));
    expect(await why(pay(inv, [voucher(600_000)]))).toBe("ok");
  });
});
