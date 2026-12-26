// The issuer as the billing tests need it. `issue`: every clinic, the first bill included, on any day (the database owner stands in for vendor
// finance pressing Terbitkan Tagihan on that day). `issueLater` and `reminders`: what the executor login itself may run (0331: only clinics that
// already have a first bill; at most one reminder per bill per run).
import type pg from "pg";

const n = async (db: pg.Pool | pg.ClientBase, sql: string, args: unknown[]) => (await db.query<{ n: number }>(sql, args)).rows[0].n;
export const issue = (owner: pg.Pool | pg.ClientBase, now = new Date()) =>
  n(owner, `select coalesce(sum((public.vendor_billing_issue_tenant(t.id, $1, 'billing.issue')).issued), 0)::int as n from (select id from tenants_registry order by id) t`, [now]);
export const issueLater = (executor: pg.Pool, now = new Date()) => n(executor, `select vendor_billing_issue($1, 'billing.issue') as n`, [now]);
export const reminders = (executor: pg.Pool, now = new Date()) => n(executor, `select vendor_billing_reminders($1, 'billing.reminders') as n`, [now]);
