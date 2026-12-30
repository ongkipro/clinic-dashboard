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
    const pool = await appPool();
    context.menuOpen = sidebarOpen((await cookies()).get(SIDEBAR_COOKIE)?.value);
    context.menuCounts = menuCounts(pool, rc.active.context); // not awaited: it streams in (menu-count.tsx)
    if (context.canSwitchRole) context.roleCounts = roleCounts(pool, rc.accountId, rc.active, rc.sessionId); // the same
    await Promise.all([
      withTenantContext(pool, rc.active.context, (db) => openCount(db))
        .then((notifications) => { context.counts = { notifications }; })
        .catch((e) => logFailure("shell: notification count failed", e)),
      withTenantContext(pool, rc.active.context, (db) => staffPhotos(db))
        .then((photos) => { context.staffPhotos = photos; })
        .catch((e) => logFailure("shell: staff photos failed", e)), // initials everywhere
      withTenantContext(pool, rc.active.context, async (db) => (
        await db.query<{ state: string | null; n: number }>(
          `select (select state from tenant_lifecycle_status()) as state,
                  (select count(*)::int from branches b where to_jsonb(b) ->> 'closed_at' is null) as n`,
        )
      ).rows[0])
        .then(({ state, n }) => {
          context.clinicBranches = n;
          context.notOpen = beforeLive(state ?? undefined);
          context.held = heldState(state ?? undefined);
        })
        .catch((e) => logFailure("shell: clinic state failed", e)), // no strip; the pages still refuse by themselves
    ]);
  }
  return { kind: "ok", context };
}
