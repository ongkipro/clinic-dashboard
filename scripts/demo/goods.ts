// The goods side of the demo clinics that the eight weeks do not hold: Daftar Tunggu Barang, Stok Ruang, Permintaan Barang, testers, batches that stand still, an order with a
// discount and a bonus, supplier accounts, Bayar di Muka, a device head and Racik Persediaan. Called by fill.ts under the same rules: the application's own writers, each as the
// person who does it, and only what is not there yet.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { publish } from "../../src/modules/catalog/catalog.ts";
import { addWaits } from "../../src/modules/inventory/free.ts";
import { setProfile } from "../../src/modules/inventory/groups.ts";
import { decideFormula, makeStock, saveFormula, switchMaking } from "../../src/modules/inventory/making.ts";
import { askGoods } from "../../src/modules/inventory/requests.ts";
import { requestRefill, setRoomLevel } from "../../src/modules/inventory/rooms.ts";
import { setSupply, supplyOf } from "../../src/modules/inventory/run-out.ts";
import { openTester, setKeepOpen } from "../../src/modules/inventory/samples.ts";
import { decideBatch, slowGoods } from "../../src/modules/inventory/slow.ts";
import { saveItem } from "../../src/modules/inventory/stock.ts";
import { advanceOrders, decideAccount, proposeAccount } from "../../src/modules/purchasing/accounts.ts";
import { receiveGoods, recordPayment, savePurchaseOrder, sendPurchaseOrder } from "../../src/modules/purchasing/payables/payables.ts";
import { installHead } from "../../src/modules/safety/device-life.ts";

export type GoodsWho = "owner" | "finance" | "frontOffice" | "pharmacist" | "purchasing" | "nurse";
export type GoodsFill = { suppliers: number; accounts: number; advances: number; orders: number; levels: number; refills: number; requests: number; waits: number; testers: number; decisions: number; heads: number; makings: number };
export const noGoods = (): GoodsFill => ({ suppliers: 0, accounts: 0, advances: 0, orders: 0, levels: 0, refills: 0, requests: 0, waits: 0, testers: 0, decisions: 0, heads: 0, makings: 0 });
type Tools = {
  as: <R>(who: GoodsWho, fn: (db: pg.PoolClient) => Promise<R>, branchId?: string) => Promise<R>;
  rows: <T extends pg.QueryResultRow>(sql: string, args: unknown[]) => Promise<T[]>;
  tenantId: string; kemang: string; menteng: string; today: string; skipped: string[];
};
const key = () => randomUUID();

export async function fillGoods({ as, rows, tenantId, kemang, menteng, today, skipped }: Tools): Promise<GoodsFill> {
  const out = noGoods();
  const later = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const none = async (table: string) => !(await rows(`select 1 from ${table} where tenant_id = $1 limit 1`, [tenantId])).length;
  const goods = new Map((await rows<{ code: string; id: string }>(`select c.code, s.id from stock_items s join catalog_items c on c.id = s.catalog_item_id where s.tenant_id = $1`, [tenantId])).map((r) => [r.code, r.id]));
  const suppliers = await rows<{ id: string; name: string }>(`select id, name from suppliers where tenant_id = $1 and active order by created_at, id`, [tenantId]);
  const [main, second] = [suppliers.find((s) => !s.name.startsWith("CV Sarana")), suppliers.find((s) => s.name.startsWith("CV Sarana"))];
  if (!main || !second || ["MAT-GAUZE", "MAT-GEL", "PRD-MOIST-C", "PRD-NIACIN", "PRD-TONER-P", "PRD-LIP-BALM", "OBT-TRET"].some((c) => !goods.has(c))) {
    skipped.push("goods: the suppliers or items of the eight weeks are not in this demo");
    return out;
  }
  const item = (code: string) => goods.get(code)!;
  const depot = async (branch: string, kind: "gudang" | "ruang") => (await rows<{ id: string }>(`select id from depots where tenant_id = $1 and branch_id = $2 and ${kind === "ruang" ? "kind = 'ruang'" : "is_default"} and active limit 1`, [tenantId, branch]))[0].id;

  // ── Pemasok ── how long an order takes, how early goods can go back, and where they are paid: one account checked by a second person, one still waiting
  for (const [s, weeks, back] of [[main, 1, 90], [second, 2, 180]] as const) {
    if ((await as("purchasing", (db) => supplyOf(db, s.id))).delivery_weeks !== null) continue;
    await as("purchasing", (db) => setSupply(db, s.id, weeks, back));
    out.suppliers++;
  }
  if (await none("supplier_accounts")) {
    const { accountId } = await as("purchasing", (db) => proposeAccount(db, key(), main.id, { bank: "Bank Contoh A", number: "0000001234", holder: main.name }));
    await as("finance", (db) => decideAccount(db, key(), accountId, "approve", "Dicocokkan dengan surat pemasok"));
    await as("purchasing", (db) => proposeAccount(db, key(), second.id, { bank: "Bank Contoh B", number: "0000005678901", holder: second.name, note: "Dikirim lewat email pemasok" }));
    out.accounts = 2;
  }

  // ── PO ── a discount per line and two tubes free with it
  const bonus = "Diskon dan bonus bulan ini";
  if (!(await rows(`select 1 from purchase_orders where tenant_id = $1 and note = $2`, [tenantId, bonus])).length) {
    const { poId } = await as("purchasing", async (db) => {
      const po = await savePurchaseOrder(db, key(), null, { supplierId: main.id, branchId: kemang, expectedDate: today, note: bonus, lines: [{ itemId: item("PRD-TONER-P"), quantity: "12", unitPrice: 80_000, discountPct: "10" }] });
      await sendPurchaseOrder(db, key(), po.poId);
      return po;
    }, kemang);
    await as("pharmacist", (db) => receiveGoods(db, key(), kemang, { supplierId: main.id, poId, deliveryNote: "SJ-DEMO-BONUS", lines: [
      { itemId: item("PRD-TONER-P"), batchNo: "TON-BONUS", expiry: later(400), quantity: "12", unitCost: 72_000 }, { itemId: item("PRD-LIP-BALM"), batchNo: "LIP-BONUS", expiry: later(300), quantity: "2", bonus: true },
    ] }), kemang);
    out.orders++;
  }
  // ── Bayar di Muka ── for the gauze of the order that came only in part
  if (!(await rows(`select 1 from supplier_payments where tenant_id = $1 and po_id is not null`, [tenantId])).length) {
    const order = (await as("finance", (db) => advanceOrders(db, kemang))).find((o) => !o.blocked && o.left > 0 && o.supplier_id === second.id);
    if (!order) skipped.push("advance: no order with goods to come in this demo");
    else {
      await as("finance", (db) => recordPayment(db, key(), kemang, { supplierId: second.id, amount: Math.min(150_000, order.left), method: "bank_transfer", paidOn: today, reference: "TRF-MUKA-01", poId: order.id }));
      out.advances++;
    }
  }

  // ── Stok Ruang ── the level of the treatment room, and what the nurse asks for this morning
  const room = await depot(kemang, "ruang");
  if (await none("room_levels"))
    for (const [code, par] of [["MAT-GAUZE", "150"], ["MAT-GEL", "800"]] as const) {
      await as("pharmacist", (db) => setRoomLevel(db, key(), room, item(code), par), kemang);
      out.levels++;
    }
  if (await none("room_refills")) {
    await as("nurse", (db) => requestRefill(db, key(), room, { lines: [{ itemId: item("MAT-GAUZE"), quantity: "50" }], note: "Untuk jadwal sore" }), kemang);
    out.refills++;
  }

  // ── Permintaan Barang ── Menteng asks Kemang
  if (await none("goods_requests")) {
    await as("pharmacist", (db) => askGoods(db, key(), { toBranchId: kemang, neededBy: later(2), note: "Menipis di Menteng", lines: [{ itemId: item("PRD-NIACIN"), quantity: "3" }, { itemId: item("MAT-GAUZE"), quantity: "100" }] }), menteng);
    out.requests++;
  }

  // ── Kabari Saat Ada ── a new product that has not come yet, and the patient who wants it
  if (!goods.has("PRD-EYE-PEP")) {
    const pub = await as("owner", (db) => publish(db, { kind: "product", code: "PRD-EYE-PEP" }, { name: "Peptide Eye Cream", tax_category: "taxable_goods", tax_basis: "Kosmetik", normal_price: 210_000 }, "Produk baru"));
    await as("pharmacist", (db) => saveItem(db, key(), null, { catalogItemId: pub.itemId, unit: "tube", storage: "ruang", highValue: false, active: true }), kemang);
    const [who] = await rows<{ id: string }>(`select id from patients where tenant_id = $1 and full_name = 'Olivia Tanuwijaya'`, [tenantId]);
    if (who) out.waits += (await as("frontOffice", (db) => addWaits(db, key(), who.id, [{ itemId: pub.itemId, quantity: 1 }]), kemang)).added!;
  }

  // ── Tester and Lambat dan Hampir Kedaluwarsa ──
  if (await none("stock_testers")) {
    await as("pharmacist", (db) => setKeepOpen(db, key(), item("PRD-MOIST-C"), 6), kemang);
    const [b] = await rows<{ id: string }>(`select b.id from stock_batches b join batch_holdings h on h.batch_id = b.id where b.item_id = $1 and h.depot_id = $2 and h.quantity >= 2 and b.expiry > $3 order by b.expiry limit 1`, [item("PRD-MOIST-C"), await depot(kemang, "gudang"), later(200)]);
    const [bc] = await rows<{ id: string }>(`select s.id from staff s join memberships m on m.id = s.membership_id join auth_user a on a.id = m.account_id where s.tenant_id = $1 and a.email = 'bc.demo@klinik-estetika.test'`, [tenantId]);
    if (!b || !bc) skipped.push("tester: no batch for it in this demo");
    else {
      await as("pharmacist", async (db) => openTester(db, key(), { batchId: b.id, depotId: (await db.query<{ id: string }>(`select id from depots where branch_id = $1 and is_default`, [kemang])).rows[0].id, usedBy: bc.id, note: "Meja konsultasi" }), kemang);
      out.testers++;
    }
  }
  if (await none("stock_batch_decisions")) {
    const row = (await as("pharmacist", (db) => slowGoods(db, kemang), kemang)).rows.find((r) => r.cosmetic) ?? null;
    if (row) {
      await as("pharmacist", (db) => decideBatch(db, key(), { batchId: row.batch_id, action: "promo", until: later(30), note: "Tawarkan bersama facial" }), kemang);
      out.decisions++;
    }
  }

  // ── Kartu Alat ── the handpiece of the laser; its shots are counted from the signed sessions
  if (await none("device_heads")) {
    const [laser] = await rows<{ id: string }>(`select id from branch_devices where tenant_id = $1 and branch_id = $2 and label = 'Pico Laser Kemang 01'`, [tenantId, kemang]);
    if (laser) {
      await as("nurse", (db) => installHead(db, key(), kemang, { deviceId: laser.id, name: "Handpiece Zoom", serialNo: "HP-DEMO-01", ratedShots: 2_000_000, startShots: 1_850_000, installedOn: today }), kemang);
      out.heads++;
    }
  }

  // ── Racik Persediaan ── a cream of the clinic: tretinoin cream diluted with the moisturiser, a few pots for the prescriptions of this week
  if (await none("stock_making_switches")) {
    await as("owner", (db) => switchMaking(db, key(), true, "Demo: fasilitas dan izin dianggap ada"));
    const pub = await as("owner", (db) => publish(db, { kind: "product", code: "RCK-MALAM" }, { name: "Krim Malam Racikan", tax_category: "taxable_goods", tax_basis: "Racikan klinik", normal_price: 135_000 }, "Racikan klinik"));
    const { itemId } = await as("pharmacist", (db) => saveItem(db, key(), null, { catalogItemId: pub.itemId, unit: "pot", storage: "ruang", highValue: false, active: true }), kemang);
    await as("pharmacist", async (db) => {
      await setProfile(db, key(), itemId, { group: "compounded" });
      const { formulaId } = await saveFormula(db, key(), null, { itemId, form: "setengah_padat", yield: "6", steps: "Timbang kedua krim. Campur sedikit demi sedikit sampai rata, lalu isi ke pot tertutup 15 g.", useByDays: 30, reason: null, storage: "ruang", ingredients: [
        { itemId: item("OBT-TRET"), quantity: "2" }, { itemId: item("PRD-MOIST-C"), quantity: "1" }, { name: "Pot 15 g", unit: "pcs", quantity: "6" }] });
      await decideFormula(db, key(), formulaId, "release");
      await makeStock(db, key(), formulaId, { quantity: "6", depotId: (await db.query<{ id: string }>(`select id from depots where branch_id = $1 and is_default`, [kemang])).rows[0].id, overWeek: true });
    }, kemang);
    out.makings++;
  }
  return out;
}
