// Stok (UX-11, PR-17, T-060): the landing page (stock_context), the item list, page and form (stock_item_list,
// stock_item_get, stock_item_options), the card (stock_card), the batch watch (stock_batch_watch), the counts
// (stock_count_list, stock_count_get), and the actions (item save, receive, hold, vial open, level, count start,
// record, submit, cancel). Each run seeds in B a fresh stock item from a fresh catalog product, a received batch of a
// vial item by B's pharmacist and a draft count; then runs as the caller's own pharmacist or purchasing: B's items,
// batches and counts are not found or absent; every write on B's item, batch or count is refused. As B's staff
// (positive control) everything succeeds. Synthetic data on a local database (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import {
  batchWatch, cancelCount, disposalView, disposeBatch, getCount, getItem, holdBatch, itemOptions, listCounts, listItems, openVial, receiveStock, recordCount, saveItem, setLevel,
  startCount, stockCard, stockContext, submitCount,
} from "../../../src/modules/inventory/stock";
import { receiveCosted } from "../../../src/modules/inventory/costing/costing";
import { cardPeriod } from "../../../src/modules/inventory/card";
import { addFoundBatch, countReport, noteCountLine } from "../../../src/modules/inventory/counts/counts";
import { setRefillDays } from "../../../src/modules/inventory/refill";
import { outOptions, takeOut } from "../../../src/modules/inventory/outs";
import { sampleList, takeSample } from "../../../src/modules/inventory/samples";
import { disposalReport } from "../../../src/modules/inventory/papers/papers";
import { recallList } from "../../../src/modules/inventory/recall";
import { releaseBatch, releasePapers, transferFile } from "../../../src/modules/inventory/transfers/transfers";
import { EVIDENCE } from "../../support/evidence";
import { setItemClass } from "../../../src/modules/inventory/materials/materials";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { addSpecialItem, retireSpecialItem } from "../../../src/modules/pharmacy/pharmacy";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type CaseRole = "pharmacist" | "purchasing" | "owner";
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.stk60.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: role === "pharmacist" ? "Apoteker Stok" : role === "purchasing" ? "Pembelian Stok" : "Pemilik" });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role === "pharmacist") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  return acc;
}
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = await member(env, tenantId, branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: role === "pharmacist" ? branchId : undefined });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

// 0247 (STOCK-14): a batch of B held, and one released with a file.
async function heldBatch(env: IsolationEnv, item: string): Promise<string> {
  const ph = <T>(fn: (db: never) => Promise<T>) => as(env, env.victim.tenantId, env.victim.branchId, "pharmacist", fn);
  const { batchId } = await ph((db) => receiveStock(db, crypto.randomUUID(), null, { itemId: item, batchNo: `LPS-${crypto.randomUUID().slice(0, 8)}`, expiry: "2099-01-01", quantity: "1", reason: "stok_awal" }));
  await ph((db) => holdBatch(db, crypto.randomUUID(), batchId, "temperature_excursion", "Suhu rahasia"));
  return batchId;
}
const releasedName = (env: IsolationEnv) => `suhu-rahasia-${env.victim.tenantId.slice(0, 8)}.png`;
async function releasedPaper(env: IsolationEnv, item: string): Promise<string> {
  const batch = await heldBatch(env, item);
  await as(env, env.victim.tenantId, env.victim.branchId, "pharmacist", (db) => releaseBatch(db, crypto.randomUUID(), batch, "Aman rahasia", { ...EVIDENCE, name: releasedName(env) }));
  const id = (await env.owner.query(`select id from stock_batch_release_papers where batch_id = $1`, [batch])).rows[0].id as string;
  for (const x of [id, releasedName(env)]) env.victimSecret(x);
  return id;
}

let runs = 0;
const latest = new Map<string, { name: string; item: string; batch: string; count: string; line: string; catalog: string; spare: string }>();
// A disposal B asked for, witnessed by B's owner.
async function disposed(env: IsolationEnv, batch: string) {
  const [t, b] = [env.victim.tenantId, env.victim.branchId];
  const acc = await member(env, t, b, "owner");
  const witness = (await env.owner.query(`select s.id from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id where m.account_id = $1 and s.tenant_id = $2`, [acc, t])).rows[0].id as string;
  await as(env, t, b, "pharmacist", (db) => holdBatch(db as never, crypto.randomUUID(), batch, "quarantined", "Uji isolasi"));
  const d = await as(env, t, b, "pharmacist", (db) => disposeBatch(db as never, crypto.randomUUID(), { batchId: batch, quantity: "1", witnessId: witness, reason: "Rusak rahasia" }));
  env.victimSecret(d.id);
  return d.id;
}
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const ph = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "pharmacist", fn);
  const n = ++runs;
  const name = `Toksin Rahasia ${t.slice(0, 8)} ${n}`;
  const code = `STK-${t.slice(0, 4).toUpperCase()}-${n}`;
  const catalog = (await as(env, t, b, "owner", (db) => publish(db, { kind: "product", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Produk uji isolasi"))).itemId;
  // A second catalog product without a stock item: the Tambah Item form lists it; the action case creates from it.
  const spare = (await as(env, t, b, "owner", (db) => publish(db, { kind: "material", code: `${code}-S` }, { name: `${name} cadangan`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan uji isolasi"))).itemId;
  const { itemId: item } = await ph((db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: catalog, unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: true, active: true }));
  const expiry = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
  const { batchId: batch } = await ph((db) => receiveStock(db, crypto.randomUUID(), null, { itemId: item, batchNo: `RHS-${n}`, expiry, quantity: "100", reason: "stok_awal" }));
  const { countId: count } = await ph((db) => startCount(db, crypto.randomUUID(), false, [item]));
  const line = (await env.owner.query(`select id from stock_count_lines where count_id = $1`, [count])).rows[0].id as string;
  for (const s of [name, item, batch, count, line, catalog, spare]) env.victimSecret(s);
  const r = { name, item, batch, count, line, catalog, spare };
  latest.set(t, r);
  return r;
}
// P03 (0233): a care product with stock in B, and a staff member of B who used it.
const sampled = new Map<string, { name: string; batchId: string; depotId: string; quantity: string; usedBy: string }>();
async function sampleSeed(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const known = sampled.get(t);
  if (known) return known;
  const ph = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "pharmacist", fn);
  const name = `Sachet Rahasia ${t.slice(0, 8)}`;
  const catalogItemId = (await as(env, t, b, "owner", (db) => publish(db, { kind: "product", code: `SMP-${t.slice(0, 6).toUpperCase()}` }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Produk uji isolasi"))).itemId;
  const { itemId } = await ph((db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const { batchId } = await ph((db) => receiveStock(db, crypto.randomUUID(), null, { itemId, batchNo: "SMP-1", expiry: "2099-01-01", quantity: "100", reason: "stok_awal" }));
  const depotId = (await env.owner.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [t, b])).rows[0].id as string;
  const usedBy = (await env.owner.query(`select s.id from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id where m.account_id = $1 and s.tenant_id = $2`, [await member(env, t, b, "pharmacist"), t])).rows[0].id as string;
  for (const x of [name, batchId, itemId, catalogItemId]) env.victimSecret(x);
  const r = { name, batchId, depotId, quantity: "1", usedBy };
  sampled.set(t, r);
  return r;
}
// 0388: goods of B with a known value, which only then leave through Catat Barang Keluar.
async function costedSeed(env: IsolationEnv) {
  const { tenantId: t, branchId: b } = env.victim;
  const c = `KLR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const v = await as(env, t, b, "owner", (db) => publish(db, { kind: "material", code: c }, { name: `Kapas Rahasia ${c}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Uji isolasi"));
  const { itemId } = await as(env, t, b, "pharmacist", (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: v.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const { batchId } = await as(env, t, b, "purchasing", (db) => receiveCosted(db, crypto.randomUUID(), b, { itemId, batchNo: "KLR-1", expiry: "2099-01-01", quantity: "10", reason: "stok_awal", unitCost: 500 }));
  const depotId = (await env.owner.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [t, b])).rows[0].id as string;
  for (const x of [batchId, itemId]) env.victimSecret(x);
  return { batchId, depotId };
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });

export default defineCases(
  {
    kind: "route",
    id: "/stok",
    expect: "filtered",
    marker: (env) => env.victim.branchId,
    async run(env) {
      await victim(env);
      return asMine(env, "purchasing", (db) => stockContext(db as never).then(ok));
    },
  },
  {
    kind: "route",
    id: "/stok/item",
    expect: "filtered",
    marker,
    async run(env) {
      await victim(env);
      return asMine(env, "pharmacist", (db) => listItems(db as never, null).then(ok));
    },
  },
  {
    kind: "route",
    id: "/stok/item/[id]",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await victim(env);
      // HYG-AUDIT-22: the page's Data Item reads the PR-18 special-list row; B's reason never reaches A.
      const reason = `Alasan khusus rahasia ${v.catalog.slice(0, 8)}`;
      await as(env, env.victim.tenantId, env.victim.branchId, "pharmacist", (db) => addSpecialItem(db, crypto.randomUUID(), v.catalog, reason));
      env.victimSecret(reason);
      const special = await asMine(env, "pharmacist", async (db) => (await (db as { query: (q: string, p: unknown[]) => Promise<{ rows: unknown[] }> }).query(
        `select reason from pharmacy_special_items where catalog_item_id = $1`, [v.catalog])).rows);
      return asMine(env, "pharmacist", (db) => getItem(db as never, v.item, null)).then((x) => ok({ item: x, special }), (e) => Promise.resolve(notFound(e)).then((r) => ({ ...r, body: JSON.parse(JSON.stringify({ special })) })));
    },
  },
  {
    kind: "route",
    id: "/stok/item/baru",
    expect: "filtered",
    marker: (env) => latest.get(env.victim.tenantId)?.spare ?? "",
    async run(env) {
      await victim(env);
      return asMine(env, "purchasing", (db) => itemOptions(db as never).then(ok));
    },
  },
  {
    kind: "route",
    id: "/stok/kartu",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.batch ?? "",
    async run(env) {
      const v = await victim(env);
      return asMine(env, "pharmacist", (db) => stockCard(db as never, v.item, null)).then(ok, notFound);
    },
  },
  {
    kind: "route",
    id: "/stok/batch",
    expect: "filtered",
    marker,
    async run(env) {
      const v = await victim(env);
      await as(env, env.victim.tenantId, env.victim.branchId, "pharmacist", (db) => openVial(db as never, crypto.randomUUID(), v.batch)).catch(() => undefined);
      return asMine(env, "pharmacist", (db) => batchWatch(db as never, null).then(ok));
    },
  },
  {
    kind: "route",
    id: "/stok/opname",
    expect: "filtered",
    marker: (env) => latest.get(env.victim.tenantId)?.count ?? "",
    async run(env) {
      await victim(env);
      return asMine(env, "pharmacist", (db) => listCounts(db as never, null).then(ok));
    },
  },
  {
    kind: "route",
    id: "/stok/opname/[id]",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await victim(env);
      return asMine(env, "pharmacist", (db) => getCount(db as never, v.count)).then(ok, notFound);
    },
  },
  {
    kind: "route",
    id: "/stok/kartu/ekspor#route",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.batch ?? "",
    async run(env) {
      const v = await victim(env);
      return asMine(env, "pharmacist", (db) => cardPeriod(db as never, v.item, null, null, null, 100)).then(ok, notFound);
    },
  },
  {
    kind: "route",
    id: "/stok/opname/[id]/laporan",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.count ?? "",
    async run(env) {
      const v = await victim(env);
      await as(env, env.victim.tenantId, env.victim.branchId, "pharmacist", async (db) => {
        await recordCount(db as never, crypto.randomUUID(), v.count, v.line, "100");
        await submitCount(db as never, crypto.randomUUID(), v.count, "Cocok semua");
      });
      return asMine(env, "pharmacist", (db) => countReport(db as never, v.count)).then(ok, notFound);
    },
  },
  {
    kind: "route",
    id: "/stok/pemusnahan/[id]/laporan",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await victim(env);
      const id = await disposed(env, v.batch);
      return asMine(env, "pharmacist", (db) => disposalReport(db as never, id)).then(ok, notFound);
    },
  },
  {
    kind: "route",
    id: "/stok/sampel",
    expect: "not-found",
    marker: (env) => sampled.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const s = await sampleSeed(env);
      await as(env, env.victim.tenantId, env.victim.branchId, "pharmacist", (db) => takeSample(db, crypto.randomUUID(), s));
      const own = await asMine(env, "pharmacist", (db) => sampleList(db, null));
      const theirs = await asMine(env, "pharmacist", (db) => sampleList(db, env.victim.branchId)).catch((e) => (e instanceof CommandError ? null : Promise.reject(e)));
      return theirs ? ok({ own, theirs }) : own.rows.length || JSON.stringify(own).includes(s.name) ? ok(own) : { status: 404, body: null };
    },
  },
  {
    kind: "route",
    id: "/stok/penarikan",
    expect: "filtered",
    marker,
    async run(env) {
      await victim(env);
      return asMine(env, "pharmacist", (db) => recallList(db as never, "Rahasia").then(ok));
    },
  },
  {
    kind: "route",
    id: "/stok/item/berkas/[id]#route",
    expect: "not-found",
    marker: releasedName,
    async run(env) {
      const v = await victim(env);
      const id = await releasedPaper(env, v.item);
      return asMine(env, "pharmacist", async (db) => {
        const list = await releasePapers(db as never, v.item, null);
        const file = await transferFile(db as never, "release", id).then((f) => f.fileName, (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? null : Promise.reject(e)));
        return file === null && list.length === 0 ? { status: 404, body: null } : { status: 200, body: { file, list: JSON.parse(JSON.stringify(list)) } };
      }) as never;
    },
  },
  {
    kind: "action",
    id: "app/(app)/stok/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      const exp = new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10);
      // Order matters for the positive control (every attempt must succeed as B): the vial before the hold, the
      // count recorded, submitted (above the threshold: pending) and cancelled before a new one starts on the batch.
      const smp = await sampleSeed(env);
      const costed = await costedSeed(env); // outside outcome(): a seed that fails is an error, never a refusal
      const attempts = {
        sample: await outcome(asMine(env, "pharmacist", (db) => takeSample(db as never, k(), smp))),
        save: await outcome(asMine(env, "pharmacist", (db) => saveItem(db as never, k(), v.item, { unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: true, active: true }))),
        // HYG-AUDIT-80 (wave 30 audit nit 4): Kelas Bahan on B's stock item
        setClass: await outcome(asMine(env, "pharmacist", (db) => setItemClass(db as never, k(), v.item, "standard"))),
        // P27 (0243): Lama Pakai on B's stock item (null = no reminder, valid for every item)
        refillDays: await outcome(asMine(env, "pharmacist", (db) => setRefillDays(db as never, k(), v.item, null))),
        create: await outcome(asMine(env, "purchasing", (db) => saveItem(db as never, k(), null, { catalogItemId: v.spare, unit: "pcs", storage: "ruang", highValue: false, active: true }))),
        receive: await outcome(asMine(env, "pharmacist", (db) => receiveStock(db as never, k(), null, { itemId: v.item, batchNo: "LINTAS-1", expiry: exp, quantity: "1", reason: "stok_awal" }))),
        receiveVictimBranch: await outcome(asMine(env, "purchasing", (db) => receiveStock(db as never, k(), env.victim.branchId, { itemId: v.item, batchNo: "LINTAS-2", expiry: exp, quantity: "1", reason: "stok_awal" }))),
        vial: await outcome(asMine(env, "pharmacist", (db) => openVial(db as never, k(), v.batch))),
        level: await outcome(asMine(env, "pharmacist", (db) => setLevel(db as never, k(), null, v.item, "1", "2"))),
        record: await outcome(asMine(env, "pharmacist", (db) => recordCount(db as never, k(), v.count, v.line, "1"))),
        // 0217: the reason of a line, and stock found while counting
        note: await outcome(asMine(env, "pharmacist", (db) => noteCountLine(db as never, k(), v.count, v.line, "Coba lintas"))),
        found: await outcome(asMine(env, "pharmacist", (db) => addFoundBatch(db as never, k(), v.count, { itemId: v.item, batchNo: "LINTAS-3", expiry: exp, depotId: null, counted: "1", note: "Coba lintas", sourceKnown: true }))),
        submit: await outcome(asMine(env, "pharmacist", (db) => submitCount(db as never, k(), v.count, "Coba lintas"))),
        cancel: await outcome(asMine(env, "pharmacist", (db) => cancelCount(db as never, k(), v.count))),
        start: await outcome(asMine(env, "pharmacist", (db) => startCount(db as never, k(), false, [v.item]))),
        hold: await outcome(asMine(env, "pharmacist", (db) => holdBatch(db as never, k(), v.batch, "quarantined", "Coba lintas"))),
        release: await outcome(heldBatch(env, v.item).then((batch) => asMine(env, "pharmacist", (db) => releaseBatch(db as never, k(), batch, "Coba lintas", EVIDENCE)))), // 0247
        // HYG-AUDIT-2 (0147, SET-48): disposal of B's quarantined batch, witnessed by the caller's own owner. As B it is
        // recorded (pending approval at the owner level); as A the batch is not found.
        dispose: await outcome(asMine(env, "pharmacist", async (db) => {
          const acc = await member(env, env.actor.tenantId, env.actor.branchId, "owner");
          const witness = (await env.owner.query(`select s.id from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id where m.account_id = $1 and s.tenant_id = $2`, [acc, env.actor.tenantId])).rows[0].id as string;
          return disposeBatch(db as never, k(), { batchId: v.batch, quantity: "1", witnessId: witness, reason: "Coba lintas" });
        })),
        // 0388: Catat Barang Keluar on B's batch in B's depot, and its form for B's item
        takeOut: await outcome(asMine(env, "pharmacist", (db) => takeOut(db, k(), { batchId: costed.batchId, depotId: costed.depotId, quantity: "1", reason: "broken" }))),
        outForm: await outcome(asMine(env, "pharmacist", (db) => outOptions(db, v.item))),
        // HYG-AUDIT-22 (PR-18): Tandai obat khusus on B's catalog item
        special: await outcome(asMine(env, "pharmacist", (db) => addSpecialItem(db as never, k(), v.catalog, "Uji lintas"))),
        // HYG-AUDIT-25 (0175): Cabut Tanda Khusus on B's mark (as B it follows the add above and succeeds).
        retire: await outcome(asMine(env, "pharmacist", (db) => retireSpecialItem(db as never, k(), v.catalog, "Uji lintas"))),
      };
      const read = await asMine(env, "pharmacist", (db) => getItem(db as never, v.item, null)).then((x) => x.name, () => null);
      // The caller's Pemusnahan list: B's disposal (and its batch) never appears for A.
      const disposals = await asMine(env, "pharmacist", (db) => disposalView(db as never, null).then((x) => x.disposals.map((d) => JSON.stringify(d))));
      return { attempts, body: { ...attempts, read, disposals } };
    },
  },
);
