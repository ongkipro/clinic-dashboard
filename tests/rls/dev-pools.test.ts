// One pool per process under `next dev` (src/db/rls/pool.ts onePool): a saved file evaluates its importers again, and each evaluation opened pools
// of its own until the database had no connection left. In production and in tests every evaluation still opens its own, with the same checks.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../src/db/rls/context";
import { createHarness, type Harness } from "./harness";

let h: Harness;
let url: string;
let user: string;
const opened = new Set<pg.Pool>();
beforeAll(async () => {
  h = await createHarness();
  url = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  user = new URL(url).username;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all([...opened].map((p) => p.end().catch(() => {})));
  opened.clear();
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("clinic-dashboard.dev-pools")];
});
afterAll(() => h?.close());

/** pool.ts evaluated anew, as after a saved file. */
async function saved() {
  vi.resetModules();
  const { openAppPool } = await import("../../src/db/rls/pool");
  return async (...a: Parameters<typeof openAppPool>) => {
    const p = await openAppPool(...a);
    opened.add(p);
    return p;
  };
}
const logins = async () => (await h.admin.query(`select count(*)::int n from pg_stat_activity where usename = $1`, [user])).rows[0].n as number;

describe("under next dev", () => {
  it("ten evaluations share the pool of a name, and its connection", async () => {
    vi.stubEnv("NODE_ENV", "development");
    for (let i = 0; i < 10; i++) await (await saved())({ connectionString: url, max: 5 }, APP_GROUP_ROLE, "app");
    expect(opened.size).toBe(1);
    expect(await logins()).toBe(1);
  });
  it("two names keep two pools, and a call without a name opens its own", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const open = await saved();
    await open({ connectionString: url, max: 5 }, APP_GROUP_ROLE, "app");
    await open({ connectionString: url, max: 5 }, APP_GROUP_ROLE, "auth-app");
    await open({ connectionString: url, max: 5 });
    expect(opened.size).toBe(3);
  });
  it("another limit opens a new pool and closes the old one", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const old = await (await saved())({ connectionString: url, max: 5 }, APP_GROUP_ROLE, "app");
    const now = await (await saved())({ connectionString: url, max: 2 }, APP_GROUP_ROLE, "app");
    expect(now.options.max).toBe(2);
    await vi.waitFor(() => expect(old.ended).toBe(true));
    expect((await now.query("select 1 as ok")).rows).toEqual([{ ok: 1 }]);
  });
  it("a login of the wrong group is refused each time, also under the name of a pool that passed", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await (await saved())({ connectionString: url, max: 5 }, APP_GROUP_ROLE, "app");
    for (let i = 0; i < 2; i++) await expect((await saved())({ connectionString: url, max: 5 }, AUTH_GROUP_ROLE, "app")).rejects.toThrow();
  });
});

it.each(["production", "test"])("with NODE_ENV %s a name changes nothing: each evaluation opens its own pool, nothing is kept", async (env) => {
  vi.stubEnv("NODE_ENV", env);
  for (let i = 0; i < 2; i++) await (await saved())({ connectionString: url, max: 5 }, APP_GROUP_ROLE, "app");
  expect(opened.size).toBe(2);
  expect(Object.getOwnPropertySymbols(globalThis)).not.toContain(Symbol.for("clinic-dashboard.dev-pools"));
});

it("every pool of the web server has a name, and no name is used twice", () => {
  const src = join(import.meta.dirname, "../../src");
  const calls = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && f !== "db/rls/pool.ts" && !f.startsWith("workers/")) // the worker is a process of its own, without hot reload
    .flatMap((f) => [...readFileSync(join(src, f), "utf8").matchAll(/\b(?:openAppPool|onePool)\((?!\.\.\.).*|new (?:pg\.)?Pool\(.*/g)].map((m) => ({ f, call: m[0] })));
  const names = calls.filter((c) => !c.call.startsWith("new ")).map((c) => /onePool\("([a-z-]+)"/.exec(c.call)?.[1] ?? /_GROUP_ROLE, "([a-z-]+)"\)/.exec(c.call)?.[1] ?? `${c.f}: ${c.call}`);
  expect([...names].sort()).toEqual(["app", "auth", "auth-app", "import-executor", "proxy", "vendor", "vendor-auth", "vendor-support", "webhook"]);
  expect(calls.filter((c) => c.call.startsWith("new ")).map((c) => c.f)).toEqual(["app/(app)/pasien/impor/executor.ts"]); // inside its onePool
});
