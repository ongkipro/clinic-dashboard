// Server data for the clinic shell (NAV-3, PR-84). Every request passes the T-006 gates
// (session, TOTP enrolment, idle lock) and resolves the active context from the stored
// selection (T-030), re-validated against the account's memberships (TEN-1).
import "server-only";
import { cookies } from "next/headers";
import { withTenantContext } from "../../db/rls/context";
import { openCount } from "../../modules/notifications/notifications";
import { appPool, requestContext } from "../../modules/org/context/store";
import { staffPhotos } from "../../modules/org/photos/photos";
import { lookBase } from "../../modules/org/sign-in-look/device";
import { COLORS, readableAccent } from "../../styles/tokens";
import { beforeLive, heldState, type ShellData, shellFromActive } from "./context";
import { menuCounts } from "./counts";
import { roleCounts } from "./role-counts";
import { SIDEBAR_COOKIE, sidebarOpen } from "./sidebar";
import { logFailure } from "../../lib/log";

const HEX = /^#[0-9a-f]{6}$/i;
const validHex = (v: string | null | undefined) => {
  const s = v?.trim();
  return s && HEX.test(s) ? s : null;
};
const sameHex = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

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
    let setAccent: string | null = null;
    let setBefore: string[] = [];
    let lookAccent: string | null = null;
    await Promise.all([
      // one connection for two reads: the pool is small and every page passes here. The count comes first and stays when the look fails.
      withTenantContext(pool, rc.active.context, async (db) => {
        context.counts = { notifications: await openCount(db) };
        if (!context.tenantWide && !context.activeBranchId) return;
        const look = (await db.query<{ key: string | null; logo: string | null; icon: string | null; accent: string | null }>(
          `select k.key, l.look ->> 'logo' as logo, l.look ->> 'icon192' as icon, l.look ->> 'accent' as accent from (select sign_in_key_for(null) as key) k cross join lateral (select sign_in_look_by_key(k.key) as look) l`,
        )).rows[0];
        if (look?.key && look.logo) context.logo = `${lookBase(look.key)}/${look.logo}`;
        if (look?.key && look.icon) context.logoIcon = `${lookBase(look.key)}/${look.icon}`;
        lookAccent = look?.accent ?? null;
      }).catch((e) => logFailure(context.counts ? "shell: clinic logo failed" : "shell: notification count failed", e)),
      withTenantContext(pool, rc.active.context, (db) => staffPhotos(db))
        .then((photos) => { context.staffPhotos = photos; })
        .catch((e) => logFailure("shell: staff photos failed", e)), // initials everywhere
      withTenantContext(pool, rc.active.context, async (db) => (
        await db.query<{ state: string | null; n: number; accent: string | null; accents: string[] }>(
          `select (select state from tenant_lifecycle_status()) as state,
                  (select count(*)::int from branches b where to_jsonb(b) ->> 'closed_at' is null) as n,
                  setting_value_at('SET-1', null, now()) ->> 'aksen' as accent,
                  array(select distinct upper(v.value ->> 'aksen') from setting_versions v
                         where v.key = 'SET-1' and v.branch_id is null and v.state = 'active' and v.effective_from <= now()) as accents`,
        )
      ).rows[0])
        .then((row) => {
          if (!row) return;
          context.clinicBranches = row.n;
          context.notOpen = beforeLive(row.state ?? undefined);
          context.held = heldState(row.state ?? undefined);
          setAccent = row.accent ?? null;
          setBefore = row.accents ?? [];
        })
        .catch((e) => logFailure("shell: clinic state failed", e)), // no strip; the pages still refuse by themselves
    ]);
    const s1 = validHex(setAccent);
    // The look keeps the colour of the day it was saved. One that stood in SET-1 and was taken back there is over; one from Situs Klinik never stood there.
    const kept = validHex(lookAccent);
    const found = s1 && !sameHex(s1, COLORS.tint) ? s1 : kept && !setBefore.includes(kept.toUpperCase()) ? kept : null;
    if (found) {
      const own = readableAccent(found).accent;
      if (!sameHex(own, COLORS.tint)) context.accent = own;
    }
  }
  return { kind: "ok", context };
}
