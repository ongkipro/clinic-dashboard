// HYG-AUDIT-61: in-repo seed for tests/ui/staf.spec.ts and pengaturan.spec.ts (pnpm ui:run; not part of pnpm test).
// HYG-AUDIT-48/49 wave 11 browser seed (synthetic) for tests/ui/staf.spec.ts (T-031) and tests/ui/pengaturan.spec.ts (T-017); the
// original T-031/T-017 seeds no longer exist. A live clinic "PT Klinik Aurelia Sintetis" with two branches (Kemang, Bintaro): an
// Owner "Ibu Ratna", an Admin Pusat, a Manager of Kemang and a doctor without any credential (Kredensial segment row). No one has
// 2FA yet: each spec enrols it on first sign-in. newEmail is the address the owner invites. Writes $UI_OUT/seed.json.
// HYG-AUDIT-69 G-30: a second live clinic "PT Klinik Bintang Sintetis" (its own Owner) has invited Ibu Ratna's existing account as
// Manajer of its branch; crossInviteToken is that one-time token (synthetic), for the sign-in-and-return flow in staf.spec.ts.
// Copied to <worktree>/coverage/ui/ (ignored) for the run only.
import { writeFileSync } from "node:fs";
import { it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { invite } from "../../../src/modules/org/staff/staff";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the staf / pengaturan browser checks", { timeout: 300_000 }, async () => {
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic (both specs hard-code it)
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Aurelia Sintetis', 'emkm')`, [t]);
  const br = async (code: string, name: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [t, code, name])).rows[0].id as string;
  const kemang = await br("KMG", "Cabang Kemang");
  await br("BTR", "Cabang Bintaro");
  const emails: Record<string, string> = {};
  for (const [key, role, name] of [["owner", "owner", "Ibu Ratna"], ["admin_pusat", "admin_pusat", "Admin Pusat Sintetis"], ["manager", "manager", "Manajer Sintetis"], ["doctor", "doctor", "dr. Sinta Sintetis"]] as const) {
    const email = `${key}.w11@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role === "manager" || role === "doctor") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: kemang });
    emails[key] = email;
  }
  // G-30 (HYG-AUDIT-69): clinic B invites Ibu Ratna's existing account.
  const tb = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Bintang Sintetis', 'emkm')`, [tb]);
  const bBranch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'PST', 'Cabang Pusat Bintang', 'Asia/Jakarta') returning id`, [tb])).rows[0].id as string;
  const bOwner = await auth.createStaffAccount({ email: "owner.bintang.w11@klinik-sintetis.test", name: "Ibu Bintang", password });
  const { staffId: bStaff } = await createMembership(ownerPool, { tenantId: tb, accountId: bOwner.id, displayName: "Ibu Bintang" });
  await assignRole(h.admin, { tenantId: tb, staffId: bStaff, role: "owner" });
  const { token: crossInviteToken } = await withTenantContext(appPool, await resolveContext(appPool, bOwner.id, { tenantId: tb, actingRole: "owner" }), (db) =>
    invite(db, { email: emails.owner, name: "Ibu Ratna", roles: ["manager"], branchIds: [bBranch] }),
  );
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password, ownerEmail: emails.owner, admin_pusatEmail: emails.admin_pusat, managerEmail: emails.manager, newEmail: "dewi.baru.w11@klinik-sintetis.test",
    tenantId: t, kemang, authUrl, appUrl, db: h.dbName, crossInviteToken,
  }));
  await pool.end();
  await appPool.end();
});
