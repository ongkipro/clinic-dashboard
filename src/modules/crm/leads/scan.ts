// A new lead that nobody contacted within the time of SET-20 is told once (0577): to the one who holds it, else to Central CS and the managers of its
// branch. The first contact takes the notice away. Worker only, every five minutes.
import type pg from "pg";
import { countEachTenant } from "../../../lib/each-tenant";

export async function runLeadWaitingScan(worker: pg.Pool | pg.ClientBase, now?: Date): Promise<number> {
  return countEachTenant(worker, "crm.lead_waiting", `select lead_waiting_scan_tenant($1, $2::timestamptz) as n`, now?.toISOString() ?? null);
}
