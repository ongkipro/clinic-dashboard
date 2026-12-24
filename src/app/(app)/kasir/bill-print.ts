// Cetak Tagihan (N01): the bill as kasir_invoice_get gives it (the Kasir readers, the auditor masked), with the clinic's heading. Opening the page is written
// to the audit log in the same transaction (a document with a patient's name leaves the screen), so a failed log shows no document.
import type { withTenantContext } from "../../../db/rls/context";
import { record } from "../../../modules/audit/audit";
import { kasirInvoice, type KasirInvoice } from "../../../modules/cashier/kasir/kasir";

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
export type BillPrint = { inv: KasirInvoice; open: boolean; clinic: string; address: string | null; tz: string; by: string };

export async function billPrint(db: Db, invoiceId: string, staffId: string): Promise<BillPrint> {
  const inv = await kasirInvoice(db, invoiceId);
  const head = (await db.query<{ clinic: string; address: string | null; tz: string; name: string }>(
    `select t.legal_name as clinic, b.address, b.timezone as tz, (select s.display_name from staff s where s.id = $2) as name
       from branches b join tenants t on t.id = b.tenant_id where b.id = $1`, [inv.branch.id, staffId])).rows[0];
  // Only a bill that still owes is printed here; a paid one has its receipt.
  const open = inv.state === "issued" && inv.outstanding > 0;
  if (open) await record(db, { action: "export", objectKind: "invoice", objectId: inv.id, reasonCode: "bill_print_opened" });
  return { inv, open, clinic: head?.clinic ?? "", address: head?.address ?? null, tz: head?.tz ?? "Asia/Jakarta", by: head?.name ?? "Staf" };
}
