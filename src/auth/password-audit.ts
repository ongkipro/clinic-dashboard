// HYG-AUDIT-62 (m2): a password change is written to the Log Audit (SEC-5) of the clinic the device works in: the
// stored selection, re-validated like every request (activeContext), as `settings_change` / `account` /
// `password_changed`. Ids and codes only: never the password, a hash or a session token.
// Clinic surface, active context only. An account with no usable membership (vendor staff) writes nothing here;
// its change goes to the vendor log (SEC-16) through `vendor_password_changed_log` (migration 0176).
import type pg from "pg";
import { withTenantContext } from "../db/rls/context";
import { record } from "../modules/audit/audit";
import { activeContext, type Selection } from "../modules/org/context/context";

export const PASSWORD_CHANGED_REASON = "password_changed";

// The audit row id, or null when the account has no usable clinic context.
export async function recordPasswordChange(app: pg.Pool, accountId: string, sessionId: string, sel: Selection): Promise<string | null> {
  const active = await activeContext(app, accountId, sel, sessionId);
  if (!active) return null;
  return withTenantContext(app, active.context, (db) =>
    record(db, { action: "settings_change", objectKind: "account", objectId: accountId, reasonCode: PASSWORD_CHANGED_REASON }),
  );
}
