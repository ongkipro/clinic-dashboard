// The DP terms the owner switches on with a name and a date (P08; rulebook DEPOSIT-15 to 18; migrations 0277, 0332; DECIDED-q-privacy 2). Until then SET-10
// cannot switch DP on for real patients and the database treats it as off; copies with synthetic data may practise. Nothing recorded = nothing is forfeited.
// The variant with a forfeit also needs the clinic's own legal adviser and the warning read. The text itself is deposit_terms_template: another wording is
// another version there and is switched on again; a booking keeps the text it was made under.
import type pg from "pg";
import { runCommand, type Json } from "../../../lib/command";
import { call } from "./deposits";

export type LegalRow = {
  id: string; kind: "approved" | "withdrawn"; approved_on: string; responsible: string | null; lawyer: string | null; reference: string | null; terms_version: number; forfeits: boolean; max_amount: number;
  at: string; by: string;
};
export type DepositLegal = {
  version: number; practice: boolean; approved: boolean; forfeits: boolean | null; max_amount: number | null; responsible: string | null; approved_on: string | null; switched_on: boolean; cutoff_hours: number;
  plain: string; forfeit: string; highest_dp: number | null; history: LegalRow[];
};
export const depositLegal = (db: pg.ClientBase) => call(async () => (await db.query(`select deposit_legal_get() as r`)).rows[0].r as DepositLegal);

type Activation = { kind: "approved"; approvedOn: string; responsible: string; termsVersion: number; maxAmount: number };
export type LegalAnswer =
  | (Activation & { forfeits: false })
  | (Activation & { forfeits: true; lawyer: string; reference?: string; warned: boolean })
  | { kind: "withdrawn"; approvedOn: string; responsible: string };
// No go-live check, as for a setting: the record holds no patient data and has to be there before the clinic goes live.
export async function recordDepositLegal(db: pg.ClientBase, key: string, x: LegalAnswer) {
  const p: Record<string, Json> = {
    kind: x.kind, approved_on: x.approvedOn, responsible: x.responsible,
    ...(x.kind === "approved" ? { terms_version: x.termsVersion, forfeits: x.forfeits, max_amount: x.maxAmount } : {}),
    ...(x.kind === "approved" && x.forfeits ? { lawyer: x.lawyer, warned: x.warned, ...(x.reference ? { reference: x.reference } : {}) } : {}),
  };
  const out = await call(() => runCommand<{ id: string; kind: string }>(db, { command: "deposit_legal_record", key, body: { answer: p } },
    async (c) => (await c.query(`select deposit_legal_record($1, $2::jsonb) as r`, [key, JSON.stringify(p)])).rows[0].r));
  if (!out.ok) throw out.error;
  return out.result as { id: string; kind: string };
}
