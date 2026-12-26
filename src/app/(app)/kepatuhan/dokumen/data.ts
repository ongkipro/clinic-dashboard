// Server data for Dokumen Cabang (N07, owner answer Q22): the papers of each branch the caller may read, and the changes of doctor or responsible person not reported yet. The database decides
// (branch_paper_list); the facility head sees the branches they work at.
import "server-only";
import type { Role } from "../../../../auth/policy";
import { withTenantContext } from "../../../../db/rls/context";
import { type BranchPaper, listPapers, openChanges, type PracticeChange } from "../../../../modules/compliance/papers";
import { listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export const PAPER_READERS: readonly Role[] = ["owner", "admin_pusat", "auditor", "facility_head"];
const WRITERS: readonly string[] = ["owner", "admin_pusat"];

export type PapersPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "ok"; branches: { id: string; name: string }[]; papers: BranchPaper[]; changes: PracticeChange[]; canRecord: boolean; ctx: RenderedContext };

export async function loadPapers(): Promise<PapersPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!PAPER_READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  const mine = new Set(rc.active.branches.map((b) => b.id));
  return withTenantContext(await appPool(), c, async (db) => ({
    kind: "ok" as const,
    branches: (await listBranches(db)).filter((b) => c.actingRole !== "facility_head" || mine.has(b.id)).map((b) => ({ id: b.id, name: b.name })),
    papers: await listPapers(db), changes: await openChanges(db), canRecord: WRITERS.includes(c.actingRole), ctx: renderedContext(c),
  }));
}
