// Program Member (MF-5): the levels with their numbers. The database decides who reads; the owner alone makes and ends a level.
import "server-only";
import type { Role } from "../../../../auth/policy";
import { withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type MemberLevelRow, memberLevels } from "../../../../modules/promo/members";
import { type PromoItem, promoItems } from "../../../../modules/promo/offers";

export const MEMBER_READERS: readonly Role[] = ["owner", "admin_pusat", "marketing"];
export type MemberPage = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "ok"; ctx: RenderedContext; levels: MemberLevelRow[]; /** what a level may name */ treatments: PromoItem[] };

export async function loadLevels(roles: readonly Role[] = MEMBER_READERS): Promise<MemberPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  if (!roles.includes(role)) return { kind: "forbidden", role };
  return withTenantContext(await appPool(), rc.active.context, async (db) => ({
    kind: "ok" as const, ctx: renderedContext(rc.active.context), levels: await memberLevels(db), treatments: (await promoItems(db)).filter((x) => x.kind === "service"),
  }));
}
