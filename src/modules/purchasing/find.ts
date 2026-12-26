// Finding in the purchasing lists (AU-goods-4): Penerimaan, Utang Pemasok and Order Pembelian by number, supplier and item. Ids are read under the
// row policies (stock_readable, stock_cost_readable), so a branch role finds only its branch; the rows come from the page's own readers.
import type pg from "pg";
import { listItems } from "../inventory/stock";
import type { PayableOverview, ReceiptRow } from "./payables/payables";
import { getPayable, getReceipt } from "./rules/rules";

export type OlderInvoice = PayableOverview["invoices"][number] & { branch_id: string };
/** The stock items whose name or code holds the text; an item no longer in use still stands on old papers. */
export async function itemsNamed(db: pg.ClientBase, branch: string, text: string): Promise<string[]> {
  const q = text.toLocaleLowerCase("id");
  return q ? (await listItems(db, branch)).filter((i) => `${i.name} ${i.code}`.toLocaleLowerCase("id").includes(q)).map((i) => i.id) : [];
}

/** One page of the receipts of these branches, newest first; an empty text finds all. A page past the end is the last one. */
export async function findReceipts(db: pg.ClientBase, branches: string[], text: string, items: string[], page: number, size: number): Promise<{ rows: ReceiptRow[]; total: number; page: number }> {
  const from = `from goods_receipts g join suppliers s on s.tenant_id = g.tenant_id and s.id = g.supplier_id left join purchase_orders p on p.tenant_id = g.tenant_id and p.id = g.po_id
    where g.branch_id = any($1::uuid[]) and ($2 = '' or strpos(lower(concat_ws(' ', g.delivery_note, s.name, p.number)), lower($2)) > 0
      or exists (select 1 from supplier_receipts r join stock_batches b on b.tenant_id = r.tenant_id and b.id = r.batch_id
                  where r.tenant_id = g.tenant_id and r.source_kind = 'goods_receipt' and r.source_id = g.id and (b.item_id = any($3::uuid[]) or strpos(lower(b.batch_no), lower($2)) > 0)))`;
  const total = (await db.query<{ n: number }>(`select count(*)::int as n ${from}`, [branches, text, items])).rows[0].n;
  const at = Math.min(Math.max(1, page), Math.max(1, Math.ceil(total / size)));
  const ids = (await db.query<{ id: string }>(`select g.id ${from} order by g.received_at desc, g.id limit $4 offset $5`, [branches, text, items, size, (at - 1) * size])).rows;
  const rows: ReceiptRow[] = [];
  for (const { id } of ids) rows.push(await getReceipt(db, id)); // one connection: one query at a time
  return { rows, total, page: at };
}

const OLDER = 30;
/** The invoices with the text in their number, supplier or goods: their ids, and the rows of those the overview no longer holds (closed longer than 90 days ago). */
export async function findInvoices(db: pg.ClientBase, branches: string[], text: string, items: string[], known: ReadonlySet<string>): Promise<{ ids: Set<string>; older: OlderInvoice[] }> {
  const ids = (await db.query<{ id: string }>(`select i.id from supplier_invoices i join suppliers s on s.tenant_id = i.tenant_id and s.id = i.supplier_id
    where i.branch_id = any($1::uuid[]) and (strpos(lower(concat_ws(' ', i.number, s.name)), lower($2)) > 0
      or exists (select 1 from supplier_invoice_lines l join supplier_receipts r on r.tenant_id = l.tenant_id and r.id = l.receipt_id join stock_batches b on b.tenant_id = r.tenant_id and b.id = r.batch_id
                  where l.tenant_id = i.tenant_id and l.invoice_id = i.id and b.item_id = any($3::uuid[]))) order by i.recorded_at desc, i.id`, [branches, text, items])).rows.map((r) => r.id);
  const older: OlderInvoice[] = [];
  for (const id of ids.filter((x) => !known.has(x)).slice(0, OLDER)) {
    const x = await getPayable(db, id);
    older.push({ ...x.invoice, branch_id: x.branch.id });
  }
  return { ids: new Set(ids), older };
}

/** The orders of these branches that hold one of the items. */
export const ordersWith = async (db: pg.ClientBase, branches: string[], items: string[]): Promise<Set<string>> => new Set(items.length === 0 ? []
  : (await db.query<{ id: string }>(`select distinct p.id from purchase_orders p join purchase_order_lines l on l.tenant_id = p.tenant_id and l.po_id = p.id where p.branch_id = any($1::uuid[]) and l.item_id = any($2::uuid[]) and l.active`, [branches, items])).rows.map((r) => r.id));
