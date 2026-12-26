// Nomor Akun Akuntan (MF-9, 0562): the number the clinic's bookkeeper gives an account in their own books. Owner and finance keep it; it changes no journal.
import type pg from "pg";
import { type Json, runCommand } from "../../../lib/command";
import { call } from "../ledger/ledger";

export type AccountNumber = { key: string; label: string; class: "asset" | "liability" | "equity" | "revenue" | "expense"; number: string | null; /** booked in the period asked for */ used: boolean };
export const ACCOUNT_NUMBER = /^[0-9A-Za-z][0-9A-Za-z.-]{0,19}$/;
export const accountNumbers = (db: pg.ClientBase, from: string, to: string) =>
  call(async () => (await db.query(`select ledger_account_numbers_get($1::date, $2::date) as r`, [from, to])).rows[0].r as AccountNumber[]);
/** null takes a number away; accounts left out stay as they are. Answers how many changed. */
export async function setAccountNumbers(db: pg.ClientBase, key: string, numbers: Record<string, string | null>) {
  const out = await call(() => runCommand<number>(db, { command: "ledger_account_numbers_set", key, body: { numbers } as Json }, async (c) =>
    Number((await c.query(`select ledger_account_numbers_set($1::jsonb) as r`, [JSON.stringify(numbers)])).rows[0].r)));
  if (!out.ok) throw out.error;
  return { changed: out.result, replayed: out.replayed };
}
/** Accounts with entries in the period that have no number yet: named before a download. */
export const unnumbered = (rows: AccountNumber[]) => rows.filter((r) => r.used && !r.number);
