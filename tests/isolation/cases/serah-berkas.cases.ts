// Serahkan Produk, the letter page and recipients of a recall, and the doctor's own print of a prescription (0328, 0330). Each run seeds in B a cosmetic that waits, a
// recalled batch that reached a patient and a signed prescription; then reads as the caller's own staff: B's rows are absent or not found. As B's staff (positive
// control) everything is there. The commands across clinics are in tests/pharmacy. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { openExam } from "../../../src/modules/clinical/exam/exam";
import { setProfile } from "../../../src/modules/inventory/groups";
import { recallList } from "../../../src/modules/inventory/recall";
import { holdBatch, receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { prescriptionCopy } from "../../../src/modules/pharmacy/copy";
import { cosmeticList, setCosmeticHandover } from "../../../src/modules/pharmacy/cosmetics";
import { addPrescriptionItem, CHECKS, type Check, confirmSelection, createPrescription, prepareDispensing, recallTrace, signPrescription } from "../../../src/modules/pharmacy/pharmacy";
import { handOver } from "../../support/hand-over";
import { releaseMedicine } from "../../../src/modules/pharmacy/product-bill";
import { stepUpForTests } from "../../support/step-up";
import { defineCases, type IsolationCase, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
type R = "doctor" | "pharmacist" | "owner" | "fo_cashier" | "facility_head";
type T = { tenantId: string; branchId: string };
const accOf = new Map<string, string>(); const staffOf = new Map<string, string>();
async function as<X>(env: IsolationEnv, t: T, role: R, fn: (db: never) => Promise<X>): Promise<X> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t.tenantId]);
  const id = `${t.tenantId}:${role}`;
  if (!accOf.has(id)) {
    const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.berkas.${t.tenantId}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Berkas ${role}` });
    const c = await env.owner.connect();
    try {
      const rid = await assignRole(c, { tenantId: t.tenantId, staffId, role });
      if (role !== "owner") await assignBranch(c, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
    } finally { c.release(); }
    accOf.set(id, acc); staffOf.set(id, staffId);
  }
  const ctx = await resolveContext(env.app, accOf.get(id)!, { tenantId: t.tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : t.branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const mine = <X>(env: IsolationEnv, role: R, fn: (db: never) => Promise<X>) => as(env, env.actor, role, fn);
const k = () => crypto.randomUUID();
const ALL = Object.fromEntries(CHECKS.map((c) => [c, true])) as Record<Check, boolean>;

type Seed = { name: string; batch: string; rx: string };
const latest = new Map<string, Seed>();
let runs = 0;
async function seed(env: IsolationEnv): Promise<Seed> {
  const b = env.victim; const code = `${b.tenantId.slice(0, 6).toUpperCase()}${++runs}`;
  for (const t of [env.actor, b]) { // both clinics chose it, by a pharmacist with a SIPA: only the tenant keeps them apart
    await as(env, t, "pharmacist", async () => null);
    for (const r of ["facility_head", "owner"] as const) await as(env, t, r, async () => null);
    const ph = staffOf.get(`${t.tenantId}:pharmacist`)!; const fh = staffOf.get(`${t.tenantId}:facility_head`)!; const own = staffOf.get(`${t.tenantId}:owner`)!;
    const has = (await env.owner.query(`select 1 from staff_credentials where staff_id = $1 and kind = 'sipa'`, [ph])).rowCount;
    if (!has) {
      const id = (await env.owner.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
        values ($1, $2, 'sipa', 'SIPA-UJI', 'Dinas Kesehatan', 'apoteker', $3, '2024-01-01', '2099-12-31', $4) returning id`, [t.tenantId, ph, t.branchId, own])).rows[0].id as string;
      await env.owner.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh]);
    }
    // the harness fills every tenant table, this one too: the same choice twice is refused
    const on = (await env.owner.query(`select cosmetic_handover_on($1, $2) as on`, [t.tenantId, t.branchId])).rows[0].on as boolean;
    if (!on) await as(env, t, "pharmacist", (db) => setCosmeticHandover(db, k(), true));
  }
  await as(env, b, "doctor", async () => null);
  const product = async (c: string, name: string, reg: string | null) => {
    const v = await as(env, b, "owner", (db) => publish(db, { kind: "product", code: `${c}-${code}` }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 10_000 } as never, "Produk"));
    const { itemId } = await as(env, b, "pharmacist", (db) => saveItem(db, k(), null, { catalogItemId: v.itemId, unit: "tube", storage: "ruang", highValue: false, active: true, registrationNo: reg }));
    const { batchId } = await as(env, b, "pharmacist", (db) => receiveStock(db, k(), null, { itemId, batchNo: `BK-${code}-${c}`, expiry: "2099-01-01", quantity: "1000", reason: "stok_awal" }));
    return { version: v.versionId, itemId, batchId };
  };
  const sun = await product("BKS", "Tabir Surya Rahasia", "NA18210100001");
  await as(env, b, "pharmacist", (db) => setProfile(db, k(), sun.itemId, { group: "cosmetic" }));
  const cream = await product("BKK", "Krim Rahasia Berkas", null);
  const doc = staffOf.get(`${b.tenantId}:doctor`)!;
  const name = `Pasien Rahasia Berkas ${b.tenantId.slice(0, 8)} ${runs}`;
  const id = k().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [b.tenantId, name, b.branchId, doc, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [b.tenantId, b.branchId, patient, doc])).rows[0].id as string;
  await as(env, b, "doctor", (db) => openExam(db, k(), visit));
  await as(env, b, "fo_cashier", (db) => confirmSelection(db, k(), visit, { items: [{ catalogVersionId: sun.version, quantity: "1" }] }));
  const { prescriptionId } = await as(env, b, "doctor", (db) => createPrescription(db, k(), visit));
  await as(env, b, "doctor", (db) => addPrescriptionItem(db, k(), prescriptionId, { catalogVersionId: cream.version, quantity: "1", externalUse: false, signa: "Rahasia oles malam" }));
  await as(env, b, "doctor", (db) => signPrescription(db, k(), prescriptionId, stepUpForTests()));
  const rx = (await env.owner.query(`select id from dispensings where visit_id = $1 and prescription_item_id is not null`, [visit])).rows[0].id as string;
  await as(env, b, "pharmacist", (db) => releaseMedicine(db, k(), rx, { kind: "safety", reason: "Uji isolasi" }));
  await as(env, b, "pharmacist", (db) => prepareDispensing(db, k(), rx));
  await as(env, b, "pharmacist", (db) => handOver(db, k(), rx, { checks: ALL }));
  await as(env, b, "pharmacist", (db) => holdBatch(db, k(), cream.batchId, "recalled", "Surat penarikan"));
  for (const x of [name, patient, visit, prescriptionId, rx, cream.batchId, cream.itemId]) env.victimSecret(x);
  const s = { name, batch: cream.batchId, rx };
  latest.set(b.tenantId, s);
  return s;
}
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const route = (id: string, expect: "filtered" | "not-found", of: (env: IsolationEnv) => string, run: (env: IsolationEnv, s: Seed) => Promise<unknown>): IsolationCase =>
  ({ kind: "route", id, expect, marker: of, run: async (env) => run(env, await seed(env)).then(ok, notFound) });

export default defineCases(
  route("/apotek/produk", "filtered", marker, (env) => mine(env, "fo_cashier", (db) => cosmeticList(db))),
  route("/pemeriksaan/[visitId]/resep/[dispensing]", "not-found", marker, (env, s) => mine(env, "doctor", (db) => prescriptionCopy(db, s.rx))),
  route("/stok/penarikan/[id]/cetak", "not-found", (env) => latest.get(env.victim.tenantId)?.batch ?? "", (env, s) => mine(env, "facility_head", async (db) => {
    const row = (await recallList(db, "")).rows.find((r) => r.id === s.batch);
    if (!row) throw new CommandError("ERR_NOT_FOUND");
    return row;
  })),
  route("/stok/penarikan/[id]/ekspor#route", "not-found", marker, (env, s) => mine(env, "pharmacist", (db) => recallTrace(db, s.batch))),
);
