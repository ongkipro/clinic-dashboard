// A small synthetic clinic for the pharmacy tests (0328 to 0330): two branches, its staff, products with stock, visits. MIG-2: synthetic data only.
import type pg from "pg";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness, testPool } from "../rls/harness";

export type Person = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
export type Product = { item: string; version: string; stock: string; batch: string };
export const key = () => crypto.randomUUID();
export const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? ""}:${e.message}`));
export const day = (n: number) => new Date(Date.now() + 7 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10); // the date of the clinic (WIB), also between midnight and 07.00
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
process.env.DEPLOY_ENV = "local"; // synthetic data: the go-live check of the vendor profile does not apply
let n = 0;

export type Clinic = Awaited<ReturnType<typeof clinic>>;
/** `at`: another clinic in the same database. */
export async function clinic(name: string, at?: { h: Harness; app: pg.Pool; owner: pg.Pool }, o: { pharmacist?: boolean } = {}) {
  const h = at?.h ?? (await createHarness(process.env.QP_FOLDER ? { migrate: (u) => runMigrations(u, { folder: process.env.QP_FOLDER }) } : undefined));
  const app = at?.app ?? (await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 }));
  const owner = at?.owner ?? testPool({ connectionString: h.ownerUrl(), max: 2 });
  const q = async (sql: string, args: unknown[] = []) => (await h.admin.query(sql, args)).rows;
  const tenantId = (await q(`insert into tenants_registry (lifecycle_state) values ('live') returning id`))[0].id as string;
  await q(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const branch = async (code: string) => (await q(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, code]))[0].id as string;
  const b1 = await branch("WH1");
  const t = { tenantId, b1, b2: o.pharmacist === false ? b1 : await branch("WH2") };
  const person = async (role: Role, ...branches: string[]): Promise<Person> => {
    const acc = (await q(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`apotek${++n}.${tenantId.slice(-6)}@klinik-sintetis.test`]))[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf Apotek ${n}` });
    const rid = await assignRole(h.admin, { tenantId, staffId, role });
    const wide = WIDE.includes(role);
    if (!wide) for (const b of branches.length ? branches : [b1]) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: b });
    return { acc, staffId, tenantId, role, branch: wide ? undefined : branches[0] ?? b1 };
  };
  const as = async <R>(p: Person, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
  const OWN = await person("owner"); const FH = await person("facility_head"); const DOC = await person("doctor"); const FO = await person("fo_cashier");
  const MGR = await person("manager"); const PUR = await person("purchasing");
  const PH = o.pharmacist === false ? FH : await person("pharmacist");
  const credential = async (p: Person, kind: string, profession: string, b: string | null, expires: string | null) => {
    const id = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', $7, $5, '2024-01-01', $6, $8) returning id`, [tenantId, p.staffId, kind, `NO-${++n}`, b, expires, profession, OWN.staffId]))[0].id as string;
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  };
  await credential(DOC, "str", "dokter", null, null); await credential(DOC, "sip", "dokter", b1, "2099-12-31");
  const supplier = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Sintetis" }))).supplierId;
  const patient = async (full = "Pasien Apotek", birth = "1990-01-01") => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await q(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, $7, 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $6, 'fo_cashier') returning id`,
    [tenantId, b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), full, FO.staffId, birth]))[0].id as string;
  };
  return {
    h, app, owner, q, t, person, as, patient, OWN, FH, DOC, FO, MGR, PUR, PH,
    sipa: (p: Person, b: string, expires = "2099-12-31") => credential(p, "sipa", "apoteker", b, expires),
    today: () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10),
    async product(label: string, price: number, reg?: string, empty = false): Promise<Product> {
      const v = await as(OWN, (db) => publish(db, { kind: "product", code: `W${++n}` }, { name: label, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price } as never, "Produk"));
      const { saveItem } = await import("../../src/modules/inventory/stock");
      const stock = (await as(o.pharmacist === false ? PUR : PH, (db) => saveItem(db, key(), null, { catalogItemId: v.itemId, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: reg ?? null }))).itemId;
      if (empty) return { item: v.itemId, version: v.versionId, stock, batch: "" };
      const got = await as(PUR, (db) => receiveFromSupplier(db, key(), b1, { supplierId: supplier, itemId: stock, batchNo: `B${n}`, expiry: day(300), quantity: "100", unitCost: 10_000, reason: "penerimaan" }));
      return { item: v.itemId, version: v.versionId, stock, batch: (await q(`select batch_id from supplier_receipts where id = $1`, [got.receiptId]))[0].batch_id as string };
    },
    async visit(full?: string, birth?: string) {
      const pid = await patient(full, birth);
      const v = (await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [tenantId, b1, pid, FO.staffId]))[0].id as string;
      const exam = await as(DOC, (db) => openExam(db, key(), v));
      return { pid, v, exam: exam.examId };
    },
    async plan(v: string, ps: Product[]) {
      const exam = (await q(`select id from examinations where visit_id = $1`, [v]))[0].id as string;
      const p = await as(DOC, (db) => createPlan(db, key(), exam, "Rencana Kulit", "Kulit kusam"));
      const out: string[] = [];
      for (const x of ps) out.push((await as(DOC, (db) => addPlanItem(db, key(), exam, p.planId, { catalog_version_id: x.version, qty: 1, stage: 1 }))).itemId);
      return out;
    },
    async close() { if (at) return; await app.end(); await owner.end(); await h.close(); },
  };
}
