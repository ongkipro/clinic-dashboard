// The bank beside the books (P13, owner question 23) and the payouts on Mutasi (N10 point 2; migration 0273). Finance types the closing balance of each
// account once a month; nothing is read from a bank. A correction is a new line with a note. The owner and the auditor read.
import type pg from "pg";
import { isCalendarDate, type SettlementMethod } from "../subledgers/subledgers";
import { call, CashError, command, isRupiah } from "./cash";

export async function saveBankAccount(db: pg.ClientBase, key: string, a: { name: string; last4: string }) {
  const out = await command<string>(db, "bank_account_save", key, { name: a.name, last4: a.last4 }, `select bank_account_save($1, $2, $3) as r`, [key, a.name, a.last4]);
  return { accountId: out.result, replayed: out.replayed };
}
export const closeBankAccount = (db: pg.ClientBase, key: string, accountId: string) =>
  command<null>(db, "bank_account_close", key, { account_id: accountId }, `select null as r from bank_account_close($1)`, [accountId]);
export async function saveBankBalance(db: pg.ClientBase, key: string, b: { accountId: string; month: string; balance: number; note?: string | null }) {
  if (!isRupiah(b.balance)) throw new CashError("ERR_INVALID_INPUT", "balance");
  const out = await command<string>(db, "bank_balance_record", key, { account_id: b.accountId, month: b.month, balance: b.balance, note: b.note ?? null },
    `select bank_balance_record($1, $2, $3, $4, $5) as r`, [key, b.accountId, b.month, b.balance, b.note ?? null]);
  return { balanceId: out.result, replayed: out.replayed };
}
/** `typed` and `difference` are null until every open account has a balance; `book` is null for a month before the official books. */
export type BankCompare = {
  role: string; month: string; official: boolean; typed: number | null; book: number | null; difference: number | null; typed_change: number | null; book_change: number | null;
  transit: number; gateway: number; waiting: number;
  accounts: { id: string; name: string; last4: string; closed: boolean; balance: number | null; before: number | null; recorded_at: string | null; by: string | null; versions: number; note: string | null }[];
};
export const bankCompare = (db: pg.ClientBase, month: string) => call(async () => (await db.query(`select bank_compare($1) as r`, [month])).rows[0].r as BankCompare);

export type SettlementDesk = {
  rows: { id: string; branch_id: string; method: SettlementMethod; day: string; gross: number; received: number; fee: number; reference: string;
    reversed_at: string | null; reverse_reason: string | null; reversed_by: string | null; locked: boolean }[]; // taken back: the row stays; locked: the month it was booked in is closed
  split?: { branch_id: string; method: "edc" | "paylater" | "voucher"; label: string; count: number; amount: number }[]; // the period's card instalments ("6") and paylater providers ("Kredivo")
  open: { branch_id: string; method: SettlementMethod; amount: number }[]; // what a provider still has to pay, as of today
};
export const settlementDesk = (db: pg.ClientBase, o: { from: string; to: string; branchId: string | null }) => {
  if (!isCalendarDate(o.from) || !isCalendarDate(o.to)) throw new CashError("ERR_INVALID_INPUT", "period");
  return call(async () => (await db.query(`select gateway_settlement_desk($1::date, $2::date, $3) as r`, [o.from, o.to, o.branchId])).rows[0].r as SettlementDesk);
};
