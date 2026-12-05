// DEL-2 cross-tenant negative cases for GAP-07 spreadsheet imports (HYG-AUDIT-63): /katalog/impor and its actions (catalog and
// branch price import), /stok/impor and its actions (opening stock import). Tenant B owns a catalog product with a stock item
// and a fresh branch of its own (opening stock needs a branch with no other movement, and other cases move B's first branch).
// As A: the pages list only A's branches; the catalog import naming B's code plans and writes A's own item (B's item is never
// seen: "not_seen"); the stock import into B's branch is refused. As B (positive control) both succeed. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { applyCatalogImport, planCatalogImport, readCatalogSheet } from "../../../src/modules/import/catalog-import";
import { applyStockImport, planStockImport, readStockSheet } from "../../../src/modules/import/stock-opening";
import { saveItem, stockContext } from "../../../src/modules/inventory/stock";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type CaseRole = "owner" | "purchasing";
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.gap07.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: role === "owner" ? "Pemilik Impor" : "Pembelian Impor" });
  const c = await env.owner.connect();
  try {
    await assignRole(c, { tenantId, staffId, role });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  return acc;
}
async function as<T>(env: IsolationEnv, tenantId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const ctx = await resolveContext(env.app, await member(env, tenantId, role), { tenantId, actingRole: role });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, role, fn);

type Victim = { code: string; name: string; itemId: string; branchId: string; branchName: string };
const victims = new Map<string, Victim>();
async function victim(env: IsolationEnv): Promise<Victim> {
  const t = env.victim.tenantId;
  const known = victims.get(t);
  if (known) return known;
  const code = `IMP-${t.slice(0, 6).toUpperCase()}`;
  const name = `Serum Impor Rahasia ${t.slice(0, 8)}`;
  const itemId = (await as(env, t, "owner", (db) => publish(db, { kind: "product", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Produk uji isolasi"))).itemId;
  await as(env, t, "purchasing", (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  // Named to sort after B's fixture branch: readers that pick a tenant's first branch by name (kasir_queue) keep B's own.
  const branchName = `Zz Cabang Stok Awal Rahasia ${t.slice(0, 8)}`;
  const branchId = (await env.owner.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'IMP01', $2, 'Asia/Jakarta') returning id`, [t, branchName])).rows[0].id as string;
  for (const s of [name, itemId, branchId, branchName]) env.victimSecret(s);
  const v = { code, name, itemId, branchId, branchName };
  victims.set(t, v);
  return v;
}
const versions = async (env: IsolationEnv, itemId: string) => (await env.owner.query(`select count(*)::int c from catalog_versions where item_id = $1`, [itemId])).rows[0].c as number;
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
const expiry = () => new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);

export default defineCases(
  {
    kind: "route",
    id: "/katalog/impor",
    expect: "filtered",
    marker: (env) => victims.get(env.victim.tenantId)?.branchName ?? "",
    async run(env) {
      await victim(env);
      // The page lists the clinic's branch codes for the kode_cabang column.
      const body = await asMine(env, "owner", async (db: never) => (await (db as { query: (s: string) => Promise<{ rows: unknown[] }> }).query(`select code, name from branches order by code`)).rows);
      return { status: 200, body: plain(body) };
    },
  },
  {
    kind: "route",
    id: "/stok/impor",
    expect: "filtered",
    marker: (env) => victims.get(env.victim.tenantId)?.branchName ?? "",
    async run(env) {
      await victim(env);
      // The purchasing page offers the stock context's branches.
      return { status: 200, body: plain((await asMine(env, "purchasing", (db) => stockContext(db))).branches) };
    },
  },
  {
    kind: "action",
    id: "app/(app)/katalog/impor/actions",
    marker: (env) => victims.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      // A new name every run, so the positive control (as B) always writes a new version of B's item.
      const sheet = `jenis,kode,nama,kategori_pajak,dasar_pajak,harga_normal\nproduk,${v.code},Nama Baru ${crypto.randomUUID().slice(0, 8)},barang kena pajak,Barang,1000\n`;
      const read = readCatalogSheet(sheet);
      if (!read.ok) throw new Error("isolation case: sheet");
      const plan = await asMine(env, "owner", (db) => planCatalogImport(db, read.items, true));
      const before = await versions(env, v.itemId);
      await asMine(env, "owner", (db) => applyCatalogImport(db, crypto.randomUUID(), read.items, true, plan.ok ? plan.plan.counts : { create: 0, update: 0, unchanged: 0, prices: 0 }));
      // B's item gains a version only when B imports it; A's import of the same code creates A's own item.
      const attempts = { updateVictimItem: (await versions(env, v.itemId)) > before ? "done" : "not_seen" };
      return { attempts, body: plain({ attempts, plan: plan.ok ? plan.plan.rows.map((r) => [r.action, r.currentName, r.itemId]) : plan.issues }) };
    },
  },
  {
    kind: "action",
    id: "app/(app)/stok/impor/actions",
    // The item code (the catalog case renames B's item); as A the plan is refused before any row is read.
    marker: (env) => victims.get(env.victim.tenantId)?.code ?? "",
    async run(env) {
      const v = await victim(env);
      const read = readStockSheet(`kode_item,no_batch,kedaluwarsa,jumlah,harga_pokok_satuan\n${v.code},ISO-${crypto.randomUUID().slice(0, 8)},${expiry()},1,100\n`);
      if (!read.ok) throw new Error("isolation case: sheet");
      const plan = await asMine(env, "purchasing", (db) => planStockImport(db, v.branchId, read.rows)).then((p) => (p.ok ? p.plan.rows.map((r) => [r.code, r.name]) : p.issues), (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
      const attempts = { receiveIntoVictimBranch: await outcome(asMine(env, "purchasing", (db) => applyStockImport(db, crypto.randomUUID(), v.branchId, read.rows, { rows: 1, newItems: 0, valueIdr: "100" }))) };
      return { attempts, body: plain({ attempts, plan }) };
    },
  },
);
