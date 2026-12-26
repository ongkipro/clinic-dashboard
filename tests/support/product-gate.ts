// 0232 (P03): a visit product queued before product_gate_from() keeps the older rule (handed over before it is billed). Tests of what such a row still does in the
// ledger, the taxes and the pharmacy make their unbilled rows that old. A row with a live bill line of its own stays under the new rule. Test databases only.
import type pg from "pg";

export async function queuedBeforeGate(admin: Pick<pg.Pool, "query">, dispensingIds: string | string[]) {
  await admin.query(`alter table dispensings disable trigger dispensings_guard`);
  try {
    await admin.query(`update dispensings d set queued_at = product_gate_from() - interval '1 hour'
       where d.id = any($1::uuid[]) and d.visit_id is not null and d.queued_at >= product_gate_from()
         and not exists (select 1 from invoice_lines l join invoices i on i.tenant_id = l.tenant_id and i.id = l.invoice_id
                          where i.state = 'issued' and l.tenant_id = d.tenant_id and (l.dispensing_id = d.id or l.selection_item_id = d.selection_item_id))`, [[dispensingIds].flat()]);
  } finally {
    await admin.query(`alter table dispensings enable always trigger dispensings_guard`);
  }
}
