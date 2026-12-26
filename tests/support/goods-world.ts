// One made-up clinic with two branches, every role the goods functions need, items, patients and a second clinic beside it. For the tests of stock, pharmacy and purchasing.
import type pg from "pg";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { type ItemInput, receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { releaseBatch } from "../../src/modules/inventory/transfers/transfers";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { getDispensing, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "./hand-over";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { createHarness, testPool } from "../rls/harness";
import { EVIDENCE } from "./evidence";

process.env.DEPLOY_ENV = "local";
export type Person = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
export type Item = { cat: string; version: string; id: string; name: string };
export type Bill = { invoiceId: string; total: number };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
export const key = () => crypto.randomUUID();
export const day = (d: number) => new Date(Date.now() + d * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);
/** "ok", or the refusal with its reason; a raw database error as "raw:<sqlstate>:<message>". */
export const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? ""}:${e.message}`));
export const releaseHeld = (db: pg.ClientBase, k: string, batchId: string) => releaseBatch(db, k, batchId, "Kemasan aman setelah diperiksa", EVIDENCE);
export { holdBatch, receiveStock } from "../../src/modules/inventory/stock";

export async function goodsWorld(name: string) {
  const h = await createHarness();
  const app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  const worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  const owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  let n = 0;
  async function tenant(label: string) {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT ${label}`]);
    const br = async (c: string, b: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, c, b])).rows[0].id as string;
    return { tenantId, b1: await br("GW1", "Cabang Satu"), b2: await br("GW2", "Cabang Dua") };
  }
  type T = Awaited<ReturnType<typeof tenant>>;
  async function person(t: T, role: Role, branch = t.b1): Promise<Person> {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`gw${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `${role} ${n}` });
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    const wide = WIDE.includes(role);
    if (!wide) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
    return { acc, staffId, tenantId: t.tenantId, role, branch: wide ? undefined : branch };
  }
  const as = async <R>(p: Person, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
  async function patient(t: T, full = "Pasien Barang"): Promise<string> {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
               (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, t.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), full])).rows[0].id as string;
  }
  const A = await tenant(name); const B = await tenant(`${name} Lain`);
  const [OWN, FIN, PUR, MGR, FO, PH, NUR, BC, THE] = [await person(A, "owner"), await person(A, "finance"), await person(A, "purchasing"), await person(A, "manager"), await person(A, "fo_cashier"), await person(A, "pharmacist"),
    await person(A, "nurse"), await person(A, "bc"), await person(A, "therapist")];
  const [FO2, PH2, MGR2, NUR2] = [await person(A, "fo_cashier", A.b2), await person(A, "pharmacist", A.b2), await person(A, "manager", A.b2), await person(A, "nurse", A.b2)];
  const other = { ...B, OWN: await person(B, "owner"), FO: await person(B, "fo_cashier"), PH: await person(B, "pharmacist"), MGR: await person(B, "manager"), NUR: await person(B, "nurse"), PUR: await person(B, "purchasing") };
  const patients = [await patient(A, "Rina Satu"), await patient(A, "Dewi Dua"), await patient(A, "Sari Tiga")];
  const supplier = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Uji" }))).supplierId;
  const PRICE = 100_000;
  async function item(kind: "product" | "material", code: string, over: Partial<ItemInput> = {}): Promise<Item> {
    const label = `Barang ${code}`;
    const v = await as(OWN, (db) => publish(db, { kind, code }, { name: label, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: PRICE } as never, "Uji"));
    const id = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: v.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true, ...(kind === "product" ? { registrationNo: `NA1824${String(++n).padStart(7, "0")}` } : {}), ...over }))).itemId;
    return { cat: v.itemId, version: (v as { versionId: string }).versionId, id, name: label };
  }
  /** goods with a price: a receipt from the supplier. Returns the batch. */
  async function buy(it: Item, quantity: string, unitCost: number, o: { branch?: string; expiry?: string; batchNo?: string } = {}): Promise<string> {
    const got = await as(PUR, (db) => receiveFromSupplier(db, key(), o.branch ?? A.b1, { supplierId: supplier, itemId: it.id, batchNo: o.batchNo ?? `S-${key().slice(0, 6)}`, expiry: o.expiry ?? day(300), quantity, unitCost, reason: "penerimaan" }));
    return (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [got.receiptId])).rows[0].batch_id as string;
  }
  const stock = (it: Item, quantity: string, p: Person = PH, expiry = day(300)) =>
    as(p, (db) => receiveStock(db, key(), null, { itemId: it.id, batchNo: `B-${key().slice(0, 6)}`, expiry, quantity, reason: "stok_awal" }));
  async function sell(it: Item, quantity: number, patientId: string | null): Promise<Bill> {
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId, counter: true }));
    const r = await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: it.cat, quantity }]));
    return { invoiceId: r.invoice_id, total: PRICE * quantity };
  }
  const pay = (b: Bill) => as(FO, (db) => receivePayment(db, key(), b.invoiceId, [{ method: "cash", amount: b.total, cashTendered: b.total }]));
  async function handOverBill(b: Bill) {
    for (const { id } of (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [b.invoiceId])).rows as { id: string }[]) {
      await as(PH, (db) => prepareDispensing(db, key(), id));
      const need = (await as(PH, (db) => getDispensing(db, id))).checks_needed;
      await as(PH, (db) => handOver(db, key(), id, { checks: Object.fromEntries(need.map((c) => [c, true])) }));
    }
  }
  const depot = async (branch: string, kind = "gudang") => (await h.admin.query(`select id from depots where branch_id = $1 and kind = $2 order by is_default desc, created_at limit 1`, [branch, kind])).rows[0]?.id as string;
  /** a fixture row past the guards of its table (the first table named in the statement), which stand again afterwards; foreign keys always hold */
  async function raw<R>(sql: string, args: unknown[] = []): Promise<R[]> {
    const t = /(?:into|update) (\w+)/.exec(sql)![1];
    await h.admin.query(`alter table ${t} disable trigger user`);
    try { return (await h.admin.query(sql, args)).rows as R[]; } finally { await h.admin.query(`alter table ${t} enable trigger user`); }
  }
  /** a visit of a new patient in which `versionId` was done and finished by the nurse */
  async function performed(versionId: string): Promise<{ visit: string; planItem: string }> {
    const one = async (sql: string, args: unknown[]) => (await raw<{ id: string }>(`${sql} returning id`, args))[0].id;
    const who = await patient(A, `Pasien Tindakan ${++n}`);
    const visit = await one(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [A.tenantId, A.b1, who, FO.staffId]);
    const exam = await one(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id) values ($1, $2, $3, $4, $5)`, [A.tenantId, A.b1, visit, who, NUR.staffId]);
    const plan = await one(`insert into care_plans (tenant_id, branch_id, patient_id, title, condition, created_exam_id, created_by) values ($1, $2, $3, 'Rencana', 'Kondisi', $4, $5)`, [A.tenantId, A.b1, who, exam, NUR.staffId]);
    const planItem = await one(`insert into plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty) values ($1, $2, $3, $4, 1, $5, 1)`, [A.tenantId, A.b1, plan, exam, versionId]);
    await raw(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, state, started_by, started_as, start_command_key, started_at, finished_at, finished_by, finished_as,
      finish_command_key, outcome) values ($1, $2, $3, $4, $5, true, 'finished', $5, 'nurse', $6, now() - interval '1 hour', now(), $5, 'nurse', $7, 'completed')`, [A.tenantId, A.b1, visit, planItem, NUR.staffId, `k-${key()}`, `k-${key()}`]);
    return { visit, planItem };
  }
  return { h, app, worker, owner, raw, performed, ...A, OWN, FIN, PUR, MGR, FO, PH, NUR, BC, THE, FO2, PH2, MGR2, NUR2, other, patients, supplier, as, person, patient, item, buy, stock, sell, pay, handOver: handOverBill, depot,
    close: async () => { await app.end(); await worker.end(); await owner.end(); await h.close(); } };
}
export type GoodsWorld = Awaited<ReturnType<typeof goodsWorld>>;
