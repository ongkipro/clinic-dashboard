// Under a notice about a product or a device stands its name, so seven "Izin edar produk hampir habis" are told apart (request-lines.ts).
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Notification } from "../../src/modules/notifications/notifications";
import { runStockAlertScan } from "../../src/modules/inventory/alerts/alerts";
import { setLevel } from "../../src/modules/inventory/stock";
import { list } from "../../src/modules/notifications/notifications";
import { day, type GoodsWorld, goodsWorld, key, type Person, receiveStock } from "../support/goods-world";

vi.mock("server-only", () => ({}));
const { requestLines } = await import("../../src/app/(app)/saya/notifikasi/request-lines");

let w: GoodsWorld;
beforeAll(async () => { w = await goodsWorld("Nama Barang"); }, 300_000);
afterAll(async () => { await w?.close(); });

const notice = (subjectKind: string, subjectId: string) => ({ id: `n-${subjectId}`, type: "test_alert", subjectKind, subjectId, branchId: w.b1, open: true }) as unknown as Notification;
const lines = (p: Person, rows: Notification[]) => w.as(p, async (db) => [...(await requestLines(db, rows, p.role)).values()]);

it("names the product and the device; another clinic's, an unknown one and another kind have no line", async () => {
  const item = await w.item("product", "NM1");
  const device = async (tenant: string, branch: string) =>
    (await w.h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'laser', 'Laser Ruang 1') returning id`, [tenant, branch])).rows[0].id as string;
  const own = await device(w.tenantId, w.b1), foreign = await device(w.other.tenantId, w.other.b1);
  const rows = [notice("stock_item", item.id), notice("branch_device", own)];
  expect(await lines(w.PH, rows)).toEqual([item.name, "Laser Ruang 1"]);
  expect(await lines(w.PH, [notice("branch_device", foreign), notice("stock_item", crypto.randomUUID()), notice("visit", item.id)])).toEqual([]);
  expect(await lines(w.other.PH, rows)).toEqual([]);
});

it("a stock notice names its product and batch, only to who got the notice (0626)", async () => {
  const [low, old] = [await w.item("product", "NM2"), await w.item("product", "NM3")];
  await w.as(w.PH, (db) => receiveStock(db, key(), null, { itemId: old.id, batchNo: "BT-77", expiry: day(20), quantity: "5", reason: "stok_awal" }));
  await w.as(w.PH, (db) => receiveStock(db, key(), null, { itemId: low.id, batchNo: "BT-78", expiry: day(400), quantity: "1", reason: "stok_awal" }));
  await w.as(w.PH, (db) => setLevel(db, key(), null, low.id, "5", "10"));
  await runStockAlertScan(w.app);
  const mine = (p: Person) => w.as(p, async (db) => (await list(db, { limit: 200 })).filter((n) => n.subjectKind === "stock_alert"));
  const seen = async (p: Person, rows: Notification[]) => (await lines(p, rows)).sort();
  const got = await mine(w.PH);
  const dated = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${day(20)}T00:00:00Z`));
  expect(await seen(w.PH, got)).toEqual([low.name, `${old.name} · Batch BT-77 · kedaluwarsa ${dated}`]);
  expect(await seen(w.PUR, await mine(w.PUR))).toEqual([low.name]); // purchasing is told of low stock only
  // handed somebody else's notices: another branch, a role that was not told, another clinic
  for (const p of [w.PH2, w.NUR, w.FO, w.other.PH]) { expect(await mine(p), p.role).toEqual([]); expect(await seen(p, got), p.role).toEqual([]); }
  expect(await seen(w.PUR, got)).toEqual([]);
  await expect(w.as(w.PH, (db) => db.query(`select * from stock_alerts`))).rejects.toMatchObject({ code: "42501" }); // the table itself stays closed
});
