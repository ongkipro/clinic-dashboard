// Two transactions that stop each other: PostgreSQL ends one of them (40P01). withTenantContext runs that one again, so both people get their
// answer; a worker scan does the same per clinic. Before 24 Dec 2026 the loser saw "belum pasti tersimpan" and a scan waited for its interval.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_GROUP_ROLE, type SessionBinding, withTenantContext } from "../../src/db/rls/context";
import { LIMITS, openAppPool } from "../../src/db/rls/pool";
import { eachTenant, TenantJobError } from "../../src/lib/each-tenant";
import { createHarness, type Harness } from "../rls/harness";

let h: Harness;
let app: pg.Pool;
const ctx = { tenantId: "00000000-0000-4000-8000-000000000001", allowedBranchIds: "*" as const, roles: [] };
const quiet = () => { vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); };
const stopped = (code: string) => Object.assign(new Error("stopped"), { code });

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
}, 300_000);
afterAll(async () => { vi.restoreAllMocks(); await app?.end(); await h?.close(); });

describe("withTenantContext", () => {
  it("a real deadlock: both are done, one of them ran twice", async () => {
    quiet();
    let runs = 0;
    let met = 0;
    const both = Promise.withResolvers<void>();
    const crossing = (first: number, second: number) => withTenantContext(app, ctx, async (db) => {
      runs++;
      await db.query(`select pg_advisory_xact_lock($1)`, [first]);
      if (++met === 2) both.resolve();
      await both.promise;
      await db.query(`select pg_advisory_xact_lock($1)`, [second]);
      return first;
    });
    expect(await Promise.all([crossing(71, 72), crossing(72, 71)])).toEqual([71, 72]);
    expect(runs).toBe(3);
  });
  it("gives up after three, and runs any other error once", async () => {
    quiet();
    for (const [code, times] of [["40P01", 3], ["40001", 3], ["23505", 1], ["55P03", 1]] as const) {
      let n = 0;
      await expect(withTenantContext(app, ctx, async () => { n++; throw stopped(code); })).rejects.toMatchObject({ code });
      expect(n, code).toBe(times);
    }
  });
  it("a connection that dies after the commit: the caller still gets the answer", async () => {
    const client = await app.connect();
    const real = client.query.bind(client);
    const seen: string[] = [];
    const wrapped = Object.create(client, { query: { value: (q: string, a?: unknown[]) => {
      seen.push(q.trim().split(/\s/)[0]);
      if (seen.includes("commit") && !/^commit/.test(q)) return Promise.reject(new Error("terminated"));
      return real(q, a as never);
    } } });
    const release = vi.fn();
    Object.defineProperty(wrapped, "release", { value: release });
    try {
      expect(await withTenantContext({ connect: async () => wrapped } as unknown as pg.Pool, ctx, async () => "saved")).toBe("saved");
      expect(release).toHaveBeenCalledWith(expect.any(Error)); // the connection itself is thrown away
    } finally { client.release(true); }
  });
  it("a statement that failed and was caught inside: nothing is stored, so the caller is not told it is", async () => {
    const person = { ...ctx, session: {} as SessionBinding };
    await expect(withTenantContext(app, person, async (db) => { await db.query("select 1/0").catch(() => null); return "saved"; })).rejects.toThrow(/nothing is stored/);
  });
  it("no wait without end: the limits are set on the connection", async () => {
    const { rows } = await app.query(`select current_setting('lock_timeout') l, current_setting('idle_in_transaction_session_timeout') i, current_setting('statement_timeout') s`);
    expect(rows[0]).toEqual({ l: "30s", i: "2min", s: "5min" });
    expect(LIMITS.connectionTimeoutMillis).toBeLessThanOrEqual(30_000);
  });
});

describe("a worker scan", () => {
  const list = (ids: string[]) => ({ query: async () => ({ rows: ids.map((tenant_id) => ({ tenant_id })) }) }) as unknown as pg.Pool;
  it("a clinic whose scan met a save is scanned once more at once; the others go on", async () => {
    quiet();
    const calls: string[] = [];
    await eachTenant(list(["a", "b"]), "uji", async (t) => { calls.push(t); if (t === "a" && calls.length === 1) throw stopped("40P01"); });
    expect(calls).toEqual(["a", "a", "b"]);
    await expect(eachTenant(list(["a", "b"]), "uji", async (t) => { calls.push(t); if (t === "a") throw stopped("40P01"); })).rejects.toBeInstanceOf(TenantJobError);
    expect(calls.slice(3)).toEqual(["a", "a", "b"]);
  });
});
