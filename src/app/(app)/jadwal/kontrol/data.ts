// Permintaan Kontrol (GAPS N04 (6)): the open requests of a branch for a control visit, one request in the active context. Front office reads its own
// branches, Central CS any branch. The database decides (control_request_list, 0238).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type Branch, branchOf, listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type ControlRequest, controlRequests } from "../../../../modules/treatment/record";
import { controlLines } from "../../../../modules/cashier/consultation/consultation";
import { opensAt } from "../../../../components/shell/counts";
import { CONTROL_ROLES, READERS } from "./labels";

export type KontrolData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "no-branch" }
  | { kind: "choose"; branches: Branch[] }
  | { kind: "ok"; ctx: RenderedContext; role: string; branches: Branch[]; branch: Branch; today: string; requests: ControlRequest[]; free: string[] };

export async function loadKontrol(q: { cabang?: string }): Promise<KontrolData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    // Front office closes a request at its active branch only, so it reads that one; Central CS works for every branch.
    const branches = c.actingRole === "central_cs" ? all : all.filter((b) => allowed.includes(b.id) && b.id === c.activeBranchId);
    // "Semua Cabang": the branch where somebody waits; with nobody waiting it asks (as jadwal/daftar/data.ts frame)
    const branch = branchOf(branches, q.cabang, c.activeBranchId) ?? await opensAt(db, "permintaan-kontrol", null).then((w) => branches.find((b) => w?.n && b.id === w.id));
    if (branches.length > 1 && !branch) return { kind: "choose" as const, branches };
    if (!branch) return { kind: "no-branch" as const };
    const asked = await controlRequests(db, branch.id);
    // The patients with a bought service that still gives a free control here: only their rows offer Kontrol Gratis (0258).
    // lazy: one read per waiting patient; one reader for the branch if the list gets long.
    const free: string[] = [];
    if (CONTROL_ROLES.includes(c.actingRole))
      for (const id of new Set(asked.requests.map((r) => r.patient_id)))
        if ((await controlLines(db, id)).lines.some((l) => l.here && l.until >= asked.today)) free.push(id);
    return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, branches, branch, ...asked, free };
  });
}
