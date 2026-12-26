// Who reads one branch of Mutu Layanan and Rekap untuk Dinas: a branch role its active branch, a clinic-wide role the one it picks (?cabang=). The database decides again.
import "server-only";
import { withTenantContext, type Db } from "../../../db/rls/context";
import { branchOf, listBranches } from "../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";

type Named = { id: string; name: string; address: string | null; timezone: string };
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "choose"; branches: Named[] };
export type BranchOk = { kind: "ok"; ctx: RenderedContext; wide: boolean; branch: Named; branches: Named[]; today: string; clinic: string; printedBy: string; printedAt: string };
const WIDE = new Set(["owner", "admin_pusat", "auditor"]);
const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };

export async function readBranch<T>(roles: ReadonlySet<string>, cabang: string | undefined, fn: (db: Db, b: BranchOk) => Promise<T>): Promise<NotOk | (BranchOk & { d: T })> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (rc.kind !== "ok" || !c || !roles.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  const wide = WIDE.has(c.actingRole);
  if (!wide && !c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const all = (await listBranches(db)).map((b) => ({ id: b.id, name: b.name, address: b.address, timezone: b.timezone }));
    const branches = wide ? all : all.filter((b) => b.id === c.activeBranchId);
    const branch = branchOf(branches, cabang, c.activeBranchId);
    if (branches.length > 1 && !branch) return { kind: "choose" as const, branches };
    if (!branch) return { kind: "no-branch" as const };
    const now = new Date();
    const head: BranchOk = {
      kind: "ok", ctx: renderedContext(c), wide, branch, branches, clinic: rc.active.clinic.name, printedBy: rc.active.staffName,
      today: new Intl.DateTimeFormat("en-CA", { timeZone: branch.timezone }).format(now),
      printedAt: `${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: branch.timezone }).format(now)} ${ZONE[branch.timezone] ?? ""}`.trim(),
    };
    return { ...head, d: await fn(db, head) };
  });
}
