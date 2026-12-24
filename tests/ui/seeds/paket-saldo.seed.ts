// HYG-AUDIT-61: in-repo seed for tests/ui/paket-saldo.spec.ts (pnpm ui:run; not part of pnpm test).
// T-076 browser check seed (synthetic; run by scripts/ui-run.sh). The T-072 Kasir seed (a clinic, two
// branches; FO, manager, owner, auditor, admin pusat, a facility head; a package template of 5 facial sessions (sold,
// part paid) and one of 1 session; patients with a package, a balance and an open visit). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { publish } from "../../../src/modules/catalog/catalog";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { setPackageContents, topUpBalance } from "../../../src/modules/packages/packages";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-076 browser check", { timeout: 300_000 }, async () => {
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
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fo", "fo_cashier", "Rina Kasir"], ["fo2", "fo_cashier", "Doni Kasir"], ["mgr", "manager", "Budi Manajer"],
    ["au", "auditor", "Tari Auditor"], ["ph", "pharmacist", "apt. Sari"], ["bc", "bc", "Maya BC"], ["ap", "admin_pusat", "Sinta Admin Pusat"],
    ["fh", "facility_head", "dr. Hana PJ"]] as const) {
    const email = `${key}.t076@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (!["owner", "auditor", "admin_pusat"].includes(role)) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: people[key].role, activeBranchId: ["owner", "auditor", "admin_pusat"].includes(people[key].role) ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const svc = async (c: string, name: string, price: number) => {
    const v = await as("own", (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (v.approvalId) await as("fh", (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v;
  };
  const facial = await svc("PK-FAC", "Facial Brightening", 600_000);
  const laser = await svc("PK-LAS", "Laser Toning", 1_200_000);
  const pkg = async (c: string, name: string, price: number, rows: { serviceItemId: string; count: number }[]) => {
    const v = await as("own", (db) => publish(db, { kind: "package", code: c }, { name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price } as never, "Paket"));
    await as("own", (db) => setPackageContents(db, k(), v.versionId, rows));
    return v;
  };
  const p5 = await pkg("PKT-5F", "Paket 5x Facial Brightening", 3_000_000, [{ serviceItemId: facial.itemId, count: 5 }]);
  const pmix = await pkg("PKT-MIX", "Paket Glow Campuran", 2_400_000, [{ serviceItemId: facial.itemId, count: 2 }, { serviceItemId: laser.itemId, count: 1 }]);
  const draft = await as("own", (db) => publish(db, { kind: "package", code: "PKT-NEW" }, { name: "Paket Baru (draf isi)", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_000_000 } as never, "Paket"));
  const pat = async (name: string, mrn: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                             marital_status, registered_branch_id, created_by, created_as)
       values ($1, $5, $6, '1992-04-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2, $7, 'fo_cashier') returning id`,
      [t, b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), mrn, name, people.fo.staffId])).rows[0].id as string;
  };
  const dewi = await pat("Dewi Lestari", "RM-0000000076001");
  const ayu = await pat("Ayu Pratiwi", "RM-0000000076002");
  const sell = async (pid: string, item: string, paid: number) => {
    const { invoiceId } = await as("fo", (db) => openKasirInvoice(db, k(), { patientId: pid }));
    await as("fo", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: item, quantity: 1 }]));
    if (paid) await as("fo", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: paid, cashTendered: paid }]));
    return invoiceId;
  };
  // Dewi: 5x facial, Rp1,200,000 paid (2 sessions unlocked); a mixed package fully paid; a balance; a visit today.
  await sell(dewi, p5.itemId, 1_200_000);
  await sell(dewi, pmix.itemId, 2_400_000);
  await as("fo", (db) => topUpBalance(db, k(), dewi, null, { method: "cash", amount: 250_000, cashTendered: 250_000 }));
  // UX4D-02: the page shows 20 balance entries; one patient with 20 of them and one with 21.
  const saldo20 = await pat("Sinta Duapuluh", "RM-0000000076020"), saldo21 = await pat("Sinta Duasatu", "RM-0000000076021");
  for (const [id, times] of [[saldo20, 20], [saldo21, 21]] as const)
    for (let i = 0; i < times; i++) await as("fo", (db) => topUpBalance(db, k(), id, null, { method: "cash", amount: 10_000, cashTendered: 10_000 }));
  const visit = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b1, dewi, people.fo.staffId])).rows[0].id as string;
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, visit, dewi, ayu, saldo20, saldo21, draft: draft.versionId, p5: p5.versionId, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
