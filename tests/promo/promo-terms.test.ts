// q-market-2 (0327): the optional terms of a promo code (minimum, "bayar dengan", birthday month), the offers the cashier taps, and taking a code off an
// issued bill. Refusals of role, branch and clinic, double submit, and that a code without the terms behaves as before. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment, type Tender } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { promoBillTerms, promoItems, promoOffers, takeOffPromo } from "../../src/modules/promo/offers";
import { createPromoCode, listPromoCodes, type PromoTerms, versionPromoCode } from "../../src/modules/promo/promo";
import { promoConditions, promoValue } from "../../src/modules/promo/terms";
import { dayAt, key, type P, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
let MK: P;
let serum: string, toner: string, drug: string, pack: string;
const month = () => Number(dayAt().slice(5, 7));

async function product(c: string, name: string, price: number) {
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price } as never, "Produk"));
  await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: v.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  return v.itemId;
}
const terms = (o: Partial<PromoTerms> = {}): PromoTerms => ({ validFrom: dayAt(-1), validTo: dayAt(30), discountKind: "percent", discountValue: 20, itemIds: [serum], ...o });
let n = 0;
async function make(o: Partial<PromoTerms> = {}, quota = 10) {
  const c = `TRM-${++n}`;
  return { code: c, id: await w.as(MK, (db) => createPromoCode(db, key(), c, quota, terms(o))) };
}
async function bill(lines: { item: string; qty?: number; promo?: string }[], pid?: string | null, by = w.FO) {
  const patientId = pid === null ? undefined : pid ?? (await w.patient(w.A, w.A.b1));
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), patientId ? { patientId } : { counter: true }));
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, lines.map((l) => ({ itemId: l.item, quantity: l.qty ?? 1, ...(l.promo ? { promoCode: l.promo } : {}) }))));
  return invoiceId;
}
const pay = (inv: string, tenders: Tender[], by = w.FO) => w.as(by, (db) => receivePayment(db, key(), inv, tenders));
const edc = (amount: number, bank = "BCA"): Tender => ({ method: "edc", amount, details: { bank } });
const cash = (amount: number): Tender => ({ method: "cash", amount, cashTendered: amount });
const qris = (amount: number): Tender => ({ method: "qris_manual", amount, details: { reference: `RRN${String(++n).padStart(9, "0")}` } });
const lineOf = async (inv: string) => (await w.h.admin.query(`select * from invoice_lines where invoice_id = $1 order by id limit 1`, [inv])).rows[0];
const usageOf = async (inv: string) => (await w.h.admin.query(`select state, release_code from promo_usages where invoice_id = $1`, [inv])).rows[0];
const usedOf = async (id: string) => (await w.h.admin.query(`select used from promo_codes where id = $1`, [id])).rows[0].used as number;

beforeAll(async () => {
  w = await packageWorld();
  MK = await w.person(w.A, "marketing");
  serum = await product("TRM-SRM", "Serum Syarat", 1_000_000);
  toner = await product("TRM-TNR", "Toner Syarat", 1_000_000);
  drug = await product("TRM-OBT", "Krim Resep Syarat", 700_000);
  await w.h.admin.query(`update stock_items set registration_no = 'DBL1234567890A1' where catalog_item_id = $1`, [drug]);
  pack = await w.packageItem("TRM-PKT", 3_000_000, [{ serviceItemId: w.facial, count: 2 }, { serviceItemId: w.laser, count: 1 }]);
}, 300_000);
afterAll(() => w?.close());

describe("tagihan minimum", () => {
  it("counts the whole bill before the discount and without medicines", async () => {
    const c = await make({ minSpend: 1_500_000 });
    expect(await why(bill([{ item: serum, promo: c.code }]))).toBe("ERR_VERSION_CONFLICT:promo_min_spend");
    expect(await why(bill([{ item: serum, promo: c.code }, { item: drug }]))).toBe("ERR_VERSION_CONFLICT:promo_min_spend");
    expect(await usedOf(c.id)).toBe(0);
    const inv = await bill([{ item: serum, qty: 2, promo: c.code }]);
    expect(Number((await lineOf(inv)).discount)).toBe(400_000);
  });
  it("exactly the minimum is enough", async () => {
    const c = await make({ minSpend: 1_000_000 });
    expect(await why(bill([{ item: serum, promo: c.code }]))).toBe("ok");
  });
});

describe("bulan ulang tahun", () => {
  it("only in the month of birth; without a patient it cannot be known", async () => {
    const c = await make({ birthdayMonth: true });
    const yes = await w.patient(w.A, w.A.b1), no = await w.patient(w.A, w.A.b1);
    const m = month(), other = (m % 12) + 1;
    await w.h.admin.query(`alter table patients disable trigger patients_guard`);
    for (const [id, x] of [[yes, m], [no, other]] as const) await w.h.admin.query(`update patients set birth_date = make_date(1991, $2, 5) where id = $1`, [id, x]);
    await w.h.admin.query(`alter table patients enable always trigger patients_guard`);
    expect(await why(bill([{ item: serum, promo: c.code }], no))).toBe("ERR_VERSION_CONFLICT:promo_birthday");
    expect(await why(bill([{ item: serum, promo: c.code }], null))).toBe("ERR_VERSION_CONFLICT:promo_birthday_unknown");
    expect(await why(bill([{ item: serum, promo: c.code }], yes))).toBe("ok");
    const say = async (pid: string) => (await w.as(w.FO, (db) => promoOffers(db, w.A.b1, pid))).find((x) => x.code === c.code)!.refusal;
    expect([await say(yes), await say(no)]).toEqual([null, "promo_birthday"]);
  });
});

describe("bayar dengan", () => {
  it("EDC of the named bank, in one payment that reaches the minimum with the discount added back", async () => {
    const c = await make({ payMethod: "edc", payBank: "Bank CIMB", minSpend: 1_000_000 });
    const inv = await bill([{ item: serum, promo: c.code }]);
    expect(await w.as(w.FO, (db) => promoBillTerms(db, inv))).toEqual([expect.objectContaining({ code: c.code, pay_method: "edc", pay_bank: "Bank CIMB", amount: 800_000 })]);
    const no = "ERR_VERSION_CONFLICT:promo_payment";
    expect(await why(pay(inv, [cash(800_000)]))).toBe(no);
    expect(await why(pay(inv, [edc(800_000, "BCA")]))).toBe(no);
    expect(await why(pay(inv, [edc(400_000, "CIMB"), edc(400_000, "CIMB")]))).toBe(no);
    expect(await why(pay(inv, [edc(400_000, "CIMB"), cash(400_000)]))).toBe(no);
    expect(await why(pay(inv, [edc(800_000, "cimb")]))).toBe("ok");
    expect((await usageOf(inv)).state).toBe("consumed");
  });
  it("once met, the rest of the bill may be paid in any way", async () => {
    const c = await make({ payMethod: "qris", minSpend: 1_000_000 });
    const inv = await bill([{ item: serum, promo: c.code }, { item: drug }]);
    expect(await why(pay(inv, [cash(100_000)]))).toBe("ERR_VERSION_CONFLICT:promo_payment");
    expect(await why(pay(inv, [qris(800_000)]))).toBe("ok");
    expect(await w.as(w.FO, (db) => promoBillTerms(db, inv))).toEqual([]);
    expect(await why(pay(inv, [cash(700_000)]))).toBe("ok");
  });
  it("without a minimum the one payment covers what is left of the item; piutang is no way around it", async () => {
    const c = await make({ payMethod: "qris" });
    const inv = await bill([{ item: serum, promo: c.code }]);
    expect(await why(pay(inv, [qris(500_000)]))).toBe("ERR_VERSION_CONFLICT:promo_payment");
    expect(await why(pay(inv, [qris(800_000)]))).toBe("ok");
    // piutang writes receivable_amount on the line; the line's own guard is off here so that only this rule answers
    const open = await lineOf(await bill([{ item: serum, promo: c.code }]));
    await w.h.admin.query(`alter table invoice_lines disable trigger invoice_lines_guard`);
    try {
      await expect(w.h.admin.query(`update invoice_lines set receivable_amount = line_total where id = $1`, [open.id])).rejects.toThrow(/promo_payment/);
    } finally {
      await w.h.admin.query(`alter table invoice_lines enable always trigger invoice_lines_guard`);
    }
  });
  it("a large bill: the one payment reaches the minimum after the discount, not Rp1", async () => {
    const c = await make({ payMethod: "edc", payBank: "BCA", minSpend: 1_000_000 });
    const inv = await bill([{ item: serum, qty: 5, promo: c.code }]); // Rp5 jt, Rp1 jt off
    expect((await w.as(w.FO, (db) => promoBillTerms(db, inv)))[0]).toMatchObject({ amount: 800_000 });
    expect(await why(pay(inv, [edc(1), cash(3_999_999)]))).toBe("ERR_VERSION_CONFLICT:promo_payment");
    expect(await why(pay(inv, [edc(800_000), cash(3_200_000)]))).toBe("ok");
  });
  it("another discount on the bill does not make it unpayable", async () => {
    const a = await make({ payMethod: "edc", payBank: "BCA", minSpend: 2_000_000, discountKind: "rupiah", discountValue: 100_000 });
    const b = await make({ discountKind: "rupiah", discountValue: 400_000, itemIds: [toner] });
    const inv = await bill([{ item: serum, promo: a.code }, { item: toner, promo: b.code }]);
    expect(await why(pay(inv, [cash(1_500_000)]))).toBe("ERR_VERSION_CONFLICT:promo_payment");
    expect(await why(pay(inv, [edc(1_500_000)]))).toBe("ok");
  });
  it("two codes for one way of paying: one payment does not answer for both unless it covers both", async () => {
    const a = await make({ payMethod: "edc", payBank: "BCA" }), b = await make({ payMethod: "edc", payBank: "PT Bank BCA", itemIds: [toner] });
    const inv = await bill([{ item: serum, promo: a.code }, { item: toner, promo: b.code }]);
    expect(await why(pay(inv, [edc(800_000), cash(800_000)]))).toBe("ERR_VERSION_CONFLICT:promo_payment");
    expect(await why(pay(inv, [edc(1_600_000, "Bank BCA")]))).toBe("ok");
  });
  it("an item given for its full price in discount still counts for the minimum before the discount", async () => {
    const c = await make({ minSpend: 1_000_000, discountValue: 100 });
    expect(await why(bill([{ item: serum, promo: c.code }]))).toBe("ok");
  });
  it("a code without the new terms is paid in any way, as before", async () => {
    const c = await make();
    expect(await why(pay(await bill([{ item: serum, promo: c.code }]), [cash(300_000), edc(500_000)]))).toBe("ok");
  });
});

describe("Lepas Kode", () => {
  it("puts the full price back, gives the use back, and the same key does it once", async () => {
    const c = await make({ payMethod: "edc", payBank: "CIMB" }, 1);
    const inv = await bill([{ item: serum, promo: c.code }]);
    const l = await lineOf(inv), k = key();
    const a = await w.as(w.FO, (db) => takeOffPromo(db, k, l.id));
    expect(a).toEqual({ invoice_id: inv, outstanding: 1_000_000 });
    expect(await w.as(w.FO, (db) => takeOffPromo(db, k, l.id))).toEqual(a);
    expect(await why(w.as(w.FO, (db) => takeOffPromo(db, key(), l.id)))).toBe("ERR_VERSION_CONFLICT:promo_not_on_line");
    const after = await lineOf(inv);
    expect([after.discount_kind, Number(after.discount), Number(after.line_total), Number(after.vat_base) + Number(after.vat_amount)]).toEqual([null, 0, 1_000_000, 1_000_000]);
    expect(await usageOf(inv)).toEqual({ state: "released", release_code: "removed" });
    expect(await usedOf(c.id)).toBe(0);
    expect((await w.as(w.FO, (db) => kasirInvoice(db, inv))).lines[0].promo_code ?? null).toBeNull();
    expect((await w.h.admin.query(`select count(*)::int c from audit_events where object_id = $1 and reason_code = 'promo_taken_off'`, [l.id])).rows[0].c).toBe(1);
    expect(await why(pay(inv, [cash(1_000_000)]))).toBe("ok");
    expect(await why(bill([{ item: serum, promo: c.code }]))).toBe("ok"); // the one use is free again
  });
  it("two presses at the same time take it off once", async () => {
    const c = await make();
    const l = await lineOf(await bill([{ item: serum, promo: c.code }]));
    const out = await Promise.all([1, 2].map(() => why(w.as(w.FO, (db) => takeOffPromo(db, key(), l.id)))));
    expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT:promo_not_on_line", "ok"]);
    expect(await usedOf(c.id)).toBe(0);
  });
  it("a package: the price, the sessions and the first payment follow", async () => {
    const c = await make({ itemIds: [pack], discountValue: 10 });
    const inv = await bill([{ item: pack, promo: c.code }]);
    const l = await lineOf(inv);
    await w.as(w.FO, (db) => takeOffPromo(db, key(), l.id));
    const p = (await w.h.admin.query(`select p.price, p.min_dp, (select sum(allocated_value) from package_sessions s where s.package_id = p.id) as shared,
        (select bool_and(vat_base + vat_amount = allocated_value) from package_sessions s where s.package_id = p.id) as split from packages p where p.invoice_id = $1`, [inv])).rows[0];
    expect([Number(p.price), Number(p.shared), p.split]).toEqual([3_000_000, 3_000_000, true]);
    expect(Number(p.min_dp)).toBeGreaterThan(0);
    expect(Number(p.min_dp)).toBeLessThanOrEqual(3_000_000);
    expect(await why(pay(inv, [cash(3_000_000)]))).toBe("ok");
    expect((await w.h.admin.query(`select count(*)::int c from package_sessions s join packages p on p.id = s.package_id where p.invoice_id = $1 and s.state = 'available'`, [inv])).rows[0].c).toBe(3);
  });
  it("not after a payment, not by another branch, role or clinic, and not by hand in the tables", async () => {
    const c = await make();
    const paid = await bill([{ item: serum, promo: c.code }]);
    await pay(paid, [cash(100_000)]);
    const l = await lineOf(paid);
    expect(await why(w.as(w.FO, (db) => takeOffPromo(db, key(), l.id)))).toBe("ERR_VERSION_CONFLICT:promo_paid");
    const open = await lineOf(await bill([{ item: serum, promo: c.code }]));
    expect(await why(w.as(w.FO2, (db) => takeOffPromo(db, key(), open.id)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.BOWN, (db) => takeOffPromo(db, key(), open.id)))).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [w.BC, w.DOC, w.AU, MK]) expect(await why(w.as(p, (db) => takeOffPromo(db, key(), open.id)))).toMatch(/^ERR_FORBIDDEN/);
    await expect(w.h.admin.query(`update invoice_lines set discount = 0, discount_kind = null, line_total = 1000000 where id = $1`, [open.id])).rejects.toThrow(/frozen/);
  });
});

describe("what a new code may name, and who reads what runs", () => {
  it("no medicine in the list of the form nor in a new code or version", async () => {
    const items = await w.as(MK, (db) => promoItems(db));
    expect(items.map((i) => i.id)).toEqual(expect.arrayContaining([serum, pack, w.facial]));
    expect(items.map((i) => i.id)).not.toContain(drug);
    expect(await why(make({ itemIds: [serum, drug] }))).toBe("ERR_INVALID_INPUT:promo_medicine");
    const c = await make();
    expect(await why(w.as(MK, (db) => versionPromoCode(db, key(), c.id, terms({ itemIds: [drug] }))))).toBe("ERR_INVALID_INPUT:promo_medicine");
    expect(await why(w.as(w.FO, (db) => promoItems(db)))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("bad terms are refused; a bank only goes with EDC", async () => {
    expect(await why(make({ minSpend: -5 }))).toMatch(/^ERR_INVALID_INPUT/);
    expect(await why(make({ payMethod: "cash" as never }))).toMatch(/^ERR_INVALID_INPUT/);
    expect(await why(w.as(MK, (db) => db.query(`select promo_code_create($1, $2::jsonb)`, [key(), JSON.stringify({ code: "TRM-BANK", quota: 1, terms: { valid_from: dayAt(), valid_to: dayAt(3),
      discount_kind: "percent", discount_value: 5, item_ids: [serum], branch_ids: [], pay_method: "qris", pay_bank: "BCA" } })])))).toMatch(/ERR_INVALID_INPUT/);
  });
  it("the offers of a branch: running only, with the terms; the old version keeps its own", async () => {
    const c = await make({ minSpend: 900_000, payMethod: "edc", payBank: "Mandiri", maxDiscount: 150_000 });
    const off = await make({ validFrom: dayAt(3) });
    const there = await make({ branchIds: [w.A.b2] });
    const read = async (p: P, b = w.A.b1) => w.as(p, (db) => promoOffers(db, b));
    for (const p of [w.FO, w.BC, await w.person(w.A, "central_cs")]) {
      const o = await read(p);
      expect(o.map((x) => x.code)).toContain(c.code);
      expect(o.map((x) => x.code)).not.toContain(off.code);
      expect(o.map((x) => x.code)).not.toContain(there.code);
    }
    const o = (await read(w.FO)).find((x) => x.code === c.code)!;
    expect([promoValue(o), promoConditions(o), o.items, o.left]).toEqual(["20%, paling banyak Rp150.000", ["tagihan minimum Rp900.000", "bayar dengan EDC Mandiri"], ["Serum Syarat"], 10]);
    expect((await read(w.BC, w.A.b2)).map((x) => x.code)).toContain(there.code);
    await w.as(MK, (db) => versionPromoCode(db, key(), c.id, terms()));
    const v = (await w.as(MK, (db) => listPromoCodes(db))).find((x) => x.id === c.id)!.versions;
    expect(v.map((x) => [x.version, x.min_spend === null ? null : Number(x.min_spend), x.pay_bank])).toEqual([[2, null, null], [1, 900_000, "Mandiri"]]);
  });
  it("roles without the desk and other clinics read nothing; a BC reads no patient through it", async () => {
    await make();
    for (const p of [w.DOC, w.NUR, w.AU]) expect(await why(w.as(p, (db) => promoOffers(db, w.A.b1)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.BOWN, (db) => promoOffers(db, w.A.b1)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await w.as(w.BOWN, (db) => promoOffers(db, w.B.b1))).toEqual([]);
    const pid = await w.patient(w.A, w.A.b1);
    expect(await why(w.as(w.BC, (db) => promoOffers(db, w.A.b1, pid)))).toMatch(/^ERR_FORBIDDEN/);
    const inv = await bill([{ item: serum }]);
    expect(await why(w.as(w.BOWN, (db) => promoBillTerms(db, inv)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.FO2, (db) => promoBillTerms(db, inv)))).toMatch(/^ERR_NOT_FOUND/);
  });
});
