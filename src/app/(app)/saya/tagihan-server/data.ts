// Saya › Tagihan Server data (UX-49; T-103 increment 2; 07 :67: owner and finance pay, Admin Pusat and the auditor read). The database decides
// the projection (vendor_billing_tenant_view); the page learns whether payment is available from the port (local mock only) and the policy.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type BillPaper, tenantBillPaper, tenantView, type TenantView } from "../../../../modules/vendor/billing/billing";
import { billingPort } from "../../../../modules/vendor/billing/server-port";
import { serverBillNames } from "../../../../modules/vendor/tenants/names";
import { paperHead } from "../../privasi/head";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export const PAGE_ROLES = new Set(["owner", "finance", "admin_pusat", "auditor"]);
export type TagihanServer = TenantView & { ctx: RenderedContext; portAvailable: boolean; billNames: Record<string, string> }; // billNames: bills issued to an earlier name of the clinic (0554)

export async function loadTagihanServer() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !PAGE_ROLES.has(c.actingRole)) return { kind: "forbidden" as const };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const,
      d: { ...(await tenantView(db)), billNames: await serverBillNames(db), ctx: renderedContext(c), portAvailable: billingPort() !== null } satisfies TagihanServer }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" as const };
    throw e;
  }
}

// One bill as a paper (0604). `missing`: no such bill of this clinic.
export async function loadServerBill(invoice: string): Promise<{ kind: "redirect"; to: string } | { kind: "forbidden" } | { kind: "missing" } | { kind: "ok"; bill: BillPaper; by: string }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !PAGE_ROLES.has(c.actingRole)) return { kind: "forbidden" };
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(invoice)) return { kind: "missing" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const bill = await tenantBillPaper(db, invoice);
      return bill ? { kind: "ok" as const, bill, by: (await paperHead(db, c.staffId)).by } : { kind: "missing" as const };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" };
    throw e;
  }
}
