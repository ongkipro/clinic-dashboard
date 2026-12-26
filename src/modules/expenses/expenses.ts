// Biaya Operasional & Kas Kecil (PR-79, BILL-37, DATA-69; T-084, migration 0100, DEC-097). Server code over the expense definers. An
// expense is recorded by the owner, finance (any branch) or a manager (the active branch); the receipt bytes go to the database only as an
// argument and the idempotent command body names them by checksum (the privacy notice pattern). An unpaid expense creates exactly one
// supplier invoice of kind expense, paid through the supplier payment flow (pembelian); corrections are reversals. Posting is M8.
import { createHash } from "node:crypto";
import type pg from "pg";
import { CommandError, type Json } from "../../lib/command";
import { MAX_BYTES, sniffType } from "../compliance/compliance";
import { refusals } from "../refusals";
import type { CATEGORY_MEANINGS } from "./schema";

export class ExpenseError extends CommandError {}
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);
export const { call, command } = refusals(ExpenseError, KNOWN);

export const EXPENSE_FUNDINGS = ["petty_cash", "cash", "bank", "unpaid"] as const;
export type ExpenseFunding = (typeof EXPENSE_FUNDINGS)[number];
export type CategoryMeaning = (typeof CATEGORY_MEANINGS)[number];
export type ReceiptFile = { fileName: string; content: Buffer };
export type ExpenseInput = {
  categoryId: string; businessDate: string; amount: number; funding: ExpenseFunding; description: string;
  supplierId?: string | null; supplierInvoiceNumber?: string | null; receipt?: ReceiptFile | null;
};
// What expense_record takes, without the category: routine.ts sends the same for one month of a routine cost.
export function expenseArgs(e: Omit<ExpenseInput, "categoryId">) {
  const p: Record<string, Json> = { business_date: e.businessDate, amount: e.amount, funding: e.funding, description: e.description };
  if (e.supplierId) p.supplier_id = e.supplierId;
  if (e.supplierInvoiceNumber) p.supplier_invoice_number = e.supplierInvoiceNumber;
  let bytes: Buffer | null = null;
  if (e.receipt) {
    if (e.receipt.content.length === 0 || e.receipt.content.length > MAX_BYTES) throw new ExpenseError("ERR_INVALID_INPUT", "receipt");
    const type = sniffType(e.receipt.content);
    if (!type) throw new ExpenseError("ERR_INVALID_INPUT", "receipt");
    bytes = e.receipt.content;
    p.receipt_file_name = e.receipt.fileName.replace(/[/\\]/g, "_").trim().slice(0, 200) || "bukti";
    p.receipt_media_type = type;
    p.receipt_size = bytes.length;
    p.receipt_sha256 = createHash("sha256").update(bytes).digest("hex");
  }
  return { p, bytes };
}
export async function recordExpense(db: pg.ClientBase, key: string, branchId: string | null, e: ExpenseInput) {
  const args = expenseArgs(e);
  const p: Record<string, Json> = { category_id: e.categoryId, ...args.p };
  const out = await command<string>(db, "expense_record", key, { branch_id: branchId, expense: p },
    `select expense_record($1, $2, $3::jsonb, $4) as r`, [key, branchId, JSON.stringify(p), args.bytes]);
  return { expenseId: out.result, replayed: out.replayed };
}
export async function reverseExpense(db: pg.ClientBase, key: string, expenseId: string, reason: string) {
  await command<null>(db, "expense_reverse", key, { expense_id: expenseId, reason }, `select expense_reverse($1, $2) as r`, [expenseId, reason]);
}
export async function saveExpenseCategory(db: pg.ClientBase, key: string, categoryId: string | null, c: { name: string; active?: boolean; /** null takes it away, absent leaves it */ meaning?: CategoryMeaning | null }) {
  const p: Record<string, Json> = { name: c.name };
  if (c.active !== undefined) p.active = c.active;
  if (c.meaning !== undefined) p.meaning = c.meaning ?? "";
  const out = await command<string>(db, "expense_category_save", key, { id: categoryId, category: p }, `select expense_category_save($1, $2::jsonb) as r`,
    [categoryId, JSON.stringify(p)]);
  return { categoryId: out.result, replayed: out.replayed };
}

export type ExpenseRow = {
  id: string; business_date: string; branch: { id: string; name: string }; category: { id: string; name: string }; description: string;
  funding: ExpenseFunding; amount: number; state: "recorded" | "reversed"; has_receipt: boolean; receipt_file_name: string | null; receipt_media_type: string | null;
  supplier: { id: string; name: string } | null;
  payable: { invoice_id: string; number: string; state: "open" | "paid" | "reversed"; due_date: string; paid: number; credited: number } | null;
  recorded_at: string; recorded_as: string; recorded_by?: string | null; // by name since 0318
};
export type ExpenseList = {
  role: string; branch_id: string | null; can_record: boolean; can_reverse: boolean; can_categories: boolean;
  categories: { id: string; name: string; active: boolean; meaning?: CategoryMeaning | null }[]; branches: { id: string; name: string }[]; rows: ExpenseRow[];
};
export const listExpenses = (db: pg.ClientBase, o: { branchId?: string | null; from: string; to: string; categoryId?: string | null; funding?: ExpenseFunding | null }) =>
  call(async () => (await db.query(`select expenses_list($1, $2::date, $3::date, $4, $5) as r`,
    [o.branchId ?? null, o.from, o.to, o.categoryId ?? null, o.funding ?? null])).rows[0].r as ExpenseList);
/** Of the same expenses, what the ledger does not have yet (0464): why the page and Buku Besar can differ for a moment. */
export const unpostedExpenses = (db: pg.ClientBase, o: { branchId?: string | null; from: string; to: string; categoryId?: string | null; funding?: ExpenseFunding | null }) =>
  call(async () => (await db.query(`select expenses_unposted($1, $2::date, $3::date, $4, $5) as r`,
    [o.branchId ?? null, o.from, o.to, o.categoryId ?? null, o.funding ?? null])).rows[0].r as { count: number; amount: number });
// One expense by its id: its business date is read under RLS (expenses_read: this tenant, a manager's active branch only), then the list of
// that day decides again. Another tenant's or branch's id, or one that does not exist, is the same "not found".
export async function readExpense(db: pg.ClientBase, expenseId: string): Promise<{ e: ExpenseRow; d: ExpenseList }> {
  const at = (await db.query<{ on: string }>(`select business_date::text as on from expenses where id = $1`, [expenseId])).rows[0]?.on;
  const d = at ? await listExpenses(db, { from: at, to: at }) : null;
  const e = d?.rows.find((x) => x.id === expenseId);
  if (!d || !e) throw new CommandError("ERR_NOT_FOUND");
  return { e, d };
}
export const expenseReceipt = (db: pg.ClientBase, expenseId: string) =>
  call(async () => (await db.query<{ file_name: string; media_type: string; content: Buffer }>(`select * from expense_receipt($1)`, [expenseId])).rows[0]);
export type BranchTotal = { branch_id: string; category_id: string; amount: number };
export const expenseBranchTotals = (db: pg.ClientBase, from: string, to: string) =>
  call(async () => (await db.query(`select expense_branch_totals($1::date, $2::date) as r`, [from, to])).rows[0].r as BranchTotal[]);
