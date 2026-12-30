// What waits on this bill and who decides it (0675). Asked only when the bill itself says that something waits.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type Waiting, waitingOnBill } from "../../../../modules/approvals/desk";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export async function loadWaiting(invoiceId: string): Promise<Waiting[]> {
  const rc = await requestContext();
  return rc.kind === "ok" ? withTenantContext(await appPool(), rc.active.context, (db) => waitingOnBill(db, invoiceId)) : [];
}
