// VAT kept on patient balances (T8, migration 0339): at a PKP the VAT of value that moved to a balance stays paid until that part pays for something
// taxed or the money is paid out. Used for something exempt it waits here for finance: lowered through a corrected return, or taken as a cost.
import type pg from "pg";
import { runCommand } from "../../lib/command";
import { call } from "../accounting/ledger/ledger";

export type BalanceVat = {
  on: boolean; can_decide: boolean; value: number; vat: number;
  pending: { id: string; at: string; branch: string; value: number; vat: number; bill: string | null; kind: string }[];
  decided: { id: string; at: string; decision: "lowered" | "cost"; vat: number; reason: string; by: string }[];
};
export const balanceVat = async (db: pg.ClientBase): Promise<BalanceVat> => (await call(() => db.query<{ r: BalanceVat }>(`select balance_vat_summary() as r`))).rows[0].r;

export const DECISIONS = ["lowered", "cost"] as const;
export async function decideBalanceVat(db: pg.ClientBase, key: string, move: string, decision: (typeof DECISIONS)[number], reason: string) {
  const out = await call(() => runCommand<string>(db, { command: "balance_vat_decide", key, body: { move, decision, reason } },
    async (c) => (await c.query(`select balance_vat_decide($1, $2, $3) as r`, [move, decision, reason])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { id: out.result, replayed: out.replayed };
}

/** The part of one patient's balance whose VAT is already paid (0 for a clinic that is not a PKP). */
export async function vatPaidPart(db: pg.ClientBase, patientId: string): Promise<number> {
  const r = await db.query<{ v: string }>(`select coalesce(sum(m.value), 0) v from balance_vat_moves m join balance_accounts a on a.tenant_id = m.tenant_id and a.id = m.account_id
     where a.patient_id = $1 and m.kind not in ('lowered', 'cost')`, [patientId]);
  return Number(r.rows[0].v);
}
