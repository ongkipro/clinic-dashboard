// HYG-AUDIT-62 round 4: the production wiring of the password-change audit, end to end. The real clinic auth instance
// (src/auth/instance.ts getAuth: its after hook, its onPasswordChanged and the device's cookie selection) and the real
// vendor console instance (src/app/vendor/_lib/server.ts vendorAuth) each take a /change-password through their
// Better Auth handler, configured only through the environment, as in production. Exactly one clinic audit row for the
// clinic account; exactly one vendor_log row for the vendor account. Removing either wiring fails this file.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { assignRole, createMembership } from "../../src/modules/org/identity";
import { bootstrapVendor } from "../../src/modules/vendor/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { PASSPHRASE, secretFromUri, totp } from "./helpers";

vi.mock("server-only", () => ({}));
// The auth route handler's request scope: no stored clinic selection on this device (the default context applies).
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {} }), headers: async () => new Headers() }));

const APP = "http://localhost:3911";
const VENDOR = "https://vendor.test";
const IP = "203.0.113.10";
const NEW_PASSPHRASE = "perahu layar menepi 2027";
let h: Harness;
let owner: pg.Pool;
let app: Auth;
let vendor: Auth;
const saved = { ...process.env };

class Browser {
  cookies = new Map<string, string>();
  constructor(private readonly auth: Auth, private readonly origin: string, private readonly base: string) {}
  async post(path: string, body: unknown) {
    const headers = new Headers({ origin: this.origin, "x-real-ip": IP, "content-type": "application/json" });
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await this.auth.auth.handler(new Request(`${this.origin}${this.base}${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(";");
      const i = pair.indexOf("=");
      if (attrs.some((a) => /max-age=0/i.test(a.trim())) || pair.slice(i + 1) === "") this.cookies.delete(pair.slice(0, i));
      else this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }
}

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  Object.assign(process.env, {
    AUTH_DATABASE_URL: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])),
    APP_DATABASE_URL: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])),
    VENDOR_DATABASE_URL: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])),
    BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
    APP_URL: APP,
    VENDOR_URL: VENDOR,
  });
  delete process.env.APP_HOST;
  delete process.env.VENDOR_HOST;
  delete process.env.TRUSTED_IP_HEADER;
  app = await (await import("../../src/auth/instance")).getAuth();
  vendor = await (await import("../../src/app/vendor/_lib/server")).vendorAuth();
});
afterAll(async () => {
  process.env = saved;
  await owner?.end();
  await h?.close(); // ends the instances' pools' backends with the database
});

async function enrolled(auth: Auth, origin: string, base: string, email: string): Promise<Browser> {
  const b = new Browser(auth, origin, base);
  expect((await b.post("/sign-in/email", { email, password: PASSPHRASE })).status).toBe(200);
  const secret = secretFromUri(String((await b.post("/two-factor/enable", { password: PASSPHRASE })).json.totpURI));
  expect((await b.post("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
  return b;
}

describe("password change audit through the production auth instances", () => {
  it("a clinic account: exactly one clinic audit row, no vendor_log row", async () => {
    const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sintetis', 'emkm')`, [tenantId]);
    await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'B1', 'Asia/Jakarta')`, [tenantId]);
    const email = "wiring-klinik@klinik-sintetis.test";
    const user = await app.createStaffAccount({ email, name: "Owner Wiring", password: PASSPHRASE });
    const { staffId } = await createMembership(owner, { tenantId, accountId: user.id, displayName: "Owner Wiring" });
    await assignRole(h.admin, { tenantId, staffId, role: "owner" });
    const b = await enrolled(app, APP, "/api/auth", email);
    expect((await b.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(200);
    const rows = (await h.admin.query(`select tenant_id, action, object_kind, reason_code from audit_events where account_id = $1 and reason_code = 'password_changed'`, [user.id])).rows;
    expect(rows).toEqual([{ tenant_id: tenantId, action: "settings_change", object_kind: "account", reason_code: "password_changed" }]);
    expect((await h.admin.query(`select count(*)::int n from vendor_actions where account_id = $1`, [user.id])).rows[0].n).toBe(0);
  });

  it("a vendor account: exactly one vendor_log row", async () => {
    const email = "wiring-vendor@vendor-sintetis.test";
    const user = await vendor.createStaffAccount({ email, name: "Vendor Wiring", password: PASSPHRASE });
    const c = await owner.connect();
    try {
      await bootstrapVendor(c, user.id, "Vendor Wiring", "203.0.113.0/24", "Kantor sintetis");
    } finally {
      c.release();
    }
    const b = await enrolled(vendor, VENDOR, "/vendor/api/auth", email);
    expect((await b.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(200);
    const rows = (await h.admin.query(`select outcome, client_ip from vendor_actions where account_id = $1 and action = 'password_changed'`, [user.id])).rows;
    expect(rows).toEqual([{ outcome: "success", client_ip: IP }]);
  });
});
