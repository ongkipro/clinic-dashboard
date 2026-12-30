// A fair share of one pool per clinic: savers of one clinic that wait for the same lock each hold a connection, and without a limit they take
// all of them, so people of every other clinic wait too. No imports from the project (context.ts and pool.ts both load this file).
import type pg from "pg";

/** At most `max` transactions of one clinic at a time; `waitMs`: the longest wait for the turn and a connection together. */
export type Share = { max: number; waitMs: number };

/** No connection in time. `nothingSaved`: the same request committed nothing before, so the person may read that nothing is stored. */
export class PoolBusyError extends Error {
  readonly code = "POOL_BUSY";
  nothingSaved = false;
  constructor() {
    super("no free connection in time");
    this.name = "PoolBusyError";
  }
}

type Line = { running: number; waiting: (() => void)[] };
type Shares = WeakMap<pg.Pool, { share: Share; clinics: Map<string, Line> }>;
// lazy: per process; one app container. With a second one each container gives every clinic this share of its own pool.
// On globalThis as the pools themselves (onePool): the built server holds this module twice, and both must count together.
const HOLDER = Symbol.for("clinic-dashboard.shares");
const shares = ((globalThis as { [HOLDER]?: Shares })[HOLDER] ??= new WeakMap());

export const setShare = (pool: pg.Pool, share: Share): void => void shares.set(pool, { share, clinics: new Map() });
export const hasShare = (pool: pg.Pool): boolean => shares.has(pool);

/** Waits for the clinic's turn and returns what gives it back (a second call does nothing). A pool without a share: at once. */
export async function enter(pool: pg.Pool, tenantId: string): Promise<() => void> {
  const kept = shares.get(pool);
  if (!kept) return () => {};
  const { share, clinics } = kept;
  const clinic = tenantId.toLowerCase(); // a UUID in capitals is the same clinic
  let line = clinics.get(clinic);
  if (!line) clinics.set(clinic, (line = { running: 0, waiting: [] }));
  const { waiting } = line;
  if (line.running < share.max) line.running++;
  else {
    await new Promise<void>((resolve, reject) => {
      const turn = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(turn), 1);
        reject(new PoolBusyError());
      }, share.waitMs);
      waiting.push(turn);
    });
  }
  const mine = line;
  let left = false;
  return () => {
    if (left) return;
    left = true;
    const next = waiting.shift();
    if (next) next(); // the turn goes on to the first who waits; the count stays
    else if (--mine.running === 0) clinics.delete(clinic);
  };
}

/** The clinic's turn and then a connection, both within `waitMs` of the share. A pool without a share: its connection, with the limit of the pool. */
export async function take(pool: pg.Pool, tenantId: string): Promise<{ client: pg.PoolClient; leave: () => void }> {
  const share = shares.get(pool)?.share;
  const from = performance.now();
  const leave = await enter(pool, tenantId);
  try {
    return { client: await (share ? connectWithin(pool, share.waitMs - (performance.now() - from)) : pool.connect()), leave };
  } catch (error) {
    leave();
    throw error;
  }
}

async function connectWithin(pool: pg.Pool, ms: number): Promise<pg.PoolClient> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let late = false;
  const connecting = pool.connect();
  connecting.then((client) => { if (late) client.release(); }, () => {}); // pg-pool cannot be told to stop: what comes too late goes back at once
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { late = true; reject(new PoolBusyError()); }, Math.max(0, ms));
  });
  try { return await Promise.race([connecting, limit]); } finally { clearTimeout(timer); }
}

/** The app pool, from APP_POOL_MAX (5 to 50; empty or anything else: 20). One clinic gets at most 60 % of it, so some always stay for the others. */
export function appPoolLimits(raw: string | undefined): { max: number; share: Share } {
  const n = Number(raw);
  const max = Number.isInteger(n) && n >= 5 && n <= 50 ? n : 20;
  return { max, share: { max: Math.ceil(max * 0.6), waitMs: 8_000 } };
}

// What a request has committed. checkSession mints a new session binding at every call, and an action may ask for its context twice, so the
// bindings of one request are tied to the request itself; a binding that nobody tied stands for itself.
const requestOf = new WeakMap<object, object>();
const committed = new WeakSet<object>();
export const tieToRequest = (session: object, request: object): void => void requestOf.set(session, request);
const minted = (session: unknown) => typeof session === "object" && session !== null; // something else binds nothing (HYG-026) and is not followed
export const noteCommit = (session: object): void => { if (minted(session)) committed.add(requestOf.get(session) ?? session); };
// Transactions of a request that run or wait now, each from its first wait to its end, with the runs after a collision.
const open = new WeakMap<object, number>();
/** Counts one transaction of the request until the returned function is called. */
export function track(session: object | undefined): () => void {
  if (!minted(session)) return () => {};
  const key = requestOf.get(session!) ?? session!;
  open.set(key, (open.get(key) ?? 0) + 1);
  return () => void open.set(key, open.get(key)! - 1);
}
/** Asked by a tracked transaction that got no connection: this request committed nothing, and no other transaction of it may still commit. */
export function nothingStored(session: object): boolean {
  if (!minted(session)) return false;
  const key = requestOf.get(session) ?? session;
  return !committed.has(key) && (open.get(key) ?? 0) <= 1;
}
