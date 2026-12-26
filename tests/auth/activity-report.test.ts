// HYG-AUDIT-120 (IAM-7, SET-35): real input reported by the clinic shell counts as activity; nothing else changes.
// The production route handler and requestContext() on a real database with real sessions and memberships and a fake
// clock; only next/headers and the process-wide auth instance are replaced. The browser half (which events are reported,
// how often, nothing without input) is tests/ui/idle-lock.spec.ts.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { Auth } from "../../src/auth/server";
import type { Harness } from "../rls/harness";
import type { Client as ClientType } from "./helpers";

const io = vi.hoisted(() => ({ headers: new Headers(), auth: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => io.headers,
  cookies: async () => ({
    get: (name: string) => {
      const hit = (io.headers.get("cookie") ?? "").split("; ").find((p) => p.startsWith(`${name}=`));
      return hit ? { name, value: decodeURIComponent(hit.slice(name.length + 1)) } : undefined;
    },
  }),
}));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => io.auth }));

const { NextRequest } = await import("next/server");
const { idleSource } = await import("../../src/auth/idle");
const { ACTIVITY_REPORT_MS, IDLE_LOCK_MS, PASSIVE_COOKIE } = await import("../../src/auth/policy");
const { createAuth } = await import("../../src/auth/server");
const { APP_GROUP_ROLE, AUTH_GROUP_ROLE } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { assignBranch, assignRole, createMembership, roleSource } = await import("../../src/modules/org/identity");
const { serializeSelection } = await import("../../src/modules/org/context/context");
const { appPool, CONTEXT_COOKIE } = await import("../../src/modules/org/context/store");
const { createHarness, testPool } = await import("../rls/harness");
const { BASE_URL, Client, PASSPHRASE } = await import("./helpers");
const { DELETE, GET, POST } = await import("../../src/app/api/v1/activity/route");
const { liftCoverAction, unlockAction } = await import("../../src/app/(auth)/terkunci/actions");
const { lockedPage } = await import("../../src/lib/return-to");
const { isIdle, lastReport } = await import("../../src/components/shell/activity");

const MIN = 60_000;
let h: Harness;
let authPool: pg.Pool;
let app: pg.Pool;
let owner: pg.Pool;
let auth: Auth;
const clock = { now: new Date() };
let n = 0;
type T = { tenantId: string; branch: string };
let A: T;
let B: T;

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Aktivitas Sintetis', 'emkm')`, [tenantId]);
  const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'A1', 'A1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, branch };
}
type Signed = { c: ClientType; id: string; staffId: string; start: Date };
// Signed in with one membership; activity starts at `start` on the fake clock.
async function signedIn(t: T, role: Role): Promise<Signed> {
  const email = `aktif${++n}@klinik-sintetis.test`;
  const user = await auth.createStaffAccount({ email, name: `Staf Aktif ${n}`, password: PASSPHRASE });
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: user.id, displayName: `Staf Aktif ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (role !== "owner") await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branch });
  const c = new Client(auth);
  expect((await c.signIn(email)).status).toBe(200);
  return { c, id: user.id, staffId, start: clock.now };
}
const row = async (s: Signed) =>
  (await h.admin.query<{ last_active_at: Date; locked_at: Date | null; expires_at: Date }>(
    `select last_active_at, locked_at, expires_at from auth_session where user_id = $1`, [s.id])).rows[0];
const at = (s: Signed, ms: number) => {
  clock.now = new Date(s.start.getTime() + ms);
};
async function report(s: Signed, opts: { origin?: string | null; site?: string; cookie?: string; staf?: string } = {}): Promise<Response> {
  const hd = s.c.headers();
  hd.delete("origin");
  if (opts.origin !== null) hd.set("origin", opts.origin ?? BASE_URL);
  if (opts.site) hd.set("sec-fetch-site", opts.site);
  if (opts.cookie) hd.set("cookie", `${hd.get("cookie")}; ${opts.cookie}`);
  hd.set("host", new URL(BASE_URL).host);
  io.headers = hd;
  return POST(new NextRequest(`${BASE_URL}/api/v1/activity?staf=${opts.staf ?? s.staffId}`, { method: "POST", headers: hd }));
}
// The page covered itself (DELETE), and asks whether it may open again after an unlock in another tab (GET).
async function covered(s: Signed, origin: string | null = BASE_URL, staffId = s.staffId): Promise<number> {
  const hd = s.c.headers();
  hd.delete("origin");
  if (origin !== null) hd.set("origin", origin);
  hd.set("host", new URL(BASE_URL).host);
  io.headers = hd;
  return (await DELETE(new NextRequest(`${BASE_URL}/api/v1/activity?staf=${staffId}`, { method: "DELETE", headers: hd }))).status;
}
async function opens(s: Signed, staffId: string): Promise<number> {
  io.headers = s.c.headers();
  return (await GET(new NextRequest(`${BASE_URL}/api/v1/activity?staf=${staffId}`, { headers: io.headers }))).status;
}
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const probe = async (s: Signed) => (await auth.checkSession(s.c.headers(), { activity: false })).gate;

beforeAll(async () => {
  h = await createHarness();
  authPool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), max: 4 }, AUTH_GROUP_ROLE);
  vi.stubEnv("APP_DATABASE_URL", h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])));
  vi.stubEnv("APP_HOST", new URL(BASE_URL).host);
  vi.stubEnv("DEPLOY_ENV", "local");
  app = await appPool();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  auth = createAuth({ pool: authPool, baseURL: BASE_URL, secret: randomBytes(32).toString("base64"), roles: roleSource(app), idle: idleSource(app), now: () => clock.now, rateLimit: false, sleep: async () => {} });
  io.auth = auth;
  A = await tenant();
  B = await tenant();
});
beforeEach(() => {
  clock.now = new Date();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await owner?.end();
  await app?.end();
  await authPool?.end();
  await h?.close();
});

describe("a report of real input counts as activity", () => {
  it("FO typing for 10 minutes stays open, then locks 120 s after the last report", async () => {
    const s = await signedIn(A, "fo_cashier");
    let t = 0;
    for (; t < 10 * MIN; t += ACTIVITY_REPORT_MS) {
      at(s, t);
      const r = await report(s);
      expect([t, r.status, await r.text()]).toEqual([t, 204, ""]);
    }
    const last = t - ACTIVITY_REPORT_MS;
    expect((await row(s)).last_active_at.getTime()).toBe(s.start.getTime() + last); // the server's clock
    at(s, last + IDLE_LOCK_MS - 1);
    expect(await probe(s)).toBe("ok");
    at(s, last + IDLE_LOCK_MS);
    expect(await probe(s)).toBe("locked");
  });

  it("a nurse's long form past the SET-35 default (15 min) stays open too", async () => {
    const s = await signedIn(A, "nurse");
    for (const m of [10, 20, 30]) {
      at(s, m * MIN);
      expect((await report(s)).status).toBe(204);
    }
    at(s, 45 * MIN);
    expect(await probe(s)).toBe("ok");
    at(s, 45 * MIN + 1_000);
    expect(await probe(s)).toBe("locked");
  });

  it("counts while a background refresh holds the passive cookie; the refresh itself still does not", async () => {
    const s = await signedIn(A, "fo_cashier");
    at(s, 100_000);
    expect((await report(s, { cookie: `${PASSIVE_COOKIE}=1` })).status).toBe(204);
    expect((await row(s)).last_active_at).toEqual(clock.now);
    const poll = s.c.headers();
    poll.set("cookie", `${poll.get("cookie")}; ${PASSIVE_COOKIE}=1`);
    at(s, 150_000);
    expect((await auth.checkSession(poll)).gate).toBe("ok");
    expect((await row(s)).last_active_at.getTime()).toBe(s.start.getTime() + 100_000);
  });
});

describe("a report never reopens or extends what the server has ended", () => {
  it("a report at the limit is refused, locks the session and changes nothing else", async () => {
    const s = await signedIn(A, "fo_cashier");
    const before = await row(s);
    at(s, IDLE_LOCK_MS);
    expect((await report(s)).status).toBe(401);
    expect(await row(s)).toEqual({ ...before, locked_at: clock.now });
    // Only the password unlocks; more reports do not.
    expect((await report(s)).status).toBe(401);
    expect((await row(s)).last_active_at).toEqual(before.last_active_at);
    expect(await auth.unlock(s.c.headers(), PASSPHRASE)).toBe(true);
    expect((await report(s)).status).toBe(204);
  });

  it("the absolute session end does not move, and an expired session is refused", async () => {
    const s = await signedIn(A, "fo_cashier");
    // One minute before its end on the real clock (Better Auth's): a sliding refresh with any updateAge that can act is due.
    await h.admin.query(`update auth_session set expires_at = now() + interval '1 minute' where user_id = $1`, [s.id]);
    const { expires_at } = await row(s);
    at(s, 60_000);
    const r = await report(s);
    expect(r.status).toBe(204);
    expect(r.headers.get("set-cookie")).toBeNull();
    expect((await row(s)).expires_at).toEqual(expires_at);
    await h.admin.query(`update auth_session set expires_at = now() - interval '1 second' where user_id = $1`, [s.id]);
    expect((await report(s)).status).toBe(401);
    expect((await h.admin.query(`select 1 from auth_session where user_id = $1 and expires_at > now()`, [s.id])).rowCount).toBe(0);
  });

  it("an ended session and no session are refused", async () => {
    const s = await signedIn(A, "fo_cashier");
    const gate = await auth.checkSession(s.c.headers(), { activity: false });
    if (gate.gate !== "ok") throw new Error(gate.gate);
    await auth.endSession(gate.sessionId);
    expect((await report(s)).status).toBe(401);
    expect(await row(s)).toBeUndefined();
    s.c.cookies.clear();
    expect((await report(s)).status).toBe(401);
  });

  it("another origin, a sibling host or no origin is refused and is not activity", async () => {
    const s = await signedIn(A, "fo_cashier");
    const before = await row(s);
    at(s, 60_000);
    for (const o of [{ origin: "http://booking.app.test" }, { origin: "https://evil.test" }, { origin: null }, { origin: "null" }, { site: "same-site" }, { site: "cross-site" }]) {
      expect((await report(s, o)).status, JSON.stringify(o)).toBe(403);
    }
    expect(await row(s)).toEqual(before);
  });
});

describe("cross-tenant", () => {
  it("clinic A's report touches only its own session, even when it names clinic B", async () => {
    const b = await signedIn(B, "fo_cashier");
    const a = await signedIn(A, "fo_cashier");
    const before = await row(b);
    at(a, 60_000);
    const r = await report(a, { cookie: `${CONTEXT_COOKIE}=${encodeURIComponent(serializeSelection({ tenantId: B.tenantId, role: "fo_cashier", branchId: B.branch }))}` });
    expect([r.status, await r.text()]).toEqual([204, ""]);
    expect((await row(a)).last_active_at).toEqual(clock.now);
    expect(await row(b)).toEqual(before);
  });
});

describe("the page covers itself (DECIDED-q-ux UX-10)", () => {
  it("tells the page the limit the gate applies: 120 s for the front desk, SET-35 for the others", async () => {
    for (const [role, ms] of [["fo_cashier", IDLE_LOCK_MS], ["nurse", 15 * MIN]] as const) {
      const s = await signedIn(A, role);
      expect(await auth.checkSession(s.c.headers(), { activity: false })).toMatchObject({ gate: "ok", locksAfterMs: ms });
    }
  });

  it("a covered page locks its own session at once, and only from the app itself", async () => {
    const other = await signedIn(B, "fo_cashier");
    const s = await signedIn(A, "fo_cashier");
    at(s, 30_000);
    for (const o of ["https://evil.test", "http://booking.app.test", null]) expect(await covered(s, o), String(o)).toBe(403);
    expect((await row(s)).locked_at).toBeNull();
    expect(await covered(s)).toBe(204);
    expect((await row(s)).locked_at).toEqual(clock.now);
    expect(await probe(s)).toBe("locked");
    expect((await report(s)).status).toBe(401);
    expect(await probe(other)).toBe("ok");
    // said twice, or without a session: nothing more happens
    at(s, 31_000);
    expect(await covered(s)).toBe(204);
    expect((await row(s)).locked_at).toEqual(new Date(s.start.getTime() + 30_000));
    s.c.cookies.clear();
    expect(await covered(s)).toBe(204);
  });

  it("the password lifts the cover for the person the page was drawn for; a wrong one does not", async () => {
    const s = await signedIn(A, "fo_cashier");
    const b = await signedIn(B, "fo_cashier");
    // a page the first person left behind does not lock the one who works here now
    expect(await covered(b, BASE_URL, s.staffId)).toBe(409);
    expect((await row(b)).locked_at).toBeNull();
    expect(await opens(b, s.staffId)).toBe(409);
    expect((await report(b, { staf: s.staffId })).status).toBe(409); // input on the page of the first person says nothing about this session
    await covered(s);
    expect(await opens(s, s.staffId)).toBe(401);
    io.headers = s.c.headers();
    expect(await liftCoverAction({}, form({ staf: s.staffId, password: "" }))).toEqual({ error: "Masukkan kata sandi." });
    expect(await liftCoverAction({}, form({ staf: s.staffId, password: "bukan kata sandi ini" }))).toEqual({ error: "Kata sandi salah." });
    expect(await probe(s)).toBe("locked");
    at(s, 5 * MIN);
    expect(await liftCoverAction({}, form({ staf: s.staffId, password: PASSPHRASE }))).toEqual({ open: true });
    expect((await row(s)).locked_at).toBeNull();
    expect(await opens(s, s.staffId)).toBe(204); // the other tab of this browser
    // somebody else signed in in this browser meanwhile: the page of the first person never opens for them
    await covered(b);
    io.headers = b.c.headers();
    // and the first person's passwords are not tried on their session: it stays as it was, however often
    for (let i = 0; i < 6; i++) expect(await liftCoverAction({}, form({ staf: s.staffId, password: "sandi orang pertama" }))).toEqual({ other: true });
    expect(await probe(b)).toBe("locked");
    expect(await liftCoverAction({}, form({ staf: b.staffId, password: PASSPHRASE }))).toEqual({ open: true });
  });

  it("input on a page left behind does not keep the session of the next person open", async () => {
    const s = await signedIn(A, "fo_cashier");
    const b = await signedIn(B, "fo_cashier");
    at(b, 100_000);
    const before = (await row(b)).last_active_at;
    expect((await report(b, { staf: s.staffId })).status).toBe(409);
    expect((await row(b)).last_active_at).toEqual(before);
    at(b, 121_000);
    expect(await probe(b)).toBe("locked");
  });

  it("a page left behind does not lock somebody who is still installing the authenticator", async () => {
    const s = await signedIn(A, "fo_cashier");
    const b = await signedIn(A, "owner");
    expect(await probe(b)).toBe("enrol_totp");
    expect(await covered(b, BASE_URL, s.staffId)).toBe(409);
    expect((await row(b)).locked_at).toBeNull();
  });

  it("a covered page learns that somebody else is signed in, also while theirs is locked or the authenticator is still owed", async () => {
    const s = await signedIn(A, "fo_cashier");
    const b = await signedIn(A, "fo_cashier");
    await covered(b);
    expect(await opens(b, s.staffId)).toBe(409);
    expect(await opens(b, b.staffId)).toBe(401);
    expect(await opens(await signedIn(A, "owner"), s.staffId)).toBe(409);
  });

  it("asking whether the page may open is no activity", async () => {
    const s = await signedIn(A, "fo_cashier");
    at(s, 60_000);
    expect(await opens(s, s.staffId)).toBe(204);
    expect((await row(s)).last_active_at).toEqual(s.start);
  });

  it("a session that has ended is said to be over, so the page under the cover stays; /terkunci goes to the sign-in screen", async () => {
    const s = await signedIn(A, "fo_cashier");
    s.c.cookies.clear();
    io.headers = s.c.headers();
    expect(await liftCoverAction({}, form({ staf: s.staffId, password: PASSPHRASE }))).toEqual({ ended: true });
    await expect(unlockAction({}, form({ password: PASSPHRASE, halaman: "/kasir" }))).rejects.toMatchObject({ digest: expect.stringContaining("/masuk") });
  });

  it("five wrong passwords end the session, and the right one does not bring it back", async () => {
    const s = await signedIn(A, "fo_cashier");
    await covered(s);
    io.headers = s.c.headers();
    for (let i = 0; i < 5; i++) expect(await liftCoverAction({}, form({ staf: s.staffId, password: "bukan kata sandi ini" }))).toEqual({ error: "Kata sandi salah." });
    expect(await liftCoverAction({}, form({ staf: s.staffId, password: PASSPHRASE }))).toEqual({ ended: true });
    expect(await opens(s, s.staffId)).toBe(401);
  });
});

describe("the way back from /terkunci", () => {
  const areas = new Set(["kasir", "pasien", "saya"]);
  it.each([["/kasir", "/kasir"], ["/pasien/019a?tab=riwayat&q=a%20b", "/pasien/019a?tab=riwayat&q=a%20b"], ["/saya", "/saya"]])("%s is kept", (from, to) => expect(lockedPage(from, areas)).toBe(to));
  it.each(["", "/", "//evil.test/kasir", "/\\evil.test", "https://evil.test/kasir", "javascript:alert(1)", "kasir", "/masuk", "/terkunci", "/api/v1/activity", "/kasir/../vendor", "/kasir\n/x", `/kasir?${"a".repeat(600)}`, null, 7])(
    "%s ends at the start", (from) => expect(lockedPage(from, areas)).toBe("/"));

  it("a report of another tab counts, but one from the future does not keep the page open after the clock was set back", () => {
    const t = 1_800_000_000_000;
    expect(lastReport(t, t - 90_000, t - 5_000)).toBe(t - 5_000);
    expect(isIdle(t, lastReport(t, t - IDLE_LOCK_MS, t - 5_000), IDLE_LOCK_MS)).toBe(false);
    expect(isIdle(t, lastReport(t, t - IDLE_LOCK_MS, t + 60 * MIN), IDLE_LOCK_MS)).toBe(true);
    expect(lastReport(t, t + 5_000, t - 1_000)).toBe(t - 1_000); // this tab's own time from before: the other tab's report counts
  });

  it("the unlock goes to the page the tab was on, never outside the app", async () => {
    for (const [halaman, to] of [["/kasir/terbuka?cabang=x", "/kasir/terbuka?cabang=x"], ["//evil.test", "/"], ["/vendor", "/"]] as const) {
      const s = await signedIn(A, "fo_cashier");
      await covered(s);
      io.headers = s.c.headers();
      await expect(unlockAction({}, form({ password: PASSPHRASE, akun: s.id, halaman })), halaman).rejects.toMatchObject({ digest: expect.stringContaining(`;${to};`) });
    }
  });

  it("a page opened in a new tab while locked is where the unlock ends, also after the session was over; never outside the app (AU-people-settings-19)", async () => {
    for (const [ke, to] of [["/pasien?q=ratih", "/pasien?q=ratih"], ["//evil.test", "/kasir"], ["/", "/kasir"]] as const) {
      const s = await signedIn(A, "fo_cashier");
      await covered(s);
      io.headers = s.c.headers();
      await expect(unlockAction({}, form({ password: PASSPHRASE, akun: s.id, ke, staf: s.staffId, halaman: "/kasir" })), ke).rejects.toMatchObject({ digest: expect.stringContaining(`;${to};`) });
    }
    const s = await signedIn(A, "fo_cashier");
    s.c.cookies.clear();
    io.headers = s.c.headers();
    await expect(unlockAction({}, form({ password: PASSPHRASE, ke: "/kasir" }))).rejects.toMatchObject({ digest: expect.stringContaining("/masuk?ke=%2Fkasir") });
  });

  it("a lock screen that does not know yet whose it is tries no password", async () => {
    const s = await signedIn(A, "fo_cashier");
    await covered(s);
    io.headers = s.c.headers();
    for (let i = 0; i < 6; i++) expect((await unlockAction({}, form({ password: "sandi orang pertama", halaman: "/pasien" }))).error).toContain("belum siap");
    await expect(unlockAction({}, form({ password: PASSPHRASE, akun: s.id, halaman: "/pasien" }))).rejects.toMatchObject({ digest: expect.stringContaining(";/pasien;") });
  });

  it("a lock screen left behind: the first person's passwords do not count against the next one, who does not get the first one's address", async () => {
    const a = await signedIn(A, "fo_cashier");
    const b = await signedIn(B, "fo_cashier");
    await covered(b);
    io.headers = b.c.headers();
    for (let i = 0; i < 6; i++) await expect(unlockAction({}, form({ password: "sandi orang pertama", akun: a.id, halaman: "/pasien" }))).rejects.toMatchObject({ digest: expect.stringContaining(";/;") });
    expect(await probe(b)).toBe("locked");
    await expect(unlockAction({}, form({ password: PASSPHRASE, akun: b.id, staf: a.staffId, halaman: "/pasien" }))).rejects.toMatchObject({ digest: expect.stringContaining(";/;") });
    await covered(b);
    await expect(unlockAction({}, form({ password: PASSPHRASE, akun: b.id, staf: b.staffId, halaman: "/pasien" }))).rejects.toMatchObject({ digest: expect.stringContaining(";/pasien;") });
  });
});
