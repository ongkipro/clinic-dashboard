// HYG-AUDIT-61: in-repo seed for tests/ui/nav-sweep.spec.ts (pnpm ui:run; not part of pnpm test).
// Wave 18 copy of the T-130 sweep seed (t130/seed-sweep.test.ts) for scripts/ui-run.sh: a synthetic live clinic with one account per
// role (16), each signed in through the real Better Auth API (UI_BASE / UI_SECRET of the runner) and marked TOTP-verified; one
// Playwright storage state per role in $UI_OUT/states (session cookies; scripts/ui-run.sh deletes them at the end of the run). specEnv switches
// tests/ui/nav-sweep.spec.ts to its browser mode (RUN_UI_SWEEP=1); the runner's ts-ext-hook resolves its extensionless imports.
// Also the seed of tests/ui/nfr4-sweep.spec.ts and tests/ui/nfr2-load.spec.ts (GAP-14), which read the same per-role states.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";
import { createAuth } from "../../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

const ROLES16 = ["owner", "admin_pusat", "manager", "facility_head", "records_officer", "fo_cashier", "central_cs", "bc", "doctor", "nurse",
  "therapist", "pharmacist", "finance", "marketing", "purchasing", "auditor"] as const;
const LEVEL3 = new Set(["manager", "facility_head", "records_officer", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"]);

it("seeds 16 roles and writes Playwright storage states", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const statesDir = join(out, "states");
  mkdirSync(statesDir, { recursive: true });
  const appBase = process.env.UI_BASE!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const authPool = await openAppPool({ connectionString: authUrl, max: 4 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Sapu Nav Sintetis', 'emkm')`, [tenantId]);
  const branchId = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, 'pusat', 'Cabang Pusat', 'Asia/Jakarta', 'Jl. Sintetis No. 1') returning id`, [tenantId])).rows[0].id as string;
  const auth = createAuth({ pool: authPool, baseURL: appBase, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const host = new URL(appBase).hostname;
  for (const role of ROLES16) {
    const email = `${role}.sweep-w18@klinik-sintetis.test`;
    const acc = await auth.createStaffAccount({ email, password, name: `Staf ${role}` });
    const { staffId } = await createMembership(ownerPool, { tenantId, accountId: acc.id, displayName: `Staf ${role}` });
    const staffRoleId = await assignRole(h.admin, { tenantId, staffId, role });
    if (LEVEL3.has(role)) await assignBranch(h.admin, { tenantId, staffRoleId, branchId });
    const res = (await auth.auth.api.signInEmail({ body: { email, password }, asResponse: true })) as Response;
    if (!res.ok) throw new Error(`signInEmail failed for ${role}: ${res.status}`);
    await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [acc.id]);
    await h.admin.query(`update auth_session set second_factor_at = clock_timestamp(), last_active_at = clock_timestamp(), locked_at = null where user_id = $1`, [acc.id]);
    const cookies = res.headers.getSetCookie().map((raw) => {
      const [pair, ...attrs] = raw.split(";").map((x) => x.trim());
      const eq = pair.indexOf("=");
      return { name: pair.slice(0, eq), value: pair.slice(eq + 1), domain: host, path: "/", expires: -1,
        httpOnly: attrs.some((a) => a.toLowerCase() === "httponly"), secure: attrs.some((a) => a.toLowerCase() === "secure"), sameSite: "Lax" };
    });
    writeFileSync(join(statesDir, `${role}.json`), JSON.stringify({ cookies, origins: [] }));
  }
  await ownerPool.end(); await authPool.end(); await appPool.end();
  writeFileSync(join(out, "seed.json"), JSON.stringify({ db: h.dbName, authUrl, appUrl, tenantId, branchId,
    // GAP-13: no NODE_OPTIONS hook path from outside the repository (it broke CI); scripts/ui-run.sh already loads
    // tests/ui/support/ts-ext-hook.mjs for every spec.
    specEnv: { RUN_UI_SWEEP: "1", SWEEP_STATES: statesDir, SWEEP_OUT: join(out, "sweep") } }));
});
