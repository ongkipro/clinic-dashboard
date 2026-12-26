// Once a day per clinic (0578): ends the notices whose step ended by the calendar or by a road without a trigger, and news to a role after 30 days.
// An unbound worker connection, as the other scans; it raises nothing.
import type pg from "pg";
import { countEachTenant } from "../../lib/each-tenant";

export const runNoticesEndScan = (worker: pg.Pool | pg.ClientBase): Promise<number> => countEachTenant(worker, "notifications.end", `select notices_end_tenant($1) as n`, undefined);
