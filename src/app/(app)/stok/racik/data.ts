// Racik Persediaan data (GF-10, 0548). The database decides who reads; a clinic-wide role chooses the branch.
import "server-only";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { UUID } from "../../../../lib/form";
import { formulaOptions, formulaPage, type MakingHome, makingHome, makingPage, makePlan } from "../../../../modules/inventory/making";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { branchPage } from "../akan-habis/data";

type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
type Ok<T> = { kind: "ok"; ctx: RenderedContext; role: string; data: T };
export const RACIK_ROLES = ["pharmacist", "owner", "admin_pusat", "manager", "auditor"] as const;

async function one<T>(roles: readonly string[], fn: (db: Db) => Promise<T>): Promise<NotOk | Ok<T>> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !roles.includes(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "manager" || c.actingRole === "pharmacist") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return { kind: "ok", ctx: renderedContext(c), role: c.actingRole, data: await withTenantContext(await appPool(), c, fn) };
  } catch (e) {
    if (e instanceof CommandError && ["ERR_NOT_FOUND", "ERR_FORBIDDEN", "ERR_INVALID_INPUT"].includes(e.code)) return { kind: "not-found" };
    throw e;
  }
}
const gone = { kind: "not-found" } as const;
export async function loadHome(cabang?: string) {
  const rc = await requestContext();
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (c && !(RACIK_ROLES as readonly string[]).includes(c.actingRole)) return { kind: "forbidden" as const, role: c.actingRole };
  return branchPage<MakingHome>(cabang, (db, branch) => makingHome(db, branch));
}
export const loadFormula = async (id: string) => (UUID.test(id) ? one(RACIK_ROLES, async (db) => { const p = await formulaPage(db, id); return { p, options: p.role === "pharmacist" ? await formulaOptions(db) : null }; }) : gone);
export const loadNew = () => one(["pharmacist"], formulaOptions);
export const loadPlan = async (id: string, quantity: string) => (UUID.test(id) ? one(["pharmacist"], (db) => makePlan(db, id, quantity)) : gone);
export const loadMaking = async (id: string) => (UUID.test(id) ? one(RACIK_ROLES, (db) => makingPage(db, id)) : gone);
