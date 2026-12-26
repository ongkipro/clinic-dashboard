// Permintaan Saya data: the caller's own requests in the active context (own_requests, 0200). Every role may open it; the rows are their own.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type OwnRequest, ownRequests } from "../../../../modules/approvals/own-requests";
import { appPool, requestContext } from "../../../../modules/org/context/store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden" };

async function frame<T>(fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<T>): Promise<NotOk | ({ kind: "ok"; role: string; branchId: string | null } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind !== "ok") return { kind: "forbidden" };
  const c = rc.active.context;
  try {
    return { kind: "ok" as const, role: c.actingRole, branchId: c.activeBranchId ?? null, ...(await withTenantContext(await appPool(), c, fn)) };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" };
    throw e;
  }
}
export const loadOwn = (state?: "pending" | "decided") => frame((db) => ownRequests(db, { state }));
export async function loadOne(id: string): Promise<NotOk | { kind: "not-found" } | { kind: "ok"; role: string; branchId: string | null; request: OwnRequest }> {
  const d = await frame(async (db) => (UUID.test(id) ? ownRequests(db, { ids: [id], limit: 1 }) : { rows: [], more: false }));
  if (d.kind !== "ok") return d;
  return d.rows[0] ? { kind: "ok", role: d.role, branchId: d.branchId, request: d.rows[0] } : { kind: "not-found" };
}
