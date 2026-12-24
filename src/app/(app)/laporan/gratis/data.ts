// Tindakan & Produk Gratis (P06, rulebook 23): what the clinic gave away in a period, for the owner and the auditor. No patient identity; the bill is a link.
import type pg from "pg";
import { type FreeWorkRow, freeWork } from "../../../../modules/cashier/discounts/free-work";
import type { DiscountReason } from "../../../../modules/cashier/discounts/reasons";
import { REASON_LABEL } from "../../../../modules/cashier/discounts/reasons";
import type { AtribusiFilters } from "../atribusi/data";

export type FreeRow = FreeWorkRow;
export type Group = { key: string; label: string; count: number; value: number };
export const KIND: Record<DiscountReason | "perawatan", string> = { ...REASON_LABEL, perawatan: "Perawatan lanjutan keluhan" };

// Largest value first; rows without a known price count in the number only.
export function groups(rows: FreeRow[], of: (r: FreeRow) => [string, string]): Group[] {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const [key, label] = of(r);
    const g = m.get(key) ?? { key, label, count: 0, value: 0 };
    m.set(key, { ...g, count: g.count + 1, value: g.value + Number(r.value ?? 0) });
  }
  return [...m.values()].sort((a, b) => b.value - a.value || b.count - a.count || a.label.localeCompare(b.label));
}
export async function loadFreeWorkIn(db: pg.ClientBase, f: AtribusiFilters) {
  const rows = await freeWork(db, f.from, f.to, f.branchId);
  const branches = (await db.query(`select id, name from branches order by name, id`)).rows as { id: string; name: string }[];
  return {
    ...f, branches, rows, value: rows.reduce((t, r) => t + Number(r.value ?? 0), 0),
    byDoctor: groups(rows, (r) => [r.doctor_id ?? "", r.doctor ?? "Tanpa dokter"]), byReason: groups(rows, (r) => [r.reason, KIND[r.reason]]),
  };
}
