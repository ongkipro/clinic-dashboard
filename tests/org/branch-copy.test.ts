// Salin dari cabang (PF-7, 0541): the copy is the ticked parts only, what the branch has stays, a second press copies nothing, a price is the owner's, another clinic's branch is refused.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx, branches: [] } }) }));
process.env.DEPLOY_ENV = "local";
const { CommandError } = await import("../../src/lib/command");
const { publish } = await import("../../src/modules/catalog/catalog");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { branchRooms, createBranch, offeredServices, setHours, setRoomActive, setServices, upsertRoom, weeklyHours } = await import("../../src/modules/org/branches/branches");
const { copyBranch, copyPreview } = await import("../../src/modules/org/branches/copy");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { resolveContext } = await import("../../src/modules/org/identity");
const { copyBranchAction } = await import("../../src/app/(app)/pengaturan/cabang/copy-actions");
const { loadBranch } = await import("../../src/app/(app)/pengaturan/cabang/data");
const { key, packageWorld } = await import("../packages/package-world");
type P = import("../packages/package-world").P;
type Part = import("../../src/modules/org/branches/copy").CopyPart;

let w: Awaited<ReturnType<typeof packageWorld>>;
let AP: P; let from: string; let gel: string; let k = 0;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : String(e)));
const fresh = () => w.as(w.OWN, (db) => createBranch(db, { code: `BR${++k}`, name: `Cabang Baru ${k}`, timezone: "Asia/Jakarta" }));
const copy = (p: P, to: string, parts: Part[], src = from, id = key()) => w.as(p, (db) => copyBranch(db, id, { to, from: src, parts }));
const all: Part[] = ["hours", "rooms", "services", "prices", "stock"];
const state = async (b: string) => ({
  hours: await w.as(w.OWN, (db) => weeklyHours(db, b)), rooms: (await w.as(w.OWN, (db) => branchRooms(db, b))).map((r) => r.name), services: await w.as(w.OWN, (db) => offeredServices(db, b)),
  prices: await sql(`select item_id, price::int from branch_prices where branch_id = $1`, [b]), stock: await sql(`select item_id, min_qty::int as min, target_qty::int as target, updated_as from stock_levels where branch_id = $1`, [b]),
});

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  AP = await w.person(w.A, "admin_pusat");
  from = await fresh();
  await w.as(w.OWN, (db) => setHours(db, from, [{ weekday: 1, opens: "09:00", closes: "17:00" }, { weekday: 6, opens: "10:00", closes: "24:00" }]));
  await w.as(w.OWN, (db) => upsertRoom(db, from, { name: "Ruang Mawar", kind: "treatment", satusehatLocationId: "LOK-1" }));
  await w.as(w.OWN, (db) => upsertRoom(db, from, { name: "Ruang Melati", kind: "consultation" }));
  await w.as(w.OWN, async (db) => setRoomActive(db, await upsertRoom(db, from, { name: "Ruang Lama", kind: "treatment" }), false));
  await w.as(w.OWN, (db) => setServices(db, from, [w.facial, w.laser]));
  await w.as(w.OWN, (db) => db.query(`select branch_price_set($1, $2, 650000, null, 'Kota besar')`, [w.facial, from]));
  const cat = (await w.as(w.OWN, (db) => publish(db, { kind: "material", code: "SAL-GEL" }, { name: "Gel", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  gel = (await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId as string;
  const PUR = await w.person(w.A, "purchasing");
  await w.as(PUR, (db) => db.query(`select stock_level_set($1, $2, 5, 20)`, [from, gel]));
}, 120_000);
afterAll(async () => { await w?.close(); });

describe("Salin dari cabang", () => {
  it("counts what each part would add, and copies only the ticked parts", async () => {
    const to = await fresh();
    expect((await w.as(w.OWN, (db) => copyPreview(db, to))).find((x) => x.id === from)!.parts).toEqual({ hours: { has: 2, adds: 2 }, rooms: { has: 2, adds: 2 }, services: { has: 2, adds: 2 }, prices: { has: 1, adds: 1 }, stock: { has: 1, adds: 1 } });
    expect((await copy(w.OWN, to, ["hours", "rooms"])).result).toEqual({ hours: 2, rooms: 2 });
    expect(await state(to)).toEqual({ hours: [{ weekday: 1, opens: "09:00", closes: "17:00" }, { weekday: 6, opens: "10:00", closes: "24:00" }], rooms: ["Ruang Mawar", "Ruang Melati"], services: [], prices: [], stock: [] });
    expect((await w.as(w.OWN, (db) => branchRooms(db, to))).every((r) => r.satusehatLocationId === null)).toBe(true); // a registration belongs to one room
  });
  it("copies services, prices and stock limits, never stock, staff or devices, and a second press copies nothing", async () => {
    const to = await fresh(), id = key();
    const first = await copy(w.OWN, to, all, from, id);
    expect(first.result).toEqual({ hours: 2, rooms: 2, services: 2, prices: 1, stock: 1 });
    const after = await state(to);
    expect(after).toMatchObject({ prices: [{ item_id: w.facial, price: 650_000 }], stock: [{ item_id: gel, min: 5, target: 20, updated_as: "owner" }] });
    expect(await copy(w.OWN, to, all, from, id)).toEqual({ result: first.result, replayed: true });
    expect((await copy(w.OWN, to, all)).result).toEqual({ hours: 0, rooms: 0, services: 0, prices: 0, stock: 0 });
    expect(await state(to)).toEqual(after);
    for (const table of ["branch_devices", "staff_branches", "stock_movements", "branch_closures"]) expect(await sql(`select 1 from ${table} where branch_id = $1`, [to]), table).toEqual([]);
  });
  it("leaves what the branch already has", async () => {
    const to = await fresh();
    await w.as(w.OWN, (db) => setHours(db, to, [{ weekday: 3, opens: "08:00", closes: "12:00" }]));
    await w.as(w.OWN, (db) => upsertRoom(db, to, { name: "ruang mawar", kind: "pharmacy" }));
    await copy(w.OWN, to, all);
    const s = await state(to);
    expect(s.hours).toEqual([{ weekday: 3, opens: "08:00", closes: "12:00" }]);
    expect(s.rooms.sort()).toEqual(["Ruang Melati", "ruang mawar"]);
  });
  it("lets Admin Pusat copy all but the prices, and refuses everybody else and the other clinic", async () => {
    const to = await fresh();
    expect(await why(copy(AP, to, all))).toBe("ERR_FORBIDDEN");
    expect((await state(to)).rooms).toEqual([]); // nothing half
    expect((await copy(AP, to, ["hours", "rooms", "services", "stock"])).result).toEqual({ hours: 2, rooms: 2, services: 2, stock: 1 });
    for (const p of [w.MGR, w.FO, w.FIN]) expect(await why(copy(p, to, ["hours"])), p.role).toBe("ERR_FORBIDDEN");
    expect(await why(copy(w.OWN, to, ["hours"], w.B.b1))).toBe("ERR_NOT_FOUND");
    expect(await why(copy(w.BOWN, w.B.b1, ["hours"]))).toBe("ERR_NOT_FOUND");
    expect(await why(copy(w.OWN, to, ["hours"], to))).toBe("ERR_NOT_FOUND");
    expect(await why(copy(w.OWN, to, []))).toBe("ERR_INVALID_INPUT");
  });
  it("offers the card while the branch is bare and says in words what was copied", async () => {
    io.ctx = await resolveContext(w.app, w.OWN.acc, { tenantId: w.OWN.tenantId, actingRole: "owner" });
    const to = await fresh();
    const seen = async () => { const d = await loadBranch(to); return d.kind === "ok" ? d.copy.map((c) => c.id) : null; };
    expect(await seen()).toContain(from);
    const c = renderedContext(io.ctx as never), f = new FormData();
    f.set("ctx_t", c.t); f.set("ctx_r", c.r); f.set("ctx_b", c.b); f.set("key", key()); f.set("branch", to); f.set("from", from);
    expect(await copyBranchAction({ n: 2 }, f)).toEqual({ error: "Centang paling sedikit satu bagian.", n: 2 });
    for (const p of all) f.append("part", p);
    expect((await copyBranchAction({}, f)).ok).toMatch(/^Disalin: jam buka \(2 jadwal buka\), ruang \(2 ruang\), layanan \(2 layanan\), harga khusus cabang \(1 harga\), dan batas minimum stok \(1 barang\)\./);
    expect(await seen()).toEqual([]);
  });
});
