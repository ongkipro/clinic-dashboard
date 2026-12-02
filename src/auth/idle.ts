// PR-38 SET-35 reader for the session gate (HYG-AUDIT-3). An auth session is per account, not per tenant (the tenant is
// chosen per request), so the cutoff is the strictest `batas_sesi` over the tenants the account holds an active
// membership in, as the TOTP rule takes the strictest role (policy.ts). Each tenant is read in its own transaction bound
// to that tenant only; the tenant ids come from account_memberships, never from the request.
import type pg from "pg";
import { accountMemberships } from "../modules/org/identity";
import { settingValue } from "../modules/settings/settings";
import { sessionIdleMs } from "./policy";

export type IdleSource = (accountId: string, at: Date) => Promise<number>;

// Returns the cutoff in ms. A tenant whose read fails counts as the default (sessionIdleMs), never as "no lock".
// Not withTenantContext: the gate also runs inside a caller's withTenantContext (verifyStepUp's liveness check), which
// refuses nesting. This binds app.tenant_id alone, transaction-locally, on its own clinic_app connection.
// lazy: one read per tenant per gated request; cache per (tenant, minute) if the gate shows up in latency.
export function idleSource(pool: pg.Pool): IdleSource {
  return async (accountId, at) => {
    const c = await pool.connect();
    let broken = false;
    const onError = () => {
      broken = true; // a backend that dies while held must not crash the process (as withTenantContext)
    };
    c.on("error", onError);
    try {
      const tenants = [...new Set((await accountMemberships(c, accountId)).map((m) => m.tenantId))];
      let ms = Infinity;
      for (const tenantId of tenants) {
        let v: unknown;
        try {
          await c.query("begin");
          await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
          v = ((await settingValue(c, "SET-35", null, at)) as { batas_sesi?: unknown } | null)?.batas_sesi;
          await c.query("commit");
        } catch {
          await c.query("rollback").catch(() => {
            broken = true;
          });
          v = undefined; // this tenant (and, on a broken connection, every unread one) counts as the default
        }
        ms = Math.min(ms, sessionIdleMs(v));
        if (broken) break;
      }
      return Number.isFinite(ms) ? ms : sessionIdleMs(undefined);
    } finally {
      c.off("error", onError);
      c.release(broken);
    }
  };
}
