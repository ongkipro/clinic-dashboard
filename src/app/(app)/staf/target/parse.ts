import { rupiahOf } from "../../../../modules/settings/spec";

// "Rp1.500.000" / "1.500.000" / "1500000" → 1500000 (integer rupiah); anything else → NaN (HYG-NAV-1).
export function parseRupiah(s: string): number {
  const v = rupiahOf(s);
  return Number.isSafeInteger(v) && v >= 0 ? v : Number.NaN;
}
