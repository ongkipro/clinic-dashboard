// T-023 / DEC-033: Saya › Profil & Keamanan for every invited staff member and owner.
// Change password (IAM-1 policy, RATE-2, other sessions ended), authenticator replace
// (password + current code), backup codes, active sessions. Over HTTP-shaped requests on
// a real PostgreSQL as clinic_auth.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deviceLabel, type Role } from "../../src/auth/policy";
import { PASSWORD_POLICY_CODE, SESSION_LOCKED_CODE } from "../../src/auth/server";
import { type AuthEnv, Client, createAuthEnv, PASSPHRASE, secretFromUri, totp } from "./helpers";

let env: AuthEnv;
let n = 0;
const NEW_PASSPHRASE = "perahu layar menepi 2027";

async function staff(roles: Role[]): Promise<{ id: string; email: string }> {
  const email = `keamanan${++n}@klinik-sintetis.test`;
  const user = await env.auth.createStaffAccount({ email, name: `Staf ${n}`, password: PASSPHRASE });
  env.roles.set(user.id, roles);
  return { id: user.id, email };
}
async function enrol(c: Client, password = PASSPHRASE): Promise<string> {
  const enable = await c.post("/two-factor/enable", { password });
  expect(enable.status).toBe(200);
  const secret = secretFromUri(String(enable.json.totpURI));
  expect((await c.post("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
  return secret;
}
async function signedIn(email: string, secret?: string, password = PASSPHRASE): Promise<Client> {
  const c = new Client(env.auth);
  const r = await c.signIn(email, password);
  expect(r.status).toBe(200);
  if (secret) expect((await c.post("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
  return c;
}

beforeAll(async () => {
  env = await createAuthEnv();
});
afterAll(async () => {
  await env?.close();
});

describe("change password", () => {
  it("needs the current password, follows IAM-1, and ends every other session", async () => {
    const u = await staff(["nurse"]);
    const a = await signedIn(u.email);
    const b = await signedIn(u.email);
    // Weak or email-derived new passwords are refused before the current one is checked.
    for (const weak of ["pendek", "password12345678", `${u.email}xx`]) {
      const r = await a.post("/change-password", { currentPassword: PASSPHRASE, newPassword: weak });
      expect(r.status, weak).toBe(400);
      expect(r.json.code).toBe(PASSWORD_POLICY_CODE);
    }
    expect((await a.post("/change-password", { currentPassword: "salah sekali kata sandinya", newPassword: NEW_PASSPHRASE })).status).toBe(400);
    // revokeOtherSessions: false from the client is overridden.
    const ok = await a.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE, revokeOtherSessions: false });
    expect(ok.status).toBe(200);
    expect((await env.auth.checkSession(a.headers())).gate).toBe("ok");
    expect(await env.auth.checkSession(b.headers())).toEqual({ gate: "anonymous" });
    expect((await new Client(env.auth).signIn(u.email, PASSPHRASE)).status).toBe(401);
    expect((await new Client(env.auth).signIn(u.email, NEW_PASSPHRASE)).status).toBe(200);
  });

  // HYG-AUDIT-62: Better Auth replaces this device's session too; the replacement keeps its second factor and expiry.
  it("keeps this device signed in with its second factor and expiry; other sessions end", async () => {
    const u = await staff(["owner"]);
    const secret = await enrol(await signedIn(u.email));
    const a = await signedIn(u.email, secret);
    const b = await signedIn(u.email, secret);
    const row = async (c: Client) => {
      const s = await env.auth.auth.api.getSession({ headers: c.headers(), query: { disableCookieCache: true } });
      const r = await env.pool.query<{ id: string; second_factor_at: Date | null; expires_at: Date; surface: string }>(
        `select id, second_factor_at, expires_at, surface from auth_session where id = $1`,
        [s?.session.id],
      );
      return r.rows[0];
    };
    const before = await row(a);
    expect(before.second_factor_at).toBeInstanceOf(Date);
    expect((await a.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(200);
    const after = await row(a);
    expect(after.id).not.toBe(before.id);
    expect(after.second_factor_at?.getTime()).toBe(before.second_factor_at!.getTime());
    expect(after.expires_at.getTime()).toBe(before.expires_at.getTime());
    expect(after.surface).toBe("app");
    expect((await env.auth.checkSession(a.headers())).gate).toBe("ok");
    // The same device keeps working (no SESSION_LOCKED) …
    expect((await a.post("/update-user", { name: "Nama Baru" })).status).toBe(200);
    // … and every other session, including the one that enrolled, is ended.
    expect(await env.auth.checkSession(b.headers())).toEqual({ gate: "anonymous" });
    const left = await env.pool.query(`select 1 from auth_session where user_id = $1`, [u.id]);
    expect(left.rowCount).toBe(1);
  });

  const sessionRow = async (c: Client) => {
    const s = await env.auth.auth.api.getSession({ headers: c.headers(), query: { disableCookieCache: true } });
    if (!s) return undefined;
    const r = await env.pool.query<{ id: string; second_factor_at: Date | null; expires_at: Date }>(
      `select id, second_factor_at, expires_at from auth_session where id = $1`,
      [s.session.id],
    );
    return r.rows[0];
  };

  // HYG-AUDIT-62 m3(b): the carried second factor is the gate's proof only; a step-up that wants a fresh code (clinical
  // signing, export) asks for one again after a password change (the TOTP provenance stays with the deleted session).
  it("after a password change freshStepUp asks for a new code; a new code is accepted", async () => {
    const u = await staff(["owner"]);
    const secret = await enrol(await signedIn(u.email));
    const a = await signedIn(u.email, secret);
    expect(await env.auth.stepUp(a.headers(), totp(secret))).not.toBeNull();
    expect(await env.auth.freshStepUp(a.headers())).not.toBeNull();
    expect((await a.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(200);
    expect((await env.auth.checkSession(a.headers())).gate).toBe("ok");
    expect(await env.auth.freshStepUp(a.headers())).toBeNull();
    expect(await env.auth.stepUp(a.headers(), totp(secret))).not.toBeNull();
    expect(await env.auth.freshStepUp(a.headers())).not.toBeNull();
  });

  // HYG-AUDIT-62 m3: a role without TOTP keeps its absolute expiry too (and gains no second factor).
  it("a nurse keeps this device's expiry, with no second factor added", async () => {
    const u = await staff(["nurse"]);
    const a = await signedIn(u.email);
    const b = await signedIn(u.email);
    const before = (await sessionRow(a))!;
    expect((await a.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(200);
    const after = (await sessionRow(a))!;
    expect(after.id).not.toBe(before.id);
    expect(after.expires_at.getTime()).toBe(before.expires_at.getTime());
    expect(after.second_factor_at).toBeNull();
    expect((await env.auth.checkSession(a.headers())).gate).toBe("ok");
    expect(await env.auth.checkSession(b.headers())).toEqual({ gate: "anonymous" });
  });

  // HYG-AUDIT-62 m3: what makes the carry-over safe. A session that still owes its second factor (reauth) cannot
  // change the password, so it never gets a replacement to carry anything onto.
  it("a session owing its second factor (reauth) cannot change the password", async () => {
    const u = await staff(["nurse"]);
    const owing = await signedIn(u.email); // before any authenticator: no second factor on this session
    await enrol(await signedIn(u.email));
    env.roles.set(u.id, ["owner"]); // the account now needs TOTP
    expect((await env.auth.checkSession(owing.headers())).gate).toBe("reauth");
    const r = await owing.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE });
    expect(r).toMatchObject({ status: 403, json: { code: SESSION_LOCKED_CODE } });
    expect((await new Client(env.auth).signIn(u.email, NEW_PASSPHRASE)).status).toBe(401);
  });

  // HYG-AUDIT-62 m1: the replacement's values are written by the session insert itself. If that insert fails, there is
  // no replacement at all: the device is signed out, and no session of the account outlives the one it had.
  it("fails closed when the replacement session cannot be written", async () => {
    const u = await staff(["nurse"]);
    const a = await signedIn(u.email);
    const before = (await sessionRow(a))!;
    await env.h.admin.query(`create function hyg_audit_62_fail_insert() returns trigger language plpgsql as $$
      begin raise exception 'synthetic failure (HYG-AUDIT-62 m1)'; end $$`);
    await env.h.admin.query(`create trigger hyg_audit_62_fail before insert on auth_session for each row execute function hyg_audit_62_fail_insert()`);
    try {
      expect((await a.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBeGreaterThanOrEqual(400);
    } finally {
      await env.h.admin.query(`drop trigger hyg_audit_62_fail on auth_session; drop function hyg_audit_62_fail_insert()`);
    }
    expect(await env.auth.checkSession(a.headers())).toEqual({ gate: "anonymous" });
    const left = await env.pool.query<{ expires_at: Date }>(`select expires_at from auth_session where user_id = $1`, [u.id]);
    expect(left.rows.filter((r) => r.expires_at.getTime() > before.expires_at.getTime())).toEqual([]);
    expect(left.rowCount).toBe(0);
  });

  it("wrong current passwords count toward the RATE-2 lockout", async () => {
    const u = await staff(["nurse"]);
    const a = await signedIn(u.email);
    for (let i = 0; i < 5; i++) await a.post("/change-password", { currentPassword: `salah ${i} kata sandinya`, newPassword: NEW_PASSPHRASE });
    expect((await a.post("/change-password", { currentPassword: PASSPHRASE, newPassword: NEW_PASSPHRASE })).status).toBe(429);
  });
});

describe("authenticator", () => {
  it("a role without the TOTP rule can set one up, and turn it off only with password and a current code", async () => {
    const u = await staff(["nurse"]);
    const c = await signedIn(u.email);
    const secret = await enrol(c);
    expect((await c.post("/two-factor/disable", { password: PASSPHRASE })).status).toBe(401);
    expect((await c.post("/two-factor/disable", { password: PASSPHRASE, code: "000000" })).status).toBe(401);
    expect((await c.post("/two-factor/disable", { password: "salah sekali kata sandinya", code: totp(secret) })).status).toBe(400);
    expect((await c.post("/two-factor/disable", { password: PASSPHRASE, code: totp(secret) })).status).toBe(200);
    expect((await new Client(env.auth).signIn(u.email)).json.twoFactorRedirect).toBeUndefined();
  });

  it("a role that requires TOTP replacing its authenticator must enrol a new one before anything else", async () => {
    const u = await staff(["owner"]);
    const first = await signedIn(u.email);
    const old = await enrol(first);
    const c = await signedIn(u.email, old);
    expect((await c.post("/two-factor/disable", { password: PASSPHRASE, code: totp(old) })).status).toBe(200);
    expect((await env.auth.checkSession(c.headers())).gate).toBe("enrol_totp");
    expect((await c.post("/update-user", { name: "Nama Baru" })).status).toBe(403);
    const fresh = await enrol(c);
    expect((await env.auth.checkSession(c.headers())).gate).toBe("ok");
    // The old authenticator no longer signs in.
    const d = new Client(env.auth);
    await d.signIn(u.email);
    expect((await d.post("/two-factor/verify-totp", { code: totp(old, Date.now() + 90_000) })).status).toBe(401);
    expect((await d.post("/two-factor/verify-totp", { code: totp(fresh) })).status).toBe(200);
  });

  it("an enrolled authenticator cannot be replaced through setup (only through turn-off with a current code)", async () => {
    const u = await staff(["nurse"]);
    const c = await signedIn(u.email);
    const secret = await enrol(c);
    const again = await c.post("/two-factor/enable", { password: PASSPHRASE });
    expect(again.status).toBe(400);
    expect(again.json.totpURI).toBeUndefined();
    // The old authenticator still signs in.
    const d = new Client(env.auth);
    await d.signIn(u.email);
    expect((await d.post("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
  });

  it("new backup codes need the password and a current code, and replace the old ones; each works once", async () => {
    const u = await staff(["finance"]);
    const c = await signedIn(u.email);
    const enable = await c.post("/two-factor/enable", { password: PASSPHRASE });
    const oldCodes = enable.json.backupCodes as string[];
    const secret = secretFromUri(String(enable.json.totpURI));
    expect((await c.post("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
    // HYG-007 (DEC-041 (1)): a current authenticator code is required as well as the password.
    expect((await c.post("/two-factor/generate-backup-codes", { password: PASSPHRASE })).status).toBe(401);
    expect((await c.post("/two-factor/generate-backup-codes", { code: totp(secret) })).status).toBe(400);
    expect((await c.post("/two-factor/generate-backup-codes", { password: "salah sekali kata sandinya", code: totp(secret) })).status).toBe(400);
    const r = await c.post("/two-factor/generate-backup-codes", { password: PASSPHRASE, code: totp(secret) });
    expect(r.status).toBe(200);
    const fresh = r.json.backupCodes as string[];
    expect(fresh).toHaveLength(10);
    const viaBackup = async (code: string) => {
      const d = new Client(env.auth);
      await d.signIn(u.email);
      return (await d.post("/two-factor/verify-backup-code", { code })).status;
    };
    expect(await viaBackup(oldCodes[0])).toBe(401);
    expect(await viaBackup(fresh[0])).toBe(200);
    expect(await viaBackup(fresh[0])).toBe(401);
  });
});

describe("active sessions", () => {
  it("lists this account's sessions without tokens and ends another one, never the current or a foreign one", async () => {
    const u = await staff(["nurse"]);
    const other = await staff(["nurse"]);
    const a = await signedIn(u.email);
    const b = await signedIn(u.email);
    const x = await signedIn(other.email);
    const list = await env.auth.ownSessions(a.headers());
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    expect(JSON.stringify(list)).not.toMatch(/token/i);
    const current = list.find((s) => s.current)!.id;
    const otherSession = list.find((s) => !s.current)!.id;
    const foreign = (await env.auth.ownSessions(x.headers()))[0].id;
    expect(await env.auth.endOwnSession(a.headers(), current)).toBe(false);
    expect(await env.auth.endOwnSession(a.headers(), foreign)).toBe(false);
    expect((await env.auth.checkSession(x.headers())).gate).toBe("ok");
    expect(await env.auth.endOwnSession(a.headers(), otherSession)).toBe(true);
    expect(await env.auth.checkSession(b.headers())).toEqual({ gate: "anonymous" });
    expect((await env.auth.checkSession(a.headers())).gate).toBe("ok");
    expect(await env.auth.ownSessions(new Headers())).toEqual([]);
  });
});

describe("device label", () => {
  it("names browser and system from the user agent", () => {
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36")).toBe("Chrome di Windows");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari di iPhone/iPad");
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 Edg/140.0")).toBe("Edge di Android");
    expect(deviceLabel(null)).toBe("Perangkat tidak dikenal");
  });
});
