// The conditions of a promo code in words (q-market-2). No server code: the Kasir form shows the same line as the lists.
export type PayWith = "edc" | "qris";
export type PromoConditions = { min_spend: number | null; pay_method: PayWith | null; pay_bank: string | null; birthday_month: boolean };
export type PromoValue = { discount_kind: "percent" | "rupiah"; discount_value: number; max_discount: number | null; cap_pct?: number | null };
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(Number(n))}`;

export const payWith = (t: Pick<PromoConditions, "pay_method" | "pay_bank">) => (t.pay_method === "edc" ? `EDC${t.pay_bank ? ` ${t.pay_bank}` : ""}` : t.pay_method === "qris" ? "QRIS" : "");
export const promoValue = (v: PromoValue) =>
  (v.discount_kind === "percent" ? `${Number(v.discount_value)}%${v.max_discount ? `, paling banyak ${rp(v.max_discount)}` : ""}` : `${rp(v.discount_value)}${v.cap_pct ? `, paling banyak ${v.cap_pct}% dari harga` : ""}`);
export const promoConditions = (t: PromoConditions): string[] => [
  t.min_spend ? `belanja minimum ${rp(t.min_spend)}` : "",
  t.pay_method ? `bayar dengan ${payWith(t)}` : "",
  t.birthday_month ? "hanya di bulan ulang tahun" : "",
].filter(Boolean);
