// Golongan Produk data (P17, rulebook 161; stock_item_profile_list, 0253). The readers of the master item; only the pharmacist fills it in.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { getProfile, listProfiles, type Profile, type ProfileList } from "../../../../modules/inventory/groups";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export const GROUP_PAGE_ROLES = ["pharmacist", "owner"];
export type GroupData = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "ok"; ctx: RenderedContext; list: ProfileList };
export async function loadGroups(): Promise<GroupData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !GROUP_PAGE_ROLES.includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (c.actingRole === "pharmacist" && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return { kind: "ok", ctx: renderedContext(c), list: await withTenantContext(await appPool(), c, (db) => listProfiles(db)) };
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_FORBIDDEN" || e.code === "ERR_NOT_FOUND")) return { kind: "forbidden", role: c.actingRole };
    throw e;
  }
}
/** The group of one product on its item page; null for a room material, and before 0253. */
export async function itemProfile(db: Parameters<typeof getProfile>[0], item: { id: string; kind: string }): Promise<Profile | null> {
  if (item.kind !== "product") return null;
  if (!(await db.query<{ t: string | null }>(`select to_regclass('public.stock_item_profiles') as t`)).rows[0].t) return null;
  return getProfile(db, item.id);
}
