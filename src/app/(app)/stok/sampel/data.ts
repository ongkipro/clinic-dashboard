// Sampel data (P03, rulebook 26; stock_sample_list, 0233): one branch and one month; the pharmacist also gets what may be taken now and the branch's staff.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { sampleList, type SampleList, type Tester, testers } from "../../../../modules/inventory/samples";
import { stockContext, type StockContext } from "../../../../modules/inventory/stock";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export const SAMPLE_ROLES = ["pharmacist", "owner", "manager", "auditor"];
export type SampelData =
  | { kind: "choose"; branches: StockContext["branches"] } | { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; role: string; stock: StockContext; branch: { id: string; name: string }; list: SampleList; testers: Tester[] };

export async function loadSampel(cabang?: string, bulan?: string): Promise<SampelData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !SAMPLE_ROLES.includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "pharmacist" || c.actingRole === "manager") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const stock = await stockContext(db);
      if (!cabang && !stock.active_branch_id && stock.branches.length > 1) return { kind: "choose" as const, branches: stock.branches };
      const branch = stock.branches.find((b) => b.id === cabang) ?? stock.branches.find((b) => b.id === stock.active_branch_id) ?? stock.branches[0];
      if (!branch) return { kind: "no-branch" as const };
      const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(bulan ?? "") ? `${bulan}-01` : null;
      return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, stock, branch, list: await sampleList(db, branch.id, month), testers: await testers(db, branch.id) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_FORBIDDEN" || e.code === "ERR_NOT_FOUND")) return { kind: "forbidden" };
    throw e;
  }
}
