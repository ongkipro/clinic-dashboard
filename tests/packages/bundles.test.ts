// MF-8 Bundel: a package that also holds cosmetics. The price is divided by normal price at the sale; the products are lines of their own on the package bill, so
// stock leaves at Serahkan and each part is refunded by itself. "Pakai Hari Ini" reserves the sessions of today straight after the payment.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saleVisitNext } from "../../src/app/(app)/kasir/visit-next";
import { publish } from "../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { refundOptions, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { bundleProducts, contentsMark, heldBy } from "../../src/modules/packages/contents";
import { cancelPackage, owedElsewhere, packageContents, PackageContentsChanged, packageProductChoices, reserveToday, setPackageContents, usableToday } from "../../src/modules/packages/packages";
import { getDispensing, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { dayAt, key, packageWorld, type PackageWorld, type P, why } from "./package-world";

let w: PackageWorld;
let sun: string, serum: string, pill: string, bundle: string, version: string;
let n = 0;
async function product(code: string, price: number, over: Record<string, unknown> = {}) {
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "product", code }, { name: `Produk ${code}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price } as never, "Uji"));
  const it = await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: v.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true, registrationNo: `NA1824${String(++n).padStart(7, "0")}`, ...over } as never));
  await w.as(w.PH, (db) => receiveStock(db, key(), null, { itemId: it.itemId, batchNo: `B-${n}`, expiry: dayAt(300), quantity: "50", reason: "stok_awal" }));
  return v.itemId;
}
async function template(code: string, price: number) {
  return w.as(w.OWN, (db) => publish(db, { kind: "package", code }, { name: `Paket ${code}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, installments_allowed: true } as never, "Paket baru"));
}
const lines = async (inv: string) => (await w.h.admin.query(`select l.id, l.item_id, l.quantity::int q, l.unit_price::int u, l.line_total::int t, d.id as d, d.state as ds, kasir_line_paid(l.tenant_id, l.id)::int paid
   from invoice_lines l left join dispensings d on d.invoice_line_id = l.id where l.invoice_id = $1 order by l.item_id = $2 desc, l.created_at, l.id`, [inv, bundle])).rows as { id: string; item_id: string; q: number; u: number; t: number; d: string | null; ds: string | null; paid: number }[];
const pay = (inv: string, amount: number, k = key(), who: P = w.FO) => w.as(who, (db) => receivePayment(db, k, inv, [{ method: "cash", amount, cashTendered: amount }]));
const hand = async (id: string) => {
  await w.as(w.PH, (db) => prepareDispensing(db, key(), id));
  const need = (await w.as(w.PH, (db) => getDispensing(db, id))).checks_needed;
  await w.as(w.PH, (db) => handOver(db, key(), id, { checks: Object.fromEntries(need.map((c) => [c, true])) }));
};
const sale = async (amount?: number) => { const pid = await w.patient(w.A, w.A.b1); return { pid, ...(await w.sell(w.FO, pid, bundle, amount)) }; };

beforeAll(async () => {
  w = await packageWorld();
  sun = await product("BD-SUN", 100_000);
  serum = await product("BD-SER", 250_000);
  pill = await product("BD-PIL", 50_000, { registrationNo: "DKL1234567890A1" });
  const v = await template("BD-1", 1_600_000);
  [bundle, version] = [v.itemId, v.versionId];
  await w.as(w.OWN, (db) => setPackageContents(db, key(), version, [{ serviceItemId: w.facial, count: 1 }, { serviceItemId: w.laser, count: 1 }], undefined, [{ itemId: sun, quantity: 2 }]));
}, 300_000);
afterAll(async () => { await w?.close(); });

describe("Isi Paket with products", () => {
  it("offers cosmetics with stock data, never a medicine, and only the Owner or Admin Pusat fills it", async () => {
    expect((await w.as(w.OWN, (db) => packageProductChoices(db))).map((x) => x.id).sort()).toEqual([sun, serum].sort());
    const v = await template("BD-2", 900_000);
    const set = (who: P, id: string, q = 1) => why(w.as(who, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 1 }], undefined, [{ itemId: id, quantity: q }])));
    expect(await set(w.OWN, pill)).toBe("ERR_INVALID_INPUT:bundle_medicine");
    expect(await set(w.OWN, w.facial)).toBe("ERR_NOT_FOUND:product not found");
    expect(await set(w.OWN, sun, 21)).toBe("ERR_INVALID_INPUT:contents");
    expect(await set(w.MGR, sun)).toContain("ERR_FORBIDDEN");
    expect(await set(w.BOWN, sun)).toContain("ERR_");
    expect(await why(w.as(w.FO, (db) => packageProductChoices(db)))).toContain("ERR_FORBIDDEN");
    expect(await w.as(w.BOWN, (db) => packageProductChoices(db))).toEqual([]);
    expect((await w.as(w.OWN, (db) => packageContents(db, v.versionId))).products).toEqual([]);
  });
  it("two people who save over each other are told, also when only the products differ; a new version keeps the products", async () => {
    const v = await template("BD-3", 900_000);
    const rows = [{ serviceItemId: w.facial, count: 1 }];
    const save = (seen: string, products: { itemId: string; quantity: number }[]) => w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, rows, seen, products));
    await save("", [{ itemId: sun, quantity: 1 }]);
    await expect(save("", [{ itemId: serum, quantity: 1 }])).rejects.toBeInstanceOf(PackageContentsChanged);
    const now = contentsMark(heldBy(await w.as(w.OWN, (db) => packageContents(db, v.versionId))));
    await save(now, [{ itemId: serum, quantity: 1 }]);
    const next = await w.as(w.OWN, (db) => publish(db, { itemId: v.itemId }, { name: "Paket BD-3", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 950_000, installments_allowed: true } as never, "Harga naik"));
    expect((await w.as(w.OWN, (db) => packageContents(db, next.versionId))).products).toEqual([{ item_id: serum, name: "Produk BD-SER", quantity: 1 }]);
    expect(await w.as(w.FO, (db) => bundleProducts(db, [v.itemId, w.facial]))).toEqual({ [v.itemId]: [{ name: "Produk BD-SER", quantity: 1 }] });
    expect(await w.as(w.BOWN, (db) => bundleProducts(db, [v.itemId]))).toEqual({});
  });
});

describe("the sale", () => {
  it("divides the price by normal price, to the rupiah, and freezes the contents", async () => {
    const s = await sale();
    const l = await lines(s.invoiceId);
    expect(l.map((x) => [x.item_id, x.q, x.u, x.t])).toEqual([[bundle, 1, 1_440_000, 1_440_000], [sun, 2, 80_000, 160_000]]);
    expect((await w.sessions(s.pkg)).map((x) => x.v)).toEqual([480_000, 960_000]);
    expect(l[1].ds).toBe("queued");
    expect(await why(w.as(w.OWN, (db) => setPackageContents(db, key(), version, [{ serviceItemId: w.facial, count: 1 }], undefined, [])))).toBe("ERR_VERSION_CONFLICT:package_sold");
    await expect(w.h.admin.query(`delete from package_products where package_version_id = $1`, [version])).rejects.toMatchObject({ code: "42501" });
  });
  it("takes no extra discount; the second press of Terbitkan sells once", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    expect(await why(w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: bundle, quantity: 1, discount: 10_000, why: { reason: "lain", note: "uji saja" } } as never])))).toBe("ERR_INVALID_INPUT:bundle_discount");
    const k = key();
    for (let i = 0; i < 2; i++) await w.as(w.FO, (db) => issueKasirInvoice(db, k, invoiceId, [{ itemId: bundle, quantity: 1 }]));
    expect((await lines(invoiceId)).length).toBe(2);
  });
  it("a first payment opens treatments, the product waits until its own part is paid; stock leaves once, at Serahkan", async () => {
    const s = await sale(1_440_000);
    let l = await lines(s.invoiceId);
    expect(l.map((x) => x.paid)).toEqual([1_440_000, 0]);
    expect(await why(w.as(w.PH, (db) => prepareDispensing(db, key(), l[1].d!)))).toContain("ERR_");
    const k = key();
    await pay(s.invoiceId, 160_000, k);
    await pay(s.invoiceId, 160_000, k); // the second click
    l = await lines(s.invoiceId);
    expect(l.map((x) => x.paid)).toEqual([1_440_000, 160_000]);
    const left = async () => Number((await w.h.admin.query(`select coalesce(sum(m.quantity), 0) q from stock_movements m join stock_items i on i.id = m.item_id where i.catalog_item_id = $1`, [sun])).rows[0].q);
    const before = await left();
    await hand(l[1].d!);
    expect(await left()).toBe(before - 2);
    expect((await lines(s.invoiceId))[1].ds).toBe("handed");
  });
  it("each part goes back by itself: the product as a product, the treatments with the package", async () => {
    const s = await sale(1_600_000);
    const o = await w.as(w.FO, (db) => refundOptions(db, s.invoiceId));
    const part = o.lines.find((x) => x.name === "Produk BD-SUN")!;
    expect(part).toMatchObject({ room: 160_000 });
    await w.as(w.OWN, (db) => cancelPackage(db, key(), s.pkg, "Pasien pindah kota"));
    expect(await w.balance(s.pid)).toBe(1_440_000);
    expect((await lines(s.invoiceId))[1].ds).toBe("queued"); // the paid product still waits for the patient
    const r = await w.as(w.FO, (db) => requestRefund(db, key(), part.id, { amount: 160_000, reason: "Pasien pindah kota", cause: "patient", destination: "balance" }));
    expect(Number((await w.h.admin.query(`select amount from refunds where id = $1 and invoice_line_id = $2`, [r.refund_id, part.id])).rows[0].amount)).toBe(160_000);
  });
  it("a product the patient does not take is taken off while unpaid; the package and its sessions stay", async () => {
    const s = await sale(1_440_000);
    const l = await lines(s.invoiceId);
    await w.as(w.FO, (db) => takeOffLine(db, key(), l[1].id, { quantity: 2, cause: "patient", reason: "Pasien tidak jadi sunscreen" }));
    expect(Number((await w.h.admin.query(`select kasir_outstanding(tenant_id, id) o from invoices where id = $1`, [s.invoiceId])).rows[0].o)).toBe(0);
    expect((await lines(s.invoiceId))[1].ds).toBe("cancelled");
    expect((await w.pkgRow(s.pkg)).state).toBe("active");
  });
  it("a voided bill closes the package and stops the hand-over", async () => {
    const s = await sale();
    const { approvalId } = await w.as(w.FO, (db) => requestVoid(db, key(), s.invoiceId, "Salah pilih paket"));
    await w.as(w.OWN, (db) => decideApproval(db, approvalId, true, "Setuju"));
    expect((await lines(s.invoiceId))[1].ds).toBe("cancelled");
    expect((await w.pkgRow(s.pkg)).state).not.toBe("active");
  });
  it("the rest is one amount at another branch", async () => {
    const s = await sale(800_000);
    const owed = await w.as(w.FO2, (db) => owedElsewhere(db, s.pid, w.A.b2));
    expect(JSON.stringify(owed)).toContain("800000");
  });
});

describe("Pakai Hari Ini", () => {
  it("reserves one session of each treatment for the open visit, once, whatever is pressed again", async () => {
    const s = await sale(1_600_000);
    const visit = await w.visit(s.pid, w.A.b1);
    const use = (await w.as(w.FO, (db) => usableToday(db, s.invoiceId, visit)))!;
    expect(use).toEqual({ packageId: s.pkg, visitId: visit, services: [{ id: w.facial, name: "Facial Paket" }, { id: w.laser, name: "Laser Paket" }] });
    const next = () => w.as(w.FO, (db) => saleVisitNext(db, w.FO.role, s.pid, w.A.b1));
    expect(await next()).toMatchObject({ id: visit, step: "close", reserved: false });
    const ids = use.services.map((x) => x.id), k = key();
    const press = (key: string) => w.as(w.FO, (db) => reserveToday(db, key, s.pkg, visit, ids));
    const two = await Promise.all([press(k), press(k), press(key())]);
    expect(two.map((x) => x.reserved).sort()).toEqual([0, 0, 2]);
    expect((await w.sessions(s.pkg)).map((x) => x.state)).toEqual(["reserved", "reserved"]);
    expect(await w.as(w.FO, (db) => usableToday(db, s.invoiceId, visit))).toBeNull();
    expect(await next()).toMatchObject({ step: "treatment", reserved: true }); // never "Semua sudah selesai" while a session waits to be done
  });
  it("says what the payment does not cover yet, and is refused for another clinic and another patient's visit", async () => {
    const s = await sale(500_000);
    const visit = await w.visit(s.pid, w.A.b1);
    expect(await w.as(w.FO, (db) => reserveToday(db, key(), s.pkg, visit, [w.facial, w.laser]))).toEqual({ reserved: 1, already: 0, short: 1, billed: 0 });
    const other = await w.visit(await w.patient(w.A, w.A.b1), w.A.b1);
    expect(await why(w.as(w.FO, (db) => reserveToday(db, key(), s.pkg, other, [w.laser])))).toBe("ERR_NOT_FOUND:package not found");
    expect(await why(w.as(w.BMGR, (db) => reserveToday(db, key(), s.pkg, visit, [w.laser])))).toContain("ERR_NOT_FOUND");
    expect(await w.as(w.BMGR, (db) => usableToday(db, s.invoiceId, visit))).toBeNull();
    expect(await why(w.as(w.BC, (db) => reserveToday(db, key(), s.pkg, visit, [w.laser])))).toContain("ERR_FORBIDDEN");
  });
});
