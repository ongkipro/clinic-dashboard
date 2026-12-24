// HYG-AUDIT-3 (PR-38 SET-35): every clinic role except FO idle-locks after the tenant's `batas_sesi` minutes (default
// 15); FO keeps the fixed 120 s (IAM-7). Real sessions, a fake clock, real memberships and real SET-35 versions read
// through the production reader (src/auth/idle.ts) on a clinic_app pool.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { idleSource } from "../../src/auth/idle";
import { IDLE_LOCK_MS, PASSIVE_COOKIE, type Role, sessionGate, sessionIdleMs } from "../../src/auth/policy";
import { createAuth, SESSION_LOCKED_CODE, type Auth } from "../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../src/modules/org/identity";
import { changeSetting } from "../../src/modules/settings/settings";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { BASE_URL, Client, PASSPHRASE, secretFromUri, totp } from "./helpers";

const MIN = 60_000;
let h: Harness;
let authPool: pg.Pool;
let app: pg.Pool;
let owner: pg.Pool;
let auth: Auth;
let failing: Auth; // same store, a reader that always fails
const clock = { now: new Date() };
let n = 0;
type T = { tenantId: string; branch: string };
let A: T; // no SET-35 version: the default
let B: T; // SET-35 = 30
let C: T; // SET-35 = 5; nobody below except its owner is a member

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sintetis', 'emkm')`, [tenantId]);
  const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'B1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, branch };
}

async function member(acc: string, t: T, role: Role): Promise<void> {
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Idle ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!["owner", "admin_pusat", "finance", "purchasing", "marketing", "central_cs", "auditor"].includes(role)) {
    await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branch });
  }
}

async function account(memberships: [T, Role][]): Promise<{ id: string; email: string }> {
  const email = `idle${++n}@klinik-sintetis.test`;
  const user = await auth.createStaffAccount({ email, name: `Staf Idle ${n}`, password: PASSPHRASE });
  for (const [t, role] of memberships) await member(user.id, t, role);
  return { id: user.id, email };
}

async function setIdle(t: T, minutes: number | "default"): Promise<void> {
  const own = await account([[t, "owner"]]);
  const ctx = await resolveContext(app, own.id, { tenantId: t.tenantId, actingRole: "owner" });
  const change = minutes === "default" ? { restore: true } : { value: { batas_sesi: minutes } };
  await withTenantContext(app, ctx, (db) => changeSetting(db, { key: "SET-35", branchId: null, ...change, reason: "Uji batas sesi" }));
}

const secrets = new WeakMap<Client, string>();
// Signed in (TOTP enrolled where the role needs it), activity stamped at the current clock.
async function signedIn(a: Auth, memberships: [T, Role][]): Promise<Client> {
  const u = await account(memberships);
  const c = new Client(a);
  expect((await c.signIn(u.email)).status).toBe(200);
  if ((await a.checkSession(c.headers(), { activity: false })).gate === "enrol_totp") {
    const enable = await c.post("/two-factor/enable", { password: PASSPHRASE });
    const secret = secretFromUri(String(enable.json.totpURI));
    const verify = await c.post("/two-factor/verify-totp", { code: totp(secret) });
    expect(verify.status).toBe(200);
    secrets.set(c, secret);
  }
  expect((await a.checkSession(c.headers())).gate).toBe("ok"); // activity now
  return c;
}

const at = (base: Date, ms: number) => {
  clock.now = new Date(base.getTime() + ms);
};
const probe = async (a: Auth, c: Client) => (await a.checkSession(c.headers(), { activity: false })).gate;

beforeAll(async () => {
  h = await createHarness();
  authPool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), max: 4 }, AUTH_GROUP_ROLE);
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const common = { pool: authPool, baseURL: BASE_URL, secret: randomBytes(32).toString("base64"), roles: roleSource(app), now: () => clock.now, rateLimit: false, sleep: async () => {} };
  auth = createAuth({ ...common, idle: idleSource(app) });
  failing = createAuth({ ...common, idle: async () => { throw new Error("database unavailable"); } });
  A = await tenant();
  B = await tenant();
  C = await tenant();
  await setIdle(B, 30);
  await setIdle(C, 5);
  clock.now = new Date(Date.now() + 1_000); // after every version's effective_from
});

afterAll(async () => {
  await owner?.end();
  await app?.end();
  await authPool?.end();
  await h?.close();
});

describe("HYG-AUDIT-3: SET-35 idle cutoff for non-FO sessions", () => {
  it("FO keeps the fixed 120 s, whatever its tenant's SET-35 says", async () => {
    for (const t of [A, B, C]) {
      const c = await signedIn(auth, [[t, "fo_cashier"]]);
      const start = clock.now;
      at(start, IDLE_LOCK_MS - 1_000);
      expect(await probe(auth, c)).toBe("ok");
      at(start, IDLE_LOCK_MS);
      expect(await probe(auth, c)).toBe("locked");
    }
  });

  it("a manager with no SET-35 version locks after the default 15 minutes (fake clock)", async () => {
    const c = await signedIn(auth, [[A, "manager"]]);
    const start = clock.now;
    at(start, 15 * MIN);
    expect(await probe(auth, c)).toBe("ok");
    at(start, 15 * MIN + 1_000);
    expect((await auth.checkSession(c.headers())).gate).toBe("locked");
    // Server-side: stays locked and closes account endpoints until the password is re-entered.
    expect((await c.post("/update-user", { name: "X" })).json.code).toBe(SESSION_LOCKED_CODE);
    expect(await auth.unlock(c.headers(), PASSPHRASE)).toBe(true);
    expect((await auth.checkSession(c.headers())).gate).toBe("ok");
  });

  it("activity keeps a manager session open past the cutoff", async () => {
    const c = await signedIn(auth, [[A, "manager"]]);
    for (let i = 0; i < 3; i++) {
      at(clock.now, 14 * MIN);
      expect((await auth.checkSession(c.headers())).gate).toBe("ok");
    }
  });

  it("with SET-35 changed to 30 the lock comes at 30 minutes, not at the default", async () => {
    const c = await signedIn(auth, [[B, "manager"]]);
    const start = clock.now;
    at(start, 20 * MIN);
    expect(await probe(auth, c)).toBe("ok");
    at(start, 30 * MIN);
    expect(await probe(auth, c)).toBe("ok");
    at(start, 30 * MIN + 1_000);
    expect(await probe(auth, c)).toBe("locked");
  });

  it("another tenant's SET-35 has no effect", async () => {
    // C's 5 minutes do not reach a manager of A (default 15) or of B (30).
    for (const [t, limit] of [[A, 15], [B, 30]] as const) {
      const c = await signedIn(auth, [[t, "manager"]]);
      const start = clock.now;
      at(start, 10 * MIN);
      expect(await probe(auth, c)).toBe("ok");
      at(start, limit * MIN);
      expect(await probe(auth, c)).toBe("ok");
    }
    // The reader itself: only the account's own tenants are read.
    const onlyB = await account([[B, "manager"]]);
    expect(await idleSource(app)(onlyB.id, clock.now)).toBe(30 * MIN);
  });

  it("an account in several tenants gets the strictest of its own tenants", async () => {
    const both = await account([[A, "doctor"], [B, "manager"]]);
    expect(await idleSource(app)(both.id, clock.now)).toBe(15 * MIN);
    const c = await signedIn(auth, [[B, "manager"], [C, "nurse"]]);
    const start = clock.now;
    at(start, 5 * MIN + 1_000);
    expect(await probe(auth, c)).toBe("locked");
  });

  it("a failed or absent read is the default, never no lock", async () => {
    const c = await signedIn(failing, [[B, "manager"]]); // B says 30; the read fails
    const start = clock.now;
    at(start, 15 * MIN);
    expect(await probe(failing, c)).toBe("ok");
    at(start, 15 * MIN + 1_000);
    expect(await probe(failing, c)).toBe("locked");
    expect(sessionIdleMs(undefined)).toBe(15 * MIN);
    for (const bad of [null, "30", 4, 61, 12.5, Number.NaN]) expect(sessionIdleMs(bad)).toBe(15 * MIN);
    expect(sessionIdleMs(5)).toBe(5 * MIN);
    expect(sessionIdleMs(60)).toBe(60 * MIN);
    // The pure gate: an omitted cutoff is the default; an account with no clinic role (vendor console) has none.
    const base = { twoFactorEnabled: false, secondFactorAt: null, lockedAt: null, lastActiveAt: new Date(0) };
    expect(sessionGate({ ...base, roles: ["nurse"], now: new Date(15 * MIN + 1) })).toBe("locked");
    expect(sessionGate({ ...base, roles: ["nurse"], now: new Date(15 * MIN) })).toBe("ok");
    expect(sessionGate({ ...base, roles: [], now: new Date(24 * 60 * MIN) })).toBe("ok");
    expect(sessionGate({ ...base, roles: ["fo_cashier", "nurse"], idleMs: 60 * MIN, now: new Date(IDLE_LOCK_MS) })).toBe("locked");
  });

  it("the pure gate validates idleMs itself: NaN, huge, fractional or out-of-bounds values are the default", () => {
    const base = { twoFactorEnabled: false, secondFactorAt: null, lockedAt: null, lastActiveAt: new Date(0), roles: ["nurse"] as Role[] };
    for (const idleMs of [Number.NaN, 1e12, Number.POSITIVE_INFINITY, -1, 0, 61 * MIN, 4 * MIN, 30 * MIN + 1]) {
      expect(sessionGate({ ...base, idleMs, now: new Date(15 * MIN + 1) }), String(idleMs)).toBe("locked");
    }
    expect(sessionGate({ ...base, idleMs: 30 * MIN, now: new Date(30 * MIN) })).toBe("ok");
    expect(sessionGate({ ...base, idleMs: 5 * MIN, now: new Date(5 * MIN + 1) })).toBe("locked");
  });

  it("one clinic's failed read counts as the default (15), so the result is the shortest of the rest and 15", async () => {
    const acc = await account([[B, "manager"], [C, "nurse"]]); // B = 30, C = 5
    expect(await idleSource(app)(acc.id, clock.now)).toBe(5 * MIN);
    // A pool whose transactions fail from the second tenant on: that tenant counts as 15, never as "no lock".
    const flaky = (failFrom: number) => ({
      connect: async () => {
        const c = await app.connect();
        let begins = 0;
        const query = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
        return Object.assign(Object.create(c), {
          query: (...a: unknown[]) => (a[0] === "begin" && ++begins >= failFrom ? Promise.reject(new Error("read failed")) : query(...a)),
          on: c.on.bind(c), off: c.off.bind(c), release: c.release.bind(c),
        });
      },
    }) as unknown as pg.Pool;
    const both = await idleSource(flaky(1))(acc.id, clock.now);
    expect(both).toBe(15 * MIN); // every tenant failed: the default
    const one = await idleSource(flaky(2))(acc.id, clock.now);
    expect([5 * MIN, 15 * MIN]).toContain(one); // whichever tenant is read first succeeds; the failed one is 15
    expect(one).toBeLessThanOrEqual(15 * MIN);
    const onlyB = await account([[B, "manager"]]);
    expect(await idleSource(flaky(1))(onlyB.id, clock.now)).toBe(15 * MIN); // B's 30 unreadable: 15, not 30
  });

  it("the tenant binding does not outlive the read, and a setting restored to its default gives 15 again", async () => {
    const one = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 1 });
    try {
      const acc = await account([[B, "manager"]]);
      expect(await idleSource(one)(acc.id, clock.now)).toBe(30 * MIN);
      const c = await one.connect(); // the same backend (max 1)
      try {
        expect((await c.query(`select coalesce(current_setting('app.tenant_id', true), '') as t`)).rows[0].t).toBe("");
      } finally {
        c.release();
      }
    } finally {
      await one.end();
    }
    const D = await tenant();
    await setIdle(D, 40);
    const acc = await account([[D, "manager"]]);
    clock.now = new Date(Math.max(clock.now.getTime(), Date.now() + 1_000));
    expect(await idleSource(app)(acc.id, clock.now)).toBe(40 * MIN);
    await setIdle(D, "default");
    clock.now = new Date(Math.max(clock.now.getTime(), Date.now() + 1_000));
    expect(await idleSource(app)(acc.id, clock.now)).toBe(15 * MIN);
  });

  it("a non-FO session idle past its cutoff is refused a step-up", async () => {
    const c = await signedIn(auth, [[B, "doctor"]]); // B = 30
    const secret = secrets.get(c)!;
    const start = clock.now;
    at(start, 29 * MIN);
    expect(await auth.stepUp(c.headers(), totp(secret))).not.toBeNull(); // inside the cutoff
    expect((await auth.checkSession(c.headers())).gate).toBe("ok"); // activity at 29 min
    at(clock.now, 30 * MIN + 1_000);
    expect(await auth.stepUp(c.headers(), totp(secret))).toBeNull();
    expect(await auth.freshStepUp(c.headers())).toBeNull();
    expect(await probe(auth, c)).toBe("locked");
  });
});

describe("polling is not user activity (review F1: /hari-ini auto-refresh)", () => {
  const poll = (c: Client) => {
    const hd = c.headers();
    hd.set("cookie", `${hd.get("cookie")}; ${PASSIVE_COOKIE}=1`);
    return hd;
  };
  const gate = async (a: Auth, hd: Headers) => (await a.checkSession(hd)).gate;

  it("a manager board refreshed every 30 s still locks at the cutoff; the poll itself is answered locked", async () => {
    const c = await signedIn(auth, [[A, "manager"]]); // default 15
    const start = clock.now;
    for (let s = 30; s <= 15 * 60; s += 30) {
      at(start, s * 1_000);
      expect(await gate(auth, poll(c)), `${s} s`).toBe("ok");
    }
    at(start, 15 * MIN + 1_000);
    expect(await gate(auth, poll(c))).toBe("locked");
    expect(await gate(auth, c.headers())).toBe("locked"); // and stays locked for a real request
  });

  it("real activity (a request without the marker) does extend the session", async () => {
    const c = await signedIn(auth, [[A, "manager"]]);
    at(clock.now, 10 * MIN);
    expect(await gate(auth, poll(c))).toBe("ok");
    expect(await gate(auth, c.headers())).toBe("ok"); // user activity at 10 min
    const active = clock.now;
    at(active, 14 * MIN);
    expect(await gate(auth, poll(c))).toBe("ok"); // 24 min after sign-in, 14 after the activity
    at(active, 15 * MIN + 1_000);
    expect(await gate(auth, poll(c))).toBe("locked");
  });

  it("FO with /hari-ini open still locks at 120 s", async () => {
    const c = await signedIn(auth, [[A, "fo_cashier"]]);
    const start = clock.now;
    for (const s of [30, 60, 90]) {
      at(start, s * 1_000);
      expect(await gate(auth, poll(c))).toBe("ok");
    }
    at(start, IDLE_LOCK_MS);
    expect(await gate(auth, poll(c))).toBe("locked");
  });

  it("the work lists (Hari Ini, Antrean Dokter, Ruang Saya, Pasienku) mark their own refresh as passive", async () => {
    const { readFileSync } = await import("node:fs");
    const at = (p: string) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8");
    // Hari Ini uses the shared refresh: no second copy with rules of its own.
    expect(at("app/(app)/hari-ini/forms.tsx")).toContain('export { WorklistRefresh as Refresh } from "../../../components/ui/worklist-refresh";');
    const src = at("components/ui/worklist-refresh.tsx");
    expect(src).toMatch(/PASSIVE_COOKIE/);
    expect(src).toMatch(/passive\([^)]*\);[\s\S]{0,60}start\(\(\) => router\.refresh\(\)\)/);
  });
});
