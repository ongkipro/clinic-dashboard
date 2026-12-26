// Batalkan Penggabungan data (P19): one merge as patient_unmerge_view gives it to the records officer of the clinic: whose money moved since
// the merge, what the undo would do, or what it did. Another clinic's merge is not found.
import "server-only";
import { cache } from "react";
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { type RenderedContext, renderedContext } from "../../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { mergeView, type MergeView } from "../../../../../../modules/patients/merge/merge";
import { MERGERS } from "../../data";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type UndoData = { kind: "redirect"; to: string } | { kind: "forbidden" } | { kind: "not-found" } | { kind: "ok"; tz: string; ctx: RenderedContext; view: MergeView };

export const loadUndo = cache(async (id: string): Promise<UndoData> => {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked" || !MERGERS.includes(rc.active.context.actingRole)) return { kind: "forbidden" };
  if (!UUID.test(id)) return { kind: "not-found" };
  const c = rc.active.context;
  try {
    return { kind: "ok", tz: rc.active.branches.find((b) => b.id === c.activeBranchId)?.timezone ?? "Asia/Jakarta", ctx: renderedContext(c), view: await withTenantContext(await appPool(), c, (db) => mergeView(db, id, [])) };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    throw e;
  }
});
