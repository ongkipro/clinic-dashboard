// The checks of the active branch (online_check_list, online_check_open; 0518), and beside one what the doctor needs to answer it. What the role may not read is null.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { onlineChecks, openCheck, OnlineCheckError } from "../../../modules/clinical/online/checks";
import type { CheckRow, OnlineCheck } from "../../../modules/clinical/online/words";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { OPENERS, READERS } from "./labels";

type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };
async function context(roles: readonly string[]) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !roles.includes(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c };
}
export async function loadChecks(done: boolean): Promise<Base | { kind: "ok"; ctx: RenderedContext; role: string; on: boolean; rows: CheckRow[] }> {
  const x = await context(READERS);
  if (x.kind !== "ok") return x;
  const d = await withTenantContext(await appPool(), x.c, (db) => onlineChecks(db, done));
  return { kind: "ok", ctx: renderedContext(x.c), role: x.c.actingRole, ...d };
}
export async function loadCheck(id: string): Promise<Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; role: string; check: OnlineCheck }> {
  const x = await context(OPENERS);
  if (x.kind !== "ok") return x;
  try {
    return { kind: "ok", ctx: renderedContext(x.c), role: x.c.actingRole, check: await withTenantContext(await appPool(), x.c, (db) => openCheck(db, id)) };
  } catch (e) {
    if (e instanceof OnlineCheckError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    throw e;
  }
}
