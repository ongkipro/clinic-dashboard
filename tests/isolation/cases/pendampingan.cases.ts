// Pendampingan (UX-7, PR-9, T-051): the BC's queue of a branch (pendampingan_visits), one visit's flow page
// (pendampingan_visit) and the actions (open, save, send). Each run seeds in B a fresh patient with an open
// walk-in visit, then runs as a BC of the caller's own branch: B's branch queue is not found, B's visit page
// is not found, opening, saving and sending on B's visit or intake are refused. As B's BC (positive control)
// everything succeeds. HYG-AUDIT-2 (C-01): each run also seeds a doctor's examination with a plan item (a stocked
// product of B); the visit page reads the plan projection (plan_options) and the actions add Konfirmasi
// (selection_confirm on B's plan item), refused as A. Synthetic data on a local database (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, openExam, planOptions } from "../../../src/modules/clinical/exam/exam";
import { openIntake, queue, saveIntake, sendIntake, visitIntake } from "../../../src/modules/clinical/intake/intake";
import { saveItem } from "../../../src/modules/inventory/stock";
import { chooseItemAgain, choosePackage, madeChoice, recordNoPurchase, unchoosePackage, visitChoices, withdrawItem, withdrawNoPurchase } from "../../../src/modules/pharmacy/choices";
import { confirmSelection } from "../../../src/modules/pharmacy/pharmacy";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

const bcs = new Map<string, string>();
// A BC of the tenant's case branch (one per tenant; the acting BC of each run).
async function bcOf(env: IsolationEnv, tenantId: string, branchId: string): Promise<string> {
  const known = bcs.get(tenantId);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('BC', $1) returning id`, [`bc.pdm51.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "BC Pendampingan" });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role: "bc" });
    await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  bcs.set(tenantId, acc);
  return acc;
}
// Seeding staff of B (doctor, owner, pharmacist): one per tenant and role, never the surface under test.
type SeedRole = "doctor" | "owner" | "pharmacist";
const seeders = new Map<string, string>();
async function seedAs<T>(env: IsolationEnv, role: SeedRole, fn: (db: never) => Promise<T>): Promise<T> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  let acc = seeders.get(`${t}:${role}`);
  if (!acc) {
    acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.pdm51.${t}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId: t, accountId: acc, displayName: `Staf ${role}` });
    const c = await env.owner.connect();
    try {
      const rid = await assignRole(c, { tenantId: t, staffId, role });
      if (role !== "owner") await assignBranch(c, { tenantId: t, staffRoleId: rid, branchId: b });
    } finally {
      c.release();
    }
    seeders.set(`${t}:${role}`, acc);
  }
  const ctx = await resolveContext(env.app, acc, { tenantId: t, actingRole: role, activeBranchId: role === "owner" ? undefined : b });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
// A stocked product version of B (published by its owner, linked to stock by its pharmacist), once per tenant.
const products = new Map<string, string>();
async function product(env: IsolationEnv): Promise<string> {
  const t = env.victim.tenantId;
  const known = products.get(t);
  if (known) return known;
  const p = await seedAs(env, "owner", (db) => publish(db, { kind: "product", code: `PDM-${t.slice(0, 6).toUpperCase()}` },
    { name: "Produk Rahasia Pendampingan", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 50_000 } as never, "Produk uji isolasi"));
  await seedAs(env, "pharmacist", (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: p.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  products.set(t, p.versionId);
  return p.versionId;
}
async function asBc<T>(env: IsolationEnv, fn: (db: never) => Promise<T>): Promise<T> {
  const t = env.actor.tenantId;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t]);
  const acc = await bcOf(env, t, env.actor.branchId);
  const ctx = await resolveContext(env.app, acc, { tenantId: t, actingRole: "bc", activeBranchId: env.actor.branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}

let runs = 0;
const latest = new Map<string, { name: string; visit: string; intake: string; item: string }>();
// A fresh secret patient in B with an open walk-in visit, a draft intake by B's BC and a doctor's plan with one item.
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const bAcc = await bcOf(env, t, b);
  const by = (await env.owner.query(`select s.id from staff s join memberships m on m.id = s.membership_id where m.account_id = $1 and s.tenant_id = $2`, [bAcc, t])).rows[0].id as string;
  const name = `Pasien Rahasia Pendampingan ${t.slice(0, 8)} ${++runs}`;
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, name, b, by],
  )).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, by])).rows[0].id as string;
  const ctx = await resolveContext(env.app, bAcc, { tenantId: t, actingRole: "bc", activeBranchId: b });
  const { intakeId: intake } = await withTenantContext(env.app, ctx, (db) => openIntake(db, crypto.randomUUID(), visit));
  const version = await product(env);
  const { examId } = await seedAs(env, "doctor", (db) => openExam(db, crypto.randomUUID(), visit));
  const { planId } = await seedAs(env, "doctor", (db) => createPlan(db, crypto.randomUUID(), examId, "Program Rahasia Pendampingan", "Kondisi rahasia"));
  const { itemId: item } = await seedAs(env, "doctor", (db) => addPlanItem(db, crypto.randomUUID(), examId, planId, { stage: 1, catalog_version_id: version, qty: 1 }));
  for (const s of [name, patient, visit, intake, examId, planId, item]) env.victimSecret(s);
  const r = { name, visit, intake, item };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";

export default defineCases(
  {
    kind: "route",
    id: "/pendampingan",
    expect: "not-found",
    marker,
    async run(env) {
      await victim(env);
      return asBc(env, (db) => queue(db as never, env.victim.branchId).then((x) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) }), notFound));
    },
  },
  {
    kind: "route",
    id: "/pendampingan/[visitId]",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await victim(env);
      // The page also reads the plan projection (plan_options) for steps 3-4: both reads are refused as A, or the case fails.
      const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
      const page = await asBc(env, (db) => visitIntake(db as never, v.visit).then(ok, notFound));
      const plans = await asBc(env, (db) => planOptions(db as never, v.visit).then(ok, notFound));
      const choices = await asBc(env, (db) => visitChoices(db as never, v.visit).then(ok, notFound)); // N01 (0215)
      const made = await asBc(env, (db) => madeChoice(db as never, v.visit).then(ok, notFound)); // Ubah Pilihan (0615)
      if ([page, plans, choices, made].every((r) => r.status === 404)) return { status: 404, body: null };
      return { status: 200, body: { page: page.body, plans: plans.body, choices: choices.body, made: made.body } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/pendampingan/actions",
    // The complaint reaches the body only when the save succeeded and the page is read back (positive control).
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const open = await outcome(asBc(env, (db) => openIntake(db as never, crypto.randomUUID(), v.visit)));
      const save = await outcome(asBc(env, (db) => saveIntake(db as never, crypto.randomUUID(), v.intake, { complaint: "Keluhan uji isolasi" })));
      // 0662: with B's true version, as saveAction
      const at = (await env.owner.query(`select to_jsonb(updated_at) #>> '{}' as at from intakes where id = $1`, [v.intake])).rows[0].at as string;
      const saveShown = await outcome(asBc(env, (db) => saveIntake(db as never, crypto.randomUUID(), v.intake, { complaint: "Keluhan uji isolasi" }, { goals: {}, shown: at })));
      const send = await outcome(asBc(env, (db) => sendIntake(db as never, crypto.randomUUID(), v.intake)));
      const confirm = await outcome(asBc(env, (db) => confirmSelection(db as never, crypto.randomUUID(), v.visit, { items: [{ planItemId: v.item }] })));
      const read = await asBc(env, (db) => visitIntake(db as never, v.visit).then((x) => x.patient.name, () => null));
      return { attempts: { open, save, saveShown, send, confirm }, body: { open, save, saveShown, send, confirm, read } };
    },
  },
  {
    kind: "action",
    // N01 (0215): the package choice, "Pasien Tidak Membeli" and taking either back. "refused" is the visit's own state (the
    // examination of the fixture is unsigned): only B's staff reach it, a caller of A is told the visit does not exist.
    id: "app/(app)/pendampingan/choices-actions",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      await env.owner.query(`update visits set doctor = 'done' where id = $1`, [v.visit]);
      const record = await outcome(asBc(env, (db) => recordNoPurchase(db as never, crypto.randomUUID(), v.visit, "price")));
      const withdraw = await outcome(asBc(env, (db) => withdrawNoPurchase(db as never, crypto.randomUUID(), v.visit)));
      const read = await asBc(env, (db) => visitIntake(db as never, v.visit).then((x) => x.patient.name, () => null));
      const choose = await outcome(asBc(env, (db) => choosePackage(db as never, crypto.randomUUID(), v.visit, v.item)));
      const unchoose = await outcome(asBc(env, (db) => unchoosePackage(db as never, crypto.randomUUID(), v.visit, v.item)));
      // Ubah Pilihan (0615): nothing is chosen on the fixture's visit, so B's own staff are refused by the visit's state; a caller of A is told it does not exist.
      const back = await outcome(asBc(env, (db) => withdrawItem(db as never, crypto.randomUUID(), v.visit, v.item)));
      const again = await outcome(asBc(env, (db) => chooseItemAgain(db as never, crypto.randomUUID(), v.visit, v.item)));
      return { attempts: { record, withdraw }, body: { record, withdraw, choose, unchoose, back, again, read } };
    },
  },
);
