// Where a supplier is paid, and the orders that can be paid in advance (GF-9, 0536). Proposed by purchasing, finance, admin pusat or the owner; checked by
// another person of finance, admin pusat or the owner before a transfer uses it. The payment itself is recordPayment (payables.ts).
import type pg from "pg";
import type { PayableBlock } from "./payables/payables";
import { command, read } from "./payables/payables";
import type { supplierAccounts } from "./schema";

export type AccountInput = { bank: string; number: string; holder: string; note?: string | null };
export type SupplierAccount = {
  id: string; supplier_id: string; bank: string; number: string; holder: string; note: string | null; state: (typeof supplierAccounts.$inferSelect)["state"]; proposed_at: string; proposed_by: string;
  decided_at: string | null; decided_by: string | null; decide_note: string | null; own: boolean; may_decide: boolean;
};
/** The account in force and the one that waits: of one supplier with every number before it, or of all suppliers. */
export const supplierAccountsOf = (db: pg.ClientBase, supplierId: string | null) => read<SupplierAccount[]>(db, `select supplier_accounts_list($1) as r`, [supplierId]);
export async function proposeAccount(db: pg.ClientBase, key: string, supplierId: string, a: AccountInput) {
  const p = { bank: a.bank, number: a.number, holder: a.holder, ...(a.note ? { note: a.note } : {}) };
  const out = await command<string>(db, "supplier_account_propose", key, { supplier_id: supplierId, account: p }, `select supplier_account_propose($1, $2, $3::jsonb) as r`, [key, supplierId, JSON.stringify(p)]);
  return { accountId: out.result, replayed: out.replayed };
}
export async function decideAccount(db: pg.ClientBase, key: string, accountId: string, action: "approve" | "reject" | "withdraw", note: string | null = null) {
  const out = await command(db, "supplier_account_decide", key, { account_id: accountId, action, note }, `select supplier_account_decide($1, $2, $3) as r`, [accountId, action, note]);
  return { replayed: out.replayed };
}
export type AdvanceOrder = { id: string; number: string; supplier_id: string; supplier_name: string; total: number; left: number; sent_at: string; blocked: PayableBlock | null };
/** The sent orders of a branch with goods still to come; left: what can still be paid in advance. */
export const advanceOrders = (db: pg.ClientBase, branchId: string | null) => read<AdvanceOrder[]>(db, `select supplier_advance_orders($1) as r`, [branchId]);
