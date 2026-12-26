"use server";
// Pembelian actions (UX-52; T-066 / T-067): Pemasok, PO (simpan, kirim, batal), Terima Barang, Retur, Transfer
// (kirim, terima, batal, selisih), Faktur, Bayar, Nota Kredit (catat, terapkan). Each refuses a form rendered in another
// context first (HYG-009 B2-1), carries the form's idempotency key (rotated after a database answer, kept after an unknown
// outcome or a refusal before the database call: n), and lets the database decide authority and validity.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { BRANCH_CLOSED, CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { cancelApproval } from "../../../modules/approvals/approvals";
import { linkRequest } from "../../../modules/inventory/requests";
import { cancelTransfer, refusedLines, sendToBranch } from "../../../modules/inventory/depots/depots";
import { type Bearer, decideDifference, disposeDamaged, moveLoss, noteRequest, receiveChecked, releaseDamaged, type RequestInput, type Shortage } from "../../../modules/inventory/transfers/transfers";
import { packLine } from "../../../modules/inventory/pack";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import {
  allocatePayment, applyCredit, cancelPurchaseOrder, closePurchaseOrder, getPurchaseOrder, PayablesError, recordCreditNote, recordInvoice, recordPayment, requestPurchaseOrderApproval, reversePayable, savePurchaseOrder, sendPurchaseOrder, type PaymentMethod, recordCreditRefund, requestWriteOff,
  type PoInput, settledBy, type ReceiptLine,
} from "../../../modules/purchasing/payables/payables";
import { decideAccount, proposeAccount } from "../../../modules/purchasing/accounts";
import {
  addInvoicePaper, askReceiptReview, closeReceiptDraft, getPayable, recordDelegation, recordLicence, revokeDelegation, reverseReceipt, setPurchasingRules, signPurchaseOrder, submitReceipt,
} from "../../../modules/purchasing/rules/rules";
import { recordVatInputCredit } from "../../../modules/accounting/subledgers/subledgers";
import { setSupply } from "../../../modules/inventory/run-out";
import { returnToSupplier, saveSupplier, type ReturnReason } from "../../../modules/purchasing/suppliers/suppliers";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry";
import { RETURN_REASON, SHORTAGE, withOk } from "./labels";
import { percent } from "./po/[id]/ubah/model";
import { refusedText, STOCK_REFUSED } from "../stok/labels";
import { QTY_HINT, qtyField } from "../../../modules/import/sheet";
import { rupiahOf } from "../../../modules/settings/spec";

// fields: the refused input's name -> its message (FormNotice and Field; the same refusal, located)
export type BuyFormState = { error?: string; ok?: string; n?: number; id?: string; fields?: Record<string, string> };

const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^\d{1,15}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan aksi pembelian ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data ini baru saja berubah. Muat ulang halaman, lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_STOCK_UNFIT: "Batch kedaluwarsa, ditahan, atau ditarik.",
  ERR_STOCK_INSUFFICIENT: "Stok tidak cukup.",
};
const REASON: Record<string, string> = {
  branch_closed: BRANCH_CLOSED,
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  duplicate_name: "Nama pemasok ini sudah ada. Cari dulu di daftar Pemasok, juga yang nonaktif.",
  duplicate_invoice_number: "Nomor faktur sudah ada untuk pemasok ini.",
  duplicate_credit_note_number: "Nomor nota kredit sudah ada untuk pemasok ini.",
  receipt_already_invoiced: "Sebagian penerimaan sudah masuk faktur lain. Muat ulang halaman.",
  expiry_missing: "Batch tanpa tanggal kedaluwarsa tidak dapat diterima.",
  "a batch without expiry cannot be received": "Batch tanpa tanggal kedaluwarsa tidak dapat diterima.",
  expired: "Batch sudah kedaluwarsa dan tidak dapat diterima.",
  receipt_waits: "Penerimaan untuk PO ini masih menunggu Apoteker. Selesaikan dulu, lalu tutup PO-nya.",
  more_than_ordered: "Jumlah diterima melebihi jumlah di PO.",
  item_not_ordered: "Item ini tidak ada di PO.",
  delivery_note_used: "Surat jalan ini sudah dicatat untuk batch yang sama, jadi belum disimpan lagi. Periksa dulu daftar Penerimaan. Bila barangnya memang datang lagi, beri tanda di nomor suratnya, misalnya tambah -2.",
  "purchase order received": "PO ini sudah lengkap atau sudah ditutup. Muat ulang halaman.",
  "purchase order cancelled": "PO ini sudah dibatalkan. Muat ulang halaman.",
  "purchase order sent": "PO ini sudah dicatat terkirim. Muat ulang halaman.",
  "purchase order partially_received": "Sebagian barang PO ini sudah datang. Muat ulang halaman.",
  empty_purchase_order: "PO belum berisi item.",
  po_owner_approval: "PO ini perlu persetujuan Owner sebelum dikirim. Muat ulang halaman, lalu minta persetujuan.",
  po_already_requested: "Persetujuan untuk PO ini sudah diminta. Muat ulang halaman.",
  po_approval_not_needed: "PO ini tidak perlu persetujuan Owner. Muat ulang halaman, lalu kirim ke pemasok.",
  not_delivered: "Jumlah retur melebihi yang dikirim pemasok ini.",
  nothing_outstanding: "Faktur ini sudah lunas. Muat ulang halaman.",
  invoice_changed: "Sisa faktur ini berubah setelah Anda membukanya, jadi pembayaran belum dicatat. Muat ulang halaman, lalu periksa jumlahnya.",
  advance_above_po: "Jumlahnya melebihi nilai barang PO ini yang belum datang, dikurangi uang muka yang sudah dibayar.",
  po_not_waiting: "PO ini belum dikirim, sudah lengkap, atau sudah ditutup, jadi tidak bisa dibayar di muka. Muat ulang halaman.",
  account_waiting: "Masih ada rekening pemasok ini yang menunggu diperiksa. Selesaikan dulu.",
  account_same: "Ini rekening yang sedang dipakai. Tidak ada yang berubah.",
  account_decided: "Rekening ini sudah diputuskan orang lain. Muat ulang halaman.",
  account_own: "Anda yang mengajukan rekening ini, jadi orang lain yang memeriksanya.",
  account_not_yours: "Hanya yang mengajukan yang dapat menariknya.",
  above_petty: "Jumlahnya melebihi saldo kas kecil cabang ini. Bayar lewat transfer, atau catat dulu pengisian di Kas Kecil.",
  nothing_to_apply: "Tidak ada sisa yang bisa dipakai untuk faktur. Muat ulang halaman.",
  "the supplier is inactive": "Pemasok nonaktif.",
  "the depot is inactive": "Depot nonaktif.",
  source_held: "Batch dalam transfer ini ditahan atau ditarik oleh cabang pengirim setelah dikirim. Jangan dipakai; minta cabang pengirim membatalkan transfer ini.",
  "same branch": "Pilih cabang tujuan yang lain.",
  // HYG-AUDIT-22 Batalkan (pembalikan)
  reversal: "Tulis alasan pembatalan (3 sampai 300 huruf).",
  invoice_settled: "Faktur ini sudah dibayar atau dikreditkan. Batalkan pembayaran atau nota kreditnya dulu.",
  expense_invoice: "Faktur ini milik catatan biaya. Batalkan dari Keuangan › Biaya.",
  "payment reversed": "Pembayaran ini sudah dibatalkan.",
  "credit note reversed": "Nota kredit ini sudah dibatalkan.",
  // 0256: tagihan ke pemasok yang tidak datang, uang kembali, PPN faktur
  write_off_pending: "Permintaan hapus untuk retur ini masih menunggu Owner.",
  written_off_finance: "Tagihan retur ini sudah dihapus. Nota kredit yang datang belakangan dicatat oleh bagian Keuangan.",
  above_available: "Jumlahnya melebihi sisa nota kredit. Muat ulang halaman.",
  credit_refunded: "Uang nota kredit ini sudah diterima di bank. Batalkan uang kembalinya dulu.",
  "refund reversed": "Uang kembali ini sudah dibatalkan. Muat ulang halaman.",
  received_on: "Tanggal masuk tidak boleh sebelum tanggal nota kredit atau sesudah hari ini.",
  "supplier refund": "Periksa jumlah, tanggal, dan nomor referensinya.",
  input_vat_credited: "PPN faktur ini sudah dikreditkan. Koreksi kreditnya dulu di Piutang & Kewajiban Layanan.",
  tax: "Periksa jumlah PPN, nomor, dan tanggal faktur pajaknya.",
  no_tax_invoice: "Faktur ini belum punya nomor faktur pajak, jadi PPN tidak dapat dikreditkan.",
  tax_invoice_before_pkp: "Faktur pajak ini terbit sebelum klinik menjadi PKP, jadi PPN tidak dapat dikreditkan.",
  before_tax_invoice: "Tanggal kredit tidak boleh sebelum tanggal faktur pajak.",
  above_invoice_vat: "PPN faktur ini sudah dikreditkan. Muat ulang halaman.",
  not_pkp: "Klinik belum PKP pada masa pajak itu, jadi PPN tidak dapat dikreditkan.",
  // HYG-AUDIT-46 Alokasikan
  nothing_unallocated: "Pembayaran ini sudah terpakai seluruhnya.",
  allocations: "Pilih faktur yang dibayar.",
  "return not found": "Retur tidak ditemukan. Muat ulang halaman.",
  "expectation received": "Nota kredit untuk retur ini sudah dicatat.",
  "expectation written_off": "Tagihan ke pemasok ini sudah dihapus.",
  pack: "Item ini belum punya isi per kemasan, atau jumlahnya tidak bisa dihitung. Isi jumlah dalam satuan pakai.",
  // 0234: aturan pembelian
  po_changed: "PO ini sudah diubah orang lain setelah Anda membukanya. Isian Anda belum disimpan. Buka PO-nya di tab baru untuk melihat perubahannya, lalu muat ulang halaman ini.",
  po_signed: "PO ini sudah ditandatangani Apoteker. Muat ulang halaman.",
  no_medicine: "PO ini tidak berisi obat, jadi tidak perlu surat pesanan Apoteker.",
  sipa_missing: "SIPA Anda di cabang ini belum terverifikasi atau sudah habis masa berlakunya. Lengkapi dulu di data Staf.",
  supplier_unlicensed: "Izin atau sertifikat pemasok ini belum dicatat atau sudah habis. Obat hanya dibeli dari pemasok berizin. Lengkapi di halaman Pemasok.",
  pharmacist_signature: "PO ini berisi obat. Apoteker cabang ini perlu menandatanganinya dulu.",
  cash_medicine: "Obat tidak boleh dibeli lewat Pembelian Tunai. Pilih pemasok obat yang berizin.",
  cash_licence: "Pembelian Tunai bukan pemasok obat, jadi tidak punya izin untuk dicatat.",
  special_item: "Barang ini ada di daftar khusus (narkotika, psikotropika, dan sejenisnya), jadi tidak boleh dipesan atau diterima.",
  pharmacist_confirms: "Obat masuk stok atau dikoreksi hanya setelah dikonfirmasi Apoteker.",
  confirmer_paper: "Anda belum dapat mengonfirmasi obat di cabang ini. Perlu SIPA yang masih berlaku, atau surat pelimpahan dari Apoteker.",
  orderer_receives: "Yang membuat PO tidak menerima barangnya. Minta rekan lain menerimanya.",
  goods_unchecked: "Periksa barangnya, lalu centang pernyataan pemeriksaan.",
  arrival_temperature: "Isi suhu saat barang dingin datang.",
  draft_waiting: "Penerimaan untuk PO ini sudah disiapkan dan menunggu Apoteker. Muat ulang halaman.",
  draft_closed: "Penerimaan ini sudah dikonfirmasi atau dikembalikan. Muat ulang halaman.",
  receipt_reversed: "Penerimaan ini sudah dikoreksi. Muat ulang halaman.",
  receipt_invoiced: "Penerimaan ini sudah difakturkan. Batalkan fakturnya dulu.",
  receipt_used: "Barangnya sudah dipakai, dipindahkan, atau dihitung. Pakai Retur ke Pemasok atau hitung stok.",
  review_pending: "Permintaan ini masih menunggu Owner. Muat ulang halaman.",
  review_approved: "Penerimaan ini sudah disetujui Owner. Muat ulang halaman.",
  owner_review_pending: "Ada penerimaan tanpa PO dari pemasok ini yang menunggu persetujuan Owner, jadi belum dapat dibayar.",
  owner_review_refused: "Owner menolak penerimaan tanpa PO dari pemasok ini, jadi belum dapat dibayar. Kembalikan barangnya lewat Retur ke Pemasok, atau ajukan lagi.",
  owner_review_cancelled: "Permintaan persetujuan untuk penerimaan tanpa PO dari pemasok ini ditarik kembali. Ajukan lagi ke Owner dari halaman penerimaannya.",
  receipt_amount: "Nilai penerimaan ini terlalu besar. Periksa jumlah dan harganya.",
  rules_planned: "Sudah ada tanggal mulai yang lebih awal. Hanya Owner yang dapat mengundurkannya.",
  file: "Berkas tidak dapat dibaca atau lebih dari 5 MB.",
  file_type: "Berkas harus PDF, PNG, atau JPEG.",
  too_many_files: "Satu faktur menyimpan paling banyak 10 berkas.",
  starts_on: "Tanggal mulai paling cepat hari ini dan paling lama setahun lagi.",
  delegation: "Periksa petugas, tanggal, dan nomor surat. Pelimpahan berlaku paling lama setahun.",
  licence: "Periksa nomor dan tanggal izinnya.",
  // 0247: transfer yang kurang atau rusak
  labels_unchecked: "Cocokkan isi paket dengan daftarnya, lalu centang pernyataan pemeriksaan.",
  more_than_sent: "Jumlah yang diterima melebihi yang dikirim. Hitung lagi; bila benar lebih, minta cabang pengirim membatalkan transfer ini lalu mengirim jumlah yang benar.",
  difference_reason: "Tulis apa yang kurang atau rusak, 3 sampai 500 huruf.",
  difference_photo: "Tambahkan foto paketnya, karena ada yang kurang atau rusak.",
  transfer_lines: "Daftar barangnya tidak lengkap. Muat ulang halaman.",
  request_answered: "Permintaan barang ini sudah dijawab atau dibatalkan. Muat ulang halaman Permintaan Barang.",
  request_mismatch: "Barang atau cabangnya tidak cocok dengan permintaannya. Kirim minimal satu barang yang diminta, ke cabang yang meminta.",
  transfer_involved: "Anda yang mengirim atau menerima transfer ini, jadi orang lain yang memutuskan selisihnya.",
  transfer_manager_first: "Anda yang mengirim atau menerima transfer ini. Manajer cabang pengirim mencatat keputusannya dulu, lalu Anda menyetujuinya di Persetujuan.",
  alone_reason: "Anda memutuskan transfer Anda sendiri, jadi tulis alasannya, paling sedikit 10 huruf.",
  decision_reason: "Tulis alasannya, 3 sampai 500 huruf.",
  decision_waiting: "Keputusan untuk selisih ini masih menunggu persetujuan. Muat ulang halaman.",
  "no pending request of yours": "Pengajuan ini sudah diputuskan atau sudah ditarik. Muat ulang halaman.",
  decision_empty: "Isi jumlahnya, paling sedikit satu.",
  more_than_open: "Jumlahnya melebihi selisih yang belum diputuskan. Muat ulang halaman.",
  damaged_not_found: "Barang rusak ada di cabang tujuan, jadi tidak dapat dicatat sebagai ditemukan.",
  found_source_held: "Batch ini sedang ditahan di cabang pengirim, jadi tidak boleh masuk stok cabang tujuan. Kembalikan barangnya, lalu catat sebagai ditemukan di cabang pengirim.",
  release_source_held: "Batch ini sedang ditahan di cabang pengirim, jadi belum boleh masuk stok. Simpan terpisah dulu, dan tunggu Apoteker cabang pengirim melepasnya.",
  recalled: "Batch ini sudah ditarik di klinik ini, jadi tidak dapat masuk stok. Simpan terpisah.",
  release_evidence: "Tambahkan catatan suhu atau jawaban pabriknya sebagai berkas.",
  loss_already_there: "Kerugian ini sudah menjadi beban cabang itu. Muat ulang halaman.",
  witness: "Pilih saksi yang bekerja di cabang ini, bukan Anda sendiri.",
  handover: "Isi nama pengelola limbah dan nomor berita acaranya bersama-sama, atau kosongkan keduanya.",
  already_disposed: "Barang ini sudah dicatat dimusnahkan. Muat ulang halaman.",
  transfer_request: "Lengkapi alasan, nomor, tanggal, dan nama Apoteker di permintaannya.",
  transfer_request_date: "Tanggal permintaan tidak boleh sesudah hari ini atau lebih dari setahun lalu.",
  "transfer cancelled": "Transfer ini sudah dibatalkan. Muat ulang halaman.",
  "transfer received": "Transfer ini sudah diterima. Muat ulang halaman.",
  line_discount: "Diskon dalam persen antara 0 dan 100, atau dalam rupiah paling banyak sebesar harganya.",
  bonus_without_po: "Barang bonus dicatat pada penerimaan dari PO, tanpa harga.",
  bonus_not_invoiced: "Barang bonus tidak ditagih, jadi tidak masuk faktur.",
  "pack price": "Harga per kemasan tidak habis dibagi isinya. Isi jumlah dan harga dalam satuan pakai.",
};
// Round 4: one quantity rule across the app (parseQtyId: "." thousands, "," decimal); an invalid value becomes "x" (refused by QTY).
const dec = (s: string) => qtyField(s);
const money = (s: string) => (s === "" ? "" : String(rupiahOf(s))); // "NaN" is refused by MONEY
const next = (p: BuyFormState, s: BuyFormState): BuyFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-96 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep
// after an unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: BuyFormState, s: BuyFormState): BuyFormState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return REASON[r] ?? REASON[r.replace(/^.*: /, "")] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  return unsure("pembelian", e);
};
async function run<R>(p: BuyFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<R>, id?: (r: R) => string, explain?: (db: Db) => Promise<string | null>): Promise<BuyFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-22, the kasir pattern).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, n: p.n ?? 0 };
    if (explain && e instanceof CommandError && STOCK_REFUSED.has(e.code)) {
      const which = await withTenantContext(await appPool(), rc.active.context, explain).catch(() => null);
      if (which) return next(p, { error: which });
    }
    return next(p, { error: message(e) });
  }
  revalidatePath("/pembelian", "layout");
  return next(p, { ok, ...(id ? { id: id(r) } : {}) });
}
// The second command of one form. When the first one is a replay it was recorded before, so a refusal here is no "nothing happened": the form keeps
// its key (an unknown outcome), or the next press would send the goods a second time.
const after = <R>(replayed: boolean, second: Promise<R>) => (replayed ? second.catch(() => { throw new Error("recorded before"); }) : second);
const branchOf = (f: FormData) => (UUID.test(str(f, "branch")) ? str(f, "branch") : null);
// A form with a page of its own leaves from here and not from the browser: after revalidatePath its page may say "PO ini tidak menunggu barang"
// before the form could leave. The form's address is replaced, so Back leads to the page before it; Next mounts the form anew, empty.
const leave = (s: BuyFormState, to: string, ok: string): BuyFormState => (s.ok ? redirect(withOk(to, ok), "replace") : s);
const listOf = (f: FormData, path: string) => `${path}${branchOf(f) ? `?cabang=${branchOf(f)}` : ""}`; // the branch is posted by the roles that choose one

// ── Pemasok ────────────────────────────────────────────────────────────────────────────────────────────
export async function supplierAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "supplier");
  const name = str(f, "name");
  const terms = str(f, "terms");
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  // the bounds of suppliers_check (0083), each said at its own field
  const [npwp, contact, phone, email, address] = ["npwp", "contact", "phone", "email", "address"].map((k) => str(f, k));
  if (name.length < 2 || name.length > 120) return refuse("Tulis nama pemasok, 2 sampai 120 huruf.", "name");
  if (terms && (!/^\d{1,3}$/.test(terms) || Number(terms) > 180)) return refuse("Isi syarat bayar, 0 sampai 180 hari.", "terms");
  if (npwp && !/^\d{15,16}$/.test(npwp)) return refuse("NPWP berisi 15 atau 16 angka.", "npwp");
  if (contact && (contact.length < 2 || contact.length > 120)) return refuse("Tulis nama narahubung, 2 sampai 120 huruf.", "contact");
  if (phone && !/^\+?[0-9 -]{6,20}$/.test(phone)) return refuse("Nomor telepon belum benar. Contoh: 081234567890.", "phone");
  if (email && (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200)) return refuse("Email belum benar. Contoh: sales@pemasok.id.", "email");
  if (address && (address.length < 3 || address.length > 300)) return refuse("Tulis alamat, 3 sampai 300 huruf.", "address");
  const delivery = str(f, "delivery"), back = str(f, "return_days"); // GF-5, GF-8
  if (delivery && (!/^\d{1,2}$/.test(delivery) || Number(delivery) < 1 || Number(delivery) > 26)) return refuse("Isi lama kirim, 1 sampai 26 minggu, atau kosongkan.", "delivery");
  if (back && (!/^\d{1,3}$/.test(back) || Number(back) < 1 || Number(back) > 730)) return refuse("Isi 1 sampai 730 hari, atau kosongkan.", "return_days");
  const s = await run(p, f, id ? "Pemasok disimpan." : "Pemasok ditambahkan.", async (db, key) => {
    const saved = await saveSupplier(db, key, UUID.test(id) ? id : null, {
    name, npwp: npwp || null, contactName: contact || null, phone: phone || null, email: email || null, address: address || null, paymentTermsDays: terms ? Number(terms) : 30, active: UUID.test(id) ? f.get("active") === "on" : true, // an unchecked box is absent from the form (review 2665ab81 P1-2)
    }, f.has("delivery") ? { delivery, back } : undefined);
    // an earlier page without these two fields leaves them as they are
    if (!saved.replayed && f.has("delivery")) await setSupply(db, saved.supplierId, delivery ? Number(delivery) : null, back ? Number(back) : null);
    return saved;
  }, (r) => r.supplierId);
  if (s.error === REASON.duplicate_name) return { ...s, fields: { name: s.error } };
  return leave(s, `/pembelian/pemasok/${s.id}`, id ? "ubah" : "pemasok");
}

// ── PO ─────────────────────────────────────────────────────────────────────────────────────────────────
// Lines arrive as item:<n>, qty:<n>, price:<n>, per:<n> = "pack" when amount and price are per purchase pack, and with a discount
// offkind:<n> ("pct" or "rp") and off:<n> (0527: off the price as typed, so per pack when the price is).
const poOff = (f: FormData, i: number, price: number): Pick<PoInput["lines"][number], "discountPct" | "discountRp"> | null => {
  const value = str(f, `off:${i}`);
  if (!value) return {};
  if (str(f, `offkind:${i}`) === "pct") { const p = percent(value); return p && price > 0 ? { discountPct: p } : null; }
  const rp = money(value);
  return MONEY.test(rp) && Number(rp) >= 1 && Number(rp) <= price ? { discountRp: Number(rp) } : null;
};
function poLines(f: FormData) {
  const out: (PoInput["lines"][number] & { pack: boolean })[] = [];
  for (let i = 0; i < 20; i++) {
    const item = str(f, `item:${i}`);
    if (!item) {
      if (str(f, `qty:${i}`) || str(f, `price:${i}`)) return null; // a filled row without an item is never left out silently
      continue;
    }
    const q = dec(str(f, `qty:${i}`));
    const pr = money(str(f, `price:${i}`));
    if (!UUID.test(item) || !QTY.test(q) || Number(q) <= 0 || !MONEY.test(pr)) return null;
    const off = poOff(f, i, Number(pr));
    if (!off) return null;
    out.push({ itemId: item, quantity: q, unitPrice: Number(pr), ...off, pack: str(f, `per:${i}`) === "pack" });
  }
  return out;
}
// The input a refused PO names: poLines decides, this only points at its first bad input (in poLines' order), or the first item.
function poLineField(f: FormData) {
  for (let i = 0; i < 20; i++) {
    const item = str(f, `item:${i}`);
    if (!item) {
      if (str(f, `qty:${i}`) || str(f, `price:${i}`)) return `item:${i}`;
      continue;
    }
    if (!UUID.test(item)) return `item:${i}`;
    const q = dec(str(f, `qty:${i}`));
    if (!QTY.test(q) || Number(q) <= 0) return `qty:${i}`;
    const pr = money(str(f, `price:${i}`));
    if (!MONEY.test(pr)) return `price:${i}`;
    if (!poOff(f, i, Number(pr))) return `off:${i}`;
  }
  return "item:0";
}
export async function poSaveAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const po = str(f, "po");
  const supplier = str(f, "supplier");
  const lines = poLines(f);
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  if (!UUID.test(supplier)) return refuse("Pilih pemasok.", "supplier");
  if (!lines && poLineField(f).startsWith("off:")) return refuse(REASON.line_discount, poLineField(f));
  if (!lines && poLineField(f).startsWith("qty:")) return refuse(Number(dec(str(f, poLineField(f)))) === 0 && str(f, poLineField(f)) ? "Jumlah harus lebih dari 0." : `Jumlah harus lebih dari 0. ${QTY_HINT}`, poLineField(f));
  if (!lines && poLineField(f).startsWith("price:")) return refuse("Isi harga satuan dalam rupiah bulat, misalnya 150.000.", poLineField(f));
  if (!lines || lines.length === 0) return refuse("Isi item, jumlah, dan harga satuan.", poLineField(f));
  const expected = str(f, "expected");
  if (expected && !DATE.test(expected)) return refuse(COPY.ERR_INVALID_INPUT, "expected");
  const s = await run(p, f, po ? "PO disimpan." : "PO dibuat sebagai draf.", async (db, key) => {
    const inUnits = [];
    for (const { pack, ...l } of lines) inUnits.push(pack ? { ...l, ...(await packLine(db, l.itemId, l.quantity, l.unitPrice)), ...(l.discountRp != null ? { discountRp: (await packLine(db, l.itemId, l.quantity, l.discountRp)).unitPrice } : {}) } : l);
    const saved = await savePurchaseOrder(db, key, UUID.test(po) ? po : null, {
      supplierId: supplier, branchId: branchOf(f), version: str(f, "version") || null, expectedDate: expected || null, note: str(f, "note") || null, lines: inUnits,
    });
    if (!po && UUID.test(str(f, "request"))) await after(saved.replayed, linkRequest(db, key, str(f, "request"), { poId: saved.poId })); // GF-3
    return saved;
  }, (r) => r.poId);
  return leave(s, `/pembelian/po/${s.id}`, po ? "ubah-po" : "po");
}
export async function poTransitionAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const po = str(f, "po");
  const action = str(f, "action");
  if (!UUID.test(po)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (action === "send") return run(p, f, "PO dicatat terkirim.", (db, key) => sendPurchaseOrder(db, key, po));
  if (action !== "cancel" && action !== "close") return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const reason = str(f, "reason");
  if (reason.length < 3) return stay(p, { error: `Tulis alasan ${action === "close" ? "menutup PO" : "pembatalan"} (minimal 3 huruf).` });
  if (action === "close") return run(p, f, "PO ditutup.", (db, key) => closePurchaseOrder(db, key, po, reason));
  return run(p, f, "PO dibatalkan.", (db, key) => cancelPurchaseOrder(db, key, po, reason));
}

// 0196: Minta Persetujuan Owner for a draft at or above SET-43.
export async function poRequestAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const po = str(f, "po");
  const note = str(f, "note");
  if (!UUID.test(po)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (note.length > 500) return stay(p, { error: "Catatan paling banyak 500 huruf." });
  return run(p, f, "Permintaan dikirim ke Owner.", (db, key) => requestPurchaseOrderApproval(db, key, po, note || null));
}

// ── Terima Barang ──────────────────────────────────────────────────────────────────────────────────────
// Lines arrive as item:<n>, batch:<n>, expiry:<n>, qty:<n>, cost:<n>: several items, and several batches of one item. The cost is not asked
// against a PO nor when the pharmacist confirms a prepared receipt (draft). From the start date of the medicine rules (0234) a receipt of
// purchasing with medicine is only prepared, and what was prepared opens; else the new receipt does.
// Which lines of a refused receipt are more than the order still waits for: the refusal of the database names none.
async function aboveOrder(f: FormData, po: string): Promise<Record<string, string> | undefined> {
  const rc = await requestContext();
  if (rc.kind !== "ok" || !UUID.test(po)) return undefined;
  const order = await withTenantContext(await appPool(), rc.active.context, (db) => getPurchaseOrder(db, po)).catch(() => null);
  const left = new Map<string, number>(), came = new Map<string, string[]>(), sum = new Map<string, number>();
  for (const l of order?.lines ?? []) left.set(l.item_id, (left.get(l.item_id) ?? 0) + (l.active ? Number(l.ordered) - Number(l.received) : 0));
  for (let i = 0; i < 50; i++) {
    const item = str(f, `item:${i}`), q = Number(dec(str(f, `qty:${i}`)));
    if (!(q > 0) || str(f, `bonus:${i}`) === "1") continue;
    came.set(item, [...(came.get(item) ?? []), `qty:${i}`]);
    sum.set(item, (sum.get(item) ?? 0) + q);
  }
  const fields = [...came].filter(([item]) => left.has(item) && sum.get(item)! > left.get(item)! + 1e-6).flatMap(([, names]) => names.map((k) => [k, REASON.more_than_ordered]));
  return fields.length > 0 ? Object.fromEntries(fields) : undefined;
}
export async function receiveAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const supplier = str(f, "supplier");
  const po = str(f, "po");
  const draft = str(f, "draft");
  const refuse = (error: string, field?: string) => stay(p, { error, ...(field ? { fields: { [field]: error } } : {}) });
  if (!UUID.test(supplier)) return refuse("Pilih pemasok.", "supplier");
  const lines: ReceiptLine[] = [];
  for (let i = 0; i < 50; i++) {
    const item = str(f, `item:${i}`);
    const q = dec(str(f, `qty:${i}`));
    if (!q && (!item || !str(f, `batch:${i}`))) continue; // a line that did not come
    if (!UUID.test(item)) return refuse("Pilih barangnya.", `item:${i}`);
    if (!q || !QTY.test(q) || Number(q) <= 0) return refuse(`Jumlah diterima harus lebih dari 0. ${QTY_HINT}`, `qty:${i}`);
    const batch = str(f, `batch:${i}`);
    if (!/^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$/.test(batch)) return refuse("Tulis nomor batch dengan huruf, angka, titik, garis miring, atau tanda hubung.", `batch:${i}`);
    const expiry = str(f, `expiry:${i}`);
    if (!expiry) return refuse(REASON.expiry_missing, `expiry:${i}`);
    if (!DATE.test(expiry)) return refuse(COPY.ERR_INVALID_INPUT, `expiry:${i}`);
    const bonus = str(f, `bonus:${i}`) === "1";
    if (bonus) { lines.push({ itemId: item, batchNo: batch, expiry, quantity: q, bonus }); continue; }
    const cost = money(str(f, `cost:${i}`));
    if (cost ? !MONEY.test(cost) : !UUID.test(po) && !UUID.test(draft)) return refuse("Isi harga satuan untuk penerimaan tanpa PO.", `cost:${i}`);
    lines.push({ itemId: item, batchNo: batch, expiry, quantity: q, unitCost: cost ? Number(cost) : null });
  }
  if (lines.length === 0) return refuse("Isi setidaknya satu barang yang diterima.", "qty:0");
  const temperature = str(f, "temperature").replace(",", ".");
  if (temperature && !/^-?\d{1,2}(\.\d)?$/.test(temperature)) return refuse("Tulis suhu dalam angka, misalnya 4 atau 4,5.", "temperature");
  const mismatch = str(f, "mismatch");
  if (mismatch && (mismatch.length < 3 || mismatch.length > 500)) return refuse("Tulis yang tidak cocok, 3 sampai 500 huruf.", "mismatch");
  let prepared = false;
  const s = await run(p, f, "Barang diterima ke gudang.", (db, key) => submitReceipt(db, key, branchOf(f), {
    supplierId: supplier, poId: UUID.test(po) ? po : null, draftId: UUID.test(draft) ? draft : null, deliveryNote: str(f, "note") || null, lines,
    check: { checked: f.get("checked") === "on", temperature, mismatch },
  }), (r) => { prepared = !!r.draftId; return r.receiptId ?? r.draftId ?? ""; });
  if (s.error === REASON.more_than_ordered) return { ...s, fields: await aboveOrder(f, po) };
  return prepared ? leave(s, `/pembelian/penerimaan/disiapkan/${s.id}`, "siap") : leave(s, `/pembelian/penerimaan/${s.id}`, "terima");
}
// Koreksi Penerimaan: the whole receipt goes back, while nothing of it was used, moved or invoiced.
export async function receiptReverseAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "receipt");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: "Tulis alasan koreksi, 3 sampai 300 huruf.", fields: { reason: "Tulis alasan koreksi, 3 sampai 300 huruf." } });
  return run(p, f, "Penerimaan dikoreksi. Stok, utang, dan sisa PO kembali seperti sebelumnya.", (db, key) => reverseReceipt(db, key, id, reason));
}
export async function receiptAskAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "receipt");
  const note = str(f, "note");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (note.length < 3 || note.length > 500) return stay(p, { error: "Tulis penjelasan untuk Owner, 3 sampai 500 huruf.", fields: { note: "Tulis penjelasan untuk Owner, 3 sampai 500 huruf." } });
  return run(p, f, "Permintaan dikirim ke Owner.", (db, key) => askReceiptReview(db, key, id, note));
}
export async function draftCloseAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "draft");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: "Tulis alasannya, 3 sampai 300 huruf.", fields: { reason: "Tulis alasannya, 3 sampai 300 huruf." } });
  return run(p, f, "Penerimaan yang disiapkan dikembalikan. Stok tidak berubah.", (db, key) => closeReceiptDraft(db, key, id, reason));
}

// ── Aturan pembelian obat (0234): surat pesanan, izin pemasok, mulai berlaku, pelimpahan ───────────────────────
export async function poSignAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const po = str(f, "po");
  if (!UUID.test(po)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (f.get("agree") !== "on") return stay(p, { error: "Centang pernyataannya dulu.", fields: { agree: "Centang pernyataannya dulu." } });
  return run(p, f, "Surat pesanan ditandatangani.", (db, key) => signPurchaseOrder(db, key, po, str(f, "version")));
}
export async function licenceAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const supplier = str(f, "supplier");
  const kind = str(f, "kind");
  const x = { licenceNo: str(f, "licence_no"), licenceUntil: str(f, "licence_until"), certificateNo: str(f, "certificate_no"), certificateUntil: str(f, "certificate_until") };
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  if (!UUID.test(supplier)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (kind !== "produsen" && kind !== "distributor") return refuse("Pilih jenis pemasok.", "kind");
  if (x.licenceNo.length < 3 || x.licenceNo.length > 80) return refuse("Tulis nomor izin, 3 sampai 80 huruf atau angka.", "licence_no");
  if (x.licenceUntil && !DATE.test(x.licenceUntil)) return refuse(COPY.ERR_INVALID_INPUT, "licence_until");
  if (x.certificateNo.length < 3 || x.certificateNo.length > 80) return refuse("Tulis nomor sertifikat, 3 sampai 80 huruf atau angka.", "certificate_no");
  if (!DATE.test(x.certificateUntil)) return refuse("Isi tanggal berlaku sertifikat.", "certificate_until");
  return leave(await run(p, f, "Izin pemasok disimpan.", (db, key) => recordLicence(db, key, supplier, { kind, ...x, licenceUntil: x.licenceUntil || null })), `/pembelian/pemasok/${supplier}`, "izin");
}
export async function rulesStartAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const branch = branchOf(f);
  const on = str(f, "date");
  const active = str(f, "active") !== "0";
  if (!branch) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!DATE.test(on)) return stay(p, { error: "Pilih tanggal mulai.", fields: { date: "Pilih tanggal mulai." } });
  return run(p, f, active ? "Tanggal mulai disimpan." : "Aturan dihentikan mulai tanggal itu.", (db, key) => setPurchasingRules(db, key, branch, on, active));
}
const MAX_FILE = 5 * 1024 * 1024;
const upload = (f: FormData): { file?: File; error?: string } => {
  const x = f.get("file");
  if (!(x instanceof File) || x.size === 0) return {};
  return x.size > MAX_FILE ? { error: "Berkas lebih dari 5 MB. Pilih berkas yang lebih kecil." } : { file: x };
};
export async function delegationAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const staff = str(f, "staff");
  const from = str(f, "from");
  const until = str(f, "until");
  const ref = str(f, "ref");
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  if (!UUID.test(staff)) return refuse("Pilih petugas farmasi.", "staff");
  if (!DATE.test(from)) return refuse("Isi tanggal mulai.", "from");
  if (!DATE.test(until) || until < from) return refuse("Isi tanggal selesai, tidak sebelum tanggal mulai.", "until");
  if (ref.length < 2 || ref.length > 120) return refuse("Tulis nomor surat, 2 sampai 120 huruf atau angka.", "ref");
  const { file, error } = upload(f);
  if (!file) return refuse(error ?? "Pilih berkas surat pelimpahannya.", "file");
  const content = Buffer.from(await file.arrayBuffer());
  return run(p, f, "Surat pelimpahan disimpan.", (db, key) => recordDelegation(db, key, null, { staffId: staff, validFrom: from, validUntil: until, paperRef: ref, fileName: file.name, content }));
}
export async function delegationRevokeAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "delegation");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: "Tulis alasannya, 3 sampai 300 huruf.", fields: { reason: "Tulis alasannya, 3 sampai 300 huruf." } });
  return run(p, f, "Pelimpahan dihentikan.", (db, key) => revokeDelegation(db, key, id, reason));
}

// ── Retur ──────────────────────────────────────────────────────────────────────────────────────────────
export async function returnAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const supplier = str(f, "supplier");
  const [batch, depot = ""] = str(f, "batch").split(":"); // the depot it lies in; without one the main depot
  const q = dec(str(f, "qty"));
  const reason = str(f, "reason") as ReturnReason;
  const note = str(f, "note");
  if (!UUID.test(supplier) || !UUID.test(batch)) return stay(p, { error: "Pilih pemasok dan batch." });
  if (!QTY.test(q) || Number(q) <= 0) return stay(p, { error: `Tulis jumlah retur. ${QTY_HINT}` });
  if (!(reason in RETURN_REASON)) return stay(p, { error: "Pilih alasan retur." });
  if (note.length < 3) return stay(p, { error: "Tulis catatan retur (minimal 3 huruf)." });
  return leave(await run(p, f, "Retur dicatat. Nota kredit ditunggu dari pemasok.", (db, key) => returnToSupplier(db, key, branchOf(f), {
    supplierId: supplier, batchId: batch, quantity: q, reason, note, depotId: UUID.test(depot) ? depot : null,
  }), (r) => r.returnId), listOf(f, "/pembelian/retur"), "retur");
}

// ── Transfer antar cabang (T-061's writers) ────────────────────────────────────────────────────────────
export async function transferSendAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const from = str(f, "from");
  const to = str(f, "to");
  const wish = UUID.test(str(f, "request")) ? str(f, "request") : null;
  // One row per batch, posted as repeated fields in the same order.
  const amounts = f.getAll("qty");
  const lines = f.getAll("batch").map((b, i) => ({ batchId: String(b).trim(), quantity: dec(String(amounts[i] ?? "").trim()) }));
  if (!UUID.test(from) || !UUID.test(to) || lines.length === 0 || lines.some((l) => !UUID.test(l.batchId))) return stay(p, { error: "Pilih depot asal, cabang tujuan, dan batch." });
  if (lines.some((l) => !QTY.test(l.quantity) || Number(l.quantity) <= 0)) return stay(p, { error: `Tulis jumlah. ${QTY_HINT}` });
  // STOCK-17: a transfer of medicine names its written request; a warning, so nothing filled in is sent without it, a half-filled one is refused.
  const asked = ["shortage", "request_no", "pharmacist"].some((k) => str(f, k)) || upload(f).file || upload(f).error ? await transferRequest(f) : null;
  if (asked?.refused) return stay(p, asked.refused);
  return leave(await run(p, f, "Transfer dikirim.", async (db, key) => {
    const r = await sendToBranch(db, key, { fromDepotId: from, toBranchId: to, lines });
    if (asked?.request) await after(r.replayed, noteRequest(db, key, r.transferId, asked.request)); // one transaction: a refused request sends nothing
    if (wish) await after(r.replayed, linkRequest(db, key, wish, { transferId: r.transferId })); // GF-3: answers the request of the other branch
    return r;
  }, (r) => r.transferId, async (db) => refusedText(await refusedLines(db, from, lines))), listOf(f, "/pembelian/transfer"), "transfer");
}
async function transferRequest(f: FormData): Promise<{ request?: RequestInput; refused?: BuyFormState }> {
  const refuse = (error: string, field: string) => ({ refused: { error, fields: { [field]: error } } });
  const shortage = str(f, "shortage");
  const requestNo = str(f, "request_no");
  const requestedOn = str(f, "requested_on");
  const pharmacistName = str(f, "pharmacist");
  if (!Object.hasOwn(SHORTAGE, shortage)) return refuse("Pilih alasan barang ini diminta dari cabang lain.", "shortage");
  if (!requestNo || requestNo.length > 60) return refuse("Tulis nomor permintaannya, paling banyak 60 huruf atau angka.", "request_no");
  if (!DATE.test(requestedOn)) return refuse("Isi tanggal permintaannya.", "requested_on");
  if (pharmacistName.length < 3 || pharmacistName.length > 120) return refuse("Tulis nama Apoteker cabang tujuan, 3 sampai 120 huruf.", "pharmacist");
  const { file, error } = upload(f);
  if (error) return refuse(error, "file");
  return { request: { shortage: shortage as Shortage, requestNo, requestedOn, pharmacistName, file: await paper(file) } };
}
const paper = async (file: File | undefined) => (file ? { name: file.name, content: Buffer.from(await file.arrayBuffer()) } : null);
export async function transferRequestAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const t = str(f, "transfer");
  if (!UUID.test(t)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const { request, refused } = await transferRequest(f);
  if (!request) return stay(p, refused ?? { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, "Permintaan tertulis dicatat.", (db, key) => noteRequest(db, key, t, request));
}
// Terima Transfer (0247): per batch what came good and what came damaged; the rest is missing. line:<n> = the line, good:<n>, damaged:<n>.
export async function transferReceiveAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const t = str(f, "transfer");
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  if (!UUID.test(t)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const lines: { lineId: string; good: string; damaged: string }[] = [];
  for (let i = 0; UUID.test(str(f, `line:${i}`)); i++) {
    const good = dec(str(f, `good:${i}`));
    const damaged = dec(str(f, `damaged:${i}`) || "0");
    if (!QTY.test(good)) return refuse(`Tulis jumlah yang datang baik; 0 bila tidak ada. ${QTY_HINT}`, `good:${i}`);
    if (!QTY.test(damaged)) return refuse(`Tulis jumlah yang rusak; 0 bila tidak ada. ${QTY_HINT}`, `damaged:${i}`);
    lines.push({ lineId: str(f, `line:${i}`), good, damaged });
  }
  if (f.get("checked") !== "on") return refuse(REASON.labels_unchecked, "checked");
  const temperature = str(f, "temperature").replace(",", ".");
  if (temperature && !/^-?\d{1,2}(\.\d)?$/.test(temperature)) return refuse("Tulis suhu dengan angka, paling banyak satu angka di belakang koma. Contoh: 4,5.", "temperature");
  const { file, error } = upload(f);
  if (error) return refuse(error, "file");
  const photo = await paper(file);
  const s = await run(p, f, "Transfer diterima.", (db, key) => receiveChecked(db, key, t, { depotId: UUID.test(str(f, "depot")) ? str(f, "depot") : null, checked: true, temperature: temperature || null, reason: str(f, "reason") || null, lines, photo }),
    (r) => (r.short ? "terima-selisih" : "terima-transfer"));
  return leave(s, `/pembelian/transfer/${t}`, s.id ?? "terima-transfer");
}
// Putuskan Selisih: found at the sender, found at the receiver, lost; an empty field is 0.
export async function transferDecideAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "difference");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const part = (k: string) => dec(str(f, k) || "0");
  for (const k of ["found_from", "found_to", "lost"]) if (!QTY.test(part(k))) return stay(p, { error: `Periksa jumlahnya. ${QTY_HINT}`, fields: { [k]: `Periksa jumlahnya. ${QTY_HINT}` } });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.decision_reason, fields: { reason: REASON.decision_reason } });
  const s = await run(p, f, "", (db, key) => decideDifference(db, key, id, { foundFrom: part("found_from"), foundTo: part("found_to"), lost: part("lost"), reason }), (r) => `${r.state}:${r.level}`);
  return s.error ? s : { n: s.n, ok: !s.id?.startsWith("pending") ? "Keputusan dicatat." : s.id.endsWith("owner") ? "Diajukan. Selisih selesai setelah Owner menyetujuinya di Persetujuan." : "Diajukan. Selisih selesai setelah Owner atau Manajer lain menyetujuinya di Persetujuan." };
}
export async function transferReleaseAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "difference");
  const reason = str(f, "reason");
  const quantity = dec(str(f, "qty"));
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!QTY.test(quantity) || Number(quantity) <= 0) return refuse(`Tulis jumlah yang ternyata baik. ${QTY_HINT}`, "qty");
  if (reason.length < 3 || reason.length > 500) return refuse(REASON.decision_reason, "reason");
  const { file, error } = upload(f);
  if (!file) return refuse(error ?? REASON.release_evidence, "file");
  const evidence = await paper(file);
  return run(p, f, "Barang masuk stok cabang ini.", (db, key) => releaseDamaged(db, key, id, { quantity, reason, file: evidence }));
}
export async function transferDisposeAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "decision");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(str(f, "witness"))) return stay(p, { error: "Pilih saksi.", fields: { witness: "Pilih saksi." } });
  return run(p, f, "Pemusnahan dicatat.", (db, key) => disposeDamaged(db, key, id, { witnessId: str(f, "witness"), packagingDestroyed: f.get("packaging") === "on", handler: str(f, "handler") || null, handoverNo: str(f, "handover") || null }));
}
export async function transferLossMoveAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "decision");
  const bearer = str(f, "bearer");
  const reason = str(f, "reason");
  if (!UUID.test(id) || (bearer !== "from" && bearer !== "to")) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.decision_reason, fields: { reason: REASON.decision_reason } });
  return run(p, f, "Beban kerugian dipindahkan.", (db, key) => moveLoss(db, key, id, bearer as Bearer, reason));
}
export async function transferActAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const t = str(f, "transfer");
  const action = str(f, "action");
  if (!UUID.test(t)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (action === "cancel") return run(p, f, "Transfer dibatalkan. Stok kembali ke depot asal.", (db, key) => cancelTransfer(db, key, t));
  // A loss still waiting for approval, taken back by who asked (approval_cancel takes a pending request of the caller only, so a second press changes nothing).
  if (action === "withdraw" && UUID.test(str(f, "approval"))) return run(p, f, "Pengajuan ditarik. Selisihnya dapat diputuskan lagi.", (db) => cancelApproval(db, str(f, "approval")));
  return stay(p, { error: COPY.ERR_INVALID_INPUT });
}

// ── Utang ──────────────────────────────────────────────────────────────────────────────────────────────
// receipt = the receipts on this invoice, amount:<receipt> = what the invoice asks for it; the file (optional) is kept with the invoice.
export async function invoiceAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const supplier = str(f, "supplier");
  const number = str(f, "number");
  const date = str(f, "date");
  const due = str(f, "due");
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  const receipts = f.getAll("receipt").map(String).filter((x) => UUID.test(x));
  if (!UUID.test(supplier)) return refuse("Pilih pemasok.", "supplier");
  if (!number) return refuse("Tulis nomor faktur.", "number");
  if (!DATE.test(date)) return refuse("Tulis tanggal faktur.", "date");
  if (due && !DATE.test(due)) return refuse(COPY.ERR_INVALID_INPUT, "due");
  if (receipts.length === 0) return stay(p, { error: "Pilih penerimaan yang difakturkan." });
  const lines: { receiptId: string; amount: number | null }[] = [];
  for (const receiptId of receipts) {
    const a = money(str(f, `amount:${receiptId}`));
    if (f.has(`amount:${receiptId}`) && !MONEY.test(a)) return refuse("Tulis nilai di faktur dalam rupiah.", `amount:${receiptId}`);
    lines.push({ receiptId, amount: a ? Number(a) : null });
  }
  const mode = str(f, "tax_mode"); // "": no VAT on it; under the lines, or inside their prices
  const taxAmount = money(str(f, "tax_amount"));
  const taxNumber = str(f, "tax_number");
  const taxDate = str(f, "tax_date");
  if (mode && (!MONEY.test(taxAmount) || Number(taxAmount) <= 0)) return refuse("Tulis jumlah PPN dalam rupiah.", "tax_amount");
  if (mode && taxNumber && !/^[0-9][0-9.-]{12,29}$/.test(taxNumber)) return refuse("Nomor faktur pajak berisi 13 sampai 30 angka.", "tax_number");
  if (mode && taxDate && !DATE.test(taxDate)) return refuse("Periksa tanggal faktur pajaknya.", "tax_date");
  if (mode && !taxNumber !== !taxDate) return refuse("Isi nomor dan tanggal faktur pajak bersama-sama.", taxNumber ? "tax_date" : "tax_number");
  const tax = mode ? { amount: Number(taxAmount), included: mode === "inside", number: taxNumber || null, date: taxDate || null } : null;
  const { file, error } = upload(f);
  if (error) return refuse(error, "file");
  const content = file && Buffer.from(await file.arrayBuffer());
  const s = await run(p, f, "Faktur dicatat.", async (db, key) => {
    const r = await recordInvoice(db, key, branchOf(f), { supplierId: supplier, number, invoiceDate: date, dueDate: due || null, lines, tax });
    if (file && content) await after(r.replayed, addInvoicePaper(db, key, r.invoiceId, file.name, content)); // one transaction: a refused file records no invoice
    return r;
  }, (r) => r.invoiceId);
  return leave(s, listOf(f, `/pembelian/utang/${s.id}`), "faktur");
}
export async function invoicePaperAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const id = str(f, "invoice");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const { file, error } = upload(f);
  if (!file) return stay(p, { error: error ?? "Pilih berkas fakturnya.", fields: { file: error ?? "Pilih berkas fakturnya." } });
  const content = Buffer.from(await file.arrayBuffer());
  return run(p, f, "Berkas faktur disimpan.", (db, key) => addInvoicePaper(db, key, id, file.name, content));
}
export async function payAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const supplier = str(f, "supplier");
  const amount = money(str(f, "amount"));
  const method = str(f, "method") as PaymentMethod;
  const paidOn = str(f, "date");
  const invoice = str(f, "invoice");
  if (!UUID.test(supplier)) return stay(p, { error: "Pilih pemasok." });
  if (!MONEY.test(amount) || Number(amount) <= 0) return stay(p, { error: "Tulis jumlah pembayaran." });
  if (method !== "cash" && method !== "bank_transfer") return stay(p, { error: "Pilih cara bayar." });
  if (!DATE.test(paidOn)) return stay(p, { error: "Tulis tanggal bayar." });
  const left = str(f, "left"); // what the form showed as still to pay
  return run(p, f, "Pembayaran dicatat.", async (db, key) => {
    const r = await recordPayment(db, key, branchOf(f), {
      supplierId: supplier, amount: Number(amount), method, paidOn, reference: str(f, "reference") || null,
      allocations: UUID.test(invoice) ? [{ invoiceId: invoice }] : undefined,
    });
    // Somebody else paid it or took a credit note off it meanwhile: the whole payment is taken back with this transaction. What was open before
    // is what is open now plus what this payment settled: a payment of more than the rest must not hide the change.
    if (!r.replayed && MONEY.test(left) && UUID.test(invoice)) {
      const before = Number((await getPayable(db, invoice)).invoice.outstanding) + await settledBy(db, r.paymentId, invoice);
      if (before !== Number(left)) throw new PayablesError("ERR_VERSION_CONFLICT", "invoice_changed");
    }
    return r;
  }, (r) => r.paymentId);
}
export async function creditNoteAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const supplier = str(f, "supplier");
  const ret = str(f, "return");
  const number = str(f, "number");
  const amount = money(str(f, "amount"));
  const date = str(f, "date");
  if (!UUID.test(supplier) || !UUID.test(ret)) return stay(p, { error: "Pilih retur yang dibalas nota kredit." });
  if (!number || !MONEY.test(amount) || Number(amount) <= 0 || !DATE.test(date)) return stay(p, { error: "Isi nomor, jumlah, dan tanggal nota kredit." });
  return run(p, f, "Nota kredit dicatat.", (db, key) => recordCreditNote(db, key, branchOf(f), { supplierId: supplier, number, amount: Number(amount), issuedOn: date, returnId: ret }),
    (r) => r.creditNoteId);
}
export async function applyCreditAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const note = str(f, "credit");
  const invoice = str(f, "invoice");
  if (!UUID.test(note) || !UUID.test(invoice)) return stay(p, { error: "Pilih faktur." });
  return run(p, f, "Nota kredit diterapkan.", (db, key) => applyCredit(db, key, note, invoice));
}

// ── Batalkan (HYG-AUDIT-22): a supplier invoice (purchasing, finance; only while nothing is paid or credited), a payment or a credit note
// (finance) is reversed with a reason, never deleted; a payment's or credit note's allocations are reversed and the invoices reopen.
const REVERSED: Record<string, string> = { invoice: "Faktur dibatalkan.", payment: "Pembayaran dibatalkan. Faktur yang dibayar dengannya menjadi belum lunas lagi.",
  credit_note: "Nota kredit dibatalkan. Faktur yang dipotong menjadi belum lunas lagi.", credit_refund: "Uang kembali dibatalkan. Sisa nota kreditnya bertambah lagi." };
export async function reverseAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const kind = str(f, "kind");
  const id = str(f, "id");
  const reason = str(f, "reason");
  if (!Object.hasOwn(REVERSED, kind) || !UUID.test(id)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: REASON.reversal });
  return run(p, f, REVERSED[kind], (db, key) => reversePayable(db, key, kind as "invoice" | "payment" | "credit_note" | "credit_refund", id, reason));
}

// ── Alokasikan (HYG-AUDIT-46): finance allocates a live payment's unallocated remainder to one open invoice of its supplier, or, without a
// choice, to the oldest due first (supplier_payment_allocate). Money moves only between the payment and the invoices; nothing is posted twice.
// ── Bayar Minggu Ini and Bayar di Muka (GF-9, 0536) ────────────────────────────────────────────────────
const MEANWHILE = "Salah satu faktur sudah dibayar atau sisanya berubah, jadi belum ada yang dicatat. Muat ulang halaman, lalu periksa lagi.";
// invoice (repeated) = "<id>:<what the list showed as still to pay>": each is paid with exactly that, or nothing is.
const paying = (f: FormData): { method: PaymentMethod; paidOn: string; reference: string | null } | string => {
  const method = str(f, "method"), paidOn = str(f, "date");
  if (method !== "cash" && method !== "bank_transfer") return "Pilih cara bayar.";
  if (!DATE.test(paidOn)) return "Tulis tanggal bayar.";
  return { method, paidOn, reference: str(f, "reference") || null };
};
export async function payManyAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const supplier = str(f, "supplier"), how = paying(f);
  const lines = f.getAll("invoice").map((x) => String(x).split(":"));
  if (!UUID.test(supplier)) return stay(p, { error: "Pilih pemasok." });
  if (lines.length === 0) return stay(p, { error: "Centang faktur yang dibayar." });
  if (lines.some(([id, n]) => !UUID.test(id) || !MONEY.test(n ?? "") || Number(n) <= 0)) return stay(p, { error: REASON.invoice_changed });
  if (typeof how === "string") return stay(p, { error: how });
  const allocations = lines.map(([invoiceId, n]) => ({ invoiceId, amount: Number(n) }));
  const s = await run(p, f, "Pembayaran dicatat.", (db, key) => recordPayment(db, key, branchOf(f), { supplierId: supplier, amount: allocations.reduce((n, x) => n + x.amount, 0), ...how, allocations, exact: true }));
  if (s.error === REASON.nothing_outstanding || s.error === REASON.invoice_changed) return { ...s, error: MEANWHILE };
  const days = str(f, "dalam"), all = f.get("all") === "1";
  return leave(s, `${all ? "/pembelian/utang/bayar" : listOf(f, "/pembelian/utang/bayar")}${days ? `${all || !branchOf(f) ? "?" : "&"}dalam=${days}` : ""}`, "bayar");
}
export async function advanceAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const [po, supplier] = str(f, "po").split(":"), amount = money(str(f, "amount")), how = paying(f);
  if (!UUID.test(po) || !UUID.test(supplier ?? "")) return stay(p, { error: "Pilih PO yang dibayar.", fields: { po: "Pilih PO yang dibayar." } });
  if (!MONEY.test(amount) || Number(amount) <= 0) return stay(p, { error: "Tulis jumlah uang muka.", fields: { amount: "Tulis jumlah uang muka." } });
  if (typeof how === "string") return stay(p, { error: how });
  return leave(await run(p, f, "Uang muka dicatat.", (db, key) => recordPayment(db, key, branchOf(f), { supplierId: supplier, amount: Number(amount), ...how, poId: po })), listOf(f, "/pembelian/utang/muka"), "muka");
}

// ── Rekening pemasok (GF-9, 0536): proposed by one person, checked by another ───────────────────────────
export async function accountAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const supplier = str(f, "supplier"), bank = str(f, "bank"), number = str(f, "number").replace(/[ .-]/g, ""), holder = str(f, "holder"), note = str(f, "note");
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  if (!UUID.test(supplier)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (bank.length < 2 || bank.length > 40) return refuse("Tulis nama bank.", "bank");
  if (!/^\d{5,30}$/.test(number)) return refuse("Nomor rekening berisi 5 sampai 30 angka.", "number");
  if (holder.length < 2 || holder.length > 80) return refuse("Tulis nama pemilik rekening.", "holder");
  if (note && (note.length < 3 || note.length > 300)) return refuse("Tulis 3 sampai 300 huruf, atau kosongkan.", "note");
  return run(p, f, "Rekening diajukan. Orang lain memeriksanya sebelum dipakai.", (db, key) => proposeAccount(db, key, supplier, { bank, number, holder, note: note || null }));
}
export async function accountDecideAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const account = str(f, "account"), act = str(f, "act"), note = str(f, "note");
  if (!UUID.test(account) || (act !== "approve" && act !== "reject" && act !== "withdraw")) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (act === "reject" && (note.length < 3 || note.length > 300)) return stay(p, { error: "Tulis alasan menolak, 3 sampai 300 huruf.", fields: { note: "Tulis alasan menolak, 3 sampai 300 huruf." } });
  return run(p, f, act === "approve" ? "Rekening disetujui dan dipakai mulai sekarang." : act === "reject" ? "Rekening ditolak. Rekening yang lama tetap dipakai." : "Pengajuan rekening ditarik.",
    (db, key) => decideAccount(db, key, account, act, act === "reject" ? note : null));
}

export async function allocateAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const payment = str(f, "payment");
  const invoice = str(f, "invoice");
  if (!UUID.test(payment)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (invoice && !UUID.test(invoice)) return stay(p, { error: REASON.allocations });
  return run(p, f, "Pembayaran dipakai untuk faktur.", (db, key) => allocatePayment(db, key, payment, invoice ? [{ invoiceId: invoice }] : null));
}

// ── Hapus Tagihan ke Pemasok (0256, rulebook 81): finance asks, the owner decides in Persetujuan; an owner does it at once. The return and its
// stock movement stay, nothing is deleted.
export async function writeOffAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const ret = str(f, "return");
  const reason = str(f, "reason");
  if (!UUID.test(ret)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 10 || reason.length > 300) return stay(p, { error: "Tulis alasan, 10 sampai 300 huruf.", fields: { reason: "Tulis alasan, 10 sampai 300 huruf." } });
  let state = "";
  const s = await run(p, f, "ok", async (db, key) => { state = (await requestWriteOff(db, key, ret, reason)).state; });
  return s.ok ? { ...s, ok: state === "approved" ? "Tagihan ke pemasok dihapus dan dicatat sebagai kerugian." : "Permintaan dikirim ke Owner. Tagihannya tetap ada sampai disetujui." } : s;
}
// ── Uang kembali dari pemasok (0256, rulebook 82): finance; a bank receipt on the credit note.
export async function creditRefundAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const credit = str(f, "credit");
  const amount = money(str(f, "amount"));
  const date = str(f, "date");
  const reference = str(f, "reference");
  const refuse = (error: string, field: string) => stay(p, { error, fields: { [field]: error } });
  if (!UUID.test(credit)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!MONEY.test(amount) || Number(amount) <= 0) return refuse("Tulis jumlah yang masuk ke bank.", "amount");
  if (!DATE.test(date)) return refuse("Tulis tanggal uang masuk.", "date");
  if (!/^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$/.test(reference)) return refuse("Tulis nomor referensi transfernya: huruf, angka, titik, garis miring, atau tanda hubung.", "reference");
  return run(p, f, "Uang kembali dicatat.", (db, key) => recordCreditRefund(db, key, credit, { amount: Number(amount), receivedOn: date, reference }));
}
// ── Kreditkan PPN (0256, rulebook 96): finance; the VAT of one supplier invoice, in the tax month of the chosen day.
export async function vatCreditAction(p: BuyFormState, f: FormData): Promise<BuyFormState> {
  const invoice = str(f, "invoice");
  const amount = money(str(f, "amount"));
  const date = str(f, "date");
  if (!UUID.test(invoice) || !MONEY.test(amount) || Number(amount) <= 0) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!DATE.test(date)) return stay(p, { error: "Tulis tanggal kreditnya.", fields: { date: "Tulis tanggal kreditnya." } });
  return run(p, f, "PPN faktur dikreditkan.", (db, key) => recordVatInputCredit(db, key, { taxPeriod: date.slice(0, 7), amount: Number(amount), date, reference: str(f, "number"), supplierInvoiceId: invoice }));
}
