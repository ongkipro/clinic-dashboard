// Words of the BC's answers at Diskusi Pilihan (N01, 17:120, 17:341). A plain module: the server page, the actions and the client forms read it.
// The reasons are the fixed words of visit_no_purchases (0215); the labels may change, the stored words stay.
import type { NoPurchaseReason } from "../../../modules/pharmacy/choices";

export const NO_PURCHASE_LABEL: Record<NoPurchaseReason, string> = {
  price: "Harga belum cocok", thinking: "Masih pikir-pikir", family: "Mau bicara dengan keluarga dulu", time: "Waktunya belum pas",
  consultation_only: "Hanya ingin konsultasi", other: "Alasan lain", not_said: "Tidak disebutkan",
};
export const NO_PURCHASE_ORDER = Object.keys(NO_PURCHASE_LABEL) as NoPurchaseReason[];
export const isReason = (x: string): x is NoPurchaseReason => Object.hasOwn(NO_PURCHASE_LABEL, x);
