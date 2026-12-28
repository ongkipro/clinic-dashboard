// MF-2 (0501): the five further terms of a promo code (days and hours, the first time here, only with another item, a number of treatments, a promo price), checked
// when the bill is issued and again when an item comes off it; the discount reason "Kerja sama konten" with the code of that person; the source "Influencer".
// Edges, refusals, an item that comes off later, old versions, another clinic and a double press. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { freeWork } from "../../src/modules/cashier/discounts/free-work";
import { type DiscountWhy, issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { publish } from "../../src/modules/catalog/catalog";
import { recordSource, sourceOf } from "../../src/modules/crm/sources/sources";
import { promoBill, promoOffers, takeOffPromo } from "../../src/modules/promo/offers";
import { createPromoCode, listPromoCodes, type PromoTerms, versionPromoCode } from "../../src/modules/promo/promo";
import { dayWords, promoConditions, promoValue } from "../../src/modules/promo/terms";
import { dayAt, key, type P, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
let MK: P;
let n = 0;
const V = "ERR_VERSION_CONFLICT:";
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const terms = (o: Partial<PromoTerms> = {}): PromoTerms => ({ validFrom: dayAt(-1), validTo: dayAt(30), discountKind: "percent", discountValue: 10, itemIds: [w.facial], ...o });
async function make(o: Partial<PromoTerms> = {}, by = MK) {
  const c = `FRM-${++n}`;
  return { code: c, id: await w.as(by, (db) => createPromoCode(db, key(), c, 20, terms(o))) };
}
type L = { item: string; qty?: number; promo?: string; discount?: number; why?: DiscountWhy };
async function bill(lines: L[], pid?: string, by = w.FO, k = key()) {
  const patientId = pid ?? (await w.patient(w.A, w.A.b1));
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId }));
  const body = lines.map((l) => ({ itemId: l.item, quantity: l.qty ?? 1, ...(l.promo ? { promoCode: l.promo } : {}), ...(l.discount ? { discount: l.discount } : {}), ...(l.why ? { why: l.why } : {}) }));
  await w.as(by, (db) => issueKasirInvoice(db, k, invoiceId, body));
  const rows = await sql(`select id, item_id, discount::int d, line_total::int t, discount_approval_id ap from invoice_lines where invoice_id = $1`, [invoiceId]);
  return { inv: invoiceId, of: (item: string) => rows.find((r) => r.item_id === item) as { id: string; d: number; t: number; ap: string | null } };
}
const pay = (inv: string, amount: number) => why(w.as(w.FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount, cashTendered: amount }])));
const off = (inv: string, line: string, cause: "patient" | "clinic" | "doctor") => why(w.as(w.MGR, (db) => takeOffLine(db, key(), line, { quantity: 1, cause, reason: "Uji batal item" })));
const itemOfB = async (c: string) => (await w.as(w.BOWN, (db) => publish(db, { kind: "product", code: c }, { name: `Produk ${c}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk"))).itemId;
const offer = async (c: string, pid?: string, branch = w.A.b1) => (await w.as(w.FO, (db) => promoOffers(db, branch, pid ?? null))).find((x) => x.code === c)!;

beforeAll(async () => {
  w = await packageWorld();
  MK = await w.person(w.A, "marketing");
}, 300_000);
afterAll(() => w?.close());

describe("hari dan jam", () => {
  it("holds in the time of the branch; the first minute is in, the closing hour is out", async () => {
    const c = await make({ onDays: [3, 2], fromTime: "09:00", toTime: "12:00" });
    const at = async (branch: string, t: string) => (await sql(`select promo_runs_now(v, $2, $3) r from promo_code_versions v where promo_id = $1`, [c.id, branch, t]))[0].r;
    // 5 January 2027 is a Tuesday; PK1 is UTC+7, PK2 UTC+8, PK3 UTC+9
    expect([await at(w.A.b1, "2027-01-05T01:59:59Z"), await at(w.A.b1, "2027-01-05T02:00:00Z"), await at(w.A.b1, "2027-01-05T04:59:59Z"), await at(w.A.b1, "2027-01-05T05:00:00Z")]).toEqual([false, true, true, false]);
    expect([await at(w.A.b2, "2027-01-05T01:00:00Z"), await at(w.A.b2, "2027-01-05T04:00:00Z"), await at(w.A.b3, "2027-01-05T00:00:00Z"), await at(w.A.b3, "2027-01-05T03:00:00Z")]).toEqual([true, false, true, false]);
    expect([await at(w.A.b1, "2027-01-04T03:00:00Z"), await at(w.A.b1, "2027-01-06T03:00:00Z"), await at(w.A.b1, "2027-01-07T03:00:00Z")]).toEqual([false, true, false]); // Mon, Wed, Thu
  });
  it("a bill outside it is refused, inside it is not, and the cashier sees it beforehand", async () => {
    const today = ((new Date(`${dayAt()}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const yes = await make({ onDays: [today] }), no = await make({ onDays: [(today % 7) + 1] });
    expect(await why(bill([{ item: w.facial, promo: no.code }]))).toBe(`${V}promo_hours`);
    expect((await sql(`select used from promo_codes where id = $1`, [no.id]))[0].used).toBe(0);
    expect((await bill([{ item: w.facial, promo: yes.code }])).of(w.facial).d).toBe(60_000);
    expect([(await offer(yes.code)).runs_now, (await offer(no.code)).runs_now]).toEqual([true, false]);
  });
  it("half a window, a window over midnight and an unknown day are refused", async () => {
    for (const o of [{ fromTime: "12:00", toTime: "09:00" }, { fromTime: "09:00", toTime: "09:00" }, { onDays: [8] }, { minItems: 1 }] as Partial<PromoTerms>[]) expect(await why(make(o))).toMatch(/^ERR_INVALID_INPUT:promo_terms/);
  });
});

describe("pertama kali", () => {
  it("only for a patient who never had the item here, one unit; a cancelled bill does not count", async () => {
    const c = await make({ firstTime: true });
    const pid = await w.patient(w.A, w.A.b1);
    expect((await offer(c.code)).had).toBeNull();
    expect((await offer(c.code, pid)).had).toEqual([]);
    expect(await why(bill([{ item: w.facial, qty: 2, promo: c.code }], pid))).toBe(`${V}promo_first_one`);
    const b = await bill([{ item: w.facial, promo: c.code }], pid);
    expect(b.of(w.facial).d).toBe(60_000);
    expect((await offer(c.code, pid)).had).toEqual([w.facial]);
    expect(await why(bill([{ item: w.facial, promo: c.code }], pid))).toBe(`${V}promo_first`);
    // another item is still a first time
    const l = await make({ firstTime: true, itemIds: [w.laser] });
    expect(await why(bill([{ item: w.laser, promo: l.code }], pid))).toBe("ok");
  });
  it("a finished treatment of a package counts too, and a sale without a name cannot be known", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const pack = await w.packageItem(`FRM-P${++n}`, 1_200_000, [{ serviceItemId: w.facial, count: 2 }]);
    const { pkg } = await w.sell(w.FO, pid, pack, 1_200_000);
    await w.perform(pid, pkg);
    const c = await make({ firstTime: true });
    expect((await offer(c.code, pid)).had).toEqual([w.facial]);
    expect(await why(bill([{ item: w.facial, promo: c.code }], pid))).toBe(`${V}promo_first`);
  });
});

describe("bersama item lain dan jumlah tindakan", () => {
  it("only with the other item on the same bill", async () => {
    const c = await make({ withItemIds: [w.laser] });
    expect(await why(bill([{ item: w.facial, promo: c.code }]))).toBe(`${V}promo_with_item`);
    const b = await bill([{ item: w.facial, promo: c.code }, { item: w.laser }]);
    expect(b.of(w.facial).d).toBe(60_000);
    expect(await pay(b.inv, 1_740_000)).toBe("ok");
    expect((await offer(c.code)).with_items).toEqual(["Laser Paket"]);
  });
  it("the patient takes the other item back: no payment until the code is off, then the full price", async () => {
    const c = await make({ withItemIds: [w.laser] });
    const b = await bill([{ item: w.facial, promo: c.code }, { item: w.laser }]);
    expect(await off(b.inv, b.of(w.laser).id, "patient")).toBe("ok");
    expect(await w.as(w.FO, (db) => promoBill(db, b.inv))).toEqual({ due: [], lost: [{ line_id: b.of(w.facial).id, code: c.code, lost: "promo_with_item" }] });
    expect(await pay(b.inv, 540_000)).toBe(`${V}promo_lost`);
    const k = key();
    expect(await w.as(w.FO, (db) => takeOffPromo(db, k, b.of(w.facial).id))).toMatchObject({ outstanding: 600_000 });
    expect(await w.as(w.FO, (db) => takeOffPromo(db, k, b.of(w.facial).id))).toMatchObject({ outstanding: 600_000 }); // double press
    expect((await sql(`select used from promo_codes where id = $1`, [c.id]))[0].used).toBe(0);
    expect(await pay(b.inv, 600_000)).toBe("ok");
  });
  it("what the clinic or the doctor took off does not cost the patient the price", async () => {
    for (const cause of ["clinic", "doctor"] as const) {
      const c = await make({ withItemIds: [w.laser] });
      const b = await bill([{ item: w.facial, promo: c.code }, { item: w.laser }]);
      expect(await off(b.inv, b.of(w.laser).id, cause)).toBe("ok");
      expect((await w.as(w.FO, (db) => promoBill(db, b.inv))).lost).toEqual([]);
      expect(await pay(b.inv, 540_000)).toBe("ok");
    }
  });
  it("after a payment the patient cannot take back the item the code hangs on", async () => {
    const c = await make({ withItemIds: [w.laser] });
    const b = await bill([{ item: w.facial, promo: c.code }, { item: w.laser }]);
    expect(await pay(b.inv, 100_000)).toBe("ok");
    expect(await off(b.inv, b.of(w.laser).id, "patient")).toBe(`${V}promo_needs_line`);
  });
  it("nor once the item with the code is a receivable: nobody paid yet, but the code cannot come off any more", async () => {
    const c = await make({ withItemIds: [w.laser] });
    const b = await bill([{ item: w.facial, promo: c.code }, { item: w.laser }]);
    await w.h.admin.query(`alter table invoice_lines disable trigger invoice_lines_guard`);
    try { await w.h.admin.query(`update invoice_lines set receivable_amount = line_total where id = $1`, [b.of(w.facial).id]); }
    finally { await w.h.admin.query(`alter table invoice_lines enable always trigger invoice_lines_guard`); }
    expect(await off(b.inv, b.of(w.laser).id, "patient")).toBe(`${V}promo_needs_line`);
    expect(await off(b.inv, b.of(w.laser).id, "clinic")).toBe("ok");
  });
  it("nor when nothing is left to pay without it: a free item with another one is not kept alone", async () => {
    const c = await make({ withItemIds: [w.laser], discountValue: 100 });
    const b = await bill([{ item: w.facial, promo: c.code }, { item: w.laser }]);
    expect(b.of(w.facial).t).toBe(0);
    expect(await off(b.inv, b.of(w.laser).id, "patient")).toBe(`${V}promo_needs_line`);
    expect(await off(b.inv, b.of(w.laser).id, "clinic")).toBe("ok");
  });
  it("at least n treatments, counted by unit", async () => {
    const c = await make({ minItems: 3 });
    expect(await why(bill([{ item: w.facial, promo: c.code }, { item: w.laser }]))).toBe(`${V}promo_min_items`);
    const b = await bill([{ item: w.facial, qty: 2, promo: c.code }, { item: w.laser }]);
    expect(b.of(w.facial).d).toBe(120_000);
    expect(await off(b.inv, b.of(w.laser).id, "patient")).toBe("ok");
    expect(await pay(b.inv, 1_080_000)).toBe(`${V}promo_lost`);
  });
  it("not for a package: it is always a bill of its own", async () => {
    const pack = await w.packageItem(`FRM-P${++n}`, 1_200_000, [{ serviceItemId: w.facial, count: 2 }]);
    expect(await why(make({ itemIds: [pack], minItems: 2 }))).toBe("ERR_INVALID_INPUT:promo_package_alone");
    expect(await why(make({ itemIds: [pack], withItemIds: [w.laser] }))).toBe("ERR_INVALID_INPUT:promo_package_alone");
    expect(await why(make({ itemIds: [pack], onDays: [1], firstTime: true }))).toBe("ok");
  });
});

describe("harga promo", () => {
  it("the patient pays that price per unit; a price that is not lower is refused", async () => {
    const c = await make({ discountKind: "price", discountValue: 299_000 });
    const b = await bill([{ item: w.facial, qty: 2, promo: c.code }]);
    expect(b.of(w.facial)).toMatchObject({ d: 602_000, t: 598_000 });
    expect(await pay(b.inv, 598_000)).toBe("ok");
    const high = await make({ discountKind: "price", discountValue: 600_000 });
    expect(await why(bill([{ item: w.facial, promo: high.code }]))).toBe(`${V}promo_price_higher`);
    expect(promoValue(await offer(c.code))).toBe("Harga promo Rp299.000");
  });
});

describe("versi dan hak", () => {
  it("new terms leave the bills of the old version alone", async () => {
    const c = await make();
    const b = await bill([{ item: w.facial, promo: c.code }]);
    await w.as(MK, (db) => versionPromoCode(db, key(), c.id, terms({ withItemIds: [w.laser], minItems: 2 })));
    expect((await w.as(w.FO, (db) => promoBill(db, b.inv))).lost).toEqual([]);
    expect(await pay(b.inv, 540_000)).toBe("ok");
    expect(await why(bill([{ item: w.facial, promo: c.code }]))).toBe(`${V}promo_with_item`);
    const vs = (await w.as(MK, (db) => listPromoCodes(db))).find((x) => x.id === c.id)!.versions;
    expect(vs.map((v) => [v.version, v.with_item_ids, v.min_items, v.with_items])).toEqual([[2, [w.laser], 2, ["Laser Paket"]], [1, [], null, null]]);
  });
  it("an item of another clinic, the cashier as writer, and a double press", async () => {
    const theirs = await itemOfB("X-1");
    expect(await why(make({ withItemIds: [theirs] }))).toMatch(/^ERR_/);
    expect(await why(make({ minItems: 2 }, w.FO))).toMatch(/^ERR_FORBIDDEN/);
    const k = key(), t = terms({ onDays: [1, 2], fromTime: "09:00", toTime: "15:00", firstTime: true, withItemIds: [w.laser], minItems: 2 });
    const ids = [await w.as(MK, (db) => createPromoCode(db, k, "FRM-DUA", 5, t)), await w.as(MK, (db) => createPromoCode(db, k, "FRM-DUA", 5, t))];
    expect(ids[0]).toBe(ids[1]);
    const v = (await w.as(MK, (db) => listPromoCodes(db))).find((x) => x.id === ids[0])!.versions[0];
    expect(v).toMatchObject({ on_days: [1, 2], from_time: "09:00", to_time: "15:00", first_time: true, min_items: 2 });
    expect(promoConditions(v)).toEqual(["hanya Senin dan Selasa, jam 09.00\u201315.00", "hanya pertama kali di klinik ini", "bersama Laser Paket", "minimal 2 tindakan di tagihan"]);
    expect([dayWords([3, 1, 2]), dayWords([1, 3, 5]), dayWords([7])]).toEqual(["Senin sampai Rabu", "Senin, Rabu dan Jumat", "Minggu"]);
  });
});

describe("kerja sama konten", () => {
  it("may take the whole price, the owner decides, and the free list shows what the code brought", async () => {
    const c = await make();
    const b = await bill([{ item: w.laser, discount: 1_200_000, why: { reason: "konten", note: "Dua video", personCode: c.code } }]);
    expect(await why(w.as(w.MGR, (db) => decideApproval(db, b.of(w.laser).ap!, true, "Setuju")))).toBe("ERR_FORBIDDEN:only the owner may decide this discount");
    await w.as(w.OWN, (db) => decideApproval(db, b.of(w.laser).ap!, true, "Setuju"));
    const row = async () => (await w.as(w.OWN, (db) => freeWork(db, dayAt(-1), dayAt(1)))).find((x) => x.invoice_id === b.inv)!;
    expect(await row()).toMatchObject({ reason: "konten", reason_text: "Kerja sama konten: Dua video", code: c.code, code_bills: 0, code_paid: 0 });
    const s = await bill([{ item: w.facial, promo: c.code }]);
    await pay(s.inv, 540_000);
    expect(await row()).toMatchObject({ code_bills: 1, code_paid: 540_000 });
  });
  it("an unknown code, a code with another reason and a code of another clinic are refused", async () => {
    const c = await make();
    const t = (y: DiscountWhy) => why(bill([{ item: w.facial, discount: 600_000, why: y }]));
    expect(await t({ reason: "konten", personCode: "TIDAK-ADA" })).toMatch(/:person_code$/);
    expect(await t({ reason: "hadiah", personCode: c.code })).toMatch(/^ERR_INVALID_INPUT/);
    const i = await itemOfB("X-2");
    await w.as(w.BOWN, (db) => createPromoCode(db, key(), "PUNYA-B", 5, terms({ itemIds: [i] })));
    expect(await t({ reason: "konten", personCode: "PUNYA-B" })).toMatch(/:person_code$/);
    expect(await t({ reason: "konten" })).toBe("ok");
  });
  it("the source Influencer is recorded for a patient", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await w.as(w.FO, (db) => recordSource(db, key(), { patientId: pid, source: "influencer" }));
    expect(await w.as(w.FO, (db) => sourceOf(db, pid))).toMatchObject({ source: "influencer", basis: "recorded" });
  });
});
