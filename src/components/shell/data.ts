// Server data for the clinic shell (NAV-3, PR-84). Every request passes the T-006 gates
// (session, TOTP enrolment, idle lock) and resolves the active context from the stored
// selection (T-030), re-validated against the account's memberships (TEN-1).
import "server-only";
import { cookies } from "next/headers";
import { withTenantContext } from "../../db/rls/context";
import { openCount } from "../../modules/notifications/notifications";
import { appPool, requestContext } from "../../modules/org/context/store";
import { beforeLive, type ShellData, shellFromActive } from "./context";
import { menuCounts } from "./counts";
import { SIDEBAR_COOKIE, sidebarOpen } from "./sidebar";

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
    try {
      context.counts = { notifications: await withTenantContext(await appPool(), rc.active.context, (db) => openCount(db)) };
    } catch (e) {
      console.error("shell: notification count failed", { error: e instanceof Error ? e.name : "unknown" });
    }
    try {
      context.notOpen = await withTenantContext(await appPool(), rc.active.context, async (db) => beforeLive((await db.query(`select state from tenant_lifecycle_status()`)).rows[0]?.state));
    } catch (e) {
      console.error("shell: clinic state failed", { error: e instanceof Error ? e.name : "unknown" }); // no strip; the pages still refuse by themselves
    }
  }
  return { kind: "ok", context };
}
