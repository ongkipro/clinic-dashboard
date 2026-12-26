// The daily package expiry (BILL-10; T-076): an unbound worker connection (no tenant context) closes every active
// package past its validity — paid-unused to the balance, the unpaid remainder cancelled. As credential_alert_scan
// and logbook_due_scan; the platform worker calls it once a day. One clinic after the other (HYG-AUDIT-118),
// whatever the clinic's lifecycle state: a package ends on its date.
// Each statement closes at most PORTION packages and is its own transaction (0616), so the clinic's lock is free between two portions and
// a payment at the counter waits for ten packages, not for all of them. A closed package is no longer active: a run that stopped halfway
// is finished by the next one, and a second run finds nothing.
import type pg from "pg";
import { eachTenant } from "../../lib/each-tenant";

const PORTION = 10;

export async function runPackageExpiryScan(worker: pg.Pool | pg.ClientBase, today?: string): Promise<number> {
  let closed = 0;
  await eachTenant(worker, "packages.expiry", async (tenantId) => {
    for (let more = true; more; ) {
      const { rows } = await worker.query<{ n: number; more: boolean }>(`select n, more from package_expiry_scan_tenant($1, $2::date, $3)`, [tenantId, today ?? null, PORTION]);
      closed += rows[0].n;
      more = rows[0].more;
    }
  }, { all: true });
  return closed;
}
