// HYG-AUDIT-62 round 3 (SEC-16): a vendor-console account's own password change is one vendor_actions row
// (password_changed, success, object = the replacement auth session), written through vendor_password_changed_log (0176)
// as the console wires it (src/app/vendor/_lib/server.ts). A refused change writes none; a direct call cannot log a change
// that did not happen, nor log one twice. Real vendor surface sessions on a real PostgreSQL; synthetic accounts only.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Auth, createAuth, VENDOR_AUTH_BASE_PATH } from "../../src/auth/server";
import { AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { bootstrapVendor, logVendorPasswordChange } from "../../src/modules/vendor/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { PASSPHRASE, secretFromUri, totp } from "../auth/helpers";

const VENDOR = "https://vendor.test";
const IP = "203.0.113.10";
const NEW_PASSPHRASE = "perahu layar menepi 2027";
let h: Harness;
let authPool: pg.Pool;
let vendorDb: pg.Pool;
let ownerPool: pg.Pool;
let vendor: Auth;

class Browser {
  cookies = new Map<string, string>();
  headers(): Headers {
    const h = new Headers({ origin: VENDOR, "x-real-ip": IP, "content-type": "application/json" });
    if (this.cookies.size) h.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    return h;
  }
  async post(path: string, body: unknown) {
    const res = await vendor.auth.handler(new Request(`${VENDOR}${VENDOR_AUTH_BASE_PATH}${path}`, { method: "POST", headers: this.headers(), body: JSON.stringify(body) }));
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(";");
      const i = pair.indexOf("=");
      if (attrs.some((a) => /max-age=0/i.test(a.trim())) || pair.slice(i + 1) === "") this.cookies.delete(pair.slice(0, i));
      else this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }
  token(): string {
    const [, v] = [...this.cookies].find(([k]) => k.endsWith("session_token"))!;
    return decodeURIComponent(v).split(".")[0];
  }
}

beforeAll(async () => {
  h = await createHarness();
  authPool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), max: 4 }, AUTH_GROUP_ROLE);
  vendorDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 2 }, VENDOR_GROUP_ROLE);
  ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  vendor = createAuth({
    pool: authPool, secret: randomBytes(32).toString("base64"), rateLimit: false, sleep: async () => {}, baseURL: VENDOR, surface: "vendor",
    roles: async () => [], allowAddress: async () => true,
    onPasswordChanged: async ({ token, headers }) => {
      await logVendorPasswordChange(vendorDb, token, headers.get("x-real-ip") ?? "");
    },
  });
});
afterAll(async () => {
  await vendorDb?.end();
  await ownerPool?.end();
  await authPool?.end();
  await h?.close();
});

let n = 0;
// A vendor-surface account signed in with TOTP; `staff` makes it the bootstrapped platform owner.
async function signedIn(staff: boolean): Promise<{ id: string; b: Browser }> {
  const email = `vsandi${++n}@vendor-sintetis.test`;
  const user = await vendor.createStaffAccount({ email, name: `Vendor Sandi ${n}`, password: PASSPHRASE });
  if (staff) {
    const c = await ownerPool.connect();
    try {
      await bootstrapVendor(c, user.id, `Vendor Sandi ${n}`, "203.0.113.0/24", "Kantor sintetis");
    } finally {
      c.release();
    }
  }
  const b = new Browser();
  expect((await b.post("/sign-in/email", { email, password: PASSPHRASE })).status).toBe(200);
  const secret = secretFromUri(String((await b.post("/two-factor/enable", { password: PASSPHRASE })).json.totpURI));
  expect((await b.post("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
  return { id: user.id, b };
}

const logged = async (accountId: string) =>
  (await h.admin.query(`select staff_id, account_id, acting_role, tenant_id, object_id, outcome, reason_code, detail, client_ip from vendor_actions
                         where action = 'password_changed' and account_id = $1`, [accountId])).rows;

describe("vendor password change in the vendor log (SEC-16)", () => {
  it("a refused change writes nothing; a successful change writes exactly one row", async () => {
    const u = await signedIn(true);
    expect((await u.b.post("/change-password", { currentPassword: "salah sekali kata sandinya", newPassword: NEW_PASSPHRASE })).status).toBe(400);
    expect(await logged(u.id)).toEqual([]);
    expect((await u.b.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(200);
    const session = (await h.admin.query(`select id from auth_session where token = $1`, [u.b.token()])).rows[0].id as string;
    const staffId = (await h.admin.query(`select id from vendor_staff where account_id = $1`, [u.id])).rows[0].id as string;
    expect(await logged(u.id)).toEqual([
      { staff_id: staffId, account_id: u.id, acting_role: null, tenant_id: null, object_id: session, outcome: "success", reason_code: null, detail: null, client_ip: IP },
    ]);
    // A replay of the same call (retry, or the session holder calling it again) adds nothing.
    expect(await logVendorPasswordChange(vendorDb, u.b.token(), IP)).toBe(false);
    expect(await logged(u.id)).toHaveLength(1);
  });

  it("a direct call cannot log a change that did not happen", async () => {
    const u = await signedIn(false); // a fresh session, but its password was never changed (its row is backdated below)
    await h.admin.query(`update auth_account set updated_at = now() - interval '1 hour' where user_id = $1`, [u.id]);
    expect(await logVendorPasswordChange(vendorDb, u.b.token(), IP)).toBe(false);
    expect(await logVendorPasswordChange(vendorDb, "x".repeat(32), IP)).toBe(false);
    expect(await logged(u.id)).toEqual([]);
  });
});
