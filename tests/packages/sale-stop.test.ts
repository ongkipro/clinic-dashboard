// 0664_package_sale_stop: stop selling a package template clinic-wide and resume it with who, when and why;
// refuse sales, plans, clinical requests, package choices and promo codes for a stopped package while keeping
// existing patient packages working; catalog_stopped covers stopped packages and inactive stock items.
import type pg from "pg";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { withTenantContext } from "../../src/db/rls/context";
import { issueKasirInvoice, kasirPatientSaleOptions, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { saveItem } from "../../src/modules/inventory/stock";
import { resolveContext } from "../../src/modules/org/identity";
import { extendPackage } from "../../src/modules/packages/extension";
import { setPackageSale, stoppedItems } from "../../src/modules/packages/on-sale";
import { reserveSession } from "../../src/modules/packages/packages";
import { choosePackage } from "../../src/modules/pharmacy/choices";
import { promoItems, promoOffers } from "../../src/modules/promo/offers";
import { addPlatform, createOffer, endOffer, switchPlatform } from "../../src/modules/promo/platforms";
import { createPromoCode } from "../../src/modules/promo/promo";
import { addDays, dayAt, key, type P, type PackageWorld, packageWorld, why } from "./package-world";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) })); // the remembered drawer (0677)
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

let w: PackageWorld;
let ADM: P;
let MKT: P;
const activeVersion = async (itemId: string) =>
  (await w.h.admin.query<{ id: string }>(`select id from catalog_versions where item_id = $1 and state = 'active'`, [itemId])).rows[0].id;

beforeAll(async () => {
  w = await packageWorld();
  ADM = await w.person(w.A, "admin_pusat");
  MKT = await w.person(w.A, "marketing");
}, 300_000);
afterAll(() => w?.close());

describe("package sale stop and resume (0664)", () => {
  it("a. owner stops a package: absent from kasirPatientSaleOptions, sale refused with no packages row; Jual Lagi restores both", async () => {
    const item = await w.packageItem("STP-A", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Stop A");
    expect((await w.as(w.FO, (db) => kasirPatientSaleOptions(db, w.A.b1, pid))).packages.map((p) => p.item_id)).toContain(item);
    expect(await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Diganti paket baru"))).toMatchObject({ on_sale: false, changed: true });
    expect((await w.as(w.FO, (db) => kasirPatientSaleOptions(db, w.A.b1, pid))).packages.map((p) => p.item_id)).not.toContain(item);
    expect(await why(w.sell(w.FO, pid, item))).toBe("ERR_VERSION_CONFLICT:package_not_sold_now");
    expect((await w.h.admin.query<{ c: number }>(`select count(*)::int c from packages where item_id = $1`, [item])).rows[0].c).toBe(0);
    expect(await w.as(w.OWN, (db) => setPackageSale(db, key(), item, true, "Promo dibuka lagi"))).toMatchObject({ on_sale: true, changed: true });
    expect((await w.as(w.FO, (db) => kasirPatientSaleOptions(db, w.A.b1, pid))).packages.map((p) => p.item_id)).toContain(item);
    const sold = await w.sell(w.FO, pid, item);
    expect(sold.pkg).toBeTruthy();
  });

  it("b. a package sold and half paid before the stop still takes the rest, reserves a session and extends", async () => {
    const item = await w.packageItem("STP-B", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Stop B");
    const { invoiceId, pkg } = await w.sell(w.FO, pid, item, 500_000);
    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Tidak dijual lagi"));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    const v = await w.visit(pid, w.A.b1);
    const res = await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v));
    expect(res.sessionId).toBeTruthy();
    const ext = await w.as(w.MGR, (db) => extendPackage(db, key(), pkg, { kind: "patient", days: 30, reason: "Pasien dinas luar kota" }));
    expect(ext.last_day).toBeTruthy();
  });

  it("c. addPlanItem refuses a stopped package while accepting a service; choosePackage refuses a plan item written before the stop", async () => {
    const item = await w.packageItem("STP-C", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const ver = await activeVersion(item);
    const pid1 = await w.patient(w.A, w.A.b1, "Pasien Stop C1");
    const { v: v1, items } = await w.visitWith(pid1, w.A.b1, [ver]);
    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Paket dihentikan"));
    expect(await why(w.as(w.BC, (db) => choosePackage(db, key(), v1, items[0])))).toBe("ERR_VERSION_CONFLICT:package_not_sold_now");
    const pid2 = await w.patient(w.A, w.A.b1, "Pasien Stop C2");
    const v2 = await w.visit(pid2, w.A.b1);
    const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v2));
    const { planId } = await w.as(w.DOC, (db) => createPlan(db, key(), examId, "Rencana Uji", "Kondisi uji"));
    expect(await why(w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 })))).toBe("ERR_VERSION_CONFLICT:package_not_sold_now");
    expect((await w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: w.facialV, qty: 1 }))).itemId).toBeTruthy();
  });

  it("d. roles and tenant isolation: owner, admin_pusat and manager may; other roles forbidden; clinic B gets not found and never sees A", async () => {
    const item = await w.packageItem("STP-D", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    for (const p of [w.FO, w.BC, w.DOC, MKT]) {
      expect(await why(w.as(p, (db) => setPackageSale(db, key(), item, false, "Alasan peran")))).toMatch(/^ERR_FORBIDDEN:/);
    }
    expect(await w.as(ADM, (db) => setPackageSale(db, key(), item, false, "Dihentikan admin pusat"))).toMatchObject({ on_sale: false, changed: true });
    expect(await w.as(w.MGR, (db) => setPackageSale(db, key(), item, true, "Dibuka lagi manajer"))).toMatchObject({ on_sale: true, changed: true });
    expect(await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Dihentikan owner"))).toMatchObject({ on_sale: false, changed: true });
    expect(await why(w.as(w.BOWN, (db) => setPackageSale(db, key(), item, true, "Lintas klinik")))).toMatch(/^ERR_NOT_FOUND:/);
    expect((await w.as(w.BOWN, stoppedItems)).has(item)).toBe(false);
  });

  it("e. concurrent stop, idempotent replay and short reason", async () => {
    const item = await w.packageItem("STP-E", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    expect(await why(w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "ab")))).toBe("ERR_INVALID_INPUT:sale_reason");
    const [r1, r2] = await Promise.all([
      w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Stop serentak owner")),
      w.as(w.MGR, (db) => setPackageSale(db, key(), item, false, "Stop serentak manajer")),
    ]);
    expect([r1.changed, r2.changed].filter(Boolean)).toHaveLength(1);
    expect((await w.h.admin.query<{ c: number }>(`select count(*)::int c from package_sale_switches where item_id = $1`, [item])).rows[0].c).toBe(1);
    expect((await w.h.admin.query<{ c: number }>(`select count(*)::int c from audit_events where object_id = $1 and reason_code = 'package_sale_stopped'`, [item])).rows[0].c).toBe(1);
    const k = key();
    await w.as(w.OWN, (db) => setPackageSale(db, k, item, true, "Buka sekali"));
    await w.as(w.OWN, (db) => setPackageSale(db, k, item, true, "Buka sekali"));
    expect((await w.h.admin.query<{ c: number }>(`select count(*)::int c from package_sale_switches where item_id = $1`, [item])).rows[0].c).toBe(2);
  });

  it("f. promos: createPromoCode refuses a stopped package, promoItems omits it, promoOffers hides single-item code and filters mixed code names", async () => {
    const item = await w.packageItem("STP-F", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const from = dayAt(-1), to = addDays(from, 30);
    await w.as(MKT, (db) => createPromoCode(db, key(), "STPONLY", 10, { validFrom: from, validTo: to, discountKind: "percent", discountValue: 10, itemIds: [item] }));
    await w.as(MKT, (db) => createPromoCode(db, key(), "STPMIX", 10, { validFrom: from, validTo: to, discountKind: "percent", discountValue: 10, itemIds: [item, w.facial] }));
    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Tidak masuk promo"));
    expect(await why(w.as(MKT, (db) => createPromoCode(db, key(), "STPNEW", 10, { validFrom: from, validTo: to, discountKind: "percent", discountValue: 10, itemIds: [item] })))).toBe("ERR_VERSION_CONFLICT:package_not_sold_now");
    expect((await w.as(MKT, promoItems)).map((x) => x.id)).not.toContain(item);
    const offers = await w.as(w.FO, (db) => promoOffers(db, w.A.b1));
    expect(offers.find((o) => o.code === "STPONLY")).toBeUndefined();
    expect(offers.find((o) => o.code === "STPMIX")?.items).toEqual(["Facial Paket"]);
  });

  it("f2. a promo that asks for another item on the bill: hidden when that item is stopped, which is not named beside one that is still sold; never a package", async () => {
    const pack = await w.packageItem("STP-F2", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const serum = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "SRM-F2" }, { name: "Serum Bersama", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 100_000 }, "Produk uji"))).itemId;
    const stock = { catalogItemId: serum, unit: "btl", storage: "ruang" as const, highValue: false };
    const { itemId } = await w.as(w.PH, (db) => saveItem(db, key(), null, { ...stock, active: true }));
    const from = dayAt(-1), to = addDays(from, 30);
    const make = (code: string, withItemIds: string[]) => w.as(MKT, (db) => createPromoCode(db, key(), code, 10, { validFrom: from, validTo: to, discountKind: "percent", discountValue: 10, itemIds: [w.facial], withItemIds }));
    expect(await why(make("STPPACK", [pack]))).toBe("ERR_INVALID_INPUT:promo_package_alone"); // a package is always its own bill
    await make("STPWITH", [serum]);
    await make("STPWITHMIX", [serum, w.laser]);
    const named = async (code: string) => (await w.as(w.FO, (db) => promoOffers(db, w.A.b1))).find((o) => o.code === code)?.with_items;
    expect(await named("STPWITH")).toEqual(["Serum Bersama"]);
    expect(await named("STPWITHMIX")).toEqual(["Laser Paket", "Serum Bersama"]);
    await w.as(w.PH, (db) => saveItem(db, key(), itemId, { ...stock, active: false }));
    expect(await named("STPWITH")).toBeUndefined();
    expect(await named("STPWITHMIX")).toEqual(["Laser Paket"]);
  });

  it("g. an active voucher platform offer blocks stopping until ended", async () => {
    const item = await w.packageItem("STP-G", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const plat = await w.as(w.OWN, (db) => addPlatform(db, key(), "Platform Stop"));
    const offer = await w.as(w.OWN, (db) => createOffer(db, key(), { platformId: plat, name: "Penawaran Stop", itemId: item, price: 800_000 }));
    expect(await why(w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Mau hentikan")))).toBe("ERR_VERSION_CONFLICT:package_on_platform");
    // a platform that is switched off still holds the offer: switched on again it would sell the stopped package
    await w.as(w.OWN, (db) => switchPlatform(db, plat, false));
    expect(await why(w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Mau hentikan")))).toBe("ERR_VERSION_CONFLICT:package_on_platform");
    await w.as(w.OWN, (db) => endOffer(db, offer));
    expect(await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Sudah diakhiri di platform"))).toMatchObject({ on_sale: false, changed: true });
  });

  it("g2. a stopped package gets no platform offer, and an ended offer does not come back", async () => {
    const item = await w.packageItem("STP-G2", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const plat = await w.as(w.OWN, (db) => addPlatform(db, key(), "Platform Berhenti"));
    const offer = () => w.as(MKT, (db) => createOffer(db, key(), { platformId: plat, name: "Penawaran Berhenti", itemId: item, price: 800_000 }));
    const ended = await offer();
    await w.as(w.OWN, (db) => endOffer(db, ended));
    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Dihentikan dulu"));
    expect(await why(offer())).toBe("ERR_VERSION_CONFLICT:package_not_sold_now");
    // not even the owner of the table
    await expect(w.h.admin.query(`update platform_offers set active = true, ended_at = null, ended_by = null where id = $1`, [ended])).rejects.toThrow(/keep their terms/);
    expect((await w.h.admin.query(`select count(*)::int c from platform_offers where item_id = $1 and active`, [item])).rows).toEqual([{ c: 0 }]);
  });

  it("g3. a stop at the same moment: every writer waits for it and is refused, and a stop waits for an offer that is being made", async () => {
    const item = await w.packageItem("STP-G3", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const ver = await activeVersion(item);
    const plat = await w.as(w.OWN, (db) => addPlatform(db, key(), "Platform Serentak"));
    const pid = await w.patient(w.A, w.A.b1, "Pasien Serentak");
    const bill = (await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }))).invoiceId;
    const { v, items } = await w.visitWith(await w.patient(w.A, w.A.b1, "Pasien Serentak Dua"), w.A.b1, [w.facialV, ver]);
    const v2 = await w.visit(await w.patient(w.A, w.A.b1, "Pasien Serentak Tiga"), w.A.b1);
    const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v2));
    const { planId } = await w.as(w.DOC, (db) => createPlan(db, key(), examId, "Rencana Serentak", "Kondisi uji"));
    const from = dayAt(-1), to = addDays(from, 30);
    // holds its transaction open after the write, until told to commit
    const held = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => {
      let commit = () => {};
      let wrote = () => {};
      const [go, ready] = [new Promise<void>((r) => { commit = r; }), new Promise<void>((r) => { wrote = r; })];
      const done = w.as(p, async (db) => { const r = await fn(db); wrote(); await go; return r; });
      await Promise.race([ready, done]);
      return { commit, done };
    };
    // both sides are asked for the clinic lock and one of them waits: not a race that happened to be won
    const waiting = (count: number) => vi.waitFor(async () => {
      expect((await w.h.admin.query(`select count(*)::int c from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`)).rows[0].c).toBe(count);
    }, { timeout: 10_000, interval: 50 });

    const stop = await held(w.OWN, (db) => setPackageSale(db, key(), item, false, "Berhenti serentak"));
    const writers = [
      why(w.as(w.FO, (db) => issueKasirInvoice(db, key(), bill, [{ itemId: item, quantity: 1 }]))),
      why(w.as(MKT, (db) => createOffer(db, key(), { platformId: plat, name: "Penawaran Serentak", itemId: item, price: 800_000 }))),
      why(w.as(MKT, (db) => createPromoCode(db, key(), "STPSAMA", 10, { validFrom: from, validTo: to, discountKind: "percent", discountValue: 10, itemIds: [item] }))),
      why(w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 }))),
      why(w.as(w.BC, (db) => choosePackage(db, key(), v, items[1]))),
    ];
    await waiting(writers.length);
    stop.commit();
    await stop.done;
    expect(await Promise.all(writers)).toEqual(writers.map(() => "ERR_VERSION_CONFLICT:package_not_sold_now"));

    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, true, "Dijual lagi"));
    const offer = await held(MKT, (db) => createOffer(db, key(), { platformId: plat, name: "Penawaran Lebih Dulu", itemId: item, price: 800_000 }));
    const late = why(w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Berhenti sesudahnya")));
    await waiting(1);
    offer.commit();
    await offer.done;
    expect(await late).toBe("ERR_VERSION_CONFLICT:package_on_platform");
  }, 60_000);

  it("h. catalog_stopped lists inactive stock items, omits unstocked products, and hides who/when/why from front office", async () => {
    const pkg = await w.packageItem("STP-H", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const prodOff = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "PRD-OFF" }, { name: "Produk Nonaktif", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 100_000 }, "Produk uji"))).itemId;
    const prodPlain = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "PRD-PLN" }, { name: "Produk Tanpa Stok", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 100_000 }, "Produk uji"))).itemId;
    await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: prodOff, unit: "btl", storage: "ruang", highValue: false, active: false }));
    await w.as(w.OWN, (db) => setPackageSale(db, key(), pkg, false, "Diganti varian baru"));
    const foMap = await w.as(w.FO, stoppedItems);
    const mgrMap = await w.as(w.MGR, stoppedItems);
    expect(foMap.has(prodOff)).toBe(true);
    expect(foMap.has(prodPlain)).toBe(false);
    expect(foMap.get(pkg)).toMatchObject({ item_id: pkg, kind: "package", since: null, by_name: null, reason: null });
    expect(mgrMap.get(pkg)).toMatchObject({ item_id: pkg, kind: "package", reason: "Diganti varian baru" });
    expect(mgrMap.get(pkg)?.since).toBeTruthy();
    expect(mgrMap.get(pkg)?.by_name).toBeTruthy();
    expect(mgrMap.get(prodOff)).toMatchObject({ item_id: prodOff, kind: "product", since: null, by_name: null, reason: null });
  });

  it("i. publishing a new version of a stopped package leaves it stopped", async () => {
    const item = await w.packageItem("STP-I", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Hentikan sebelum ubah"));
    await w.as(w.OWN, (db) => publish(db, { itemId: item }, {
      name: "Paket STP-I v2", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_200_000, installments_allowed: true,
    } as never, "Ubah harga"));
    expect((await w.as(w.OWN, stoppedItems)).has(item)).toBe(true);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Stop I");
    expect(await why(w.sell(w.FO, pid, item))).toBe("ERR_VERSION_CONFLICT:package_not_sold_now");
  });

  it("j. UPDATE and DELETE on package_sale_switches are refused", async () => {
    const item = await w.packageItem("STP-J", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Alasan tetap"));
    await expect(w.h.admin.query(`update package_sale_switches set reason = 'Diubah' where item_id = $1`, [item])).rejects.toThrow(/insert-only/);
    await expect(w.h.admin.query(`delete from package_sale_switches where item_id = $1`, [item])).rejects.toThrow(/insert-only/);
  });

  it("o. a clinical request: a new one for a stopped package is refused; one asked before the stop is not approved and stays open to decline", async () => {
    const item = await w.packageItem("STP-O", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const ver = await activeVersion(item);
    const { v, items } = await w.visitWith(await w.patient(w.A, w.A.b1, "Pasien Stop O"), w.A.b1, [w.facialV]);
    const planId = (await w.h.admin.query<{ p: string }>(`select plan_id p from plan_items where id = $1`, [items[0]])).rows[0].p;
    const ask = () => w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: ver, stage: 1, qty: 1, reason: "Pasien ingin paket" }));
    const { requestId } = await ask();
    await w.as(w.MGR2, (db) => setPackageSale(db, key(), item, false, "Dihentikan cabang lain")); // one stop for every branch
    expect(await why(ask())).toBe("ERR_VERSION_CONFLICT:package_not_sold_now");
    expect(await why(w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null)))).toBe("ERR_VERSION_CONFLICT:package_not_sold_now");
    expect((await w.h.admin.query(`select state, added_item_id from clinical_requests where id = $1`, [requestId])).rows).toEqual([{ state: "pending", added_item_id: null }]);
    expect((await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, false, "Paket sudah dihentikan"))).state).toBe("declined");
  });

  it("p. authority: a role that ended, a suspended clinic, a key of other content or of another person, and no way around the two functions", async () => {
    const item = await w.packageItem("STP-P", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const rows = async () => (await w.h.admin.query<{ c: number }>(`select count(*)::int c from package_sale_switches where item_id = $1`, [item])).rows[0].c;
    const gone = await w.person(w.A, "manager");
    const context = await resolveContext(w.app, gone.acc, { tenantId: gone.tenantId, actingRole: gone.role, activeBranchId: gone.branch }); // signed in, then the membership ends
    await w.h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [gone.staffId]);
    expect(await why(withTenantContext(w.app, context, (db) => setPackageSale(db, key(), item, false, "Sudah keluar")))).toMatch(/^ERR_FORBIDDEN:/);
    expect(await why(withTenantContext(w.app, context, stoppedItems))).toMatch(/^ERR_FORBIDDEN:/);

    const k = key();
    await w.as(w.OWN, (db) => setPackageSale(db, k, item, false, "Dihentikan sekali"));
    for (const again of [
      () => w.as(w.OWN, (db) => setPackageSale(db, k, item, true, "Dihentikan sekali")),
      () => w.as(w.OWN, (db) => setPackageSale(db, k, item, false, "Alasan lain")),
      () => w.as(w.MGR, (db) => setPackageSale(db, k, item, false, "Dihentikan sekali")),
    ]) expect(await why(again())).toMatch(/^ERR_IDEMPOTENCY_CONFLICT:/);
    expect(await rows()).toBe(1);

    for (const sql of [`select 1 from package_sale_switches`, `insert into package_sale_switches (tenant_id) values (app_tenant_id())`, `select package_sale_stopped(app_tenant_id(), '${item}')`, `select catalog_item_stopped(app_tenant_id(), '${item}')`]) {
      expect(await why(w.as(w.OWN, (db) => db.query(sql))), sql).toMatch(/^raw:42501:/);
    }

    await w.h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [w.A.tenantId]);
    try {
      expect(await why(w.as(w.OWN, (db) => setPackageSale(db, key(), item, true, "Klinik ditangguhkan")))).toMatch(/^ERR_TENANT_SUSPENDED:/);
    } finally {
      await w.h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [w.A.tenantId]);
    }
    expect(await rows()).toBe(1);
  });

  // what a person sees: the async body of a page, read from the database as that person
  const sit = async (p: P) => {
    const context = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
    io.pool = w.app;
    io.rc = { kind: "ok", active: { context, branches: [] } };
    return context;
  };
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const seen = async (p: P, load: () => Promise<{ default: unknown }>, props: Record<string, unknown> = {}) => {
    await sit(p);
    let at = ((await load()).default as (x: unknown) => ReactElement<{ children: ReactNode }>)(props);
    while (at.type?.constructor.name !== "AsyncFunction") at = at.props.children as typeof at;
    return text(renderToStaticMarkup(await (at.type as unknown as (x: unknown) => Promise<ReactElement>)(at.props)));
  };
  const TEMPLATES = () => import("../../src/app/(app)/layanan/paket/page");
  const ITEM = () => import("../../src/app/(app)/katalog/[id]/page");
  const LIST = () => import("../../src/app/(app)/katalog/page");
  const SALE = () => import("../../src/app/(app)/kasir/paket-saldo/[patientId]/page");
  const id = (x: string) => ({ params: Promise.resolve({ id: x }) });

  it("k. the pages: Templat Paket puts it last with who and why; the package page has the button for the manager and tells the front office less", async () => {
    const item = await w.packageItem("AAA-K", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const sold = await w.packageItem("ZZZ-K", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const name = (await w.h.admin.query<{ name: string }>(`select name from catalog_versions where item_id = any($1) and state = 'active' order by name`, [[item, sold]])).rows.map((r) => r.name);
    expect(await seen(w.MGR, ITEM, id(item))).toMatch(/Paket ini sedang dijual\..*Hentikan Penjualan/);
    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Diganti paket kelopak"));
    const list = await seen(w.OWN, TEMPLATES);
    expect(list).toMatch(/Tidak dijual Dihentikan \d+ \S+ \d{4} oleh Staf \d+: Diganti paket kelopak/);
    expect(list.indexOf(name[1])).toBeGreaterThan(-1);
    expect(list.indexOf(name[0])).toBeGreaterThan(list.indexOf(name[1]));
    const lead = await seen(w.MGR, ITEM, id(item));
    expect(lead).toMatch(/Dihentikan \d+ \S+ \d{4} oleh Staf \d+: Diganti paket kelopak.*Jual Lagi/);
    const desk = await seen(w.FO, ITEM, id(item));
    expect(desk).toContain("Paket ini tidak dijual.");
    expect(desk).not.toMatch(/Diganti paket kelopak|Jual Lagi|Hentikan Penjualan/);
    expect(await seen(w.FO, LIST, { searchParams: Promise.resolve({ cari: "AAA-K" }) })).toContain("Tidak dijual");
  });

  it("l. a package without contents is not called sold; a switched-off material says Nonaktif and where", async () => {
    const empty = (await w.as(w.OWN, (db) => publish(db, { kind: "package", code: "EMP-K" }, { name: "Paket Kosong", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, installments_allowed: true } as never, "Paket uji"))).itemId;
    const page = await seen(w.OWN, ITEM, id(empty));
    expect(page).toContain("Paket ini belum bisa dijual karena isinya belum diatur.");
    expect(page).not.toContain("Paket ini sedang dijual.");
    const mat = (await w.as(w.OWN, (db) => publish(db, { kind: "material", code: "MAT-K" }, { name: "Kasa Lama", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan uji"))).itemId;
    await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: mat, unit: "pcs", storage: "ruang", highValue: false, active: false }));
    for (const p of [w.OWN, w.FO]) {
      const goods = await seen(p, ITEM, id(mat));
      expect(goods).toContain("Nonaktif");
      expect(goods).toContain("Item ini dinonaktifkan di Master Item, jadi tidak ditawarkan.");
    }
  });

  it("m. Jual Paket opened from Paket dipilih says that the chosen package is no longer sold, and only then", async () => {
    const item = await w.packageItem("STP-K", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Stop K");
    const open = (paket?: string) => seen(w.FO, SALE, { params: Promise.resolve({ patientId: pid }), searchParams: Promise.resolve(paket ? { paket } : {}) });
    const gone = "Paket yang dipilih pasien sudah tidak dijual.";
    expect(await open(item)).not.toContain(gone);
    await w.as(w.OWN, (db) => setPackageSale(db, key(), item, false, "Tidak dijual lagi"));
    expect(await open(item)).toContain(gone);
    expect(await open()).not.toContain(gone);
  });

  it("n. the button itself: a refusal says who can end the platform offer and keeps the reason, then stop, stop again and sell again", async () => {
    const { saleAction } = await import("../../src/app/(app)/layanan/paket/actions");
    const item = await w.packageItem("STP-L", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const plat = await w.as(w.OWN, (db) => addPlatform(db, key(), "Platform Tombol"));
    const offer = await w.as(w.OWN, (db) => createOffer(db, key(), { platformId: plat, name: "Penawaran Tombol", itemId: item, price: 800_000 }));
    const context = await sit(w.MGR);
    const press = (on: string, prev = {}) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ ctx_t: context.tenantId, ctx_r: context.actingRole, ctx_b: context.activeBranchId ?? "", key: key(), item, on, reason: "Diganti paket baru" })) f.append(k, v);
      return saleAction(prev, f);
    };
    const no = await press("0", { n: 4 });
    expect(no).toMatchObject({ n: 5, values: { reason: "Diganti paket baru" } });
    expect(no.error).toMatch(/Voucher Platform\. Owner, Admin Pusat, atau Marketing mengakhiri/);
    await w.as(w.OWN, (db) => endOffer(db, offer));
    expect((await press("0")).ok).toBe("Penjualan dihentikan. Paket yang sudah dibeli pasien tetap berlaku.");
    expect((await press("0")).ok).toBe("Paket ini memang sudah dihentikan.");
    expect((await press("1")).ok).toBe("Paket ini dijual lagi.");
  });
});
