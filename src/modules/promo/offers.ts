// The codes that run at a branch today, the codes of a bill that wait for their own payment, and taking a code off (q-market-2, 0327).
// The database decides who reads and writes; a bill is never priced here.
import type pg from "pg";
import { runCommand } from "../../lib/command";
import { call } from "../cashier/kasir/kasir";
import type { PayWith, PromoConditions, PromoValue } from "./terms";

// refusal: why this patient cannot use it (only with a patient); left: uses that remain
export type PromoOffer = PromoConditions & PromoValue & {
  code: string; voucher?: boolean; /* a voucher of this patient (0342) */ left: number; valid_to: string; per_patient_limit: number | null; item_ids: string[]; items: string[] | null; refusal: string | null;
};
// a database without 0327 has no offers
const ready = async (db: pg.ClientBase) => Boolean((await db.query<{ t: string | null }>(`select to_regprocedure('public.promo_offers(uuid,uuid)') as t`)).rows[0].t);
export const promoOffers = async (db: pg.ClientBase, branchId: string, patientId: string | null = null): Promise<PromoOffer[]> =>
  (await ready(db)) ? call(async () => (await db.query<{ r: PromoOffer[] }>(`select promo_offers($1, $2) as r`, [branchId, patientId])).rows[0].r) : [];

export type PromoItem = { id: string; name: string; kind: "service" | "product" | "package" };
export const promoItems = (db: pg.ClientBase) => call(async () => (await db.query<{ r: PromoItem[] }>(`select promo_items() as r`)).rows[0].r);

// amount: the least that one payment of this kind must be
export type PromoDue = { line_id: string; code: string; pay_method: PayWith; pay_bank: string | null; amount: number };
export const promoBillTerms = async (db: pg.ClientBase, invoiceId: string): Promise<PromoDue[]> =>
  (await ready(db)) ? call(async () => (await db.query<{ r: PromoDue[] }>(`select promo_bill_terms($1) as r`, [invoiceId])).rows[0].r) : [];

export type TakenOff = { invoice_id: string; outstanding: number };
export async function takeOffPromo(db: pg.ClientBase, key: string, lineId: string): Promise<TakenOff> {
  const out = await call(() => runCommand<TakenOff>(db, { command: "promo_take_off", key, body: { line_id: lineId } },
    async (c) => (await c.query(`select promo_take_off($1) as r`, [lineId])).rows[0].r as TakenOff));
  if (!out.ok) throw out.error;
  return out.result;
}
