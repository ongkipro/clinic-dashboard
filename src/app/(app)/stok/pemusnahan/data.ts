// Pemusnahan data (19 §2.9 "Pemusnahan dengan saksi & persetujuan", UX-11 action; HYG-NAV-2, E2-04). Pharmacist and owner (nav row): the
// unfit or near-expiry batches of the branch (stock_batch_watch, the disposal candidates), the SET-43 approval thresholds, and the branch's
// disposals with the witnesses the pharmacist may name (stock_disposal_view, 0147). The pharmacist records; the owner reads and decides in
// Persetujuan.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { batchWatch, disposalView, type DisposalView, stockContext, type StockContext, type Watch } from "../../../../modules/inventory/stock";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { settingValue } from "../../../../modules/settings/settings";
import { part } from "../../ringkasan/part";
import { ownAsked } from "../data";
import type { Thresholds } from "./model";

export const DISPOSAL_ROLES = ["pharmacist", "owner"];
export type PemusnahanData =
  | { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; role: string; stock: StockContext; branch: { id: string; name: string }; watch: Watch; thresholds: Thresholds | null; disposals: DisposalView; own: string[] };

export async function loadPemusnahan(cabang?: string): Promise<PemusnahanData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !DISPOSAL_ROLES.includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (c.actingRole === "pharmacist" && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const stock = await stockContext(db);
      const branch = stock.branches.find((b) => b.id === cabang) ?? stock.branches.find((b) => b.id === stock.active_branch_id) ?? stock.branches[0];
      if (!branch) return { kind: "no-branch" as const };
      const v = ((await part(db, () => settingValue(db, "SET-43")).catch(() => null)) ?? null) as Record<string, unknown> | null;
      const n = (k: string) => (typeof v?.[k] === "number" ? (v[k] as number) : null);
      const t = [n("musnah_kedua_kejadian"), n("musnah_kedua_bulan"), n("musnah_owner")];
      const disposals = await disposalView(db, branch.id);
      return {
        kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, stock, branch, watch: (await batchWatch(db, branch.id)) as Watch,
        disposals, own: await ownAsked(db, disposals.disposals.filter((x) => x.state === "pending_approval").map((x) => x.approval_id)),
        thresholds: t.every((x) => x !== null) ? { musnah_kedua_kejadian: t[0]!, musnah_kedua_bulan: t[1]!, musnah_owner: t[2]! } : null,
      };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_FORBIDDEN" || e.code === "ERR_NOT_FOUND")) return { kind: "forbidden" };
    throw e;
  }
}
