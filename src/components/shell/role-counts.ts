// How much waits for each role a person holds in this clinic, for the role list of the user menu (AU-people-settings-7): the number the bell would show after the press
// (work only, notifications.ts openCount), read in exactly the context the switch would give (switchContext: the role on its own default branch). Numbers only, no content.
import type pg from "pg";
import type { Role } from "../../auth/policy";
import { withTenantContext } from "../../db/rls/context";
import { logFailure } from "../../lib/log";
import { openCount } from "../../modules/notifications/notifications";
import { type ActiveContext, activeContext } from "../../modules/org/context/context";

export type RoleCounts = Partial<Record<Role, number>>;

// Never rejects: the shell streams it after the page; a role that could not be read has no number, never 0.
export async function roleCounts(app: pg.Pool, accountId: string, active: ActiveContext, sessionId?: string): Promise<RoleCounts> {
  const out: RoleCounts = {};
  const now = active.context.actingRole;
  for (const role of active.roles) {
    if (role === now) continue; // the bell itself says it
    try {
      const a = await activeContext(app, accountId, { tenantId: active.context.tenantId, role }, sessionId, { noClinicFallback: true });
      if (a?.context.actingRole === role) out[role] = await withTenantContext(app, a.context, (db) => openCount(db));
    } catch (e) {
      logFailure("shell: role count failed", e, { role });
    }
  }
  return out;
}
