import type { DISCOUNT_REASONS } from "../schema";

// Why a line is discounted by hand (P06, 0259; rulebook 23 and 39). Pure: the Kasir form imports it.
// The database holds the same words (discount_reason_label) for the approval; tests/cashier/discount-reasons.test.ts keeps them equal. Those of FULL_REASONS
// may take the whole price: a first touch-up is decided by a manager, a gift, staff or family and work for content always by the owner.
export type DiscountReason = (typeof DISCOUNT_REASONS)[number];
export const REASON_LABEL: Record<DiscountReason, string> = {
  touch_up: "Touch-up atau ulang", hadiah: "Hadiah", staf: "Staf atau keluarga", layanan: "Pelayanan kurang baik", setia: "Pasien langganan", janji_harga: "Harga yang sudah dijanjikan", konten: "Kerja sama konten", lain: "Alasan lain",
};
export const FULL_REASONS: readonly DiscountReason[] = ["touch_up", "hadiah", "staf", "konten"];
export const isReason = (x: string): x is DiscountReason => Object.hasOwn(REASON_LABEL, x);

// touch_up names the paid line it repeats; personCode: the promo code of the person who makes the content; waiveFee: a gift that also covers the consultation. `whyFields`: as invoice_issue reads them on a line.
export type DiscountWhy = { reason: DiscountReason; note?: string; originalLineId?: string; waiveFee?: boolean; personCode?: string };
export const whyFields = (w: DiscountWhy | undefined) => !w ? {} : {
  discount_reason: w.reason, ...(w.note ? { discount_note: w.note } : {}), ...(w.originalLineId ? { original_line_id: w.originalLineId } : {}), ...(w.waiveFee ? { waive_fee: true } : {}), ...(w.personCode ? { person_code: w.personCode } : {}),
};
