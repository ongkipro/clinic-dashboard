// HYG-AUDIT-62 m2: a password change is written to the Log Audit of the device's clinic context (SEC-5), ids and
// codes only, and a failed change writes nothing. Real memberships on a real PostgreSQL; the auth factory is wired
// as src/auth/instance.ts wires it (onPasswordChanged → recordPasswordChange), with the stored selection given.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD_CHANGED_REASON, recordPasswordChange } from "../../src/auth/password-audit";
import { createAuth, type Auth } from "../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignRole, createMembership, roleSource } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { BASE_URL, Client, PASSPHRASE, secretFromUri, totp } from "./helpers";

const NEW_PASSPHRASE = "perahu layar menepi 2027";
let h: Harness;
let authPool: pg.Pool;
let app: pg.Pool;
let owner: pg.Pool;
let auth: Auth;
let tenantId: string;
let n = 0;

beforeAll(async () => {
  h = await createHarness();
  authPool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), max: 4 }, AUTH_GROUP_ROLE);
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  auth = createAuth({
    pool: authPool, baseURL: BASE_URL, secret: randomBytes(32).toString("base64"), roles: roleSource(app), rateLimit: false, sleep: async () => {},
    onPasswordChanged: async ({ accountId, sessionId }) => {
      await recordPasswordChange(app, accountId, sessionId, {});
    },
  });
  tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sintetis', 'emkm')`, [tenantId]);
  await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'B1', 'Asia/Jakarta')`, [tenantId]);
});
afterAll(async () => {
  await owner?.end();
  await app?.end();
  await authPool?.end();
  await h?.close();
});

async function ownerSignedIn(): Promise<{ id: string; c: Client }> {
  const email = `sandi${++n}@klinik-sintetis.test`;
  const user = await auth.createStaffAccount({ email, name: `Owner Sandi ${n}`, password: PASSPHRASE });
  const { staffId } = await createMembership(owner, { tenantId, accountId: user.id, displayName: `Owner Sandi ${n}` });
  await assignRole(h.admin, { tenantId, staffId, role: "owner" });
  const c = new Client(auth);
  expect((await c.signIn(email)).status).toBe(200);
  const secret = secretFromUri(String((await c.post("/two-factor/enable", { password: PASSPHRASE })).json.totpURI));
  expect((await c.post("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
  return { id: user.id, c };
}

const rows = async (accountId: string) =>
  (
    await h.admin.query(
      `select tenant_id, account_id, action, object_kind, object_id, outcome, reason_code, reason from audit_events
        where reason_code = $1 and object_id = $2`,
      [PASSWORD_CHANGED_REASON, accountId],
    )
  ).rows;

describe("password change audit", () => {
  it("writes one content-free row in the clinic context; a refused change writes none", async () => {
    const u = await ownerSignedIn();
    expect((await u.c.post("/change-password", { currentPassword: "salah sekali kata sandinya", newPassword: NEW_PASSPHRASE })).status).toBe(400);
    expect(await rows(u.id)).toEqual([]);
    expect((await u.c.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(200);
    expect(await rows(u.id)).toEqual([
      { tenant_id: tenantId, account_id: u.id, action: "settings_change", object_kind: "account", object_id: u.id, outcome: "success", reason_code: "password_changed", reason: null },
    ]);
    // A clinic account's change is not a vendor action (round 3: the vendor log is the vendor console's).
    expect((await h.admin.query(`select count(*)::int as n from vendor_actions where account_id = $1`, [u.id])).rows[0].n).toBe(0);
  });

  it("an account with no clinic membership changes its password and writes nothing", async () => {
    const email = `sandi${++n}@klinik-sintetis.test`;
    const user = await auth.createStaffAccount({ email, name: `Tanpa Klinik ${n}`, password: PASSPHRASE });
    const c = new Client(auth);
    expect((await c.signIn(email)).status).toBe(200);
    expect((await c.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(200);
    expect(await rows(user.id)).toEqual([]);
  });
});
