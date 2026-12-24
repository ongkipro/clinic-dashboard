import type { DISCOUNT_REASONS } from "../schema";

// Why a line is discounted by hand (P06, 0259; rulebook 23 and 39). Pure: the Kasir form imports it.
// The database holds the same words (discount_reason_label) for the approval; tests/cashier/discount-reasons.test.ts keeps them equal. Only the first three
// may take the whole price: a first touch-up is decided by a manager, a gift and staff or family always by the owner.
export type DiscountReason = (typeof DISCOUNT_REASONS)[number];
export const REASON_LABEL: Record<DiscountReason, string> = {
  touch_up: "Touch-up atau ulang", hadiah: "Hadiah", staf: "Staf atau keluarga", layanan: "Pelayanan kurang baik", setia: "Pasien langganan", janji_harga: "Harga yang sudah dijanjikan", lain: "Alasan lain",
};
export const FULL_REASONS: readonly DiscountReason[] = ["touch_up", "hadiah", "staf"];
export const isReason = (x: string): x is DiscountReason => Object.hasOwn(REASON_LABEL, x);

// touch_up names the paid line it repeats; waiveFee: a gift that also covers the consultation. `whyFields`: as invoice_issue reads them on a line.
export type DiscountWhy = { reason: DiscountReason; note?: string; originalLineId?: string; waiveFee?: boolean };
export const whyFields = (w: DiscountWhy | undefined) => !w ? {} : {
  discount_reason: w.reason, ...(w.note ? { discount_note: w.note } : {}), ...(w.originalLineId ? { original_line_id: w.originalLineId } : {}), ...(w.waiveFee ? { waive_fee: true } : {}),
};
