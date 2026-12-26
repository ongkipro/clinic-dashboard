// HYG-AUDIT-61: in-repo seed for tests/ui/piutang.spec.ts (pnpm ui:run; not part of pnpm test).
// T-078 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic, two branches; FO, a second FO,
// manager, owner, auditor, admin pusat, pharmacist, facility head; paid tagihan to refund; a cash refund pending; an open
// receivable; a visit with a delivered unpaid remainder; a paid counter serum handed over (HYG-AUDIT-96: a delivered line, so
// Ajukan Refund offers "Barang kembali utuh"). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../../src/modules/cashier/receivables/receivables";
import { receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { CHECKS, type Check, prepareDispensing } from "../../../src/modules/pharmacy/pharmacy";
import { handOver } from "../../support/hand-over";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-078 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool: pg.Pool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Kasir Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("BSD", "Cabang BSD");
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fo", "fo_cashier", "Rina Kasir"], ["fo2", "fo_cashier", "Doni Kasir"], ["fin", "finance", "Lina Keuangan"], ["mgr", "manager", "Budi Manajer"],
    ["au", "auditor", "Tari Auditor"], ["ph", "pharmacist", "apt. Sari"], ["bc", "bc", "Maya BC"], ["ap", "admin_pusat", "Sinta Admin Pusat"],
    ["fh", "facility_head", "dr. Hana PJ"]] as const) {
    const email = `${key}.t078@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!["owner", "auditor", "admin_pusat", "finance"].includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: ["owner", "auditor", "admin_pusat", "finance"].includes(people[key].role) ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const svc = async (c: string, name: string, price: number) => {
    const v = await as("own", (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (v.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v;
  };
  const facial = await svc("PT-FAC", "Facial Brightening", 600_000);
  const serum = (await as("own", (db) => publish(db, { kind: "product", code: "PT-SRM" }, { name: "Serum Vitamin C", tax_category: "non_object", tax_basis: "Barang", normal_price: 333_000 } as never, "Produk"))).itemId;
  await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const pat = async (name: string, mrn: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                             marital_status, registered_branch_id, created_by, created_as)
       values ($1, $5, $6, '1992-04-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $7, 'fo_cashier') returning id`,
      [t, b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), mrn, name, people.fo.staffId])).rows[0].id as string;
  };
  const dewi = await pat("Dewi Lestari", "RM-0000000078001");
  const ayu = await pat("Ayu Pratiwi", "RM-0000000078002");
  const sari = await pat("Sari Wulandari", "RM-0000000078003");
  // Paid tagihan to refund: Dewi's facial (a service, undelivered) and serum ×2 (counter, not handed).
  const paidVisit = async (pid: string, item: string, qty: number, price: number, counter = false) => {
    const { invoiceId } = await as("fo", (db) => openKasirInvoice(db, k(), counter ? { counter: true, patientId: pid } : { patientId: pid }));
    await as("fo", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: item, quantity: qty }]));
    await as("fo", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: price * qty, cashTendered: price * qty }]));
    return invoiceId;
  };
  const invFacial = await paidVisit(dewi, facial.itemId, 1, 600_000);
  const invSerum = await paidVisit(ayu, serum, 2, 333_000, true);
  // A cash refund pending (FO2 requested: the owner approves in the browser).
  const serumLine = (await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invSerum])).rows[0].id as string;
  const cash = await as("fo2", (db) => requestRefund(db, k(), serumLine, { amount: 333_000, destination: "cash", reason: "Pasien minta uang kembali" }));
  // An open receivable (Sari, Rp400,000, created yesterday-ish) and a visit with a delivered unpaid remainder are seeded on the
  // owner pool (their real path needs a performed addition; the module tests prove that path).
  const visit = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b1, sari, people.fo.staffId])).rows[0].id as string;
  const rcv = (await h.admin.query(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as)
    values ($1, $2, $3, $4, 400000, $5, $6, 'fo_cashier') returning id`, [t, b1, sari, visit, `rc-${k()}`, people.fo.staffId])).rows[0].id as string;
  const rcv2 = (await h.admin.query(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as)
    values ($1, $2, $3, $4, 150000, $5, $6, 'fo_cashier') returning id`, [t, b1, sari, visit, `rc-${k()}`, people.fo.staffId])).rows[0].id as string;
  // rcv2 is 45 days old (bucket 31-60): created_at is an insert column the guard does not police.
  await h.admin.query(`alter table receivables disable trigger receivables_guard`);
  await h.admin.query(`update receivables set created_at = now() - interval '45 days' where id = $1`, [rcv2]);
  await h.admin.query(`alter table receivables enable always trigger receivables_guard`);
  // Nina: an open visit whose serum tagihan is issued unpaid and its line delivered (a handed line-linked dispensing,
  // seeded on the admin pool: the real visit path needs a selection and the pharmacy chain) — Siap Dijadikan Piutang.
  const nina = await pat("Nina Kartika", "RM-0000000078004");
  const nvisit = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b1, nina, people.fo.staffId])).rows[0].id as string;
  const { invoiceId: ninv } = await as("fo", (db) => openKasirInvoice(db, k(), { patientId: nina, visitId: nvisit }));
  await as("fo", (db) => issueKasirInvoice(db, k(), ninv, [{ itemId: serum, quantity: 1 }]));
  const nline = (await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [ninv])).rows[0].id as string;
  const si = (await h.admin.query(`select id from stock_items where tenant_id = $1 and catalog_item_id = $2`, [t, serum])).rows[0].id as string;
  const depot = (await h.admin.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [t, b1])).rows[0].id as string;
  await h.admin.query(`alter table dispensings disable trigger dispensings_guard`);
  await h.admin.query(`insert into dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity, state,
                         prepared_at, prepared_by, prepare_key, depot_id, handed_at, handed_by, hand_key, checks)
    values ($1, $2, null, $3, $4, $5, 1, 'handed', now(), $6, $7, $8, now(), $6, $9, '{}'::jsonb)`, [t, b1, nina, nline, si, people.ph.staffId, `pk-${k()}`, depot, `hk-${k()}`]);
  await h.admin.query(`alter table dispensings enable always trigger dispensings_guard`);
  // HYG-AUDIT-96: Lina's paid counter serum, prepared from opening stock and handed over through the pharmacy module (a delivered line
  // with its batch line), so her refund can return the unit: Tunai + "Barang kembali utuh" survive a refusal before the database.
  const lina = await pat("Lina Marlina", "RM-0000000078005");
  await as("ph", (db) => receiveStock(db, k(), null, { itemId: si, batchNo: "SRM-1", expiry: new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10), quantity: "5", reason: "stok_awal" }));
  const invReturn = await paidVisit(lina, serum, 1, 333_000, true);
  const linaDispensing = (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.tenant_id = d.tenant_id and l.id = d.invoice_line_id
    where l.invoice_id = $1`, [invReturn])).rows[0].id as string;
  await as("ph", (db) => prepareDispensing(db, k(), linaDispensing));
  await as("ph", (db) => handOver(db, k(), linaDispensing, { checks: Object.fromEntries(CHECKS.map((c) => [c, true])) as Record<Check, boolean> }));
  // 0634: two bottles paid and not handed over: one refund of them waits at a time
  const invPair = await paidVisit(await pat("Rani Lestari", "RM-0000000078006"), serum, 2, 333_000, true);
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, dewi, ayu, sari, invFacial, invSerum, cashRefund: cash.refund_id, cashApproval: cash.approval_id, rcv, rcv2, nina, invReturn, invPair, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
