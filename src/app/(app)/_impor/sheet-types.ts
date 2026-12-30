// Spreadsheet import (Katalog & Harga, Stok Awal; GAP-07): the action states and the Indonesian copy shared by both screens.
// No server imports: used by the server actions and the client view.
import type { CatalogPlan } from "../../../modules/import/catalog-import";
import type { SheetIssue } from "../../../modules/import/sheet";
import type { StockPlan } from "../../../modules/import/stock-opening";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";

export type SheetDryState = { n?: number; error?: string; issues?: SheetIssue[]; catalog?: CatalogPlan; stock?: StockPlan };
// keep: an unknown outcome; the apply form keeps its idempotency key so a resend replays instead of importing twice.
export type SheetApplyState = { n?: number; error?: string; ok?: string; issues?: SheetIssue[]; keep?: boolean; link?: { label: string; href: string } }; // link: what is still to do with what came in

export const SHEET_ISSUE_LABEL: Record<string, string> = {
  file_too_large: "Berkas terlalu besar (maksimal 2 MB).",
  duplicate_column: "Ada judul kolom yang sama. Pakai satu kolom untuk setiap judul.",
  unclosed_quote: "Tanda petik belum ditutup. Periksa baris ini lalu simpan ulang berkas.",
  extra_column: "Isian melebihi jumlah kolom. Periksa tanda pemisah atau simpan ulang sebagai CSV.",
  unknown_column: "Judul kolom ini tidak dikenal. Betulkan judulnya menurut Panduan kolom, atau ganti menjadi abaikan bila kolomnya tidak diperlukan.",
  missing_column: "Judul kolom tidak lengkap. Unduh templat dan pakai judul kolomnya.",
  file_empty: "Berkas tidak berisi baris data.",
  too_many_rows: "Lebih dari 2.000 baris. Bagi menjadi beberapa berkas.",
  invalid_kind: "Jenis harus layanan, produk, atau bahan.",
  invalid_code: "Kode 2–32 karakter: huruf, angka, atau tanda hubung.",
  invalid_name: "Nama harus 2–120 huruf.",
  invalid_tax_category: "Kategori pajak tidak dikenal (jasa medis, jasa kena pajak, barang kena pajak, bukan objek pajak).",
  invalid_tax_basis: "Dasar pajak harus 3–300 huruf.",
  invalid_amount: "Harga normal harus rupiah bulat: angka saja, titik hanya pemisah ribuan (350.000); tanpa koma atau desimal.",
  invalid_branch_price: "Isi kode cabang dan harga cabang bersama; harga cabang minimal Rp1, rupiah bulat.",
  conflicting_item_rows: "Kode ini sudah ada di baris lain dengan jenis, nama, pajak, atau harga normal berbeda.",
  duplicate_branch_price: "Harga cabang ini sudah ada di baris lain untuk kode yang sama.",
  no_active_version: "Item dengan kode ini belum aktif. Selesaikan dulu di Katalog.",
  kind_mismatch: "Kode ini sudah dipakai item dengan jenis lain.",
  review_pending: "Perubahan item ini masih menunggu review. Tunggu keputusannya dulu.",
  missing_tax: "Item baru wajib punya kategori pajak dan dasar pajak.",
  unknown_branch_code: "Kode cabang tidak dikenal di klinik ini.",
  material_no_branch_price: "Bahan (BHP) tidak punya harga cabang.",
  price_owner_only: "Hanya Owner yang dapat mengubah harga cabang. Kosongkan kolom harga cabang, atau minta Owner mengimpor.",
  invalid_batch_no: "Nomor batch: huruf, angka, titik, garis miring, atau tanda hubung.",
  invalid_expiry: "Tanggal kedaluwarsa belum benar (TTTT-BB-HH atau HH/BB/TTTT).",
  invalid_quantity: "Jumlah harus lebih dari 0 dalam satuan pakai: angka bulat, titik hanya pemisah ribuan (1.000 = seribu).",
  fractional_quantity: "Jumlah pecahan (mis. ml) dicatat lewat Stok awal manual.",
  bad_encoding: "Berkas bukan UTF-8: huruf seperti é atau ñ rusak. Simpan ulang sebagai \"CSV UTF-8\" lalu pilih lagi.",
  plan_changed: "Data sudah berubah sejak uji coba. Jalankan uji coba lagi.",
  invalid_unit_cost: "Harga pokok satuan harus rupiah bulat: angka saja, titik hanya pemisah ribuan (92.000); tanpa koma atau desimal.",
  invalid_unit: "Satuan pakai belum benar (misalnya ml, U, pcs).",
  duplicate_batch_row: "Batch yang sama (kode, nomor batch, kedaluwarsa) sudah ada di baris lain.",
  opening_closed: "Cabang ini sudah punya mutasi stok selain stok awal (penjualan, pemakaian, transfer, hitung, atau penerimaan). Stok awal tidak bisa diimpor lagi; pakai Hitung Stok untuk koreksi.",
  batch_exists: "Batch ini sudah ada di cabang ini (mungkin dari impor sebelumnya). Hapus barisnya; tambahan stok batch itu lewat Terima Stok.",
  expired: "Batch sudah kedaluwarsa dan tidak dapat diterima.",
  recalled: "Batch ini sudah ditarik dan tidak dapat diterima lagi.",
  item_inactive: "Item ini nonaktif di Master Item.",
  "the item is inactive": "Item ini nonaktif di Master Item.",
  unit_mismatch: "Satuan berbeda dari satuan item di Master Item (atau di baris lain).",
  unknown_item: "Kode tidak ditemukan sebagai produk atau bahan aktif di katalog.",
  unit_required: "Item ini belum ada di Master Item: isi kolom satuan supaya item ditambahkan.",
  catalog_review_pending: "Perubahan item ini masih menunggu review. Tunggu keputusannya dulu.",
  delegation_floor: "Staf & Delegasi item ini tidak lagi sesuai batas hukum. Ubah di Master Layanan.",
};

// A refusal at apply time: the reason (issue code or the database's reason) if worded, else the error code.
const CODE_LABEL: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan impor ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di klinik atau cabang ini. Jalankan uji coba lagi.",
  ERR_VERSION_CONFLICT: "Data sudah berubah sejak uji coba. Jalankan uji coba lagi.",
  ERR_INVALID_INPUT: "Ada nilai yang belum benar. Jalankan uji coba lagi.",
  ERR_STOCK_UNFIT: "Batch kedaluwarsa atau ditarik.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
};
export function applyRefusal(code: string, rowNo: number, reason?: string): string {
  const text = (reason && SHEET_ISSUE_LABEL[reason]) || CODE_LABEL[code] || CODE_LABEL.ERR_INVALID_INPUT;
  return rowNo > 0 ? `Baris ${rowNo}: ${text} Tidak ada yang diimpor.` : `${text} Tidak ada yang diimpor.`;
}
