// HYG-AUDIT-61: in-repo seed for tests/ui/biaya.spec.ts (pnpm ui:run; not part of pnpm test).
// T-084 browser check seed (synthetic; run by scripts/ui-run.sh): a clinic with two branches; owner, finance, a manager
// at Kemang, auditor, admin pusat, purchasing; categories; a bank expense at BSD, a petty-cash expense with a receipt at Kemang, an
// unpaid expense already paid through Pembelian; a second clinic whose owner has no category yet. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { recordExpense, saveExpenseCategory } from "../../../src/modules/expenses/expenses";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { recordPayment } from "../../../src/modules/purchasing/payables/payables";
import { saveSupplier } from "../../../src/modules/purchasing/suppliers/suppliers";
import { createHarness, testPool } from "../../rls/harness";

// A real 64×40 PNG (a light grey receipt with a darker band) so the preview renders.
function png(): Buffer {
  const w = 64, h = 40;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(y > 10 && y < 16 ? 120 : 235, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t), d]))); return Buffer.concat([l, Buffer.from(t), d, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

it("seeds the T-084 browser check", { timeout: 300_000 }, async () => {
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
  const tenant = async (name: string) => {
    const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [t, name]);
    return t;
  };
  const t = await tenant("PT Klinik Biaya Sintetis");
  const t2 = await tenant("PT Klinik Baru Sintetis");
  const br = async (tt: string, c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Kemang Raya 1') returning id`, [tt, c, n])).rows[0].id as string;
  const b1 = await br(t, "KMG", "Cabang Kemang");
  const b2 = await br(t, "BSD", "Cabang BSD");
  await br(t2, "MLG", "Cabang Malang");
  const WIDE = ["owner", "auditor", "admin_pusat", "finance", "purchasing"];
  const people: Record<string, { email: string; staffId: string; acc: string; role: string; tenant: string }> = {};
  for (const [key, role, name, tt] of [["own", "owner", "Ibu Pemilik", t], ["fin", "finance", "Lina Keuangan", t], ["mgr", "manager", "Budi Manajer", t],
    ["au", "auditor", "Tari Auditor", t], ["ap", "admin_pusat", "Sinta Admin Pusat", t], ["pur", "purchasing", "Andi Pembelian", t], ["own2", "owner", "Pak Pemilik Baru", t2]] as const) {
    const email = `${key}.t084@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: tt, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: tt, staffId, role });
    if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: tt, staffRoleId: rid, branchId: b1 });
    people[key] = { email, staffId, acc: u.id, role, tenant: tt };
  }
  const as = async <R>(key: string, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: people[key].tenant, actingRole: people[key].role, activeBranchId: WIDE.includes(people[key].role) ? undefined : b1 }), fn);
  const k = () => crypto.randomUUID();
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const today = day(0);
  // Earlier this month when possible (the default period is this month), else today.
  const early = today.slice(8) === "01" ? today : `${today.slice(0, 8)}01`;
  const transport = (await as("fin", (db) => saveExpenseCategory(db, k(), null, { name: "Transportasi" }))).categoryId;
  const ac = (await as("fin", (db) => saveExpenseCategory(db, k(), null, { name: "Servis & Perbaikan" }))).categoryId;
  const atk = (await as("own", (db) => saveExpenseCategory(db, k(), null, { name: "Alat Tulis Kantor" }))).categoryId;
  const sup = (await as("pur", (db) => saveSupplier(db, k(), null, { name: "CV Servis AC Sejuk", paymentTermsDays: 14 }))).supplierId;
  const bsd = (await as("fin", (db) => recordExpense(db, k(), b2, { categoryId: atk, businessDate: early, amount: 245_000, funding: "bank", description: "Kertas dan tinta printer" }))).expenseId;
  const petty = (await as("mgr", (db) => recordExpense(db, k(), null, { categoryId: transport, businessDate: early, amount: 85_000, funding: "petty_cash",
    description: "Ongkos kurir kirim sampel", receipt: { fileName: "nota-kurir.png", content: png() } }))).expenseId;
  const paid = (await as("fin", (db) => recordExpense(db, k(), b1, { categoryId: ac, businessDate: early, amount: 650_000, funding: "unpaid",
    description: "Servis AC ruang tindakan", supplierId: sup, supplierInvoiceNumber: "SAS/2026/118" }))).expenseId;
  const inv = (await h.admin.query(`select id from supplier_invoices where expense_id = $1`, [paid])).rows[0].id as string;
  await as("fin", (db) => recordPayment(db, k(), b1, { supplierId: sup, amount: 650_000, method: "bank_transfer", paidOn: today, allocations: [{ invoiceId: inv }] }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, branches: { b1, b2 }, categories: { transport, ac, atk }, supplier: sup,
    expenses: { bsd, petty, paid }, early, today, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
