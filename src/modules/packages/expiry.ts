// The daily package expiry (BILL-10; T-076): an unbound worker connection (no tenant context) closes every active
// package past its validity — paid-unused to the balance, the unpaid remainder cancelled. As credential_alert_scan
// and logbook_due_scan; the platform worker calls it once a day. One clinic per transaction (HYG-AUDIT-118),
// whatever the clinic's lifecycle state: a package ends on its date.
import type pg from "pg";
import { countEachTenant } from "../../lib/each-tenant";

export async function runPackageExpiryScan(worker: pg.Pool | pg.ClientBase, today?: string): Promise<number> {
  return countEachTenant(worker, "packages.expiry", `select package_expiry_scan_tenant($1, $2::date) as n`, today ?? null, { all: true });
}
