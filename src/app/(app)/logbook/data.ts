// Logbook data (UX-9 ▸ Logbook, PR-82; T-068). The database decides what each role reads; a branch role reads its active
// branch, a tenant-wide reader (owner, admin pusat, auditor) picks one (?cabang=).
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { branchOf, listBranches } from "../../../modules/org/branches/branches";
import { incidentPatientOptions, logbookOverview, type LogbookKind, type LogbookOverview, type PatientOption } from "../../../modules/safety/safety";
import { branchZones } from "../active-zone";
import { KIT_OPENERS, READERS, WIDE } from "./labels";

export type LogbookPage =
  | { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" }
  | { kind: "choose"; branches: { id: string; name: string }[] } // "Semua Cabang": the page asks which one
  | { kind: "ok"; ctx: RenderedContext; branch: { id: string; name: string }; tz: string; branches: { id: string; name: string }[]; wide: boolean; ov: LogbookOverview;
      // the patients of the last 7 days, for "Kit Dibuka" only
      patients: PatientOption[] };

export async function loadLogbook(cabang: string | undefined, kind: LogbookKind, page = 1): Promise<LogbookPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  const wide = WIDE.has(c.actingRole);
  if (!wide && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const all = (await listBranches(db)).map((b) => ({ id: b.id, name: b.name }));
      const branches = wide ? all : all.filter((b) => b.id === c.activeBranchId);
      const branch = branchOf(branches, cabang, c.activeBranchId);
      if (branches.length > 1 && !branch) return { kind: "choose" as const, branches };
      if (!branch) return { kind: "no-branch" as const };
      const ov = await logbookOverview(db, branch.id, kind, page);
      const tz = (await branchZones(db))(branch.id);
      const patients = kind === "emergency_kit" && KIT_OPENERS.has(c.actingRole) ? await incidentPatientOptions(db, branch.id) : [];
      return { kind: "ok" as const, ctx: renderedContext(c), branch, tz, branches, wide, ov, patients };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_FORBIDDEN" || e.code === "ERR_NOT_FOUND")) return { kind: "forbidden" };
    throw e;
  }
}
