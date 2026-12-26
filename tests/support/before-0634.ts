import type pg from "pg";

// Runs `f` as the clinic did before 0634: several refunds of one line could wait, and one could be asked while a treatment ran or a bill was open. Rows like that still exist.
export async function before0634<T>(admin: pg.Client, f: () => Promise<T>): Promise<T> {
  await admin.query(`alter table refunds disable trigger refunds_alone; alter table invoice_lines disable trigger invoice_lines_rebill`);
  try { return await f(); } finally { await admin.query(`alter table refunds enable always trigger refunds_alone; alter table invoice_lines enable always trigger invoice_lines_rebill`); }
}
