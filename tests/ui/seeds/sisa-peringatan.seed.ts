// In-repo seed for tests/ui/sisa-peringatan.spec.ts (pnpm ui:run; not part of pnpm test). Synthetic data only. One live clinic, two branches:
// Kemang with two treated visits whose materials have leftovers (a serum, a gel over two batches, a whole vial), a third still in treatment, a
// return of an opened tube already waiting; stock with prices, one item below its minimum, batches near and past expiry and an opened vial past
// its use-by; Bandung with its own stock and one unpriced item. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { publish } from "../../../src/modules/catalog/catalog";
import { runStockAlertScan } from "../../../src/modules/inventory/alerts/alerts";
import { receiveCosted } from "../../../src/modules/inventory/costing/costing";
import { createDepot, openVialIn } from "../../../src/modules/inventory/depots/depots";
import { consumeMaterials, issueMaterials, proposeReturn, requestMaterials } from "../../../src/modules/inventory/materials/materials";
import { disposeVial, receiveStock, saveItem, setLevel } from "../../../src/modules/inventory/stock";
import { wibDay } from "../../support/dates";
import { PASSWORD, type Person, startSeed } from "./_clinic";

it("seeds the leftover and stock alert browser check", { timeout: 300_000 }, async () => {
  const s = await startSeed();
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik Sisa Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const b2 = await s.branch(t, "BDG", "Cabang Bandung");
  const mail = (x: string) => `${x}.sisa@klinik-sintetis.test`;
  const own = await s.person(t, mail("own"), "Ibu Pemilik", ["owner"]);
  const mgr = await s.person(t, mail("mgr"), "Rina Manajer", ["manager"], [b1]);
  const pu = await s.person(t, mail("pu"), "Tono Pembelian", ["purchasing"]);
  const ph = await s.person(t, mail("ph"), "Sari Apoteker", ["pharmacist"], [b1]);
  const ph2 = await s.person(t, mail("ph2"), "Wulan Apoteker", ["pharmacist"], [b2]);
  const nur = await s.person(t, mail("nur"), "Ners Dita", ["nurse"], [b1]);
  const fo = await s.person(t, mail("fo"), "Lina Front Office", ["fo_cashier"], [b1]);

  const item = async (code: string, name: string, unit: string, vial?: string) => {
    const { itemId } = await s.as(own, (db) => publish(db, { kind: "material", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan baru"));
    return (await s.as(ph, (db) => saveItem(db, k(), null, { catalogItemId: itemId, unit, ...(vial ? { vialSize: vial, openedUseHours: 24 } : {}), storage: "ruang", highValue: false, active: true }))).itemId;
  };
  const serum = await item("SP-SER", "Serum Vitamin C", "ml");
  const gel = await item("SP-GEL", "Gel Pendingin", "ml");
  const toxin = await item("SP-TOX", "Toksin Botulinum 100 U", "U", "100");
  const mask = await item("SP-MSK", "Masker Kolagen Wajah", "pcs");
  const costed = (p: Person, itemId: string, batchNo: string, quantity: string, unitCost: number, expiry: string) =>
    s.as(p, (db) => receiveCosted(db, k(), null, { itemId, batchNo, expiry, quantity, reason: "stok_awal", unitCost }));
  await costed(ph, serum, "SRM-A", "120", 4_500, wibDay(12));
  await costed(ph, gel, "GEL-A", "10", 350, wibDay(90));
  await costed(ph, gel, "GEL-B", "500", 350, wibDay(300));
  await costed(ph, toxin, "TOX-A", "300", 25_000, wibDay(200));
  await costed(ph, mask, "MSK-A", "8", 18_000, wibDay(400));
  await costed(ph2, serum, "SRM-Z", "40", 4_700, wibDay(3));
  await costed(ph2, toxin, "TOX-Z", "200", 25_500, wibDay(150));
  await s.as(ph2, (db) => receiveStock(db, k(), null, { itemId: gel, batchNo: "GEL-Z", expiry: wibDay(20), quantity: "60", reason: "stok_awal" }));
  await s.as(ph, (db) => setLevel(db, k(), null, mask, "20", "50"));
  await s.as(ph2, (db) => setLevel(db, k(), null, mask, "10", "30"));

  const store = (await s.h.admin.query(`select id from depots where branch_id = $1 and is_default`, [b1])).rows[0].id as string;
  const room = (await s.as(ph, (db) => createDepot(db, k(), { branchId: null, name: "Ruang Tindakan 1", kind: "ruang" }))).depotId;
  let n = 0;
  const visit = async (name: string) => {
    const pid = (await s.h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1992-04-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`, [t, `RM-000000007${++n}001`.slice(0, 16), name, b1, fo.staffId])).rows[0].id as string;
    return (await s.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b1, pid, fo.staffId])).rows[0].id as string;
  };
  const issued = async (visitId: string, lines: { itemId: string; quantity: string }[]) => {
    const { requestId } = await s.as(nur, (db) => requestMaterials(db, k(), { visitId, roomDepotId: room, lines }));
    await s.as(ph, (db) => issueMaterials(db, k(), requestId, { fromDepotId: store }));
    return requestId;
  };
  const first = await issued(await visit("Ayu Lestari"), [{ itemId: serum, quantity: "10" }, { itemId: gel, quantity: "30" }, { itemId: toxin, quantity: "100" }]);
  await s.as(nur, (db) => consumeMaterials(db, k(), first, [{ itemId: serum, quantity: "6" }, { itemId: gel, quantity: "5" }, { itemId: toxin, quantity: "0" }]));
  const second = await issued(await visit("Bunga Citra"), [{ itemId: gel, quantity: "20" }]);
  await s.as(nur, (db) => consumeMaterials(db, k(), second, [{ itemId: gel, quantity: "12" }]));
  await s.as(nur, (db) => proposeReturn(db, k(), second, { condition: "opened", lines: [{ itemId: gel, quantity: "8" }] }));
  // The rest of a vial the pharmacist already asked to dispose of (it waits for approval): not a leftover to record again.
  const disposed = await issued(await visit("Dewi Anggraini"), [{ itemId: toxin, quantity: "100" }]);
  const lapse = async (vialId: string) => {
    await s.h.admin.query(`alter table opened_vials disable trigger user`);
    await s.h.admin.query(`update opened_vials set opened_at = opened_at - interval '30 hours', use_by = use_by - interval '30 hours' where id = $1`, [vialId]);
    await s.h.admin.query(`alter table opened_vials enable trigger user`);
  };
  const tox = (await s.h.admin.query(`select id from stock_batches where batch_no = 'TOX-A' and tenant_id = $1`, [t])).rows[0].id as string;
  const inRoom = (await s.as(ph, (db) => openVialIn(db, k(), tox, room))).vialId;
  await s.as(nur, (db) => consumeMaterials(db, k(), disposed, [{ itemId: toxin, quantity: "40" }]));
  await lapse(inRoom);
  await s.as(ph, (db) => disposeVial(db, k(), { vialId: inRoom, witnessId: mgr.staffId, reason: "Lewat batas pakai" }));
  const running = await issued(await visit("Citra Dewi"), [{ itemId: serum, quantity: "5" }]);

  // An opened vial past its use-by, in the main store.
  await lapse((await s.as(ph, (db) => openVialIn(db, k(), tox, store))).vialId);
  await runStockAlertScan(s.app);

  const people = { own, mgr, pu, ph, nur, fo };
  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people, requests: { first, second, disposed, running }, branches: { b1, b2 }, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
