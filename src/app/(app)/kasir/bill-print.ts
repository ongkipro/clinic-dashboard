// Cetak Tagihan (N01): the bill as kasir_invoice_get gives it (the Kasir readers, the auditor masked), with the clinic's heading. Opening the page is written
// to the audit log in the same transaction (a document with a patient's name leaves the screen), so a failed log shows no document.
import type { Db } from "../../../db/rls/context";
import { record } from "../../../modules/audit/audit";
import { kasirInvoice, type KasirInvoice } from "../../../modules/cashier/kasir/kasir";

// The names of the day the bill was issued (0605): the name people know, the PT small below it; a bill of a PKP is a tax paper, so there the PT stands first (AU-people-settings-8).
// `tax`: a PKP prints the registered address and NPWP of the PT (T6, PER-11/PJ/2025 Pasal 52); null for a bill issued without PKP.
export type BillPrint = { inv: KasirInvoice; open: boolean; clinic: string; legal?: string | null; address: string | null; tax?: { npwp: string | null; address: string | null } | null; packages?: string[]; tz: string; by: string };

export async function billPrint(db: Db, invoiceId: string, staffId: string): Promise<BillPrint> {
  const inv = await kasirInvoice(db, invoiceId);
  const head = (await db.query<{ clinic: string; legal: string; address: string | null; tz: string; name: string; npwp: string | null; tax_address: string | null; packages: string[] }>(
    `select n.brand as clinic, n.legal, b.address, b.timezone as tz, t.npwp, t.tax_address, (select coalesce(array_agg(ci.id), '{}') from catalog_items ci where ci.kind = 'package' and ci.id = any($3::uuid[])) as packages, (select s.display_name from staff s where s.id = $2) as name
       from branches b join tenants t on t.id = b.tenant_id cross join clinic_names_at(coalesce($4::timestamptz, now())) n where b.id = $1`, [inv.branch.id, staffId, inv.lines.map((l) => l.item_id), inv.issued_at])).rows[0];
  // Only a bill that still owes is printed here; a paid one has its receipt.
  const open = inv.state === "issued" && inv.outstanding > 0;
  if (open) await record(db, { action: "export", objectKind: "invoice", objectId: inv.id, reasonCode: "bill_print_opened" });
  return { inv, open, clinic: (inv.is_pkp_at_issue ? head?.legal : head?.clinic) ?? "", legal: inv.is_pkp_at_issue ? null : head?.legal, address: head?.address ?? null, tax: inv.is_pkp_at_issue ? { npwp: head?.npwp ?? null, address: head?.tax_address ?? null } : null, packages: head?.packages ?? [], tz: head?.tz ?? "Asia/Jakarta", by: head?.name ?? "Staf" };
}
