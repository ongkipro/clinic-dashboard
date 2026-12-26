// The life of a device (GF-6, 0515): the count of a head comes from the sessions and follows their corrections, a swap keeps the old one, the manager is told once at 10 percent; the machine's
// counter needs a reason for a difference; repair details link an expense of the own branch only; a move closes the old card; the price is for owner and finance. Synthetic data.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordExpense, saveExpenseCategory } from "../../src/modules/expenses/expenses";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { deviceLife, deviceLives, devicePrices, type Head, type HeadInput, installHead, moveDevice, noteRepair, readCounter, removeHead, repairFile, sendToService, setDevicePrice } from "../../src/modules/safety/device-life";
import { deviceCard, reportDevice, saveDeviceCard } from "../../src/modules/safety/devices";
import { headFacts } from "../../src/app/(app)/logbook/alat/parts";
import { recordEntry } from "../../src/modules/safety/safety";
import { endOutage } from "../../src/modules/scheduling/outages/outages";
import { day, type GoodsWorld, goodsWorld, key, type Person, why } from "../support/goods-world";

let w: GoodsWorld, version: string, category: string, n = 0;
const device = async (type = "laser", branch = w.b1, tenant = w.tenantId) => (await w.h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, $3, $4) returning id`, [tenant, branch, type, `Alat Uji ${++n}`])).rows[0].id as string;
const life = (d: string, p: Person = w.MGR) => w.as(p, (db) => deviceLife(db, d));
const head = (d: string, over: Partial<HeadInput> = {}, p: Person = w.NUR, k = key()) => w.as(p, (db) => installHead(db, k, p.branch ?? w.b1, { deviceId: d, name: "Handpiece 1064", ratedShots: 1000, installedOn: day(-3), ...over }));
/** a finished session of an hour ago with this many shots; `corrects` stands in front of an earlier line of the same session */
async function fire(d: string, shots: number, o: { kartrid?: string; corrects?: { line: string; execution: string } } = {}) {
  const execution = o.corrects?.execution ?? (await w.h.admin.query(`select id from treatment_executions where plan_item_id = $1`, [(await w.performed(version)).planItem])).rows[0].id as string;
  const [{ id }] = await (async () => { // the guards of the session are not what is tested here, the trigger of the heads is
    await w.h.admin.query(`alter table treatment_device_lines disable trigger user`);
    await w.h.admin.query(`alter table treatment_device_lines enable trigger treatment_device_lines_heads`);
    try {
      return (await w.h.admin.query(`insert into treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, fields, shots, corrects, recorded_by, recorded_as) values ($1, $2, $3, $4, 'Wajah', '12 J', $5, $6, $7, $8, 'nurse') returning id`,
        [w.tenantId, w.b1, execution, d, JSON.stringify(o.kartrid ? { kartrid: o.kartrid } : {}), shots, o.corrects?.line ?? null, w.NUR.staffId])).rows as { id: string }[];
    } finally { await w.h.admin.query(`alter table treatment_device_lines enable trigger user`); }
  })();
  return { line: id, execution };
}
const told = async (p: Person, d: string) => (await w.as(p, (db) => notifications(db))).filter((x) => x.subjectId === d).map((x) => x.type as string);
beforeAll(async () => {
  w = await goodsWorld("Umur Alat");
  version = (await w.item("product", "ALAT1")).version;
  category = (await w.as(w.OWN, (db) => saveExpenseCategory(db, key(), null, { name: "Servis alat" }))).categoryId;
}, 300_000);
afterAll(async () => { await w?.close(); });

describe("heads and cartridges", () => {
  it("counts the shots of the sessions, and the correction of a session corrects the count", async () => {
    const d = await device(); await head(d, { startShots: 100 });
    const a = await fire(d, 250); await fire(d, 50);
    expect((await life(d)).heads[0]).toMatchObject({ used: 400, rated: 1000, low: false });
    await fire(d, 200, { corrects: a });
    expect((await life(d)).heads[0].used).toBe(350);
  });
  it("tells the manager once when 10 percent is left; the swap closes the head and keeps its history", async () => {
    const d = await device(); const { headId } = await head(d);
    await fire(d, 899); expect(await told(w.MGR, d)).toEqual([]);
    await fire(d, 1); await fire(d, 20);
    expect(await told(w.MGR, d)).toEqual(["device_head_low"]);
    expect(await told(w.MGR2, d)).toEqual([]);
    expect((await w.as(w.NUR, (db) => deviceLives(db, w.b1)))[d]).toMatchObject({ low: true, left: 80 });
    await head(d, { name: "Handpiece baru", installedOn: day(0), replaces: headId });
    const h = (await life(d)).heads;
    expect(h.find((x) => x.id === headId)).toMatchObject({ used: 920, removed_reason: "Diganti" });
    expect(h.find((x) => x.id !== headId)).toMatchObject({ name: "Handpiece baru", used: 0, removed_at: null });
    expect(await why(head(d, { replaces: headId }))).toBe("ERR_VERSION_CONFLICT:head_removed");
  });
  it("HIFU: lines go to the cartridge of the size in the session; a size nobody has stays visible", async () => {
    const d = await device("hifu"); const a = await head(d, { name: "4,5 mm", sizeMm: "4.5" }), b = await head(d, { name: "3 mm", sizeMm: "3.0" });
    await fire(d, 120, { kartrid: "4.5" }); await fire(d, 80, { kartrid: "3.0" }); await fire(d, 30, { kartrid: "1.5" });
    const l = await life(d);
    expect([l.heads.find((x) => x.id === a.headId)!.used, l.heads.find((x) => x.id === b.headId)!.used, l.loose]).toEqual([120, 80, 30]);
  });
  it("the machine's counter: a difference needs a reason, a session in between stops it, the count goes on from the machine", async () => {
    const d = await device(); const { headId } = await head(d); await fire(d, 100);
    const read = (machine: number, seen: number, reason: string | null) => w.as(w.NUR, (db) => readCounter(db, key(), w.b1, { headId, machine, seen, reason }));
    expect(await why(read(130, 100, null))).toBe("ERR_INVALID_INPUT:counter_reason");
    expect(await why(read(130, 90, "uji tembak"))).toBe("ERR_VERSION_CONFLICT:count_changed");
    expect(await why(read(130, 100, "uji tembak teknisi"))).toBe("ok");
    await fire(d, 10);
    expect((await life(d)).heads[0]).toMatchObject({ used: 140, reading: { machine: 130, counted: 100, reason: "uji tembak teknisi" } });
  });
  it("the day a head was put on is the day at its branch, also for an earlier day and just after midnight", () => {
    const head = { size_mm: null, serial_no: null, batch_no: null, installed_by: "Ns. Rara" } as never as Head;
    const on = (at: string, tz: string) => headFacts({ ...head, installed_at: at }, tz);
    expect(on("2026-12-19T17:00:00+00:00", "Asia/Jakarta")).toBe("dipasang 20 Des 2026 oleh Ns. Rara"); // 20 Dec 00.00 WIB
    expect(on("2026-12-19T15:00:00+00:00", "Asia/Jayapura")).toBe("dipasang 20 Des 2026 oleh Ns. Rara");
    expect(on("2026-12-26T19:34:00+00:00", "Asia/Jakarta")).toBe("dipasang 27 Des 2026 oleh Ns. Rara");
  });
  it("double press puts on one head; wrong date, wrong role, other branch and other clinic are refused; taking off needs a reason", async () => {
    const d = await device(), k = key();
    const one = await head(d, {}, w.NUR, k), two = await head(d, {}, w.NUR, k);
    expect([two.headId, two.replayed, (await life(d)).heads.length]).toEqual([one.headId, true, 1]);
    expect(await why(head(d, { installedOn: day(1) }))).toBe("ERR_INVALID_INPUT:installed_on");
    expect(await why(head(d, {}, w.PH))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(head(d, {}, w.NUR2))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(head(d, {}, w.other.NUR))).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN)/);
    const off = (reason: string) => w.as(w.NUR, (db) => removeHead(db, key(), w.b1, one.headId, reason));
    expect(await why(off(" "))).toMatch(/^ERR_INVALID_INPUT/);
    expect(await why(off("retak"))).toBe("ok");
    expect(await why(w.h.admin.query(`delete from device_heads where id = $1`, [one.headId]))).toMatch(/^raw:42501/);
  });
});
describe("repair and service", () => {
  it("parts, expense and paper beside the entry; an expense of another branch and a nurse are refused", async () => {
    const d = await device();
    const { entryId } = await w.as(w.MGR, (db) => recordEntry(db, key(), w.b1, { kind: "maintenance", performedOn: day(0), deviceId: d, result: "ok", performerName: "Vendor" }));
    const spend = (branch: string) => w.as(w.FIN, (db) => recordExpense(db, key(), branch, { categoryId: category, businessDate: day(0), amount: 750_000, funding: "unpaid", description: "Ganti lampu", supplierId: w.supplier } as never)).then((x) => x.expenseId as string);
    const note = (x: Partial<Parameters<typeof noteRepair>[3]>, p: Person = w.MGR) => w.as(p, (db) => noteRepair(db, key(), w.b1, { entryId, ...x }));
    expect(await why(note({}))).toBe("ERR_INVALID_INPUT:repair_empty");
    expect(await why(note({ expenseId: await spend(w.b2) }))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(note({ parts: "lampu" }, w.NUR))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(note({ parts: "lampu", file: { name: "nota.pdf", content: Buffer.from("bukan pdf") } }))).toMatch(/^ERR_INVALID_INPUT/);
    await note({ parts: "lampu flash", expenseId: await spend(w.b1), file: { name: "nota.pdf", content: Buffer.from("%PDF-1.4\n%%EOF\n") } });
    const r = (await life(d)).repairs[entryId];
    expect(r).toMatchObject({ parts: "lampu flash", cost: 750_000 });
    expect((await life(d, w.NUR)).repairs[entryId].cost).toBeNull();
    expect((await w.as(w.MGR, (db) => repairFile(db, r.file_id!))).fileName).toBe("nota.pdf");
    expect(await why(w.as(w.NUR, (db) => repairFile(db, r.file_id!)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.other.MGR, (db) => repairFile(db, r.file_id!)))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("away for service until it is back", async () => {
    const d = await device();
    await w.as(w.MGR, (db) => sendToService(db, key(), { branchId: w.b1, deviceId: d, who: "PT Servis Uji", back: day(5) }));
    const { trip } = await life(d);
    expect(trip!.note).toBe("Dibawa servis: PT Servis Uji");
    expect((await w.as(w.NUR, (db) => deviceLives(db, w.b1)))[d].out).toBe(true);
    expect(await why(w.as(w.OWN, (db) => moveDevice(db, key(), { deviceId: d, toBranchId: w.b2, reason: "dipakai bergantian" })))).toBe("ERR_VERSION_CONFLICT:device_not_ready");
    await w.as(w.MGR, (db) => endOutage(db, key(), trip!.id, w.b1));
    expect((await life(d)).trip).toBeNull();
  });
});
describe("move and price", () => {
  const move = (d: string, p: Person = w.OWN, to = w.b2, k = key()) => w.as(p, (db) => moveDevice(db, k, { deviceId: d, toBranchId: to, reason: "dipakai bergantian" }));
  it("the old card closes, card and head go along with the count, the other manager is told; double press moves once", async () => {
    const d = await device(), k = key(); await head(d); await fire(d, 300);
    await w.as(w.MGR, (db) => saveDeviceCard(db, key(), w.b1, { deviceId: d, version: 0, serialNo: "SN-1" }));
    await w.as(w.FIN, (db) => setDevicePrice(db, key(), d, { price: 350_000_000, installment: 12_500_000, installmentDay: 10, installmentUntil: day(200) }));
    const a = await move(d, w.OWN, w.b2, k), b = await move(d, w.OWN, w.b2, k);
    expect([b.deviceId, b.replayed]).toEqual([a.deviceId, true]);
    const [old, now] = [await w.as(w.OWN, (db) => deviceCard(db, d)), await w.as(w.OWN, (db) => deviceCard(db, a.deviceId))];
    expect([old.device.active, now.device.active, now.device.branch_id, now.device.card?.serial_no]).toEqual([false, true, w.b2, "SN-1"]);
    expect((await life(a.deviceId, w.OWN)).heads.find((x) => !x.removed_at)).toMatchObject({ used: 300, rated: 1000 });
    expect(await told(w.MGR2, a.deviceId)).toEqual(["device_arrived"]);
    expect(await why(move(d))).toBe("ERR_VERSION_CONFLICT:device_inactive");
    expect((await w.as(w.FIN, (db) => devicePrices(db))).filter((x) => x.price === 350_000_000).map((x) => x.id)).toEqual([a.deviceId]);
  });
  it("refused: a nurse, the manager of another branch, another clinic, the same branch, a broken device", async () => {
    const d = await device();
    expect(await why(move(d, w.NUR))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(move(d, w.MGR2))).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    expect(await why(move(d, w.other.OWN))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(move(d, w.OWN, w.other.b1))).toBe("ERR_INVALID_INPUT:to_branch");
    expect(await why(move(d, w.OWN, w.b1))).toBe("ERR_INVALID_INPUT:to_branch");
    const held = await device(), [{ id: appointment }] = await w.raw<{ id: string }>(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
      values ($1, $2, $3, $4, $5, now() + interval '1 day', now() + interval '25 hours', 'booked', 'phone', $5, 'fo_cashier') returning id`, [w.tenantId, w.b1, w.patients[0], version, w.NUR.staffId]);
    await w.raw(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, 'device', $4, now() + interval '1 day', now() + interval '25 hours')`, [w.tenantId, w.b1, appointment, held]);
    expect(await why(move(held))).toBe("ERR_VERSION_CONFLICT:device_booked");
    await w.as(w.NUR, (db) => reportDevice(db, key(), w.b1, { deviceId: d, usable: false, problem: "Layar mati" }));
    expect(await why(move(d))).toBe("ERR_VERSION_CONFLICT:device_not_ready");
  });
  it("the price: owner and finance only, every change is kept", async () => {
    const d = await device();
    const set = (p: Person, price: number | null, inst: number | null = null) => w.as(p, (db) => setDevicePrice(db, key(), d, { price, installment: inst, installmentDay: inst ? 10 : null, installmentUntil: inst ? day(100) : null }));
    for (const p of [w.MGR, w.NUR, w.PUR]) { expect(await why(set(p, 1000))).toMatch(/^ERR_FORBIDDEN/); expect(await why(w.as(p, (db) => devicePrices(db)))).toMatch(/^ERR_FORBIDDEN/); }
    expect(await why(set(w.other.OWN, 1000))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(set(w.FIN, 0))).toBe("ERR_INVALID_INPUT:device_price");
    await set(w.FIN, 200_000_000, 5_000_000); await set(w.OWN, 210_000_000);
    expect((await w.as(w.FIN, (db) => devicePrices(db))).find((x) => x.id === d)).toMatchObject({ price: 210_000_000, installment: null, running: false });
    expect((await w.h.admin.query(`select count(*)::int as n from device_prices where device_id = $1`, [d])).rows[0].n).toBe(2);
    expect(JSON.stringify(await life(d))).not.toContain("210000000");
  });
});
