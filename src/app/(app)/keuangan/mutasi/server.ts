// Server loader for /keuangan/mutasi (Finance only per 19 §2.11 & nav.ts).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { settlementDesk, type SettlementDesk } from "../../../../modules/accounting/cash/bank";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { loadMutasiIn, parseMutasiFilters, type MutasiData } from "./data";

export type MutasiPageResult =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "not-found" }
  | { kind: "ok"; data: MutasiData; ctx: RenderedContext; desk: SettlementDesk };

export async function loadMutasiPage(
  sp: Record<string, string | string[] | undefined>,
): Promise<MutasiPageResult> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const ctx = rc.kind === "ok" ? rc.active.context : null;
  if (!ctx || ctx.actingRole !== "finance") return { kind: "forbidden", role: ctx?.actingRole };

  const parsed = parseMutasiFilters(sp);
  if (!parsed.ok) return { kind: "not-found" };

  const filters = { ...parsed.filters, branchId: parsed.filters.branchId ?? ctx.activeBranchId ?? null }; // the header's branch until the page picks another
  try {
    return await withTenantContext(await appPool(), ctx, async (db) => ({
      kind: "ok" as const, ctx: renderedContext(ctx), data: await loadMutasiIn(db, filters), desk: await settlementDesk(db, filters),
    }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: ctx.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return { kind: "not-found" };
    throw e;
  }
}
