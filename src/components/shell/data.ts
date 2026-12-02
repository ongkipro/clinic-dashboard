// Server data for the clinic shell (NAV-3, PR-84). Every request passes the T-006 gates
// (session, TOTP enrolment, idle lock) and resolves the active context from the stored
// selection (T-030), re-validated against the account's memberships (TEN-1).
import "server-only";
import { withTenantContext } from "../../db/rls/context";
import { openCount } from "../../modules/notifications/notifications";
import { appPool, requestContext } from "../../modules/org/context/store";
import { type ShellData, shellFromActive } from "./context";

// `counts`: the header's notification count (NAV-3), read under the caller's RLS like
// Saya › Notifikasi. Only the clinic layout asks for it; a failed count shows no badge.
export async function loadShell(opts: { counts?: boolean } = {}): Promise<ShellData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "blocked" };
  const context = shellFromActive(rc.active);
  if (opts.counts) {
    try {
      context.counts = { notifications: await withTenantContext(await appPool(), rc.active.context, (db) => openCount(db)) };
    } catch (e) {
      console.error("shell: notification count failed", { error: e instanceof Error ? e.name : "unknown" });
    }
  }
  return { kind: "ok", context };
}
