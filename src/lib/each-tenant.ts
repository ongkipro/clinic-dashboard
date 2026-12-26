// One clinic per transaction for the worker scans (TEN-2; HYG-AUDIT-118, migration 0194). The caller holds an unbound worker connection:
// worker_scan_tenants lists the clinics, then `one` runs once per clinic as its own statement, so a clinic's staff_access lock is released
// before the next clinic starts and one clinic's error rolls back only its own work. The failed clinics are logged (ids and codes only, OBS-1)
// and the rest go on; at the end a TenantJobError tells the runner. An error that is not one clinic's (the connection or the server is gone)
// stops the loop at once.
import type pg from "pg";
import { collided } from "../db/rls/context";

export type Queryable = Pick<pg.Pool | pg.ClientBase, "query">;

export class TenantJobError extends Error {
  readonly code = "tenant_failed";
  constructor(readonly job: string, readonly failed: { tenantId: string; code: string }[]) {
    super(`${job}: ${failed.length} clinic(s) failed`);
    this.name = "TenantJobError";
  }
}

// A SQLSTATE that belongs to one clinic's statement. Classes 08, 53, 57P and 58 are the server's or the connection's (57014, a cancelled
// statement, is one clinic's); an error without a SQLSTATE never reached the statement.
export const oneClinics = (code: unknown): code is string => typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) && !/^(08|53|57P|58)/.test(code);

export async function eachTenant(db: Queryable, job: string, one: (tenantId: string) => Promise<void>, o: { all?: boolean } = {}): Promise<void> {
  const { rows } = await db.query<{ tenant_id: string }>(`select tenant_id from worker_scan_tenants($1)`, [o.all ?? false]);
  const failed: { tenantId: string; code: string }[] = [];
  for (const { tenant_id: tenantId } of rows) {
    try {
      // a scan that met someone's save (a deadlock) is stored nowhere: once more now, not at the next interval
      await one(tenantId).catch((e) => { if (collided(e)) return one(tenantId); throw e; });
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      if (!oneClinics(code)) throw e;
      failed.push({ tenantId, code });
      console.error("worker: scan failed for one clinic", { job, tenant: tenantId, code });
    }
  }
  if (failed.length) throw new TenantJobError(job, failed);
}

// The scans that answer a count: the sum over the clinics. `arg` is $2; undefined when the statement takes the clinic only.
export async function countEachTenant(db: Queryable, job: string, sql: string, arg: string | null | undefined, o: { all?: boolean } = {}): Promise<number> {
  let n = 0;
  await eachTenant(db, job, async (tenantId) => {
    n += (await db.query<{ n: number }>(sql, arg === undefined ? [tenantId] : [tenantId, arg])).rows[0].n;
  }, o);
  return n;
}
