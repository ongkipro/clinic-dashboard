// What a card or paylater payment says about itself (q-market-3, q-market-4; the database repeats these lists in migration tender_details:
// card_instalment_months, paylater_providers, tender_refusal). Pure, so the forms and the tests read the same values.
export const INSTALMENT_MONTHS = ["3", "6", "12"] as const;
export const PAYLATER_PROVIDERS = ["Indodana", "Kredivo", "Atome", "Akulaku"] as const;
export const PAYLATER_REF = /^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$/;

/** The instalment a form sent, only when it can be true: a credit card in the EDC and one of the three terms. */
export const instalmentOf = (method: string, cardType: string, months: string) =>
  method === "edc" && cardType === "Kredit" && (INSTALMENT_MONTHS as readonly string[]).includes(months) ? months : undefined;
/** The card part of the small forms (DP, Isi Saldo, piutang). */
export const cardDetails = (method: string, cardType: string, months: string): Record<string, string> => {
  const m = instalmentOf(method, cardType, months);
  return method === "edc" && (cardType === "Debit" || cardType === "Kredit") ? { card_type: cardType, ...(m ? { instalment_months: m } : {}) } : {};
};
/** " (cicilan kartu 6 bulan)" or " Kredivo", beside the method on a receipt row. */
export const tenderNote = (p: { instalment_months?: string | null; provider?: string | null }) =>
  p.instalment_months ? ` (cicilan kartu ${p.instalment_months} bulan)` : p.provider ? ` ${p.provider}` : "";
