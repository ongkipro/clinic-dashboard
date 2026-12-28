// Sisa Bahan, Pengembalian Bahan, Peringatan Stok and Nilai Stok (PLAN rank 25 and 26, migration 0199). Each run seeds in B a patient whose
// request was issued and partly used, with one return waiting for the pharmacist and something left, an item below its minimum and a batch near
// its expiry; then runs as a member of the caller's own branch: B's rows are absent from the lists, not found by id, and every write is refused.
// As B's staff (positive control) everything succeeds. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { stockAlerts, stockOverview } from "../../../src/modules/inventory/alerts/alerts";
import { createDepot } from "../../../src/modules/inventory/depots/depots";
import { getLeftover, leftoverList, returnList, settleLeftovers } from "../../../src/modules/inventory/materials/leftovers";
import { consumeMaterials, decideReturn, issueMaterials, proposeReturn, requestMaterials, returnLeftovers, wasteMaterials } from "../../../src/modules/inventory/materials/materials";
import { receiveStock, saveItem, setLevel } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { wibDay } from "../../support/dates";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type CaseRole = "nurse" | "owner" | "pharmacist";
const members = new Map<string, Promise<{ acc: string; staffId: string }>>();
function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole) {
  const k = `${tenantId}:${role}`;
  let m = members.get(k);
  if (!m) members.set(k, (m = (async () => {
    const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.sisa.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Sisa ${role}` });
    const c = await env.owner.connect();
    try {
      const rid = await assignRole(c, { tenantId, staffId, role });
      if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
    } finally {
      c.release();
    }
    return { acc, staffId };
  })()));
  return m;
}
async function as<T>(env: IsolationEnv, t: { tenantId: string; branchId: string }, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t.tenantId]);
  const { acc } = await member(env, t.tenantId, t.branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId: t.tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : t.branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor, role, fn);
const k = () => crypto.randomUUID();

let runs = 0;
type Setup = { item: string; itemName: string; room: string; store: string };
const setups = new Map<string, Promise<Setup>>();
async function setup(env: IsolationEnv): Promise<Setup> {
  const t = env.victim;
  const itemName = `Gel Rahasia Sisa ${t.tenantId.slice(0, 8)}`;
  const mat = (await as(env, t, "owner", (db) => publish(db, { kind: "material", code: `SIS-${t.tenantId.slice(0, 6).toUpperCase()}` }, { name: itemName, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1 } as never, "Bahan uji isolasi"))).itemId;
  const item = (await as(env, t, "pharmacist", (db) => saveItem(db, k(), null, { catalogItemId: mat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
  await as(env, t, "pharmacist", (db) => receiveStock(db, k(), null, { itemId: item, batchNo: "SISA-1", expiry: wibDay(5), quantity: "1000", reason: "stok_awal" }));
  await as(env, t, "pharmacist", (db) => setLevel(db, k(), null, item, "5000", "6000"));
  const room = (await as(env, t, "pharmacist", (db) => createDepot(db, k(), { branchId: null, name: "Ruang Rahasia Sisa", kind: "ruang" }))).depotId;
  const store = (await env.owner.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [t.tenantId, t.branchId])).rows[0].id as string;
  return { item, itemName, room, store };
}
const latest = new Map<string, { name: string; branch: string }>();
async function victim(env: IsolationEnv) {
  const t = env.victim;
  let p = setups.get(t.tenantId);
  if (!p) setups.set(t.tenantId, (p = setup(env)));
  const s = await p;
  const { staffId } = await member(env, t.tenantId, t.branchId, "nurse");
  const name = `Pasien Rahasia Sisa ${t.tenantId.slice(0, 8)} ${++runs}`;
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t.tenantId, name, t.branchId, staffId])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t.tenantId, t.branchId, patient, staffId])).rows[0].id as string;
  const { requestId } = await as(env, t, "nurse", (db) => requestMaterials(db, k(), { visitId: visit, roomDepotId: s.room, lines: [{ itemId: s.item, quantity: "10" }] }));
  await as(env, t, "pharmacist", (db) => issueMaterials(db, k(), requestId, { fromDepotId: s.store }));
  await as(env, t, "nurse", (db) => consumeMaterials(db, k(), requestId, [{ itemId: s.item, quantity: "2" }]));
  const { returnId } = await as(env, t, "nurse", (db) => proposeReturn(db, k(), requestId, { condition: "unopened", lines: [{ itemId: s.item, quantity: "3" }] }));
  const branch = (await env.owner.query(`select name from branches where id = $1`, [t.branchId])).rows[0].name as string;
  latest.set(t.tenantId, { name, branch });
  for (const x of [name, patient, visit, requestId, returnId, s.item, s.itemName, s.room, t.branchId]) env.victimSecret(x);
  return { ...s, name, requestId, returnId };
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const patientOf = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const itemOf = (env: IsolationEnv) => `Gel Rahasia Sisa ${env.victim.tenantId.slice(0, 8)}`;

export default defineCases(
  {
    kind: "route", id: "/ruang/sisa", expect: "filtered", marker: patientOf,
    async run(env) {
      await victim(env);
      return asMine(env, "nurse", (db) => leftoverList(db as never).then(ok));
    },
  },
  {
    kind: "route", id: "/ruang/sisa/[requestId]", expect: "not-found", marker: patientOf,
    async run(env) {
      const v = await victim(env);
      return asMine(env, "nurse", (db) => getLeftover(db as never, v.requestId).then(ok, notFound));
    },
  },
  {
    kind: "action", id: "app/(app)/ruang/sisa/actions", marker: patientOf,
    async run(env) {
      const v = await victim(env);
      const attempts = {
        giveBack: await outcome(asMine(env, "nurse", (db) => returnLeftovers(db as never, k(), v.requestId, { condition: "unopened", lines: [{ itemId: v.item, quantity: "1" }] }))),
        both: await outcome(asMine(env, "nurse", (db) => settleLeftovers(db as never, k(), v.requestId, { reason: "Coba lintas", lines: [{ itemId: v.item, quantity: "1", to: "unopened" }] }))),
        discard: await outcome(asMine(env, "nurse", (db) => wasteMaterials(db as never, k(), v.requestId, { reason: "Coba lintas", lines: [{ itemId: v.item, quantity: "1" }] }))),
      };
      const read = await asMine(env, "nurse", (db) => getLeftover(db as never, v.requestId).then((x) => x.patient_name, () => null));
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    kind: "route", id: "/apotek/pengembalian", expect: "filtered", marker: itemOf,
    async run(env) {
      await victim(env);
      return asMine(env, "pharmacist", (db) => returnList(db as never).then(ok));
    },
  },
  {
    kind: "action", id: "app/(app)/apotek/pengembalian/actions", marker: itemOf,
    async run(env) {
      const v = await victim(env);
      const attempts = {
        decide: await outcome(asMine(env, "pharmacist", (db) => decideReturn(db as never, k(), v.returnId, "usable", v.store))),
      };
      const read = await asMine(env, "pharmacist", (db) => stockAlerts(db as never, null).then((x) => x.alerts.map((a) => a.name).join()));
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    kind: "route", id: "/stok/peringatan", expect: "filtered", marker: itemOf,
    async run(env) {
      await victim(env);
      return asMine(env, "owner", (db) => stockAlerts(db as never, null).then(ok));
    },
  },
  {
    kind: "route", id: "/stok/nilai", expect: "filtered", marker: (env) => env.victim.branchId,
    async run(env) {
      await victim(env);
      return asMine(env, "owner", (db) => stockOverview(db as never).then(ok));
    },
  },
);
