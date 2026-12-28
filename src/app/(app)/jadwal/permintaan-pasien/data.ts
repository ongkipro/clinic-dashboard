// Permintaan Pasien: the open or finished requests in the active context (patient_page_request_list, 0507).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type PageRequest, pageRequests, type RequestBill, requestBills } from "../../../../modules/crm/patient-page/links";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { READERS } from "./labels";

export type RequestsData = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "ok"; ctx: RenderedContext; role: string; rows: PageRequest[]; bills: RequestBill[] };
export async function loadRequests(done: boolean): Promise<RequestsData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  if (c.actingRole !== "central_cs" && !c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const rows = await pageRequests(db, { done });
    return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, rows, bills: await requestBills(db, rows.filter((r) => r.kind === "produk").map((r) => r.id)) };
  });
}
