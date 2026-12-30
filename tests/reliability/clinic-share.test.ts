// People of one clinic who save do not stop people who read, in their own clinic or in another one (RAM-02). The savers of one clinic stand in line on
// the lock `staff_access:<tenant>`, each with a connection; before 30 Dec 2026 five of them held every connection of the app.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_GROUP_ROLE, type SessionBinding, type TenantContext, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { appPoolLimits, enter, setShare, type Share, tieToRequest } from "../../src/db/rls/share";
import { createHarness, type Harness } from "../rls/harness";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const of = (tenantId: string, session?: object): TenantContext => ({ tenantId, allowedBranchIds: "*", roles: [], session: session as SessionBinding | undefined });
const { max, share } = appPoolLimits(undefined);

let h: Harness;
let login: string;
let watch: pg.Pool; // beside the connection that holds the lock: inside its transaction pg_stat_activity stands still
const pools: pg.Pool[] = [];
const open = async (s?: Share, config: pg.PoolConfig = {}) => {
  const p = await openAppPool({ connectionString: h.urlAs(login), max, connectionTimeoutMillis: 8_000, ...config }, APP_GROUP_ROLE, undefined, s);
  pools.push(p);
  return p;
};
beforeAll(async () => {
  h = await createHarness();
  watch = h.poolAs();
  login = await h.createLoginRole("", [APP_GROUP_ROLE]);
}, 300_000);
afterAll(async () => {
  vi.restoreAllMocks();
  await Promise.all(pools.map((p) => p.end()));
  await watch?.end();
  await h?.close();
});

const read = (p: pg.Pool, tenant: string) => withTenantContext(p, of(tenant), async (db) => (await db.query("select 1 as ok")).rows[0].ok as number);
const save = (p: pg.Pool, tenant: string) =>
  withTenantContext(p, of(tenant), async (db) => { await db.query("select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1, 0))", [tenant]); return "saved"; });
const within = <T>(ms: number, work: Promise<T>) => Promise.race([work, new Promise<string>((r) => setTimeout(() => r(`no answer in ${ms} ms`), ms))]);
const waitingSavers = async () =>
  (await watch.query(`select count(*)::int n from pg_stat_activity where usename = $1 and wait_event_type = 'Lock'`, [login])).rows[0].n as number;
const connections = async () => (await watch.query(`select count(*)::int n from pg_stat_activity where usename = $1`, [login])).rows[0].n as number;

/** Somebody holds the lock of clinic A while `during` runs. */
async function heldLock(during: () => Promise<void>) {
  await h.admin.query("begin");
  try {
    await h.admin.query("select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1, 0))", [A]);
    await during();
  } finally {
    await h.admin.query("commit");
  }
}

describe("ten savers of clinic A wait for each other", () => {
  it("a reader of A and a reader of B get their answer at once", async () => {
    const app = await open(share);
    let savers: Promise<string>[] = [];
    await heldLock(async () => {
      savers = Array.from({ length: 10 }, () => save(app, A));
      savers.forEach((s) => s.catch(() => {}));
      await vi.waitFor(async () => expect(await waitingSavers()).toBe(Math.min(10, app.options.max!)), 5_000);
      expect(await Promise.all([within(2_000, read(app, A)), within(2_000, read(app, B))])).toEqual([1, 1]);
      const n = await connections();
      console.info(`connections of the app login while ten savers wait: ${n} of ${app.options.max}`);
      expect(n).toBeLessThanOrEqual(app.options.max!);
    });
    expect(await Promise.all(savers)).toEqual(Array(10).fill("saved"));
  });

  it("the call beyond the share waits its time and is told; B goes on; afterwards every turn is free again", async () => {
    const app = await open({ max: share.max, waitMs: 1_000 });
    for (let round = 0; round < 2; round++) { // the second round works only when the first gave every turn back
      let savers: Promise<string>[] = [];
      await heldLock(async () => {
        savers = Array.from({ length: share.max }, () => save(app, A));
        savers.forEach((s) => s.catch(() => {}));
        await vi.waitFor(async () => expect(await waitingSavers()).toBe(share.max), 5_000);
        const from = Date.now();
        await expect(read(app, A)).rejects.toMatchObject({ code: "POOL_BUSY" });
        expect(Date.now() - from).toBeGreaterThanOrEqual(990);
        expect(await within(2_000, read(app, B))).toBe(1);
        console.info(`connections of this pool while ${share.max} savers wait: ${app.totalCount} of ${app.options.max}`);
        expect(app.totalCount).toBeLessThanOrEqual(app.options.max!);
      });
      expect(await Promise.all(savers)).toEqual(Array(share.max).fill("saved"));
    }
  });
});

describe("the turn is given back", () => {
  it("after an error inside, and a collision takes a new turn", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const app = await open({ max: 1, waitMs: 200 });
    await expect(withTenantContext(app, of(A), async () => { throw new Error("refused"); })).rejects.toThrow("refused");
    let runs = 0;
    expect(await withTenantContext(app, of(A), async () => { if (++runs === 1) throw Object.assign(new Error("stopped"), { code: "40P01" }); return runs; })).toBe(2);
    expect(await read(app, A)).toBe(1);
  });
  it("after a connect that failed; its error stays as it is", async () => {
    const gone = { connect: async () => { throw new Error("connection refused"); } } as unknown as pg.Pool;
    setShare(gone, { max: 1, waitMs: 50 });
    for (let i = 0; i < 3; i++) await expect(read(gone, A)).rejects.toThrow("connection refused");
  });
  it("in the order of asking, once per turn, and who gave up is not called", async () => {
    const pool = {} as pg.Pool;
    setShare(pool, { max: 1, waitMs: 60 });
    const leave = await enter(pool, A);
    await expect(enter(pool, A)).rejects.toMatchObject({ code: "POOL_BUSY", nothingSaved: false });
    const got: string[] = [];
    const second = enter(pool, A).then((l) => { got.push("second"); return l; });
    const third = enter(pool, A.toUpperCase()).then((l) => { got.push("third"); return l; });
    leave();
    leave(); // twice gives one turn, not two
    const next = await second;
    await Promise.resolve();
    expect(got).toEqual(["second"]);
    next();
    (await third)();
    expect(got).toEqual(["second", "third"]);
    (await enter(pool, A))();
  });
});

describe("no free connection in the pool itself", () => {
  it("a pool with a share says POOL_BUSY, one without keeps the error of pg-pool", async () => {
    for (const [s, want] of [[{ max: 1, waitMs: 1_000 }, { code: "POOL_BUSY" }], [undefined, { message: "timeout exceeded when trying to connect" }]] as const) {
      const app = await open(s, { max: 1, connectionTimeoutMillis: 150 });
      const held = await app.connect();
      try { await expect(read(app, A)).rejects.toMatchObject(want); } finally { held.release(); }
      expect(await read(app, A)).toBe(1);
    }
  });
});

it("the wait for the turn and the wait for a connection share one limit; a connection that comes too late goes back", async () => {
  const app = await open({ max: 1, waitMs: 400 }, { max: 1 });
  const held = await app.connect(); // another clinic has the only connection
  const leave = await enter(app, A);
  const from = performance.now();
  const reading = read(app, A).catch((e) => ({ code: e.code, ms: performance.now() - from }));
  await new Promise((r) => setTimeout(r, 250));
  leave(); // the turn comes after 250 of the 400 ms, a connection does not
  const said = await within(3_000, reading) as { code: string; ms: number };
  held.release();
  expect(said).toMatchObject({ code: "POOL_BUSY" });
  expect(said.ms).toBeGreaterThanOrEqual(390);
  expect(said.ms).toBeLessThan(600);
  expect(await read(app, A)).toBe(1); // turn and connection are free again
});

describe("nothing is stored: said only when it is true", () => {
  it("not while another transaction of the same request runs or waits: it may still commit", async () => {
    const app = await open({ max: 1, waitMs: 100 });
    const request = {}, one = {}, two = {};
    tieToRequest(one, request);
    tieToRequest(two, request);
    const go = Promise.withResolvers<void>();
    const inside = Promise.withResolvers<void>();
    const first = withTenantContext(app, of(A, one), async () => { inside.resolve(); await go.promise; throw new Error("refused"); }).catch((e) => e.message);
    await inside.promise;
    const second = () => withTenantContext(app, of(A, two), async () => "ran").catch((e) => ({ code: e.code, nothingSaved: e.nothingSaved }));
    const said = await second();
    go.resolve(); // before the check: a transaction left open would keep the pool from closing
    expect(said).toEqual({ code: "POOL_BUSY", nothingSaved: false });
    expect(await first).toBe("refused");
    const leave = await enter(app, A); // the first was rolled back and is over: now it is true again
    expect(await second()).toEqual({ code: "POOL_BUSY", nothingSaved: true });
    leave();
  });
  it("until the first commit of the same request, also when the request asked for its context twice", async () => {
    const app = await open({ max: 1, waitMs: 50 });
    const busy = async (session?: object) => {
      const leave = await enter(app, A);
      try { return await withTenantContext(app, of(A, session), async () => "ran").catch((e) => ({ code: e.code, nothingSaved: e.nothingSaved })); } finally { leave(); }
    };
    const request = {}, first = {}, again = {}, other = {};
    tieToRequest(first, request);
    tieToRequest(again, request);
    tieToRequest(other, {});
    expect(await busy(first)).toEqual({ code: "POOL_BUSY", nothingSaved: true });
    await expect(withTenantContext(app, of(A, first), async () => { throw new Error("refused"); })).rejects.toThrow("refused");
    expect(await busy(first)).toEqual({ code: "POOL_BUSY", nothingSaved: true }); // a transaction that was rolled back stored nothing
    await withTenantContext(app, of(A, first), async () => "saved");
    expect(await busy(first)).toEqual({ code: "POOL_BUSY", nothingSaved: false });
    expect(await busy(again)).toEqual({ code: "POOL_BUSY", nothingSaved: false });
    expect(await busy(other)).toEqual({ code: "POOL_BUSY", nothingSaved: true });
    expect(await busy()).toEqual({ code: "POOL_BUSY", nothingSaved: false }); // a job has nobody to tell
  });
});

it("APP_POOL_MAX: 5 to 50, anything else is 20; one clinic never gets the whole pool", () => {
  expect([undefined, "", "4", "51", "7.5", "banyak"].map((v) => appPoolLimits(v).max)).toEqual(Array(6).fill(20));
  expect(["5", "10", "20", "50"].map((v) => [appPoolLimits(v).max, appPoolLimits(v).share.max])).toEqual([[5, 3], [10, 6], [20, 12], [50, 30]]);
});
