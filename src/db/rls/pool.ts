// Application pool startup (TEN-2): the pool is returned only after the connection role
// passes assertAppRole; otherwise it is closed and startup fails.
import pg from "pg";
import { APP_GROUP_ROLE, assertAppRole, type GroupRole, withoutRow } from "./context";
import { setShare, type Share } from "./share";

type Kept = { of: string; pool: Promise<pg.Pool> };
const HOLDER = Symbol.for("clinic-dashboard.pools");

/** One pool per process and `name`. The built server holds this module twice, once for pages and actions and once for route handlers (two runtimes
 *  in .next/server/chunks), and `next dev` evaluates it again after every saved file; each evaluation opened pools of its own beside the others.
 *  The kept pool is the one that passed its role check; other settings (`of`: login, limit, group, share) open a new one and close the old.
 *  In tests this only calls `open`: every test file has its own database. */
export function onePool(name: string, of: unknown, open: () => Promise<pg.Pool>): Promise<pg.Pool> {
  if (process.env.NODE_ENV === "test") return open();
  const holder = globalThis as { [HOLDER]?: Map<string, Kept> };
  const kept = (holder[HOLDER] ??= new Map<string, Kept>());
  const was = kept.get(name);
  const now = JSON.stringify(of);
  if (was?.of === now) return was.pool;
  const pool = open();
  kept.set(name, { of: now, pool });
  pool.catch(() => {
    if (kept.get(name)?.pool === pool) kept.delete(name); // the next call tries again
  });
  if (was) void was.pool.then((p) => p.end()).catch(() => {});
  return pool;
}

/** `name`: this pool's own name in the process (onePool). Without it every call opens a pool. `share`: how much of it one clinic may hold (share.ts). */
export function openAppPool(config: pg.PoolConfig, group: GroupRole = APP_GROUP_ROLE, name?: string, share?: Share): Promise<pg.Pool> {
  const checked = async () => {
    const pool = await open(config, group);
    if (share) setShare(pool, share);
    return pool;
  };
  return name ? onePool(name, [config, group, share], checked) : checked();
}

/** No wait without end: a screen that waits for a free connection, or a save that waits for a lock somebody forgot, gets its answer ("belum
 *  pasti tersimpan", the typed text stays) instead of holding the few connections until nobody can work. A session that stopped in the middle
 *  of a transaction gives its locks back. Longer than any ordinary wait; a function with its own lock_timeout keeps that one. */
export const LIMITS = {
  connectionTimeoutMillis: 20_000, lock_timeout: 30_000, idle_in_transaction_session_timeout: 120_000,
  statement_timeout: 300_000, // one statement that runs on and on would keep its connection from every other clinic
  keepAlive: true, keepAliveInitialDelayMillis: 10_000, // a network that vanished without a word: the system notices and the wait ends
} as const;

/** Every error of this pool's connections loses the values of the refused row (withoutRow) before the query that caused it hears of it, so no
 *  caller, framework or log ever holds them. For each pool of the application, also those opened without openAppPool. */
export function withoutRows(pool: pg.Pool): pg.Pool {
  pool.on("connect", (client) => {
    // `connection` is not in the types of pg; if a new version renames it, the test in tests/rls/refused-row.test.ts fails
    (client as unknown as { connection?: NodeJS.EventEmitter }).connection?.prependListener("errorMessage", withoutRow);
  });
  return pool;
}

async function open(config: pg.PoolConfig, group: GroupRole): Promise<pg.Pool> {
  const pool = withoutRows(new pg.Pool({ ...LIMITS, ...config }));
  // pg-pool discards an idle client whose backend died and re-emits the error on the
  // pool; without a listener that crashes the process.
  pool.on("error", (error) => {
    console.error("database pool: idle client error", { code: (error as { code?: string }).code });
  });
  try {
    const client = await pool.connect();
    let broken: Error | undefined;
    const onError = (error: Error) => {
      broken ??= error;
    };
    client.on("error", onError);
    try {
      await assertAppRole(client, group);
    } finally {
      client.removeListener("error", onError);
      client.release(broken);
    }
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}
