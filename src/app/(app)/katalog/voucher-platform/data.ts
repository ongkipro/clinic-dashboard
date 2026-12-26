// Voucher Platform (MF-6): the platforms with their offers, and what an offer may name. The database decides who reads and writes.
import "server-only";
import type { Role } from "../../../../auth/policy";
import { withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type PromoItem, promoItems } from "../../../../modules/promo/offers";
import { type VoucherPlatform, voucherPlatforms } from "../../../../modules/promo/platforms";

const READERS: readonly Role[] = ["owner", "admin_pusat", "marketing"];
export type PlatformPage = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "ok"; ctx: RenderedContext; platforms: VoucherPlatform[]; treatments: PromoItem[] };

export async function loadPlatforms(): Promise<PlatformPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role = rc.active.context.actingRole;
  if (!READERS.includes(role)) return { kind: "forbidden", role };
  return withTenantContext(await appPool(), rc.active.context, async (db) => ({
    kind: "ok" as const, ctx: renderedContext(rc.active.context), platforms: await voucherPlatforms(db), treatments: (await promoItems(db)).filter((x) => x.kind !== "product"),
  }));
}
