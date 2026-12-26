// A place of Daftar Tunggu that nobody answered for in half an hour of opening time goes to the next one who waits (FF-7, 0540). Worker only.
import type pg from "pg";
import { countEachTenant } from "../../../lib/each-tenant";

export async function runWaitlistScan(worker: pg.Pool | pg.ClientBase, now?: Date): Promise<number> {
  return countEachTenant(worker, "scheduling.waitlist", `select waitlist_scan_tenant($1, $2::timestamptz) as n`, now?.toISOString() ?? null);
}
