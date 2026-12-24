// Komisi Saya: the month's rows per invoice, in the order the reader gives them. Pure; no figure is computed anew except the sum of a
// group with more than one row.
import type { MineRow } from "../../../../modules/commission/commission";

export type InvoiceGroup = { key: string; invoice: string | null; rows: MineRow[]; total: number; branch: string | null; at: string | null };

export function perInvoice(rows: readonly MineRow[], day: (at: string) => string): InvoiceGroup[] {
  const by = new Map<string, MineRow[]>();
  // A row without an invoice stands alone: two of them have nothing in common.
  for (const r of rows) by.set(r.invoice ?? r.id, [...(by.get(r.invoice ?? r.id) ?? []), r]);
  const same = (xs: (string | null)[]) => (new Set(xs).size === 1 ? xs[0] : null);
  return [...by].map(([key, g]) => ({
    key, invoice: g[0].invoice, rows: g, total: g.reduce((s, r) => s + Number(r.amount), 0),
    // What every row shares stands once in the heading; null = the rows differ, so each says its own.
    branch: same(g.map((r) => r.branch)), at: same(g.map((r) => day(r.at))),
  }));
}
