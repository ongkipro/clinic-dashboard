// The goods functions of 0496 and later (GF-3 and on): one item of B with stock, and per function its own rows. As A each read shows nothing of B and each write on B's
// rows is refused; as B itself (positive control) everything succeeds. Synthetic data (MIG-2).
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { askGoods, closeRequest, goodsElsewhere, goodsRequests } from "../../../src/modules/inventory/requests";
import { outOptions, takeOut } from "../../../src/modules/inventory/outs";
import { decideBatch, promoWishes, slowGoods } from "../../../src/modules/inventory/slow";
import { runOut, setLevels, setSupply } from "../../../src/modules/inventory/run-out";
import { listItems, receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { usageCases, usageReport } from "../../../src/modules/inventory/usage";
import { receiveFromSupplier, saveSupplier } from "../../../src/modules/purchasing/suppliers/suppliers";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { asStaff } from "../as-staff";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
type CaseRole = "pharmacist" | "owner" | "manager" | "purchasing" | "finance" | "nurse";
const WIDE = new Set<CaseRole>(["owner", "purchasing", "finance"]);
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.brg.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Barang ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (!WIDE.has(role)) await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  return acc;
}
const as = asStaff(member);
const theirs = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.victim.tenantId, env.victim.branchId, role, fn);
const mine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);
const k = () => crypto.randomUUID();
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });

const items = new Map<string, { item: string; name: string }>();
let runs = 0;
async function goods(env: IsolationEnv) {
  const t = env.victim.tenantId;
  let g = items.get(t);
  if (!g) {
    const name = `Barang Rahasia ${t.slice(0, 8)}`;
    const cat = (await theirs(env, "owner", (db) => publish(db, { kind: "material", code: `BRG-${t.slice(0, 6).toUpperCase()}` }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Uji"))).itemId;
    const item = (await theirs(env, "pharmacist", (db) => saveItem(db, k(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId!;
    // bought and one used by the clinic itself: a rate of use for Akan Habis
    const supplier = (await theirs(env, "purchasing", (db) => saveSupplier(db, k(), null, { name: `Pemasok ${name}` }))).supplierId;
    await theirs(env, "purchasing", (db) => receiveFromSupplier(db, k(), env.victim.branchId, { supplierId: supplier, itemId: item, batchNo: `BRS-${t.slice(0, 6)}`, expiry: day(200), quantity: "10", unitCost: 1_000, reason: "penerimaan" }));
    const from = (await theirs(env, "pharmacist", (db) => outOptions(db, item)))!.batches[0];
    await theirs(env, "pharmacist", (db) => takeOut(db, k(), { batchId: from.batch_id, depotId: from.depot_id, quantity: "1", reason: "clinic_use" }));
    await theirs(env, "pharmacist", (db) => receiveStock(db, k(), null, { itemId: item, batchNo: `BRG-${t.slice(0, 6)}`, expiry: day(300), quantity: "5000", reason: "stok_awal" })); // more than is used before it expires: a row on Lambat
    g = { item, name };
    items.set(t, g);
  }
  env.victimSecret(g.name);
  env.victimSecret(g.item);
  return g;
}
const marker = (env: IsolationEnv) => items.get(env.victim.tenantId)?.name ?? "";
/** a fresh request of B to Pembelian; the one before is taken back first (the same goods are asked once) */
const requestOf = new Map<string, string>();
async function request(env: IsolationEnv) {
  const g = await goods(env), t = env.victim.tenantId, before = requestOf.get(t);
  if (before) await outcome(theirs(env, "pharmacist", (db) => closeRequest(db, k(), before, "cancelled", null)));
  const { requestId } = await theirs(env, "pharmacist", (db) => askGoods(db, k(), { toBranchId: null, neededBy: null, note: `Permintaan rahasia ${++runs}`, lines: [{ itemId: g.item, quantity: "2" }] }));
  requestOf.set(t, requestId);
  env.victimSecret(requestId);
  return { ...g, request: requestId };
}

const period = [day(-30), day(0)] as const;
/** A reads its own report; B's branch and B's item in the address are "not found". */
const usage = async (env: IsolationEnv) => {
  const g = await goods(env), b = env.victim.branchId;
  return {
    own: await mine(env, "pharmacist", (db) => usageReport(db, null, ...period)), wide: await mine(env, "finance", (db) => usageReport(db, env.actor.branchId, ...period)),
    foreign: await outcome(mine(env, "finance", (db) => usageReport(db, b, ...period))), item: await mine(env, "pharmacist", (db) => usageCases(db, null, ...period, null, g.item)),
  };
};
export default defineCases(
  { kind: "route", id: "/stok/lambat", expect: "filtered", marker, async run(env) {
    const b = env.victim.branchId;
    await goods(env);
    return ok({ own: await mine(env, "pharmacist", (db) => slowGoods(db, null)), foreign: await outcome(mine(env, "purchasing", (db) => slowGoods(db, b))), wishes: await mine(env, "owner", (db) => promoWishes(db)) });
  } },
  { kind: "action", id: "app/(app)/stok/lambat/actions", marker, async run(env) {
    const g = await goods(env), batch = (await env.owner.query(`select id from stock_batches where item_id = $1 order by received_at limit 1`, [g.item])).rows[0].id as string;
    const attempts = { decide: await outcome(mine(env, "purchasing", (db) => decideBatch(db, k(), { batchId: batch, action: "leave", until: day(20), note: null }))) };
    return { attempts, body: { ...attempts, read: (await mine(env, "pharmacist", (db) => slowGoods(db, null))).rows, items: await mine(env, "pharmacist", (db) => listItems(db, null)) } };
  } },
  { kind: "route", id: "/stok/akan-habis", expect: "filtered", marker, async run(env) {
    const b = env.victim.branchId;
    await goods(env);
    return ok({ own: await mine(env, "pharmacist", (db) => runOut(db, null)), foreign: await outcome(mine(env, "purchasing", (db) => runOut(db, b))) });
  } },
  { kind: "action", id: "app/(app)/stok/akan-habis/actions", marker, async run(env) {
    const g = await goods(env), b = env.victim.branchId, line = [{ itemId: g.item, min: "4", target: "9" }];
    const attempts = {
      branch: await outcome(mine(env, "purchasing", (db) => setLevels(db, k(), b, line))),
      item: await outcome(mine(env, "purchasing", (db) => setLevels(db, k(), env.actor.branchId, line))),
    };
    return { attempts, body: { ...attempts, read: await mine(env, "pharmacist", (db) => listItems(db, null)) } };
  } },
  { kind: "route", id: "/laporan/stok/pemakaian", expect: "filtered", marker, async run(env) { return ok(await usage(env)); } },
  { kind: "route", id: "/laporan/stok/pemakaian/rincian", expect: "filtered", marker, async run(env) { return ok(await usage(env)); } },
  { kind: "route", id: "/laporan/stok/pemakaian/unduh#route", expect: "filtered", marker, async run(env) { return ok(await usage(env)); } },
  { kind: "route", id: "/stok/permintaan", expect: "filtered", marker, async run(env) {
    await request(env);
    return ok({ branch: await mine(env, "pharmacist", (db) => goodsRequests(db)), wide: await mine(env, "purchasing", (db) => goodsRequests(db)) });
  } },
  { kind: "route", id: "/stok/permintaan/baru", expect: "filtered", marker, async run(env) {
    await goods(env);
    return ok(await mine(env, "pharmacist", (db) => goodsElsewhere(db)));
  } },
  { kind: "action", id: "app/(app)/stok/permintaan/actions", marker, async run(env) {
    const r = await request(env);
    const attempts = {
      close: await outcome(mine(env, "purchasing", (db) => closeRequest(db, k(), r.request, "refused", "Coba lintas"))),
      ask: await outcome(mine(env, "pharmacist", (db) => askGoods(db, k(), { toBranchId: null, neededBy: null, note: null, lines: [{ itemId: r.item, quantity: "1" }] }))),
    };
    if (attempts.ask === "done") requestOf.set(env.victim.tenantId, (await mine(env, "pharmacist", (db) => goodsRequests(db))).find((x) => x.state === "asked")!.id);
    return { attempts, body: { ...attempts, read: (await mine(env, "purchasing", (db) => goodsRequests(db))).flatMap((x) => x.lines.map((l) => l.name)) } };
  } },
);
