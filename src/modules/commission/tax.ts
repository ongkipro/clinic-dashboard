// PPh 21 on commission for somebody who is not an employee (T1, 0349; PMK 168/2023 Pasal 12, 15, 16; UU PPh Pasal 17(1)a), counted for the page while finance
// types. The database counts it again when the batch is paid (income_tax_on); tests/commission/tax-proposal.test.ts holds both to the same amounts.
export type TaxRule = { version: string; from: string; base_percent: number; source: string; steps: { percent: number; up_to: number | null }[] };

/** The tax on one month's gross: each step of the rates over base_percent of it, whole rupiah. */
export function incomeTax(gross: number, r: TaxRule): number {
  const base = Math.floor((gross * r.base_percent) / 100);
  let low = 0, sum = 0;
  for (const s of r.steps) {
    const top = s.up_to === null ? base : Math.min(base, Number(s.up_to));
    if (top > low) sum += (top - low) * s.percent;
    if (s.up_to === null || base <= Number(s.up_to)) break;
    low = Number(s.up_to);
  }
  return Math.floor(sum / 100);
}
/** What this payment adds to the tax of the month: earlier payments of the same month count together, the year does not. */
export const proposedTax = (gross: number, before: number, r: TaxRule) => incomeTax(before + gross, r) - incomeTax(before, r);
