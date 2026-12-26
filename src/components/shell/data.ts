// Server data for the clinic shell (NAV-3, PR-84). Every request passes the T-006 gates
// (session, TOTP enrolment, idle lock) and resolves the active context from the stored
// selection (T-030), re-validated against the account's memberships (TEN-1).
import "server-only";
import { cookies } from "next/headers";
import { withTenantContext } from "../../db/rls/context";
import { openCount } from "../../modules/notifications/notifications";
import { appPool, requestContext } from "../../modules/org/context/store";
import { staffPhotos } from "../../modules/org/photos/photos";
import { beforeLive, heldState, type ShellData, shellFromActive } from "./context";
import { menuCounts } from "./counts";
import { roleCounts } from "./role-counts";
import { SIDEBAR_COOKIE, sidebarOpen } from "./sidebar";
import { logFailure } from "../../lib/log";

// `counts`: the header's notification count (NAV-3), read under the caller's RLS like
// Saya › Notifikasi. Only the clinic layout asks for it, and for the sidebar's stored state; a failed count shows no badge.
export async function loadShell(opts: { counts?: boolean } = {}): Promise<ShellData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "blocked" };
  const context = shellFromActive(rc.active);
  context.locksAfterMs = rc.locksAfterMs;
  if (opts.counts) {
    context.menuOpen = sidebarOpen((await cookies()).get(SIDEBAR_COOKIE)?.value);
    context.menuCounts = menuCounts(await appPool(), rc.active.context); // not awaited: it streams in (menu-count.tsx)
    if (context.canSwitchRole) context.roleCounts = roleCounts(await appPool(), rc.accountId, rc.active, rc.sessionId); // the same
    try {
      context.counts = { notifications: await withTenantContext(await appPool(), rc.active.context, (db) => openCount(db)) };
    } catch (e) {
      logFailure("shell: notification count failed", e);
    }
    try {
      context.staffPhotos = await withTenantContext(await appPool(), rc.active.context, (db) => staffPhotos(db));
    } catch (e) {
      logFailure("shell: staff photos failed", e); // initials everywhere
    }
    try {
      const { state, branches } = await withTenantContext(await appPool(), rc.active.context, async (db) => ({
        state: (await db.query<{ state: string }>(`select state from tenant_lifecycle_status()`)).rows[0]?.state,
        branches: (await db.query<{ n: number }>(`select count(*)::int as n from branches b where to_jsonb(b) ->> 'closed_at' is null`)).rows[0]?.n,
      }));
      context.clinicBranches = branches;
      context.notOpen = beforeLive(state);
      context.held = heldState(state);
    } catch (e) {
      logFailure("shell: clinic state failed", e); // no strip; the pages still refuse by themselves
    }
  }
  return { kind: "ok", context };
}
