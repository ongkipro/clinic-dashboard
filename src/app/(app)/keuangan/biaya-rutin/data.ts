// Biaya Rutin data (0372). Page roles: owner, finance and the auditor for the clinic or one branch, a manager for the active branch; the database asks the same.
import "server-only";
import type pg from "pg";
import type { Role } from "../../../../auth/policy";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { cashOut, routineCosts } from "../../../../modules/expenses/routine";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { listSuppliers } from "../../../../modules/purchasing/suppliers/suppliers";

export const READERS: readonly Role[] = ["owner", "finance", "manager", "auditor"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the page reads, for the isolation case too. */
export async function routineIn(db: pg.ClientBase, branch: string | null) {
  const list = await routineCosts(db, branch);
  const suppliers = list.can_write ? (await listSuppliers(db)).filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })) : [];
  return { list, out: await cashOut(db, branch), suppliers };
}
export async function loadRoutine(sp: Record<string, string | string[] | undefined>) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.includes(c.actingRole as Role)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (c.actingRole === "manager" && !c.activeBranchId) return { kind: "no-branch" as const };
  const asked = typeof sp.cabang === "string" && UUID.test(sp.cabang) ? sp.cabang : null;
  const branch = c.actingRole === "manager" ? null : asked ?? c.activeBranchId ?? null;
  try {
    return { kind: "ok" as const, ctx: renderedContext(c), branch, ...(await withTenantContext(await appPool(), c, (db) => routineIn(db, branch))) };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" as const, role: c.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" as const };
    throw e;
  }
}
