// The daily follow-up scan (PR-30; T-093): an unbound worker connection (no tenant context) creates the follow-up tasks of the date rules —
// control due, package stage and expiry, locked instalments, receivables, unselected plan items, dormant patients — once per rule × source
// × step (a closed task is never re-created). One clinic per transaction (HYG-AUDIT-118). The no-show rule needs no scan (the appointments trigger). As runInstalmentReminderScan; the
// platform worker calls it once a day.
import type pg from "pg";
import { countEachTenant } from "../../../lib/each-tenant";

export async function runFollowupScan(worker: pg.Pool | pg.ClientBase, today?: string): Promise<number> {
  return countEachTenant(worker, "crm.followups", `select followup_scan_tenant($1, $2::date) as n`, today ?? null);
}

/** Daftar Isi Ulang (0374): a handed cosmetic that is about to run out, in a scan of its own; also closes the tasks that are no longer due. */
export async function runRefillScan(worker: pg.Pool | pg.ClientBase, today?: string): Promise<number> {
  return countEachTenant(worker, "crm.refill", `select product_refill_scan_tenant($1, $2::date) as n`, today ?? null);
}
