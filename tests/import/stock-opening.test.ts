// GAP-07 (HYG-AUDIT-63, R3 money/stock): opening stock (stok awal) from a spreadsheet, against a real database. Every row goes
// through stock_receive_costed with reason stok_awal (Dr inventory / Cr opening balance equity, DEC-143 (1), DEC-161); a product
// without a Master Item is added from the file's unit; one keyed command (a replay receives nothing twice); all rows or none,
// a refused row named by its spreadsheet row; refused once the branch has any other stock movement (stricter rule while DEC-161
// M1 is open); a batch already at the branch is never received again by an import. Roles: pharmacist (its active branch) and
// purchasing; another branch and another tenant are refused. Through the server actions; only the request layer is replaced.
// Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { ActingContext } from "../../src/modules/org/identity";
import { wibDay as day } from "../support/dates";
import { meet } from "../support/held";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { ledgerPostingConsumer } = await import("../../src/modules/accounting/ledger/posting");
const { publish } = await import("../../src/modules/catalog/catalog");
const { ImportRowError } = await import("../../src/modules/import/row-error");
const { applyStockImport, readStockSheet } = await import("../../src/modules/import/stock-opening");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext, STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { receiveFromSupplier, saveSupplier } = await import("../../src/modules/purchasing/suppliers/suppliers");
const { runOutboxBatch } = await import("../../src/workers/outbox");
const { createHarness, testPool } = await import("../rls/harness");
const act = await import("../../src/app/(app)/stok/impor/actions");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "purchasing"];
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let worker: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T; let B: T;
let OWN: P; let PH: P; let PU: P; let BPH: P;
let gel: string;

async function tenant(prefix: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Stok Awal Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br(`${prefix}1`), b2: await br(`${prefix}2`) };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`imps${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Stok Awal ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : t.b1 };
}
const ctxOf = async (p: P): Promise<ActingContext> => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
async function form(p: P, fields: Record<string, string>, stale = false) {
  io.rc = { kind: "ok", active: { context: await ctxOf(p) } };
  const c = renderedContext(await ctxOf(p));
  const f = new FormData();
  f.append("ctx_t", c.t); f.append("ctx_r", stale ? "doctor" : c.r); f.append("ctx_b", c.b);
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
}
const dry = async (p: P, sheet: string, branch = "") => act.dryRunStockAction({}, await form(p, { sheet, branch }));
// The apply form carries what its dry run showed (review m6); by default this file's own dry run as `p`.
type Seen = { rows: number; newItems: number; valueIdr: string };
const seenOf = async (p: P, sheet: string, branch = ""): Promise<Seen> => {
  const d = (await dry(p, sheet, branch)).stock;
  return d ? { rows: d.rows.length, newItems: d.newItems, valueIdr: d.valueIdr } : { rows: 0, newItems: 0, valueIdr: "0" };
};
const apply = async (p: P, sheet: string, key = crypto.randomUUID(), branch = "", seen?: Seen) =>
  act.applyStockAction({}, await form(p, { sheet, key, branch, synthetic: "on", expect: JSON.stringify(seen ?? (await seenOf(p, sheet, branch))) }));
const csv = (...rows: string[]) => ["kode_item,no_batch,kedaluwarsa,jumlah,harga_pokok_satuan,satuan", ...rows].join("\n");
const batchCount = async (t: T, like: string) => (await h.admin.query(`select count(*)::int c from stock_batches where tenant_id = $1 and batch_no like $2`, [t.tenantId, like])).rows[0].c as number;
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "gap07", limit: 200, leaseSeconds: 5 });
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
async function journalOf(batchNo: string): Promise<[string, number, number][]> {
  const src = (await h.admin.query(`select m.source_id from stock_movements m join stock_batches b on b.id = m.batch_id where b.batch_no = $1 and m.kind = 'receive'`, [batchNo])).rows[0].source_id as string;
  const r = await h.admin.query(`select a.key, l.debit::bigint d, l.credit::bigint c from journal_entries e join journal_lines l on l.entry_id = e.id
     join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 order by a.key`, [`stock_receive:${src}`]);
  return r.rows.map((x) => [x.key as string, Number(x.d), Number(x.c)]);
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant("SA");
  B = await tenant("SB");
  OWN = await person(A, "owner");
  PH = await person(A, "pharmacist");
  PU = await person(A, "purchasing");
  BPH = await person(B, "pharmacist");
  const gelCat = (await as(OWN, (db) => publish(db, { kind: "material", code: "GEL-AWAL" }, { name: "Gel Awal", tax_category: "taxable_goods", tax_basis: "Bahan", normal_price: 0 }, "Bahan baru"))).itemId;
  gel = (await as(PH, (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: gelCat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
  // A product with no Master Item yet: the import adds it from the file's unit.
  await as(OWN, (db) => publish(db, { kind: "product", code: "SRM-AWAL" }, { name: "Serum Awal", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 185_000 }, "Produk baru"));
}, 300_000);
afterAll(async () => {
  await worker?.end();
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("GAP-07 opening stock import: dry run, then one keyed apply", () => {
  const FILE = () => csv(`GEL-AWAL,G-1,${day(300)},2.500,40,`, `srm-awal,S-1,${day(400).split("-").reverse().join("/")},24,92.000,pcs`, `SRM-AWAL,S-2,${day(500)},6,92000,`);

  it("the dry run plans without receiving: one new Master Item, the value in whole rupiah", async () => {
    const r = await dry(PH, FILE());
    expect(r.error).toBeUndefined();
    expect(r.stock).toMatchObject({ newItems: 1, valueIdr: String(2500 * 40 + 30 * 92_000) });
    expect(r.stock!.rows.map((x) => [x.rowNo, x.code, x.newItem, x.itemUnit])).toEqual([[2, "GEL-AWAL", false, "ml"], [3, "SRM-AWAL", true, "pcs"], [4, "SRM-AWAL", true, "pcs"]]);
    expect(await batchCount(A, "%")).toBe(0);
  });

  it("apply: every row received as stok_awal at the branch, the product added to Master Item, journal Dr inventory / Cr opening equity", async () => {
    const key = crypto.randomUUID();
    const seen = await seenOf(PH, FILE());
    expect(await apply(PH, FILE(), key, "", seen)).toMatchObject({ ok: "Impor diterapkan: 3 baris stok awal diterima ke 3 batch, 1 item baru di Master Item." });
    const m = (await h.admin.query(`select b.batch_no, m.kind, m.reason, m.source_kind, m.quantity::float q, m.branch_id from stock_movements m join stock_batches b on b.id = m.batch_id
      where m.tenant_id = $1 order by b.batch_no`, [A.tenantId])).rows;
    expect(m).toEqual([
      { batch_no: "G-1", kind: "receive", reason: "stok_awal", source_kind: "stock_receipt", q: 2500, branch_id: A.b1 },
      { batch_no: "S-1", kind: "receive", reason: "stok_awal", source_kind: "stock_receipt", q: 24, branch_id: A.b1 },
      { batch_no: "S-2", kind: "receive", reason: "stok_awal", source_kind: "stock_receipt", q: 6, branch_id: A.b1 },
    ]);
    expect((await h.admin.query(`select s.unit from stock_items s join catalog_items c on c.id = s.catalog_item_id where c.code = 'SRM-AWAL'`)).rows).toEqual([{ unit: "pcs" }]);
    await drain();
    expect(await journalOf("S-1")).toEqual([["inventory", 2_208_000, 0], ["opening_balance_equity", 0, 2_208_000]]);
    expect(await journalOf("G-1")).toEqual([["inventory", 100_000, 0], ["opening_balance_equity", 0, 100_000]]);
    // A replay of the key receives nothing twice.
    expect(await apply(PH, FILE(), key, "", seen)).toMatchObject({ ok: expect.stringMatching(/^Impor ini sudah diterapkan sebelumnya/) });
    expect(await batchCount(A, "%")).toBe(3);
    expect((await h.admin.query(`select count(*)::int c from stock_movements where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(3);
  });

  it("the same file again under a new key: refused row by row (batch_exists), in the dry run and at apply; nothing received", async () => {
    expect((await dry(PH, FILE())).issues!.map((i) => `${i.rowNo}:${i.code}`)).toEqual(["2:batch_exists", "3:batch_exists", "4:batch_exists"]);
    expect(await apply(PH, FILE())).toMatchObject({ error: expect.stringMatching(/^Baris 2: Batch ini sudah ada/) });
    expect((await h.admin.query(`select count(*)::int c from stock_movements where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(3);
  });

  it("opening stock only (stok_awal) keeps the branch open: a second file with other batches is received", async () => {
    expect(await apply(PH, csv(`GEL-AWAL,G-2,${day(300)},10,40,ml`))).toMatchObject({ ok: expect.stringMatching(/1 baris stok awal/) });
  });

  it("all rows or none in SQL: a row refused by stock_receive_costed rolls back the rows before it and names its row", async () => {
    const before = (await h.admin.query(`select count(*)::int c from stock_movements where tenant_id = $1`, [A.tenantId])).rows[0].c;
    const rows = [{ item_id: gel, batch_no: "SQL-1", expiry: day(200), quantity: "1", unit_cost: 10 }, { item_id: gel, batch_no: "SQL-2", expiry: day(-1), quantity: "1", unit_cost: 10 }];
    await expect(as(PH, (db) => db.query(`select stock_opening_import($1, $2::jsonb)`, [A.b1, JSON.stringify(rows)]))).rejects.toThrow(/^ERR_STOCK_UNFIT: row 2: expired$/);
    expect((await h.admin.query(`select count(*)::int c from stock_movements where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(before);
    // The dry run catches an expired batch first.
    expect((await dry(PH, csv(`GEL-AWAL,EXP-1,${day(0)},1,10,`))).issues!.map((i) => i.code)).toEqual(["expired"]);
  });

  it("refused once the branch has another movement (here a supplier receipt at branch 2): dry run, apply and SQL", async () => {
    const sup = (await as(PU, (db) => saveSupplier(db, crypto.randomUUID(), null, { name: "PT Pemasok Awal" }))).supplierId;
    expect(await dry(PU, csv(`GEL-AWAL,B2-0,${day(300)},1,40,`), A.b2)).toMatchObject({ stock: { rows: [expect.anything()] } });
    await as(PU, (db) => receiveFromSupplier(db, crypto.randomUUID(), A.b2, { supplierId: sup, itemId: gel, batchNo: "SUP-B2", expiry: day(300), quantity: "5", unitCost: 40, reason: "penerimaan", deliveryNote: null }));
    expect((await dry(PU, csv(`GEL-AWAL,B2-1,${day(300)},1,40,`), A.b2)).issues!.map((i) => i.code)).toEqual(["opening_closed"]);
    expect(await apply(PU, csv(`GEL-AWAL,B2-1,${day(300)},1,40,`), crypto.randomUUID(), A.b2)).toMatchObject({ error: expect.stringMatching(/^Cabang ini sudah punya mutasi stok/) });
    await expect(as(PU, (db) => db.query(`select stock_opening_import($1, $2::jsonb)`, [A.b2, JSON.stringify([{ item_id: gel, batch_no: "B2-1", expiry: day(300), quantity: "1", unit_cost: 40 }])])))
      .rejects.toThrow(/^ERR_INVALID_INPUT: opening_closed$/);
    expect(await batchCount(A, "B2-%")).toBe(0);
  });
});

describe("GAP-07 opening stock import: review round 2", () => {
  it("M1: 1.000 is a thousand; 1,000 refused and 1,5 sent to manual Stok awal (rows named); never read as 1", async () => {
    // Semicolon file (Indonesian Excel), so a comma stays inside its cell.
    const s = await dry(PH, ["kode_item;no_batch;kedaluwarsa;jumlah;harga_pokok_satuan", `GEL-AWAL;Q-1;${day(300)};1.000;12.500`, `GEL-AWAL;Q-2;${day(300)};1,000;40`, `GEL-AWAL;Q-3;${day(300)};1,5;40`].join("\n"));
    expect(s.issues!.map((i) => `${i.rowNo}:${i.code}`)).toEqual(["3:invalid_quantity", "4:fractional_quantity"]);
    const ok = await dry(PH, ["kode_item;no_batch;kedaluwarsa;jumlah;harga_pokok_satuan", `GEL-AWAL;Q-1;${day(300)};1.000;12.500`].join("\n"));
    expect(ok.stock!.rows[0]).toMatchObject({ quantity: "1000", unitCost: 12_500 });
    expect(ok.stock!.valueIdr).toBe("12500000");
  });

  it("m6: an apply whose plan differs from the confirmed dry run is refused; nothing received", async () => {
    const f = csv(`GEL-AWAL,M6-1,${day(300)},3,40,`);
    expect(await apply(PH, f, crypto.randomUUID(), "", { rows: 1, newItems: 0, valueIdr: "999" }))
      .toMatchObject({ error: "Data sudah berubah sejak uji coba. Jalankan uji coba lagi. Tidak ada yang diimpor." });
    expect(await batchCount(A, "M6-%")).toBe(0);
  });

  it("m1: batch_exists compares typed values (uppercase id, unpadded date name the same batch)", async () => {
    const ex = (await h.admin.query(`select expiry::text e from stock_batches where batch_no = 'G-1'`)).rows[0].e as string;
    const [y, m, d] = ex.split("-");
    const rows = [{ item_id: gel.toUpperCase(), batch_no: "G-1", expiry: `${y}-${Number(m)}-${Number(d)}`, quantity: "1", unit_cost: 40 }];
    await expect(as(PH, (db) => db.query(`select stock_opening_import($1, $2::jsonb)`, [A.b1, JSON.stringify(rows)]))).rejects.toThrow(/^ERR_INVALID_INPUT: row 1: batch_exists$/);
    await expect(as(PH, (db) => db.query(`select stock_opening_import($1, $2::jsonb)`, [A.b1, JSON.stringify([{ ...rows[0], item_id: "bukan-uuid" }])]))).rejects.toThrow(/^ERR_INVALID_INPUT: row 1: item or expiry$/);
  });
});

describe("GAP-07 opening stock import: roles, branches and tenants", () => {
  it("the owner may not import (the stock receivers do); a stale form and a bad key are refused", async () => {
    expect(await dry(OWN, csv(`GEL-AWAL,R-1,${day(300)},1,40,`))).toMatchObject({ error: expect.stringMatching(/^Hanya Apoteker atau Pembelian/) });
    expect(await act.applyStockAction({}, await form(PH, { sheet: csv(`GEL-AWAL,R-1,${day(300)},1,40,`), key: crypto.randomUUID(), synthetic: "on" }, true))).toMatchObject({ error: STALE_CONTEXT });
    expect(await act.applyStockAction({}, await form(PH, { sheet: csv(`GEL-AWAL,R-1,${day(300)},1,40,`), key: "x", synthetic: "on" }))).toMatchObject({ error: expect.stringMatching(/kedaluwarsa/) });
    expect(await act.applyStockAction({}, await form(PH, { sheet: csv(`GEL-AWAL,R-1,${day(300)},1,40,`), key: crypto.randomUUID() }))).toMatchObject({ error: expect.stringMatching(/data contoh/) });
    expect(await batchCount(A, "R-%")).toBe(0);
  });

  it("a pharmacist imports only into its active branch (a posted branch is ignored; SQL refuses another branch)", async () => {
    const r = await dry(PH, csv(`GEL-AWAL,PB-1,${day(300)},1,40,`), A.b2);
    expect(r.stock).toBeTruthy(); // planned at its active branch b1
    await expect(as(PH, (db) => db.query(`select stock_opening_open($1)`, [A.b2]))).rejects.toThrow(/^ERR_FORBIDDEN/);
  });

  it("the same sheet applied twice at the same moment (two keys): the stock comes in once", async () => {
    const rows = (readStockSheet(csv(`GEL-AWAL,TW-1,${day(300)},1,40,`)) as unknown as { rows: never[] }).rows;
    const out = await meet(h.admin, A.tenantId, () => [PU, PU].map((p) => as(p, (db) => applyStockImport(db, crypto.randomUUID(), A.b1, rows, { rows: 1, newItems: 0, valueIdr: "40" })).then(() => "ok", (e) => (e as { code: string }).code)));
    expect(out.filter((x) => x === "ok")).toHaveLength(1);
    expect(out.find((x) => x !== "ok")).toMatch(/^ERR_/); // told, not a crash
    expect(await batchCount(A, "TW-%")).toBe(1);
  });

  it("cross-tenant: A's codes are unknown to B; A's purchasing cannot name B's branch; nothing of B moves", async () => {
    expect((await dry(BPH, csv(`GEL-AWAL,X-1,${day(300)},1,40,ml`))).issues!.map((i) => i.code)).toEqual(["unknown_item"]);
    const rows = (readStockSheet(csv(`GEL-AWAL,X-2,${day(300)},1,40,`)) as unknown as { rows: never[] }).rows;
    const e = await as(PU, (db) => applyStockImport(db, crypto.randomUUID(), B.b1, rows, { rows: 1, newItems: 0, valueIdr: "40" })).catch((x) => x);
    expect(e).toBeInstanceOf(ImportRowError);
    expect((e as InstanceType<typeof ImportRowError>).code).toBe("ERR_NOT_FOUND");
    expect(await dry(PU, csv(`GEL-AWAL,X-2,${day(300)},1,40,`), B.b1)).toMatchObject({ error: expect.stringMatching(/tidak ditemukan/) });
    expect(await batchCount(B, "%")).toBe(0);
  });
});
