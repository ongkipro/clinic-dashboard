// What a card or paylater payment says about itself (q-market-3, q-market-4; the database repeats these lists in migration tender_details:
// card_instalment_months, paylater_providers, tender_refusal). Pure, so the forms and the tests read the same values.
export const INSTALMENT_MONTHS = ["3", "6", "12"] as const;
export const PAYLATER_PROVIDERS = ["Indodana", "Kredivo", "Atome", "Akulaku"] as const;
export const PAYLATER_REF = /^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$/;

// MF-6 (0529 tender_refusal): the code on the voucher of a platform, as the patient shows it
export const VOUCHER_CODE = PAYLATER_REF;

/** The instalment a form sent, only when it can be true: a credit card in the EDC and one of the three terms. */
export const instalmentOf = (method: string, cardType: string, months: string) =>
  method === "edc" && cardType === "Kredit" && (INSTALMENT_MONTHS as readonly string[]).includes(months) ? months : undefined;
/** The card part of the small forms (DP, Isi Saldo, piutang). */
export const cardDetails = (method: string, cardType: string, months: string): Record<string, string> => {
  const m = instalmentOf(method, cardType, months);
  return method === "edc" && (cardType === "Debit" || cardType === "Kredit") ? { card_type: cardType, ...(m ? { instalment_months: m } : {}) } : {};
};
export const QRIS_REF = /^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$/; // the RRN or transaction id of the merchant app (payment_receive, 0161)
/** The details of a QRIS or paylater tender of a small form, or what is wrong with them. Null: another method, nothing to add. */
export function referenceDetails(method: string, provider: string, reference: string): { details: Record<string, string> } | { refusal: "qris_reference" | "paylater_reference" | "paylater_provider" } | null {
  const ref = reference.replace(/\s+/g, "");
  if (method === "qris_manual") return QRIS_REF.test(ref) ? { details: { reference: ref } } : { refusal: "qris_reference" };
  if (method !== "paylater") return null;
  if (!(PAYLATER_PROVIDERS as readonly string[]).includes(provider)) return { refusal: "paylater_provider" };
  return PAYLATER_REF.test(ref) ? { details: { provider, reference: ref } } : { refusal: "paylater_reference" };
}
/** " (cicilan kartu 6 bulan)" or " Kredivo", beside the method on a receipt row. */
export const tenderNote = (p: { instalment_months?: string | null; provider?: string | null }) =>
  p.instalment_months ? ` (cicilan kartu ${p.instalment_months} bulan)` : p.provider ? ` ${p.provider}` : "";
