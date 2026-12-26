// HYG-AUDIT-61 round 2: seed for tests/ui/persetujuan.spec.ts (T-015 Persetujuan, PR-44; synthetic, pnpm ui:run, not in pnpm test).
// Clinic A (Owner "Ibu Ratna", Manajer and apoteker "Sari Apoteker" at Kemang, an FO/kasir): waiting requests — a stock adjustment
// by Sari ("Selisih opname 3 botol"), a cash refund of Rp1.250.000 by the FO (SET-11 default: the Owner decides) and the manager's
// own attribution correction. Clinic B: an Owner with nothing waiting. Requests go through requestApproval. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { requestApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { getCount, recordCount, saveItem, startCount, submitCount } from "../../../src/modules/inventory/stock";
import { receiveGoods } from "../../../src/modules/purchasing/payables/payables";
import { saveSupplier } from "../../../src/modules/purchasing/suppliers/suppliers";
import { explain } from "../../inventory/explain";
import { startSeed } from "./_clinic";

it("seeds the persetujuan browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Persetujuan Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const owner = await s.person(t, "owner.setuju@klinik-sintetis.test", "Ibu Ratna", ["owner"]);
  const mgr = await s.person(t, "manajer.setuju@klinik-sintetis.test", "Budi Manajer", ["manager"], [b1]);
  const ph = await s.person(t, "apoteker.setuju@klinik-sintetis.test", "Sari Apoteker", ["pharmacist"], [b1]);
  const fo = await s.person(t, "kasir.setuju@klinik-sintetis.test", "Rina Kasir", ["fo_cashier"], [b1]);
  // A real count of 3 bottles too few: without its count the application rightly refuses the decision.
  const pur = await s.person(t, "beli.setuju@klinik-sintetis.test", "Rina Pembelian", ["purchasing"]);
  const k = () => crypto.randomUUID();
  const catalog = (await s.as(owner, (db) => publish(db, { kind: "material", code: "PS-SRM" }, { name: "Serum Hialuronat 30 ml", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  const { itemId } = await s.as(ph, (db) => saveItem(db, k(), null, { catalogItemId: catalog, unit: "btl", storage: "ruang", highValue: false, active: true }));
  const { supplierId } = await s.as(pur, (db) => saveSupplier(db, k(), null, { name: "PT Farma Nusantara" }));
  await s.as(pur, (db) => receiveGoods(db, k(), b1, { supplierId, deliveryNote: "SJ-3001", lines: [{ itemId, batchNo: "SRM-30A", expiry: new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10), quantity: "20", unitCost: 250_000 }] }));
  const { countId } = await s.as(ph, (db) => startCount(db, k(), false, [itemId]));
  for (const l of (await s.as(ph, (db) => getCount(db, countId))).lines) await s.as(ph, (db) => recordCount(db, k(), countId, l.id, "17"));
  await s.as(ph, (db) => explain(db, countId, "Salah catat saat penerimaan"));
  await s.as(ph, (db) => submitCount(db, k(), countId, "Selisih opname 3 botol"));
  const stock = (await s.h.admin.query(`select id from approvals where tenant_id = $1 and subject_kind = 'stock_count' and subject_id = $2`, [t, countId])).rows[0].id as string;
  const refund = await s.as(fo, (db) => requestApproval(db, { type: "refund_exception", subjectKind: "refund", subjectId: crypto.randomUUID(), reason: "Pasien membatalkan paket", amountRupiah: 1_250_000 }));
  const mine = await s.as(mgr, (db) => requestApproval(db, { type: "attribution_correction", subjectKind: "attribution", subjectId: crypto.randomUUID(), reason: "BC penutup salah dicatat" }));
  const e = await s.clinic("PT Klinik Sepi Sintetis");
  await s.branch(e, "BTR", "Cabang Bintaro");
  const empty = await s.person(e, "owner.sepi@klinik-sintetis.test", "Ibu Laras", ["owner"]);
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({ ownerEmail: owner.email, managerEmail: mgr.email, emptyOwnerEmail: empty.email, stock, refund, mine,
    authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
