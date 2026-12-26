// P17 (0253): Resep Berlanjut, Buat Racikan, Golongan Produk, the printed Kartu Stok and the bill of a repeat. Each run seeds in B a signed prescription with a medicine
// that may be repeated (handed over once), one that still waits and a compounded one; then runs as the caller's own pharmacist or cashier: B's rows are absent or
// not found and every write is refused. As B's staff (positive control) everything succeeds. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { openExam } from "../../../src/modules/clinical/exam/exam";
import { cardDocuments, getProfile, listProfiles, setProfile } from "../../../src/modules/inventory/groups";
import { decideFormula, fillFromMaking, type FormulaInput, formulaOptions, formulaPage, makePlan, makeStock, makingHome, makingPage, saveFormula, switchMaking } from "../../../src/modules/inventory/making";
import { receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { compound, compoundingOptions } from "../../../src/modules/pharmacy/compounding";
import { makeCopy } from "../../../src/modules/pharmacy/copy";
import { addPrescriptionItem, CHECKS, type Check, createPrescription, prepareDispensing, printLabel, signPrescription } from "../../../src/modules/pharmacy/pharmacy";
import { handOver } from "../../support/hand-over";
import { billPickups, cancelPickup, pickupGet, pickupList, requestPickup, setSupplyDays, splitDispensing } from "../../../src/modules/pharmacy/pickups";
import { releaseMedicine } from "../../../src/modules/pharmacy/product-bill";
import { stepUpForTests } from "../../support/step-up";
import { defineCases, type IsolationCase, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
type R = "doctor" | "pharmacist" | "owner" | "fo_cashier";
const accOf = new Map<string, string>();
const staffOf = new Map<string, string>();
async function as<T>(env: IsolationEnv, t: { tenantId: string; branchId: string }, role: R, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t.tenantId]);
  const k = `${t.tenantId}:${role}`;
  if (!accOf.has(k)) {
    const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.p17.${t.tenantId}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Resep ${role}` });
    const c = await env.owner.connect();
    try {
      const rid = await assignRole(c, { tenantId: t.tenantId, staffId, role });
      if (role !== "owner") await assignBranch(c, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
    } finally {
      c.release();
    }
    accOf.set(k, acc);
    staffOf.set(k, staffId);
  }
  const ctx = await resolveContext(env.app, accOf.get(k)!, { tenantId: t.tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : t.branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const mine = <T>(env: IsolationEnv, fn: (db: never) => Promise<T>, role: R = "pharmacist") => as(env, env.actor, role, fn);
const k = () => crypto.randomUUID();
const ALL = Object.fromEntries(CHECKS.map((c) => [c, true])) as Record<Check, boolean>;
const NO = { allergy: false, pregnancy: false, side_effects: false };
const REPEAT = { quantity: 2, changed: NO, earlyReason: "Uji isolasi" };

type Shelf = { cream: { version: string; stock: string; batch: string }; mix: { version: string; stock: string }; depot: string };
const shelves = new Map<string, Shelf>();
type Seed = Shelf & { name: string; item: string; handed: string; waiting: string; mixed: string };
const latest = new Map<string, Seed>();
let runs = 0;
async function seed(env: IsolationEnv): Promise<Seed> {
  const b = env.victim;
  await as(env, b, "doctor", async () => null);
  let s = shelves.get(b.tenantId);
  if (!s) {
    const code = b.tenantId.slice(0, 6).toUpperCase();
    const product = async (c: string, name: string) => {
      const v = await as(env, b, "owner", (db) => publish(db, { kind: "product", code: `${c}-${code}` }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 10_000 } as never, "Produk"));
      return { version: v.versionId, stock: (await as(env, b, "pharmacist", (db) => saveItem(db, k(), null, { catalogItemId: v.itemId, unit: "tube", storage: "ruang", highValue: false, active: true }))).itemId };
    };
    const cream = await product("P17K", "Krim Rahasia Berlanjut");
    const mix = await product("P17R", "Racikan Rahasia");
    await as(env, b, "pharmacist", (db) => receiveStock(db, k(), null, { itemId: cream.stock, batchNo: "P17-RAHASIA", expiry: "2099-01-01", quantity: "100000", reason: "stok_awal" }));
    await as(env, b, "pharmacist", (db) => setProfile(db, k(), mix.stock, { group: "compounded" }));
    const batch = (await env.owner.query(`select b.id, h.depot_id from stock_batches b join batch_holdings h on h.tenant_id = b.tenant_id and h.batch_id = b.id where b.item_id = $1`, [cream.stock])).rows[0];
    s = { cream: { ...cream, batch: batch.id }, mix, depot: batch.depot_id };
    shelves.set(b.tenantId, s);
  }
  const doc = staffOf.get(`${b.tenantId}:doctor`)!;
  const name = `Pasien Rahasia Berlanjut ${b.tenantId.slice(0, 8)} ${++runs}`;
  const id = k().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [b.tenantId, name, b.branchId, doc, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [b.tenantId, b.branchId, patient, doc])).rows[0].id as string;
  await as(env, b, "doctor", (db) => openExam(db, k(), visit));
  const { prescriptionId: rx } = await as(env, b, "doctor", (db) => createPrescription(db, k(), visit));
  const add = (version: string, more: { repeats?: number; supplyDays?: number }) => as(env, b, "doctor", (db) => addPrescriptionItem(db, k(), rx, { catalogVersionId: version, quantity: "2", externalUse: false, signa: "Rahasia oles malam", ...more }));
  const item = (await add(s.cream.version, { repeats: 1, supplyDays: 10 })).itemId;
  const second = (await add(s.cream.version, {})).itemId;
  const third = (await add(s.mix.version, {})).itemId;
  await as(env, b, "doctor", (db) => signPrescription(db, k(), rx, stepUpForTests()));
  const of = async (x: string) => (await env.owner.query(`select id from dispensings where prescription_item_id = $1`, [x])).rows[0].id as string;
  const [handed, waiting, mixed] = [await of(item), await of(second), await of(third)];
  for (const d of [handed, mixed]) await as(env, b, "pharmacist", (db) => releaseMedicine(db, k(), d, { kind: "safety", reason: "Uji isolasi" }));
  await as(env, b, "pharmacist", (db) => prepareDispensing(db, k(), handed));
  await as(env, b, "pharmacist", (db) => printLabel(db, k(), handed)); // 0557: the label is on paper first; a second run finds the cream in the cosmetic group
  await as(env, b, "pharmacist", (db) => handOver(db, k(), handed, { checks: ALL }));
  for (const x of [name, patient, visit, rx, item, second, third, handed, waiting, mixed, s.cream.stock, s.mix.stock, s.cream.batch, s.depot]) env.victimSecret(x);
  const r = { ...s, name, item, handed, waiting, mixed };
  latest.set(b.tenantId, r);
  return r;
}
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const stock = (env: IsolationEnv) => shelves.get(env.victim.tenantId)?.cream.stock ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const route = (id: string, expect: "filtered" | "not-found", of: (env: IsolationEnv) => string, run: (env: IsolationEnv, s: Seed) => Promise<unknown>): IsolationCase =>
  ({ kind: "route", id, expect, marker: of, run: async (env) => run(env, await seed(env)).then(ok, notFound) });

// Racik Persediaan (GF-10, 0548): B's formula for the compounded product and one making of it.
const made = new Map<string, { formula: string; making: string; batch: string }>();
const recipe = (s: Shelf): FormulaInput => ({ itemId: s.mix.stock, form: "kering", yield: "10", steps: "Langkah rahasia racikan", useByDays: 60, reason: null, storage: "ruang", ingredients: [{ itemId: s.cream.stock, quantity: "1" }] });
async function racik(env: IsolationEnv) {
  const s = await seed(env), b = env.victim;
  let m = made.get(b.tenantId);
  if (!m) {
    await as(env, b, "owner", (db) => switchMaking(db, k(), true, null));
    const { formulaId } = await as(env, b, "pharmacist", (db) => saveFormula(db, k(), null, recipe(s)));
    await as(env, b, "pharmacist", (db) => decideFormula(db, k(), formulaId, "release"));
    const { makingId } = await as(env, b, "pharmacist", (db) => makeStock(db, k(), formulaId, { quantity: "50", depotId: s.depot, overWeek: true }));
    m = { formula: formulaId, making: makingId, batch: (await env.owner.query(`select batch_id b from stock_makings where id = $1`, [makingId])).rows[0].b as string };
    made.set(b.tenantId, m);
  }
  for (const x of [m.formula, m.making, m.batch]) env.victimSecret(x);
  return { ...s, ...m };
}
const formula = (env: IsolationEnv) => made.get(env.victim.tenantId)?.formula ?? "", making = (env: IsolationEnv) => made.get(env.victim.tenantId)?.making ?? "", mixed = (env: IsolationEnv) => shelves.get(env.victim.tenantId)?.mix.stock ?? "";
const racikRoute = (id: string, expect: "filtered" | "not-found", of: (env: IsolationEnv) => string, run: (env: IsolationEnv, m: Awaited<ReturnType<typeof racik>>) => Promise<unknown>): IsolationCase =>
  ({ kind: "route", id, expect, marker: of, run: async (env) => run(env, await racik(env)).then(ok, notFound) });

export default defineCases(
  racikRoute("/stok/racik", "filtered", formula, (env) => mine(env, (db) => makingHome(db, null))),
  racikRoute("/stok/racik/formula/baru", "filtered", mixed, (env) => mine(env, (db) => formulaOptions(db))),
  racikRoute("/stok/racik/formula/[id]", "not-found", formula, (env, m) => mine(env, (db) => formulaPage(db, m.formula))),
  racikRoute("/stok/racik/formula/[id]/buat", "not-found", formula, (env, m) => mine(env, (db) => makePlan(db, m.formula, "10"))),
  racikRoute("/stok/racik/[id]", "not-found", making, (env, m) => mine(env, (db) => makingPage(db, m.making))),
  racikRoute("/stok/racik/[id]/label", "not-found", making, (env, m) => mine(env, (db) => makingPage(db, m.making))),
  {
    // The switch takes no id: it is the caller's own clinic. The draft is withdrawn again, so each run can write one.
    kind: "action", id: "app/(app)/stok/racik/actions", marker: formula,
    async run(env) {
      const m = await racik(env), b = env.victim;
      const draft = (await as(env, b, "pharmacist", (db) => saveFormula(db, k(), null, recipe(m)))).formulaId;
      const attempts = {
        save: await outcome(mine(env, (db) => saveFormula(db, k(), draft, { ...recipe(m), steps: "Coba lintas klinik" }))),
        make: await outcome(mine(env, (db) => makeStock(db, k(), m.formula, { quantity: "1", depotId: m.depot, overWeek: true }))),
        withdraw: await outcome(mine(env, (db) => decideFormula(db, k(), draft, "withdraw", "Coba lintas"))),
      };
      if (attempts.withdraw !== "done") await as(env, b, "pharmacist", (db) => decideFormula(db, k(), draft, "withdraw", "Uji selesai"));
      return { attempts, body: { ...attempts, read: await mine(env, (db) => formulaPage(db, m.formula)).then((x) => x.formula.id, () => null) } };
    },
  },
  {
    kind: "action", id: "app/(app)/apotek/made-actions", marker,
    async run(env) {
      const m = await racik(env);
      const attempts = { fill: await outcome(mine(env, (db) => fillFromMaking(db, k(), m.mixed, m.batch))) };
      return { attempts, body: { ...attempts, read: await mine(env, (db) => pickupGet(db, m.item)).then((x) => x.patient.name, () => null) } };
    },
  },
  route("/apotek/resep", "filtered", marker, (env) => mine(env, (db) => pickupList(db))),
  route("/apotek/resep/[id]", "not-found", marker, (env, s) => mine(env, (db) => pickupGet(db, s.item))),
  route("/apotek/serahkan/[id]/racik", "not-found", (env) => shelves.get(env.victim.tenantId)?.cream.batch ?? "", (env, s) => mine(env, (db) => compoundingOptions(db, s.mixed))),
  route("/stok/golongan", "filtered", stock, (env) => mine(env, (db) => listProfiles(db))),
  route("/stok/kartu/cetak", "not-found", stock, (env, s) => mine(env, async (db) => ({ item: await getProfile(db, s.cream.stock), documents: await cardDocuments(db, s.cream.stock, null, null, null) }))),
  {
    kind: "action", id: "app/(app)/apotek/rx-actions", marker,
    async run(env) {
      const s = await seed(env);
      const attempts = {
        days: await outcome(mine(env, (db) => setSupplyDays(db, k(), s.waiting, 5))),
        split: await outcome(mine(env, (db) => splitDispensing(db, k(), s.waiting, 1))),
        compound: await outcome(mine(env, (db) => compound(db, k(), s.mixed, { useBy: new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10), storage: "ruang", form: "kering", ingredients: [{ batchId: s.cream.batch, depotId: s.depot, quantity: "1" }] }))),
        copy: await outcome(mine(env, (db) => makeCopy(db, k(), s.handed, "arsip"))),
        pickup: await outcome(mine(env, (db) => requestPickup(db, k(), s.item, REPEAT))),
        cancel: await outcome((async () => {
          // as A nothing was requested, so B's own pharmacist asks: the request is live when the attempt runs
          const live = async () => (await env.owner.query(`select id from prescription_pickups where prescription_item_id = $1 and state = 'waiting'`, [s.item])).rows[0]?.id as string | undefined;
          if (!(await live())) await as(env, env.victim, "pharmacist", (db) => requestPickup(db, k(), s.item, REPEAT));
          const id = (await live())!;
          return mine(env, (db) => cancelPickup(db, k(), id, "Coba lintas"));
        })()),
      };
      return { attempts, body: { ...attempts, read: await mine(env, (db) => pickupGet(db, s.item)).then((x) => x.patient.name, () => null) } };
    },
  },
  {
    kind: "action", id: "app/(app)/kasir/pickup-actions", marker,
    async run(env) {
      const s = await seed(env);
      const { id } = await as(env, env.victim, "pharmacist", (db) => requestPickup(db, k(), s.item, REPEAT));
      const attempts = { bill: await outcome(mine(env, (db) => billPickups(db, k(), [id]), "fo_cashier")) };
      return { attempts, body: { ...attempts, read: await mine(env, (db) => pickupGet(db, s.item)).then((x) => x.patient.name, () => null) } };
    },
  },
  {
    // The start date (rulesAction) takes no id: it is the caller's own clinic.
    kind: "action", id: "app/(app)/stok/golongan/actions", marker: stock,
    async run(env) {
      const s = await seed(env);
      const attempts = { profile: await outcome(mine(env, (db) => setProfile(db, k(), s.cream.stock, { group: "cosmetic", maker: "PT Coba Lintas" }))) };
      return { attempts, body: { ...attempts, read: await mine(env, (db) => getProfile(db, s.cream.stock)).then((x) => x.item_id, () => null) } };
    },
  },
);
