// Points and doses of a treatment (Titik dan dosis yang dikerjakan): their shape, totals and the comparison with the material counted. Pure, used by server
// and browser. Doses are integer micro-units, so no float is added up. The comparison only speaks: it never blocks and never moves stock.
export type Point = { template: string; x: number; y: number; label: string; dose_micro: number; dose_unit: string; item_id?: string; name?: string };
export type Total = { item_id?: string; name?: string; unit: string; micro: number; points: number };
export type Used = { item_id: string; unit: string; amount: number };

/** Micro-units as a plain decimal (2500000 -> 2.5), without a float. */
export const doseDecimal = (micro: number) => `${Math.trunc(micro / 1_000_000)}.${String(micro % 1_000_000).padStart(6, "0")}`.replace(/\.?0+$/, "");

export function pointTotals(points: Point[]): Total[] {
  const sums = new Map<string, Total>();
  for (const p of points) {
    const k = `${p.item_id ?? ""}:${p.dose_unit}`;
    const t = sums.get(k) ?? { item_id: p.item_id, name: p.name, unit: p.dose_unit, micro: 0, points: 0 };
    sums.set(k, { ...t, micro: t.micro + p.dose_micro, points: t.points + 1 });
  }
  return [...sums.values()];
}

// The units a stock item may be kept in that mean the same as a dose unit; any other (vial, pcs) cannot be compared.
const SAME: Record<string, string> = { unit: "unit", units: "unit", u: "unit", iu: "unit", ml: "ml", mg: "mg", cm2: "cm2", helai: "helai" };
/** The products whose points add up to another amount than the material counted, both in micro-units. A unit that cannot be compared is left out.
 *  Points without a product name belong to the one material of that unit no named point claims; with two of them nobody can tell, so nothing is said. */
export function materialGaps(points: Point[], used: Used[]): (Total & { used: number })[] {
  const totals = pointTotals(points);
  return totals.flatMap((t) => {
    const comparable = used.filter((u) => SAME[u.unit.toLowerCase()] === t.unit);
    const free = new Set(comparable.map((u) => u.item_id).filter((id) => !totals.some((x) => x.item_id === id)));
    const item = t.item_id ?? (free.size === 1 ? [...free][0] : undefined);
    const same = comparable.filter((u) => u.item_id === item);
    if (!item || same.length === 0) return [];
    const counted = same.reduce((n, u) => n + Math.round(u.amount * 1_000_000), 0);
    return counted === t.micro ? [] : [{ ...t, item_id: item, used: counted }];
  });
}
