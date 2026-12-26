// Two commands that really meet: the clinic's staff_access lock is held while they start, until each of them waits for a lock; then both go on. A command
// that reads before it takes the lock has read the old state by then, so it decides wrongly every time, not only when the machine is slow.
import type pg from "pg";

/** `start` gives promises that do not reject (an answer or an error code). `admin` must not be used by them. */
export async function meet<T>(admin: pg.Client, tenantId: string, start: () => Promise<T>[]): Promise<T[]> {
  await admin.query("begin");
  let going: Promise<T>[] = [];
  try {
    await admin.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1, 0))`, [tenantId]);
    going = start();
    for (let i = 0; ; i++) {
      const { n } = (await admin.query(`select count(*)::int as n from pg_locks where not granted and locktype = 'advisory' and database = (select oid from pg_database where datname = current_database())`)).rows[0];
      if (n >= going.length) break;
      if (i > 200) throw new Error(`only ${n} of ${going.length} commands wait for the clinic's lock`);
      await new Promise((r) => setTimeout(r, 25));
    }
  } finally {
    await admin.query("rollback");
    await Promise.allSettled(going);
  }
  return Promise.all(going);
}
