// Where a finished sign-in goes (ACCOUNT-FLOWS 5, src/app/(auth)/masuk/after.ts): the real server action on a real database with real sessions
// and memberships; only next/headers and the process-wide auth instance are replaced. The browser half is tests/ui/pintu-masuk.spec.ts.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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

const { afterSignIn } = await import("../../src/app/(auth)/masuk/after");
const { INVITE_RETURN_COOKIE } = await import("../../src/auth/link-token");
const { createAuth } = await import("../../src/auth/server");
const { APP_GROUP_ROLE, AUTH_GROUP_ROLE } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { serializeSelection } = await import("../../src/modules/org/context/context");
const { appPool, CONTEXT_COOKIE } = await import("../../src/modules/org/context/store");
const { assignBranch, assignRole, createMembership, roleSource } = await import("../../src/modules/org/identity");
const { createHarness, testPool } = await import("../rls/harness");
const { BASE_URL, Client, PASSPHRASE } = await import("./helpers");

let h: Harness;
let authPool: pg.Pool;
let app: pg.Pool;
let owner: pg.Pool;
let auth: Auth;
let n = 0;
type T = { tenantId: string; branches: string[] };
let A: T;
let B: T;

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Pintu Sintetis', 'emkm')`, [tenantId]);
  const branches: string[] = [];
  for (const code of ["A1", "A2"]) branches.push((await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, code])).rows[0].id as string);
  return { tenantId, branches };
}
type Person = { c: ClientType; staff: Record<string, string> };
// One account with a role in each of the given clinics, signed in.
async function person(role: Role, at: { t: T; branches: string[] }[]): Promise<Person> {
  const email = `pintu${++n}@klinik-sintetis.test`;
  const user = await auth.createStaffAccount({ email, name: `Staf Pintu ${n}`, password: PASSPHRASE });
  const staff: Record<string, string> = {};
  for (const { t, branches } of at) {
    const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: user.id, displayName: `Staf Pintu ${n}` });
    staff[t.tenantId] = staffId;
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    for (const branchId of branches) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId });
  }
  const c = new Client(auth);
  expect((await c.signIn(email)).status).toBe(200);
  return { c, staff };
}
const device = (t: T, role: string, branchId: string | null) => `${CONTEXT_COOKIE}=${encodeURIComponent(serializeSelection({ tenantId: t.tenantId, role, branchId }))}`;
async function goes(p: Person | null, memory: Parameters<typeof afterSignIn>[0] = {}, cookie?: string) {
  io.headers = p ? p.c.headers() : new Headers();
  if (cookie) io.headers.set("cookie", [io.headers.get("cookie"), cookie].filter(Boolean).join("; "));
  return afterSignIn(memory);
}

beforeAll(async () => {
  h = await createHarness();
  authPool = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE])), max: 4 }, AUTH_GROUP_ROLE);
  vi.stubEnv("APP_DATABASE_URL", h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])));
  app = await appPool();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  auth = createAuth({ pool: authPool, baseURL: BASE_URL, secret: randomBytes(32).toString("base64"), roles: roleSource(app), rateLimit: false, sleep: async () => {} });
  io.auth = auth;
  A = await tenant();
  B = await tenant();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await owner?.end();
  await app?.end();
  await authPool?.end();
  await h?.close();
});

describe("back to the page", () => {
  it("the last page of this tab, for the person it was drawn for; the wanted address goes first", async () => {
    const p = await person("fo_cashier", [{ t: A, branches: [A.branches[0]] }]);
    const me = p.staff[A.tenantId];
    expect(await goes(p, { page: "/pasien?q=a%20b", staff: me })).toEqual({ to: "/pasien?q=a%20b" });
    expect(await goes(p, { page: "/pasien", staff: me, wanted: "/kasir" })).toEqual({ to: "/kasir" });
    expect(await goes(p, { wanted: "/kasir" })).toEqual({ to: "/kasir" });
    expect(await goes(p)).toEqual({ to: "/" });
  });

  it("never the page of the person before, in this clinic or in another", async () => {
    const a = await person("fo_cashier", [{ t: A, branches: [A.branches[0]] }]);
    const b = await person("fo_cashier", [{ t: B, branches: [B.branches[0]] }]);
    expect(await goes(b, { page: "/pasien", staff: a.staff[A.tenantId], wanted: "/kasir" })).toEqual({ to: "/" });
  });

  it.each(["//evil.test/kasir", "https://evil.test/kasir", "/\\evil.test", "/masuk", "/vendor", "/api/v1/activity", "/kasir/../vendor", 7, null, { a: 1 }])("%j is no page", async (page) => {
    const p = await person("fo_cashier", [{ t: A, branches: [A.branches[0]] }]);
    expect(await goes(p, { wanted: page, page, staff: p.staff[A.tenantId] })).toEqual({ to: "/" });
  });
});

describe("the branch and the clinic of this device", () => {
  it("several branches and no valid choice: asked once, and the wanted page is kept for afterwards", async () => {
    const p = await person("fo_cashier", [{ t: A, branches: A.branches }]);
    const staff = p.staff[A.tenantId];
    expect(await goes(p, { wanted: "/kasir" })).toEqual({ to: "/saya/cabang?mulai=1", keep: { staff, page: "/kasir" } });
    expect(await goes(p, {}, device(A, "fo_cashier", A.branches[1]))).toEqual({ to: "/" });
    // a branch of another clinic, left on a shared computer, is no choice
    expect(await goes(p, {}, device(B, "fo_cashier", B.branches[0]))).toEqual({ to: "/saya/cabang?mulai=1", keep: undefined });
  });

  it("several clinics: the clinic first; a clinic the person does not belong to is no choice", async () => {
    const C = await tenant();
    const p = await person("fo_cashier", [{ t: A, branches: [A.branches[0]] }, { t: B, branches: [B.branches[0]] }]);
    expect((await goes(p)).to).toBe("/saya/klinik?mulai=1");
    expect((await goes(p, {}, device(C, "fo_cashier", C.branches[0]))).to).toBe("/saya/klinik?mulai=1");
    expect((await goes(p, {}, device(B, "fo_cashier", B.branches[0]))).to).toBe("/");
  });

  it("a role of the whole clinic is not asked: it starts with Semua Cabang", async () => {
    const p = await person("marketing", [{ t: A, branches: [] }]);
    expect((await goes(p)).to).not.toContain("mulai");
  });
});

describe("what is still owed comes first", () => {
  it("no session, a locked one, and an authenticator to install", async () => {
    expect(await goes(null, { wanted: "/kasir" })).toEqual({ to: "/" });
    const p = await person("fo_cashier", [{ t: A, branches: [A.branches[0]] }]);
    await auth.lock(p.c.headers());
    expect(await goes(p, { wanted: "/kasir" })).toEqual({ to: "/terkunci" });
    const f = await person("finance", [{ t: A, branches: [] }]);
    expect(await goes(f, { wanted: "/kasir" })).toEqual({ to: "/aktifkan-2fa" });
  });

  it("an invitation that was left to sign in", async () => {
    const p = await person("fo_cashier", [{ t: A, branches: [A.branches[0]] }]);
    expect(await goes(p, { wanted: "/kasir" }, `${INVITE_RETURN_COOKIE}=1`)).toEqual({ to: "/undangan" });
  });
});

// The browser's half (masuk/way.ts) with a real tab store: what is remembered over the steps on the way.
describe("the steps between the password and the page", () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  const tab = store();
  const browser = store();
  const opened: string[] = [];
  beforeAll(() => {
    vi.stubGlobal("sessionStorage", tab);
    vi.stubGlobal("localStorage", browser);
    vi.stubGlobal("window", { location: { pathname: "/masuk", search: "", replace: (to: string) => void opened.push(to) } });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("a step on the way keeps the page and whose it was; a new person does not get it after the step", async () => {
    const { goOn, forgetWay } = await import("../../src/app/(auth)/masuk/way");
    const a = await person("fo_cashier", [{ t: A, branches: [A.branches[0]] }]);
    const b = await person("fo_cashier", [{ t: B, branches: [B.branches[0]] }]);
    const before = () => {
      tab.setItem("shell.page", `${a.staff[A.tenantId]} /pasien?q=rahasia`);
      tab.setItem("masuk.ke", "/kasir");
    };
    for (const step of ["/aktifkan-2fa", "/undangan", "/masuk/dipulihkan"]) {
      before();
      await goOn(async () => ({ to: step }), "/");
      io.headers = b.c.headers();
      await goOn(afterSignIn, "/");
      expect(opened.splice(0)).toEqual([step, "/"]);
    }
    tab.setItem("shell.page", `${a.staff[A.tenantId]} /pasien?q=rahasia`);
    tab.removeItem("masuk.ke");
    await goOn(async () => ({ to: "/aktifkan-2fa" }), "/");
    io.headers = a.c.headers();
    await goOn(afterSignIn, "/");
    expect(opened.splice(0)).toEqual(["/aktifkan-2fa", "/pasien?q=rahasia"]);
    // A sign-in is heard by the other tabs: a page of the person before asks the server whose session it is.
    browser.removeItem("shell.locked");
    await goOn(async () => ({ to: "/aktifkan-2fa" }), "/");
    expect([opened.pop(), Number(browser.getItem("shell.locked")) > 0]).toEqual(["/aktifkan-2fa", true]);
    browser.removeItem("shell.locked");
    // Signed out on purpose: nothing stays, and the other tabs of this browser hear of it.
    before();
    forgetWay();
    expect([tab.getItem("shell.page"), tab.getItem("masuk.ke"), Number(browser.getItem("shell.locked")) > 0]).toEqual([null, null, true]);
  });
});
