// How long the money on patients' balances has been there (T10, 0352): a balance never lapses, so this only tells the owner and finance whom to remind.
import type pg from "pg";
import { call } from "../accounting/ledger/ledger";

export type BalanceAge = {
  total: number; ages: { age: "y0" | "y1" | "y2"; amount: number; patients: number }[];
  old_patients: { patient_id: string; name: string; mrn: string; amount: number; since: string }[] | null; // the owner only, oldest first, at most 50
};
export const balanceAge = async (db: pg.ClientBase): Promise<BalanceAge> => (await call(() => db.query<{ r: BalanceAge }>(`select balance_age() as r`))).rows[0].r;
