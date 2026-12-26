// The whole suite at another moment (vitest.moved.config.mts): TEST_CLOCK_OFFSET, in ms, is added to the clock of the test process and of every throwaway database of harness.ts.
// Without the variable nothing here does anything. In a database the clock functions are renamed aside before the first migration, so every default and function of the
// application binds to the moved ones. Not moved: CURRENT_DATE and CURRENT_TIMESTAMP, performance.now(), child processes, and a database that a test creates by itself.
import type pg from "pg";

export const CLOCK_OFFSET = Number(process.env.TEST_CLOCK_OFFSET ?? 0);
if (!Number.isSafeInteger(CLOCK_OFFSET)) throw new Error("TEST_CLOCK_OFFSET must be whole milliseconds");

/** The time outside the moved clock: names of shared templates and their age follow it. */
export const realNow = () => performance.timeOrigin + performance.now();

export function moveProcessClock(): void {
  if (!CLOCK_OFFSET) return;
  const RealDate = globalThis.Date;
  const now = () => RealDate.now() + CLOCK_OFFSET;
  globalThis.Date = new Proxy(RealDate, {
    construct: (t, args, nt) => (args.length === 0 ? new t(now()) : Reflect.construct(t, args, nt === globalThis.Date ? t : nt)),
    apply: () => new RealDate(now()).toString(),
    get: (t, p) => (p === "now" ? now : Reflect.get(t, p)),
  });
}

/** On an empty throwaway database, before its migrations. */
export async function moveDatabaseClock(c: pg.ClientBase): Promise<void> {
  if (!CLOCK_OFFSET) return;
  if (!/^(rls_[0-9a-f]{12}|tpl_[0-9]{8}_[0-9a-f]{16}_b)$/.test((await c.query<{ d: string }>(`select current_database() as d`)).rows[0].d)) throw new Error("only a throwaway database of the harness gets a moved clock");
  for (const [name, kind] of [["clock_timestamp", "volatile"], ["now", "stable"], ["transaction_timestamp", "stable"], ["statement_timestamp", "stable"]])
    await c.query(`alter function pg_catalog.${name}() rename to test_real_${name};
      create function pg_catalog.${name}() returns timestamptz language sql ${kind} parallel safe as $$ select pg_catalog.test_real_${name}() + interval '${CLOCK_OFFSET} milliseconds' $$;
      grant execute on function pg_catalog.${name}() to public`);
}
