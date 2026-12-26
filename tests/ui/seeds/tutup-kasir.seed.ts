// HYG-AUDIT-61: in-repo seed for tests/ui/tutup-kasir.spec.ts (pnpm ui:run; not part of pnpm test).
// T-085 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic with two branches; owner, finance, two managers
// and three FO/cashiers at Kemang, an auditor, an admin pusat; a product with stock. Shifts: Rina's open shift (float Rp200.000, two cash
// sales and one EDC sale); Doni's shift waiting for a manager (short Rp15.000); Sari's shift escalated to the owner (over Rp60.000); a
// closed shift of Rina from earlier; a visit of patient Dewi with a confirmed selection and no tagihan (PLAN rank 2). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { openShift, submitShiftCount } from "../../../src/modules/cashier/shifts/shifts";
import { saveItem } from "../../../src/modules/inventory/stock";
import { confirmSelection } from "../../../src/modules/pharmacy/pharmacy";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-085 browser check", { timeout: 300_000 }, async () => {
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
  const WIDE = ["owner", "auditor", "admin_pusat", "finance"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fin", "finance", "Lina Keuangan"], ["mgr", "manager", "Budi Manajer"], ["mgr2", "manager", "Dewi Manajer"],
    ["fo", "fo_cashier", "Rina Kasir"], ["fo2", "fo_cashier", "Doni Kasir"], ["fo3", "fo_cashier", "Sari Kasir"], ["au", "auditor", "Tari Auditor"],
    ["ap", "admin_pusat", "Sinta Admin Pusat"], ["ph", "pharmacist", "apt. Maya"], ["bc", "bc", "Nia Konsultan"]] as const) {
    const email = `${key}.t085@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: WIDE.includes(people[key].role) ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const serumItem = (await as("own", (db) => publish(db, { kind: "product", code: "TK-SRM" }, { name: "Serum Vitamin C", tax_category: "non_object", tax_basis: "Barang", normal_price: 100_000 } as never, "Produk")));
  const serum = serumItem.itemId;
  await as("ph", (db) => saveItem(db, k(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const sell = async (who: string, qty: number, method: "cash" | "edc" = "cash") => {
    const { invoiceId } = await as(who, (db) => openKasirInvoice(db, k(), { counter: true }));
    await as(who, (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: serum, quantity: qty }]));
    const amount = qty * 100_000;
    await as(who, (db) => receivePayment(db, k(), invoiceId, [method === "cash" ? { method, amount, cashTendered: amount }
      : { method, amount, details: { card_type: "debit", bank: "BCA", trace: "778899", approval_code: "Z9Y8X7" } } as never]));
  };
  // Rina: an earlier closed shift (zero variance), then today's open shift with a float.
  const old = (await as("fo", (db) => openShift(db, k(), { openingFloat: 100_000 }))).shiftId;
  await sell("fo", 1);
  await as("fo", (db) => submitShiftCount(db, k(), old, { countedCash: 200_000 }));
  const open = (await as("fo", (db) => openShift(db, k(), { openingFloat: 200_000 }))).shiftId;
  await sell("fo", 1); await sell("fo", 2); await sell("fo", 1, "edc");
  // Doni: auto-opened by his first sale; short Rp15.000 → waits for a manager.
  await sell("fo2", 1);
  const waiting = (await h.admin.query(`select id from cash_shifts where cashier_id = $1 and state = 'open'`, [people.fo2.staffId])).rows[0].id as string;
  const wc = await as("fo2", (db) => submitShiftCount(db, k(), waiting, { countedCash: 85_000, reason: "Kembalian salah hitung" }));
  const waitingApproval = (await h.admin.query(`select approval_id from cash_shift_counts where id = $1`, [wc.countId])).rows[0].approval_id as string;
  // Sari: over Rp60.000 → escalated to the owner.
  await sell("fo3", 1);
  const esc = (await h.admin.query(`select id from cash_shifts where cashier_id = $1 and state = 'open'`, [people.fo3.staffId])).rows[0].id as string;
  const ec = await as("fo3", (db) => submitShiftCount(db, k(), esc, { countedCash: 160_000, reason: "Uang lebih belum jelas" }));
  const escApproval = (await h.admin.query(`select approval_id from cash_shift_counts where id = $1`, [ec.countId])).rows[0].approval_id as string;
  // Dewi: the selection is confirmed at the counter, nobody billed it yet.
  const x = crypto.randomUUID().replace(/-/g, "");
  const dewi = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-0000000085001', 'Dewi Lestari', '1992-04-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $5, 'fo_cashier') returning id`,
    [t, b1, `v1.1.${x}.${x}.${x}`, (x + x).slice(0, 43), people.fo.staffId])).rows[0].id as string;
  const visit = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b1, dewi, people.fo.staffId])).rows[0].id as string;
  await as("bc", (db) => confirmSelection(db, k(), visit, { items: [{ catalogVersionId: serumItem.versionId, quantity: "1" }] }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, visit, shifts: { old, open, waiting, esc },
    approvals: { waiting: waitingApproval, esc: escApproval }, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
