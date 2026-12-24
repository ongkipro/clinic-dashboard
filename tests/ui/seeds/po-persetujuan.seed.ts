// Seed for tests/ui/po-persetujuan.spec.ts (PLAN ranks 24 and 12; synthetic, pnpm ui:run, not in pnpm test). One clinic at Kemang:
// Owner "Ibu Ratna", Admin Pusat, Pembelian "Rina Pembelian", Manajer "Budi Manajer", Apoteker "Sari Apoteker". Purchase orders: `small`
// below the SET-43 limit, `big` above it (nothing asked), `again` approved once, changed and asked again. Waiting for the owner, oldest
// first: a stock count with two differences, a disposal the manager witnessed, a drafted SET-43, `again`. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { disposeBatch, getCount, holdBatch, recordCount, saveItem, startCount, submitCount } from "../../../src/modules/inventory/stock";
import { receiveGoods, requestPurchaseOrderApproval, savePurchaseOrder } from "../../../src/modules/purchasing/payables/payables";
import { saveSupplier } from "../../../src/modules/purchasing/suppliers/suppliers";
import { changeSetting, settingValue } from "../../../src/modules/settings/settings";
import type { Value } from "../../../src/modules/settings/spec";
import { startSeed } from "./_clinic";
import { explain } from "../../inventory/explain";

it("seeds the PO approval browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik PO Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "owner.po@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  const adm = await s.person(t, "pusat.po@klinik-sintetis.test", "Dewi Pusat", ["admin_pusat"]);
  const pur = await s.person(t, "beli.po@klinik-sintetis.test", "Rina Pembelian", ["purchasing"]);
  const mgr = await s.person(t, "manajer.po@klinik-sintetis.test", "Budi Manajer", ["manager"], [b1]);
  const ph = await s.person(t, "apoteker.po@klinik-sintetis.test", "Sari Apoteker", ["pharmacist"], [b1]);
  const k = () => crypto.randomUUID();
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const mat = async (code: string, name: string, unit: string) => {
    const cat = (await s.as(own, (db) => publish(db, { kind: "material", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return (await s.as(ph, (db) => saveItem(db, k(), null, { catalogItemId: cat, unit, storage: "ruang", highValue: false, active: true }))).itemId;
  };
  const serum = await mat("PU-SRM", "Serum Hialuronat 30 ml", "btl");
  const kasa = await mat("PU-KSA", "Kasa Steril 10 × 10 cm", "lembar");
  const toner = await mat("PU-TNR", "Toner Menenangkan", "btl");
  const { supplierId: supplier } = await s.as(pur, (db) => saveSupplier(db, k(), null, { name: "PT Farma Nusantara" }));
  await s.as(pur, (db) => receiveGoods(db, k(), b1, { supplierId: supplier, deliveryNote: "SJ-2001", lines: [
    { itemId: serum, batchNo: "SRM-24A", expiry: day(300), quantity: "20", unitCost: 250_000 }, { itemId: kasa, batchNo: "KSA-11", expiry: day(500), quantity: "200", unitCost: 2_000 },
    { itemId: toner, batchNo: "TNR-07", expiry: day(200), quantity: "12", unitCost: 90_000 }] }));
  const batch = async (no: string) => (await s.h.admin.query(`select id from stock_batches where tenant_id = $1 and batch_no = $2`, [t, no])).rows[0].id as string;

  // A count with two differences.
  const { countId } = await s.as(ph, (db) => startCount(db, k(), false, [serum, kasa]));
  for (const l of (await s.as(ph, (db) => getCount(db, countId))).lines) await s.as(ph, (db) => recordCount(db, k(), countId, l.id, l.batch_no === "SRM-24A" ? "17" : "210"));
  await s.as(ph, (db) => explain(db, countId, "Salah catat saat penerimaan"));
  await s.as(ph, (db) => submitCount(db, k(), countId, "Opname akhir bulan"));
  // A quarantined batch to destroy.
  const tnr = await batch("TNR-07");
  await s.as(ph, (db) => holdBatch(db, k(), tnr, "quarantined", "Segel terbuka"));
  await s.as(ph, (db) => disposeBatch(db, k(), { batchId: tnr, quantity: "4", witnessId: mgr.staffId, reason: "Segel terbuka, tidak layak pakai" }));
  // A drafted limit.
  const now = await s.as(own, (db) => settingValue<Record<string, Value>>(db, "SET-43"));
  await s.as(adm, (db) => changeSetting(db, { key: "SET-43", branchId: null, value: { ...now, po_owner: 15_000_000 } as never, reason: "Pembelian rutin sering di atas sepuluh juta" }));
  // Purchase orders.
  const po = async (lines: [string, string, number][], id: string | null = null) => (await s.as(pur, (db) => savePurchaseOrder(db, k(), id, { supplierId: supplier, branchId: b1, expectedDate: day(5),
    lines: lines.map(([itemId, quantity, unitPrice]) => ({ itemId, quantity, unitPrice })) }))).poId;
  const small = await po([[kasa, "500", 2_000]]);
  const big = await po([[serum, "40", 250_000], [kasa, "1000", 2_000]]);
  const again = await po([[serum, "40", 250_000], [toner, "20", 90_000]]);
  const first = await s.as(pur, (db) => requestPurchaseOrderApproval(db, k(), again, "Promo Januari"));
  await s.as(own, (db) => decideApproval(db, first.approvalId, true));
  await po([[serum, "60", 245_000], [kasa, "1000", 2_000]], again);
  await s.as(pur, (db) => requestPurchaseOrderApproval(db, k(), again, "Tambah serum untuk promo Januari"));
  // A clinic whose only owner also buys: her own request waits (she cannot decide it). She signs in as Owner.
  const t2 = await s.clinic("PT Klinik Sendiri Sintetis");
  const b2 = await s.branch(t2, "SDR", "Cabang Sendiri");
  const solo = await s.person(t2, "sendiri.po@klinik-sintetis.test", "Ibu Tina", ["owner", "purchasing"]);
  const ph2 = await s.person(t2, "apoteker2.po@klinik-sintetis.test", "Apoteker Dua", ["pharmacist"], [b2]);
  const cat2 = (await s.as(solo, (db) => publish(db, { kind: "material", code: "PU-SDR" }, { name: "Serum Sendiri", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  const item2 = (await s.as(ph2, (db) => saveItem(db, k(), null, { catalogItemId: cat2, unit: "btl", storage: "ruang", highValue: false, active: true }))).itemId;
  const sup2 = (await s.as(solo, (db) => saveSupplier(db, k(), null, { name: "PT Farma Sendiri" }), "purchasing")).supplierId;
  const soloPo = (await s.as(solo, (db) => savePurchaseOrder(db, k(), null, { supplierId: sup2, branchId: b2, lines: [{ itemId: item2, quantity: "100", unitPrice: 100_000 }] }), "purchasing")).poId;
  await s.as(solo, (db) => requestPurchaseOrderApproval(db, k(), soloPo), "purchasing");
  await s.h.admin.query(`delete from staff_roles where staff_id = $1 and role = 'purchasing'`, [solo.staffId]); // one role at sign-in
  const waiting = (await s.h.admin.query(`select id, type from approvals where tenant_id = $1 and state = 'pending' order by requested_at, id`, [t])).rows as { id: string; type: string }[];
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ emails: { own: own.email, pur: pur.email, mgr: mgr.email, ph: ph.email, solo: solo.email }, soloPo, b1, small, big, again, waiting, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
