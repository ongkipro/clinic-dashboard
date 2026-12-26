// Akan Habis data (GF-5): one branch; a clinic-wide role chooses it. The database decides who reads.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { UUID } from "../../../../lib/form";
import { madeHere, type RunOut, runOut } from "../../../../modules/inventory/run-out";
import { stockContext } from "../../../../modules/inventory/stock";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { READERS } from "../labels";

type Branch = { id: string; name: string };
type NotOk = { kind: "choose"; branches: Branch[] } | { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
export async function branchPage<T>(cabang: string | undefined, fn: (db: Parameters<typeof runOut>[0], branch: string) => Promise<T>): Promise<NotOk | { kind: "ok"; ctx: RenderedContext; role: string; branch: Branch; branches: Branch[]; data: T }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  const own = c.actingRole === "manager" || c.actingRole === "pharmacist";
  if (own && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const branches = (await stockContext(db)).branches as Branch[];
      // "Semua Cabang" is never answered with the figures of one of them
      if (!cabang && !c.activeBranchId && branches.length > 1) return { kind: "choose" as const, branches };
      const branch = cabang ? branches.find((b) => UUID.test(cabang) && b.id === cabang) : branches.find((b) => b.id === c.activeBranchId) ?? branches[0];
      if (!branch) return { kind: "not-found" as const };
      return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, branch, branches, data: await fn(db, branch.id) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
export const loadRunOut = (cabang?: string) => branchPage<RunOut & { made: Map<string, string> }>(cabang, async (db, branch) => ({ ...(await runOut(db, branch)), made: await madeHere(db) }));
