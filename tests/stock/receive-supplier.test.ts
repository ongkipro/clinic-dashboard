// DEC-145 (4) (owner 2026-12-02; BILL-34, docs/spec/11 posting table "Goods receipt … Cr GRNI — always"): Stok › Terima
// Stok with Asal "Penerimaan" names its supplier and unit cost and is recorded as a direct supplier receipt
// (goods_receipt_submit, as Pembelian ▸ Terima Barang), so it credits GRNI that the supplier invoice clears; a Penerimaan without a supplier or a unit cost is
// refused and writes nothing; Stok awal is unchanged (no supplier, opening balance equity). Through the server action
// against a real database; only the request layer is replaced (requestContext, appPool). Another tenant's supplier and
// another tenant's receiver are refused. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { ActingContext } from "../../src/modules/org/identity";
import { wibDay as day } from "../support/dates";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { ledgerPostingConsumer } = await import("../../src/modules/accounting/ledger/posting");
const { publish } = await import("../../src/modules/catalog/catalog");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext, STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { saveSupplier } = await import("../../src/modules/purchasing/suppliers/suppliers");
const { runOutboxBatch } = await import("../../src/workers/outbox");
const { createHarness, testPool } = await import("../rls/harness");
const stok = await import("../../src/app/(app)/stok/actions");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "purchasing"];
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let worker: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T; let B: T;
let PH: P; let PU: P; let BPH: P;
let gel: string; let SUP: string; let BSUP: string;
let fresh: string;

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Penerimaan Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'P1', 'P1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`pnr${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Penerimaan ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : t.b1 };
}
const ctxOf = async (p: P): Promise<ActingContext> => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
// The Terima Stok form as rendered for `p` on item `item` of branch `branch`.
async function receive(p: P, fields: Record<string, string>, opts: { item?: string; branch?: string; stale?: boolean; prev?: { n?: number } } = {}) {
  io.rc = { kind: "ok", active: { context: await ctxOf(p) } };
  const c = renderedContext(await ctxOf(p));
  const f = new FormData();
  f.append("ctx_t", c.t); f.append("ctx_r", opts.stale ? "owner" : c.r); f.append("ctx_b", c.b);
  f.append("key", fields.key ?? crypto.randomUUID());
  f.append("item", opts.item ?? (fields.reason === "stok_awal" ? fresh : gel)); // opening stock only before the item moved (0217)
  f.append("branch", opts.branch ?? A.b1);
  f.append("expiry", day(200));
  if (!("quantity" in fields)) f.append("quantity", "5");
  for (const [k, v] of Object.entries(fields)) if (k !== "key") f.append(k, v);
  return stok.receiveAction(opts.prev ?? {}, f);
}
const batches = async (batchNo: string) => (await h.admin.query(`select count(*)::int c from stock_batches where batch_no = $1`, [batchNo])).rows[0].c as number;
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "dec145", limit: 200, leaseSeconds: 5 });
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
// The journal lines of the receipt into batch `batchNo` (posting key stock_receive:<source of its receive movement>).
async function journalOf(batchNo: string): Promise<[string, number, number][]> {
  const src = (await h.admin.query(`select m.source_id from stock_movements m join stock_batches b on b.id = m.batch_id where b.batch_no = $1 and m.kind = 'receive'`, [batchNo])).rows[0].source_id as string;
  const r = await h.admin.query(`select a.key, l.debit::bigint d, l.credit::bigint c from journal_entries e join journal_lines l on l.entry_id = e.id
     join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 or e.posting_key = (select 'goods_received:' || r.source_id from supplier_receipts r where r.id = $2) order by a.key`, [`stock_receive:${src}`, src]);
  return r.rows.map((x) => [x.key as string, Number(x.d), Number(x.c)]);
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant();
  B = await tenant();
  const OWN = await person(A, "owner");
  PH = await person(A, "pharmacist");
  PU = await person(A, "purchasing");
  const BOWN = await person(B, "owner");
  BPH = await person(B, "pharmacist");
  const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "PNR-GEL" }, { name: "Gel Penerimaan", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  gel = (await as(PH, (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: cat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
  const cat2 = (await as(OWN, (db) => publish(db, { kind: "material", code: "PNR-AWL" }, { name: "Gel Stok Awal", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  fresh = (await as(PH, (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: cat2, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
  SUP = (await as(PU, (db) => saveSupplier(db, crypto.randomUUID(), null, { name: "PT Pemasok Penerimaan" }))).supplierId;
  BSUP = (await as(await person(B, "purchasing"), (db) => saveSupplier(db, crypto.randomUUID(), null, { name: "PT Pemasok Lain" }))).supplierId;
  void BOWN;
}, 300_000);
afterAll(async () => {
  await worker?.end();
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("DEC-145 (4): a Penerimaan in Stok requires a supplier", () => {
  it("refuses a Penerimaan without a supplier, or without a unit cost; nothing is received", async () => {
    expect(await receive(PH, { reason: "penerimaan", batch_no: "NOSUP-1" })).toMatchObject({ error: expect.stringMatching(/^Pilih pemasok/) });
    expect(await receive(PH, { reason: "penerimaan", batch_no: "NOSUP-2", supplier: "bukan-uuid", unit_cost: "1000" })).toMatchObject({ error: expect.stringMatching(/^Pilih pemasok/) });
    expect(await receive(PH, { reason: "penerimaan", batch_no: "NOCOST-1", supplier: SUP })).toMatchObject({ error: expect.stringMatching(/^Isi harga satuan/) });
    expect(await receive(PH, { reason: "penerimaan", batch_no: "NOCOST-2", supplier: SUP, unit_cost: "12,5" })).toMatchObject({ error: expect.stringMatching(/^Isi harga satuan/) });
    // Review L4: a decimal is refused, never shifted into a larger integer.
    for (const [i, c] of ["12.50", "1.5", "12.5000", "Rp 12,50"].entries())
      expect(await receive(PH, { reason: "penerimaan", batch_no: `DEC-${i}`, supplier: SUP, unit_cost: c }), c).toMatchObject({ error: expect.stringMatching(/^Isi harga satuan/) });
    for (const b of ["NOSUP-1", "NOSUP-2", "NOCOST-1", "NOCOST-2", "DEC-0", "DEC-1", "DEC-2", "DEC-3"]) expect(await batches(b), b).toBe(0);
    // A stale form is still reported as stale (the supplier check runs after the context check).
    expect(await receive(PH, { reason: "penerimaan", batch_no: "STALE-1" }, { stale: true })).toMatchObject({ error: STALE_CONTEXT });
  });

  it("a Penerimaan with a supplier is a direct supplier receipt: Dr inventory / Cr GRNI at quantity × unit cost", async () => {
    expect(await receive(PH, { reason: "penerimaan", batch_no: "SUP-1", supplier: SUP, unit_cost: "1.200", note: "SJ-2026-001" })).toMatchObject({ ok: "Stok diterima." });
    const r = (await h.admin.query(`select r.supplier_id, r.quantity::float q, r.unit_cost, r.delivery_note, r.source_kind from supplier_receipts r join stock_batches b on b.id = r.batch_id where b.batch_no = 'SUP-1'`)).rows;
    expect(r).toEqual([{ supplier_id: SUP, q: 5, unit_cost: "1200", delivery_note: "SJ-2026-001", source_kind: "goods_receipt" }]); // since 0234 the same receipt as Terima Barang
    await drain();
    expect(await journalOf("SUP-1")).toEqual([["grni", 0, 6_000], ["inventory", 6_000, 0]]);
  });

  it("review L4: unit cost is integer rupiah: digits or id-ID thousands, with or without \"Rp\"", async () => {
    const cases: [string, number][] = [["12.500", 12_500], ["Rp 12.500", 12_500], ["1.250.000", 1_250_000], ["750", 750]];
    for (const [i, [c, want]] of cases.entries()) {
      expect(await receive(PH, { reason: "penerimaan", batch_no: `RP-${i}`, supplier: SUP, unit_cost: c }), c).toMatchObject({ ok: "Stok diterima." });
      const got = (await h.admin.query(`select r.unit_cost from supplier_receipts r join stock_batches b on b.id = r.batch_id where b.batch_no = $1`, [`RP-${i}`])).rows[0].unit_cost;
      expect(Number(got), c).toBe(want);
    }
  });

  // HYG-AUDIT-46: Stok awal carries its unit cost (receiveCosted), so opening stock is valued; without a cost it is refused.
  it("Stok awal: no supplier, its unit cost required, credited to opening balance equity", async () => {
    expect(await receive(PH, { reason: "stok_awal", batch_no: "AWAL-0" })).toMatchObject({ error: "Isi harga satuan (rupiah, angka bulat)." });
    expect(await batches("AWAL-0")).toBe(0);
    expect(await receive(PH, { reason: "stok_awal", batch_no: "AWAL-1", unit_cost: "Rp 12.500" })).toMatchObject({ ok: "Stok awal dicatat." });
    expect(Number((await h.admin.query(`select c.unit_cost from stock_receipt_costs c join stock_movements m on m.source_kind = c.source_kind and m.source_id = c.source_id
      join stock_batches b on b.id = m.batch_id where b.batch_no = 'AWAL-1'`)).rows[0].unit_cost)).toBe(12_500);
    expect((await h.admin.query(`select count(*)::int c from supplier_receipts r join stock_batches b on b.id = r.batch_id where b.batch_no = 'AWAL-1'`)).rows[0].c).toBe(0);
    expect(await batches("AWAL-1")).toBe(1);
    await drain();
    // review m4: the amounts, not only the accounts: 5 × Rp12.500
    expect(await journalOf("AWAL-1")).toEqual([["inventory", 62_500, 0], ["opening_balance_equity", 0, 62_500]]);
  });

  // GAP-07 round 3: Terima Stok reads quantities by the shared Indonesian rule ("." thousands, "," decimal), never 1.000 as 1.
  it("Indonesian quantities: 1.000 = 1000, 1,5 = 1.5, 1.000,25 = 1000.25; 1.00 and 1,23456 refused with the format hint", async () => {
    const q = async (b: string) => Number((await h.admin.query(`select quantity from stock_batches where batch_no = $1`, [b])).rows[0].quantity);
    for (const [b, v, want] of [["QID-1", "1.000", 1000], ["QID-2", "1,5", 1.5], ["QID-3", "1.000,25", 1000.25]] as const) {
      expect(await receive(PH, { reason: "stok_awal", batch_no: b, quantity: v, unit_cost: "100" }), v).toMatchObject({ ok: "Stok awal dicatat." });
      expect(await q(b), v).toBe(want);
    }
    for (const [b, v] of [["QID-4", "1.00"], ["QID-5", "1,23456"]] as const) {
      expect(await receive(PH, { reason: "stok_awal", batch_no: b, quantity: v, unit_cost: "100" }), v).toMatchObject({ error: expect.stringMatching(/titik pemisah ribuan, koma desimal/) });
      expect(await batches(b), v).toBe(0);
    }
  });

  // review m3 (kasir/retry.ts `known`): the same key with another body is not a known answer: the key is kept (n unchanged), so a
  // retry can never post a second time under a fresh key; a domain refusal rotates it.
  it("key rule: ERR_IDEMPOTENCY_CONFLICT keeps n; a domain refusal rotates it", async () => {
    const k = crypto.randomUUID();
    expect(await receive(PH, { key: k, reason: "stok_awal", batch_no: "KEY-1", unit_cost: "1000" }, { prev: { n: 4 } })).toMatchObject({ ok: expect.any(String), n: 5 });
    expect(await receive(PH, { key: k, reason: "stok_awal", batch_no: "KEY-2", unit_cost: "1000" }, { prev: { n: 5 } }))
      .toMatchObject({ error: "Isian yang sekarang belum disimpan, karena formulir ini sudah terkirim dengan isi lain. Muat ulang halaman, lalu periksa hasilnya.", n: 5 });
    expect(await receive(PH, { reason: "penerimaan", batch_no: "KEY-3", supplier: BSUP, unit_cost: "1000" }, { prev: { n: 5 } })).toMatchObject({ n: 6 });
    expect(await batches("KEY-2")).toBe(0);
  });

  it("cross-tenant: another tenant's supplier is not found; another tenant's pharmacist cannot receive into this tenant's item", async () => {
    expect(await receive(PH, { reason: "penerimaan", batch_no: "XT-1", supplier: BSUP, unit_cost: "1000" })).toMatchObject({ error: "Pemasok tidak ditemukan. Muat ulang halaman." });
    const r = await receive(BPH, { reason: "penerimaan", batch_no: "XT-2", supplier: SUP, unit_cost: "1000" }, { branch: B.b1 });
    expect(r.ok).toBeUndefined();
    expect(r.error).toBeTruthy();
    for (const b of ["XT-1", "XT-2"]) expect(await batches(b), b).toBe(0);
  });
});
