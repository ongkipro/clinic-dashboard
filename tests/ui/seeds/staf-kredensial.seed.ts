// HYG-AUDIT-61: in-repo seed for tests/ui/staf-kredensial.spec.ts (pnpm ui:run; not part of pnpm test).
// T-050 browser check seed (synthetic; run by scripts/ui-run.sh). A live clinic with two WIB
// branches: Owner, Admin Pusat, the facility head of Kemang, a manager of Senopati, and clinical staff:
// "dr. Ayu" (Kemang) with a verified STR and a verified SIP expiring in 20 days, "dr. Budi" (Kemang) with a
// pending STR recorded by Admin Pusat, "Ners Citra" (Senopati, no credential). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import pg from "pg";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { decideCredential, recordCredential } from "../../../src/modules/org/licences/licences";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the T-050 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  ownerPool.on("error", () => {});
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Kredensial Sintetis', 'emkm')`, [t]);
  const br = async (c: string, n: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [t, c, n])).rows[0].id as string;
  const b1 = await br("KMG", "Cabang Kemang");
  const b2 = await br("SNP", "Cabang Senopati");
  const people: Record<string, { email: string; staffId: string; acc: string }> = {};
  for (const [key, role, name, branch] of [["owner", "owner", "Owner Sintetis", null], ["ap", "admin_pusat", "Admin Pusat Sintetis", null],
    ["fh", "facility_head", "dr. Penanggung Jawab", b1], ["mgr2", "manager", "Manajer Senopati", b2],
    ["ayu", "doctor", "dr. Ayu", b1], ["budi", "doctor", "dr. Budi", b1], ["citra", "nurse", "Ners Citra", b2]] as const) {
    const email = `${key}.t050@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (branch) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: branch });
    people[key] = { email, staffId, acc: u.id };
  }
  const as = async <R>(key: string, role: "owner" | "admin_pusat" | "facility_head", fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(appPool, await resolveContext(appPool, people[key].acc, { tenantId: t, actingRole: role, activeBranchId: role === "facility_head" ? b1 : undefined }), fn);
  const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
  const k = () => crypto.randomUUID();
  const { credentialId: s1 } = await as("owner", "owner", (db) => recordCredential(db, k(), people.ayu.staffId, { kind: "str", number: "STR-AYU-0001", issuer: "Konsil Kesehatan Indonesia", profession: "dokter", validFrom: "2024-01-01" }));
  const { credentialId: p1 } = await as("owner", "owner", (db) => recordCredential(db, k(), people.ayu.staffId, { kind: "sip", number: "SIP-AYU-KMG", issuer: "Dinas Kesehatan Jakarta Selatan", profession: "dokter", branchId: b1, validFrom: "2024-01-01", expiresOn: day(20) }));
  await as("fh", "facility_head", (db) => decideCredential(db, k(), s1, true));
  await as("fh", "facility_head", (db) => decideCredential(db, k(), p1, true));
  await as("ap", "admin_pusat", (db) => recordCredential(db, k(), people.budi.staffId, { kind: "str", number: "STR-BUDI-0002", issuer: "Konsil Kesehatan Indonesia", profession: "dokter", validFrom: "2024-01-01" }));
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, b1, b2, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
