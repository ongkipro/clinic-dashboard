// Racik Persediaan (GF-10): words of the pages and the refusals. Plain, so the form and the server share them.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { FormulaState } from "../../../../modules/inventory/making";

export const TITLE = "Racik Persediaan";
export const MAX_LINES = 20;
export const STATE: Record<FormulaState, { label: string; tone: StatusTone }> = {
  draft: { label: "Draf", tone: "draft" }, released: { label: "Dirilis", tone: "success" }, replaced: { label: "Diganti versi baru", tone: "locked" }, withdrawn: { label: "Ditarik", tone: "neutral" },
};
export const FORMS = ["setengah_padat", "salep_tanpa_air", "kering", "cair", "cair_pengawet"] as const;
export const REASON: Record<string, string> = {
  making_off: "Racik Persediaan sedang tidak aktif. Owner yang menyalakannya.", making_switched: "Sudah diubah oleh orang lain. Muat ulang halaman.",
  formula: "Periksa kembali isian formula.", formula_state: "Formula ini sudah berubah. Muat ulang halaman.", draft_exists: "Barang ini sudah punya draf formula. Lanjutkan draf itu.",
  not_a_compounded_product: "Hasilnya harus barang bergolongan Racikan. Ubah dulu di Golongan Produk.", compounding_form: "Pilih bentuk sediaannya.", fridge_needed: "Sediaan cair tanpa pengawet disimpan di kulkas.",
  use_by_over_form: "Batas pakainya terlalu lama untuk bentuk sediaan ini.", use_by_reason: "Tulis alasannya, 3 sampai 200 huruf, karena lebih lama dari usulan.",
  ingredient: "Periksa bahan dan jumlahnya. Bahan yang dinonaktifkan tidak bisa dipakai.", ingredient_repeated: "Satu bahan cukup ditulis sekali.", ingredient_compounded: "Racikan tidak bisa menjadi bahan racikan lain.",
  ingredient_from_stock: "Minimal satu bahan diambil dari stok.", special_item: "Obat khusus dan toksin tidak bisa menjadi bahan racikan.",
  made_over_plan: "Jumlah jadi tidak boleh lebih dari jumlah yang dibuat.", over_week: "Bersama stok yang ada, jumlah ini lebih dari pemakaian seminggu. Centang bila tetap dibuat.", use_by: "Ada bahan yang kedaluwarsa hari ini atau besok, jadi racikannya tidak sempat dipakai.",
  sipa_missing: "SIPA Anda di cabang ini belum tercatat atau sudah berakhir.", no_pharmacist_here: "Belum ada apoteker dengan SIPA yang berlaku di cabang ini.",
  reason: "Tulis alasannya, 3 sampai 300 huruf.", making: "Periksa kembali jumlah dan depotnya.",
};
/** What the item is measured in, in the words a maker reads: "10 pot". */
export const keeps = (days: number) => `${days} hari setelah dibuat`;
