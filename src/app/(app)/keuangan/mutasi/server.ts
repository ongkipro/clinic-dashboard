// Server loader for /keuangan/mutasi (Finance only per 19 §2.11 & nav.ts).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { settlementDesk, type SettlementDesk } from "../../../../modules/accounting/cash/bank";
import { openDays, paymentMachines, payoutMachines } from "../../../../modules/cashier/machines/machines";
import type { Machine, OpenDay } from "../../../../modules/cashier/machines/model";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type FoundReceipt, loadMutasiIn, type MutasiNarrow, narrowRows, parseMutasiFilters, parseNarrow, receiptElsewhere, type MutasiData } from "./data";

export type MutasiPageResult =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "not-found" }
  | { kind: "ok"; data: MutasiData; ctx: RenderedContext; desk: SettlementDesk; clearing: Clearing; narrow: MutasiNarrow; elsewhere: FoundReceipt[] };
/** MF-7: the machines, what each still has to pay per day of payment, and the machine of each payout shown. */
export type Clearing = { machines: Machine[]; days: OpenDay[]; of: Map<string, string> };

export async function loadMutasiPage(
  sp: Record<string, string | string[] | undefined>,
): Promise<MutasiPageResult> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const ctx = rc.kind === "ok" ? rc.active.context : null;
  if (!ctx || ctx.actingRole !== "finance") return { kind: "forbidden", role: ctx?.actingRole };

  const asked = parseMutasiFilters(sp);
  // dates that are no period: this month, and the filter says so
  const parsed = !asked.ok && asked.reason === "bad-date" ? parseMutasiFilters({ ...sp, dari: undefined, sampai: undefined }) : asked;
  if (!parsed.ok) return { kind: "not-found" };

  const filters = { ...parsed.filters, branchId: parsed.filters.branchId ?? ctx.activeBranchId ?? null }; // the header's branch until the page picks another
  try {
    return await withTenantContext(await appPool(), ctx, async (db) => {
      const data = await loadMutasiIn(db, filters), desk = await settlementDesk(db, filters);
      const narrow = parseNarrow(sp);
      const elsewhere = narrow.receipt && narrowRows(data.rows, narrow).length === 0 ? await receiptElsewhere(db, narrow.receipt) : [];
      const clearing = { machines: await paymentMachines(db), days: await openDays(db, filters.branchId), of: await payoutMachines(db, desk.rows.map((r) => r.id)) };
      return { kind: "ok" as const, ctx: renderedContext(ctx), data, desk, clearing, narrow, elsewhere };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: ctx.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return { kind: "not-found" };
    throw e;
  }
}
