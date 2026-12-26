// The conditions of a promo code in words (q-market-2). No server code: the Kasir form shows the same line as the lists.
export type PayWith = "edc" | "qris" | "voucher"; // voucher (MF-6): of the platform in pay_bank
export type PromoConditions = { min_spend: number | null; pay_method: PayWith | null; pay_bank: string | null; birthday_month: boolean } & Partial<PromoForms>;
// 0501: days (ISO, 1 = Monday) and hours in branch time, the first time, another item on the bill, a number of treatments; with_items: their names
export type PromoForms = { on_days: number[]; from_time: string | null; to_time: string | null; first_time: boolean; min_items: number | null; with_item_ids: string[]; with_items: string[] | null };
export type PromoKind = "percent" | "rupiah" | "price";
export type PromoValue = { discount_kind: PromoKind; discount_value: number; max_discount: number | null; cap_pct?: number | null };
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(Number(n))}`;

export const payWith = (t: Pick<PromoConditions, "pay_method" | "pay_bank">) => (t.pay_method === "edc" ? `EDC${t.pay_bank ? ` ${t.pay_bank}` : ""}` : t.pay_method === "qris" ? "QRIS" : t.pay_method === "voucher" ? `voucher ${t.pay_bank}` : "");
export const promoValue = (v: PromoValue) => (v.discount_kind === "price" ? `Harga promo ${rp(v.discount_value)}`
  : v.discount_kind === "percent" ? `${Number(v.discount_value)}%${v.max_discount ? `, paling banyak ${rp(v.max_discount)}` : ""}` : `${rp(v.discount_value)}${v.cap_pct ? `, paling banyak ${v.cap_pct}% dari harga` : ""}`);
export const DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"] as const;
// "Senin sampai Rabu", "Selasa dan Kamis": days in a row are said as one
export function dayWords(days: readonly number[]): string {
  const d = [...days].sort((a, b) => a - b);
  if (d.length > 2 && d[d.length - 1] - d[0] === d.length - 1) return `${DAYS[d[0] - 1]} sampai ${DAYS[d[d.length - 1] - 1]}`;
  return listed(d.map((x) => DAYS[x - 1]), "dan");
}
const listed = (xs: readonly string[], word: string) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${word} ${xs[xs.length - 1]}`);
const clock = (t: string) => t.slice(0, 5).replace(":", ".");
export const promoWhen = (t: Partial<PromoForms>) => [t.on_days?.length ? dayWords(t.on_days) : "", t.from_time && t.to_time ? `jam ${clock(t.from_time)}–${clock(t.to_time)}` : ""].filter(Boolean).join(", ");
export const promoWith = (names: readonly string[] | null | undefined) => (names?.length ? (names.length > 3 ? `${names.slice(0, 3).join(", ")}, atau ${names.length - 3} item lain` : listed(names, "atau")) : "item tertentu");
export const promoConditions = (t: PromoConditions): string[] => [
  t.min_spend ? `tagihan minimum ${rp(t.min_spend)}` : "",
  t.pay_method ? `bayar dengan ${payWith(t)}` : "",
  t.birthday_month ? "hanya di bulan ulang tahun" : "",
  promoWhen(t) ? `hanya ${promoWhen(t)}` : "",
  t.first_time ? "hanya pertama kali di klinik ini" : "",
  t.with_item_ids?.length ? `bersama ${promoWith(t.with_items)}` : "",
  t.min_items ? `minimal ${t.min_items} tindakan di tagihan` : "",
].filter(Boolean);
