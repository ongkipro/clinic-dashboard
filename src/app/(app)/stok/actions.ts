"use server";
// Stok actions (UX-11, PR-17; T-060): Simpan Item, Terima Stok, Tahan / Tarik / Lepas batch, Buka Vial, Atur
// Min/Target, Hitung Stok (mulai, catat, ajukan, batalkan). Each refuses a form rendered in another context first
// (HYG-009 B2-1), carries the form's idempotency key (rotated after a known answer: n; kept after an unknown outcome so a
// retry replays, and after a refusal before the database call), and lets the database decide authority and validity.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import {
  cancelCount, disposeBatch, disposeVial, holdBatch, saveItem, setLevel, startCount, submitCount, type BatchState,
  type PatientUse, type ReceiveReason, type Storage,
} from "../../../modules/inventory/stock";
import { OUT_REASONS, type OutReason, takeOut } from "../../../modules/inventory/outs";
import { closeTester, hoursOf, openTester, setKeepOpen, takeSample } from "../../../modules/inventory/samples";
import { addFoundBatch, countUnits, noteCountLine, saveCountLines, stockUnit } from "../../../modules/inventory/counts/counts";
import { releaseBatch } from "../../../modules/inventory/transfers/transfers";
import { packLine } from "../../../modules/inventory/pack";
import { type RecallClass, saveRecallLetter } from "../../../modules/inventory/recall";
import { saveDisposalNotice, saveDisposalPapers } from "../../../modules/inventory/papers/papers";
import { PATIENT_USES } from "../../../modules/inventory/schema";
import { submitReceipt } from "../../../modules/purchasing/rules/rules";
import { partOfPiece, QTY_HINT, qtyField } from "../../../modules/import/sheet";
import { parseWhole } from "../../../modules/settings/spec";
import { openVialIn, startDepotCount } from "../../../modules/inventory/depots/depots";
import { receiveCosted } from "../../../modules/inventory/costing/costing";
import { type MaterialClass, setItemClass } from "../../../modules/inventory/materials/materials";
import { addSpecialItem, retireSpecialItem } from "../../../modules/pharmacy/pharmacy";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { setRefillDays } from "../../../modules/inventory/refill";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry";

// values (round 4, review R3-m1): on a refusal the typed fields come back, so a remounted form keeps them.
export type StockFormState = { error?: string; ok?: string; n?: number; id?: string; values?: Record<string, string> };
const keepTyped = (r: StockFormState, f: FormData, names: string[]): StockFormState =>
  r.error ? { ...r, values: Object.fromEntries(names.map((k) => [k, str(f, k)])) } : r;

const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah stok.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Stok ini baru saja berubah. Muat ulang halaman, lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_STOCK_UNFIT: "Batch ini kedaluwarsa, ditarik, atau lewat batas pakai. Pilih batch lain.",
  ERR_STOCK_INSUFFICIENT: "Stok tidak cukup.",
};
const REASON: Record<string, string> = {
  tester_closed: "Tester ini sudah diganti atau dibuang. Muat ulang halaman.",
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  release_evidence: "Tambahkan catatan suhu atau jawaban pabriknya sebagai berkas sebelum melepas batch ini.",
  file: "Berkas tidak dapat dibaca atau lebih dari 5 MB.",
  file_type: "Berkas harus PDF, PNG, atau JPEG.",
  pharmacist_number: "Nomor izin edar produk ini hanya diubah oleh Apoteker. Perubahan lain tetap bisa disimpan tanpa mengubah nomornya.",
  pharmacist_date: "Produk yang izin edarnya berakhir sedang dihentikan, jadi tanggalnya hanya diubah oleh Apoteker.",
  registration_date: "Periksa tanggal izin edarnya. Tanggal pengecekan tidak boleh lewat hari ini.",
  barcode: "Barcode berisi 4 sampai 48 huruf atau angka, tanpa spasi.",
  barcode_used: "Barcode ini sudah dipakai item lain di klinik ini.",
  out_not_allowed: "Obat, toksin, barang suntik, dan barang bernilai tinggi tidak dicatat di sini. Pakai Hitung Stok, atau Pemusnahan dengan saksi.",
  out_uncosted: "Harga barang ini belum tercatat, jadi nilainya tidak diketahui. Catat lewat Hitung Stok.",
  out_value: "Nilainya melewati batas tanpa persetujuan, untuk sekali ini atau dalam sebulan. Catat lewat Hitung Stok, lalu Manajer atau Owner memutuskan.",
  refill_not_allowed: "Lama pakai hanya untuk kosmetik bernomor notifikasi BPOM, bukan obat atau alat.",
  "the unit is in use": "Satuan tidak dapat diubah, karena item sudah punya batch, batas stok, atau hitungan.",
  "vials of this item were opened": "Ukuran vial tidak dapat dihapus, karena vial item ini pernah dibuka.",
  "a batch without expiry cannot be received": "Batch tanpa tanggal kedaluwarsa tidak dapat diterima.",
  expired: "Batch sudah kedaluwarsa dan tidak dapat diterima.",
  // 0234: the purchasing rules hold for a receipt recorded here too
  special_item: "Barang ini ada di daftar khusus (narkotika, psikotropika, prekursor, dan sejenisnya), jadi tidak boleh diterima.",
  cash_medicine: "Obat tidak boleh dibeli lewat Pembelian Tunai. Pilih pemasok obat yang berizin.",
  pharmacist_confirms: "Obat masuk stok hanya setelah dikonfirmasi Apoteker.",
  goods_unchecked: "Obat perlu dicocokkan saat datang. Catat di Pembelian › Terima Barang.",
  receipt_amount: "Nilai penerimaan ini terlalu besar. Periksa jumlah dan harganya.",
  confirmer_paper: "Anda belum dapat mengonfirmasi obat di cabang ini. Perlu SIPA yang masih berlaku, atau surat pelimpahan dari Apoteker.",
  supplier_unlicensed: "Izin atau sertifikat pemasok ini belum dicatat atau sudah habis. Obat hanya dibeli dari pemasok berizin.",
  recalled: "Batch ini sudah ditarik di klinik ini, jadi tidak dapat masuk stok lagi. Simpan terpisah.",
  recalled_elsewhere: "Batch ini ditarik, jadi tidak bisa dilepas lagi. Tarik juga di sini, lalu kembalikan atau musnahkan.", // 0558
  "batch already recalled": "Batch ini sudah ditarik di semua cabang. Muat ulang halaman.",
  "a vial of this batch is already open": "Masih ada vial terbuka dari batch ini di depot itu.",
  // HYG-AUDIT-47 (0166): a lapsed open vial is wasted first.
  "a lapsed vial is open": "Vial batch ini di depot itu sudah lewat batas pakai. Tekan Buang Sisa Vial dulu. Vial baru bisa dibuka setelah sisanya dibuang.",
  "depot not found": "Depot tidak ditemukan di cabang ini. Muat ulang halaman.",
  "vial not found": "Vial tidak ditemukan di cabang ini. Muat ulang halaman.",
  "the vial is closed": "Vial ini sudah habis atau ditutup. Muat ulang halaman.",
  "the vial changed since the request": "Isi vial sudah berubah sejak diajukan. Muat ulang halaman.",
  "the vial waits for its disposal decision": "Vial ini menunggu persetujuan untuk dibuang. Vial baru bisa dibuka setelah diputuskan.",
  "the witness cannot approve this disposal": "Saksi tidak boleh Owner untuk nilai setinggi ini; pilih staf lain.",
  "unit cost": "Isi harga satuan (rupiah, angka bulat).",
  "not a vial item": "Item ini bukan vial.",
  "the batch is empty": "Batch ini kosong.",
  "a batch is already in an open count": "Sebagian batch masih dalam hitungan lain yang belum selesai.",
  "no stock to count": "Tidak ada stok untuk dihitung.",
  "every line must be counted": "Isi jumlah hitungan untuk setiap batch.",
  "stock moved since the count started": "Stok bergerak sejak hitungan dimulai. Batalkan dan mulai hitungan baru.",
  "the catalog item already has a stock item": "Item katalog ini sudah ada di Master Item.",
  "the item is inactive": "Item ini nonaktif.",
  sample: "Periksa produk, jumlah, dan keterangan sampel.",
  sample_not_allowed: "Obat tidak boleh menjadi sampel. Pilih produk perawatan.",
  "staff not found": "Staf ini tidak aktif di cabang ini. Pilih staf lain.",
  "batch not found": "Batch tidak ditemukan di cabang ini. Muat ulang halaman.",
  "the batch is fit": "Batch ini masih layak pakai. Yang dimusnahkan hanya batch kedaluwarsa, ditarik, dikarantina, atau suhunya menyimpang.",
  "more than the batch holds": "Jumlah melebihi sisa batch.",
  "the batch no longer holds the quantity": "Sisa batch sudah berubah. Muat ulang halaman.",
  "a disposal of this batch is waiting for approval": "Pemusnahan batch ini masih menunggu persetujuan.",
  // 0199: the room already handed it back; the decision there discards it, so it is not taken out twice.
  "a return of this batch waits for a decision": "Batch ini ada di Pengembalian Bahan dan menunggu keputusan Anda. Putuskan di sana dulu.",
  "the witness is the requester": "Saksi harus staf lain, bukan Anda sendiri.",
  "witness not found": "Saksi tidak ditemukan atau tidak aktif di cabang ini.",
  supplier_required: "Pilih pemasok. Hanya stok awal yang boleh tanpa pemasok.",
  unit_cost_required: "Isi harga satuan (rupiah, angka bulat).",
  "supplier not found": "Pemasok tidak ditemukan. Muat ulang halaman.",
  "the supplier is inactive": "Pemasok ini nonaktif.",
  "already listed": "Item ini sudah tercatat sebagai obat khusus.",
  "not listed": "Tanda obat khusus item ini sudah dicabut. Muat ulang halaman.",
  "catalog item not found": "Item katalog tidak ditemukan. Muat ulang halaman.",
  reason: "Tulis alasan (3–300 huruf).",
  // 0217 (P16)
  pack: "Item ini belum punya isi per kemasan, atau jumlahnya tidak bisa dihitung. Isi jumlah dalam satuan pakai.",
  "pack price": "Harga per kemasan tidak habis dibagi isinya. Isi jumlah dan harga dalam satuan pakai.",
  opening_closed: "Masa stok awal cabang ini sudah lewat 30 hari. Catat barang masuk sebagai penerimaan, atau lewat Hitung Stok bila barang ditemukan.",
  opening_item_moved: "Item ini sudah pernah dipakai, dihitung, atau diterima dari pemasok, jadi stok awalnya ditutup. Catat sebagai penerimaan, atau lewat Hitung Stok bila barang ditemukan.",
  mark_reason: "Tulis alasan mencabut tanda (3–300 huruf). Manajer cabang diberi tahu.",
  "a line that differs needs a reason": "Masih ada batch yang jumlahnya berbeda tanpa alasan. Tulis alasannya di setiap batch itu.",
  "line reason": "Tulis alasan selisih (3–300 huruf).",
  "the count waits for its decision": "Hitungan ini menunggu keputusan. Alasan per batch bisa ditulis setelah diputuskan.",
  "found stock needs a readable expiry": "Isi tanggal kedaluwarsa. Barang tanpa tanggal yang terbaca tidak dapat masuk stok.",
  "found batch": "Periksa nomor batch, jumlah, dan keterangan tempat barang ditemukan.",
  "the batch is already on the shelf list": "Batch ini sudah ada di daftar hitungan. Isi jumlahnya di sana.",
  "the found batch moved": "Batch ini baru keluar atau masuk setelah hitungan dimulai. Lanjutkan hitungan tanpa batch ini, lalu catat di hitungan berikutnya.",
  "only a pharmacist adds a batch of unknown source": "Barang yang asalnya belum jelas hanya dicatat oleh apoteker.",
  "the disposal is not carried out": "Pemusnahan ini belum dilaksanakan, jadi berkasnya belum bisa diisi.",
  // P10 (0329)
  toxin_hours: "Toksin yang sudah dibuka dipakai paling lama 24 jam. Ikuti brosur di kemasannya.",
  toxin_source: "Lebih dari 4 jam perlu sumbernya. Tulis merek, nama brosur, dan tanggalnya.",
  toxin_pharmacist: "Batas pakai toksin lebih dari 4 jam hanya diisi apoteker.",
  opened_use_source: "Sumber batas pakai ditulis 5 sampai 200 huruf.",
  // P14, P15 (0330)
  recall_letter: "Isi minimal satu data surat, dan periksa tanggal pengembaliannya tidak sebelum tanggal surat.",
  recall_dates: "Tanggal surat dan tanggal dikembalikan tidak boleh setelah hari ini, dan barang tidak kembali sebelum suratnya.",
  not_recalled: "Batch ini belum ditarik. Pakai Tarik Batch dulu.",
  disposal_notice: "Tulis dilaporkan ke mana (3 sampai 120 huruf).",
  disposal_notice_date: "Tanggal laporan mulai dari hari pemusnahan sampai hari ini.",
  "disposal papers": "Isi nama pengolah limbah dan nomor serah terima bersama, atau kosongkan keduanya.",
  "unit cost or delivery note": "Periksa harga satuan dan nomor surat jalan (huruf, angka, titik, garis miring, spasi atau tanda hubung).",
};
// Round 3: one Indonesian quantity rule for every stock form, shared with the spreadsheet import (parseQtyId): "." groups thousands,
// "," is the decimal separator (up to 4 decimals, as the schema); a mixed or invalid grouping becomes "x", which every check below
// refuses (an empty field stays empty for the optional vial size).
const dec = (s: string) => qtyField(s);
const next = (p: StockFormState, s: StockFormState): StockFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-96 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep
// after an unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: StockFormState, s: StockFormState): StockFormState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("stok", e);
};
// refused: a field refusal reported after the key and rendered-context checks (a stale form is still reported as stale) and before the
// database call, so it keeps n like any refusal before the database (HYG-AUDIT-96; thrown inside fn it was a known answer and rotated).
async function run<R>(p: StockFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<R>, extra?: (r: R) => Partial<StockFormState>,
  refused?: string | ((db: Db) => Promise<string | undefined>)): Promise<StockFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  if (typeof refused === "string") return stay(p, { error: refused });
  let r: R | undefined, no: string | undefined;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, async (db) => ((no = await refused?.(db)) ? undefined : fn(db, key)));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-2 MINOR-4).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, n: p.n ?? 0 };
    return next(p, { error: message(e) });
  }
  if (no) return stay(p, { error: no });
  revalidatePath("/stok", "layout");
  return next(p, { ok, ...(extra ? extra(r as R) : {}) });
}
const branchOf = (f: FormData) => {
  const b = str(f, "branch");
  return UUID.test(b) ? b : null;
};

export async function saveItemAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  return keepTyped(await saveItemForm(p, f), f, ["keep_open_months", "purchase_unit", "pack_size", "mark_reason", "opened_use_hours", "opened_use_source", "registration_until", "registration_checked_on", "barcode", "min", "target"]);
}
async function saveItemForm(p: StockFormState, f: FormData): Promise<StockFormState> {
  const item = str(f, "item");
  const cat = str(f, "catalog_item");
  const unit = str(f, "unit");
  const vial = dec(str(f, "vial_size"));
  const keep = str(f, "keep_open_months");
  if (keep && !(/^\d{1,2}$/.test(keep) && Number(keep) >= 1 && Number(keep) <= 36)) return stay(p, { error: "Isi tahan setelah dibuka 1 sampai 36 bulan, atau kosongkan." });
  // GF-7: a jar that is opened like a vial keeps as long as its months say, unless the hours are written down
  const hours = str(f, "opened_use_hours") || (keep && dec(str(f, "vial_size")) ? String(hoursOf(Number(keep))) : "");
  const storage = str(f, "storage") as Storage;
  if (item && !UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!item && !UUID.test(cat)) return stay(p, { error: "Pilih item katalog." });
  if (!/^[a-zA-Z][a-zA-Z0-9.]{0,11}$/.test(unit)) return stay(p, { error: "Tulis satuan pakai (mis. ml, U, pcs)." });
  if ((vial === "") !== (hours === "") || (vial && !QTY.test(vial)) || (hours && !/^\d{1,4}$/.test(hours)))
    return stay(p, { error: `Untuk vial isi ukuran vial dan batas pakai (jam) bersama. Untuk item lain, kosongkan keduanya. ${QTY_HINT}` });
  if (!["ruang", "sejuk", "dingin"].includes(storage)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const packUnit = str(f, "purchase_unit");
  const packSize = dec(str(f, "pack_size"));
  if ((packUnit === "") !== (packSize === "") || (packUnit && !/^[a-zA-Z][a-zA-Z0-9.]{0,11}$/.test(packUnit)) || (packSize && (!QTY.test(packSize) || Number(packSize) <= 0)))
    return stay(p, { error: `Isi satuan beli dan isi per kemasan bersama, atau kosongkan keduanya. ${QTY_HINT}` });
  const use = str(f, "patient_use");
  if (use && !(PATIENT_USES as readonly string[]).includes(use)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const [until, checked, barcode] = [str(f, "registration_until"), str(f, "registration_checked_on"), str(f, "barcode")];
  if ((until && !DATE.test(until)) || (checked && !DATE.test(checked))) return stay(p, { error: REASON.registration_date });
  if ((until || checked) && !str(f, "registration_no")) return stay(p, { error: "Isi nomor izin edarnya dulu, baru tanggalnya." });
  if (barcode && !/^[A-Za-z0-9][A-Za-z0-9._/-]{3,47}$/.test(barcode)) return stay(p, { error: REASON.barcode });
  const min = dec(str(f, "min")), target = dec(str(f, "target")) || min;
  if (!item && (min || target) && (!QTY.test(min) || !QTY.test(target) || Number(target) < Number(min))) return stay(p, { error: `Isi minimumnya. Target tidak boleh di bawah minimum. ${QTY_HINT}` });
  const at = f.getAll("level_branch").filter((x): x is string => typeof x === "string" && UUID.test(x)).slice(0, 50);
  const s = await run(p, f, item ? "Item disimpan." : "Item ditambahkan ke Master Item.", async (db, key) => {
    const saved = await saveItem(db, key, item || null, {
      catalogItemId: item ? undefined : cat, unit, vialSize: vial || null, openedUseHours: hours ? Number(hours) : null, storage,
      registrationNo: str(f, "registration_no") || null, highValue: f.get("high_value") === "on", active: item ? f.get("active") === "on" : true,
      toxin: f.get("toxin") === "on", patientUse: (use || null) as PatientUse | null, purchaseUnit: packUnit || null, packSize: packSize || null, markReason: str(f, "mark_reason") || null,
      ...(f.has("registration_until") ? { registrationUntil: until || null } : {}), ...(f.has("registration_checked_on") ? { registrationCheckedOn: checked || null } : {}),
      ...(f.has("barcode") ? { barcode: barcode || null } : {}),
      ...(f.has("opened_use_source") ? { openedUseSource: str(f, "opened_use_source") || null } : {}),
    }, item ? undefined : { min, target, at: [...at].sort() });
    if (f.has("keep_open_months")) await setKeepOpen(db, key, saved.itemId, keep ? Number(keep) : null);
    if (!item && min) for (const b of at) await setLevel(db, `${key}:${b}`, b, saved.itemId, min, target); // the rights and the branch are the database's (stock_level_set)
    return saved;
  }, (r) => ({ id: r.itemId }));
  if (s.ok && !item) redirect(`/stok/item/${s.id}?baru=1`, "replace"); // a new item's own page says what was saved and offers Terima Stok
  return s;
}

export async function receiveAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  return keepTyped(await receive(p, f), f, ["reason", "supplier", "batch_no", "expiry", "quantity", "unit_cost", "note", "per"]);
}
async function receive(p: StockFormState, f: FormData): Promise<StockFormState> {
  const item = str(f, "item");
  const batchNo = str(f, "batch_no");
  const expiry = str(f, "expiry");
  const quantity = dec(str(f, "quantity"));
  const reason = str(f, "reason") as ReceiveReason;
  if (!UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!DATE.test(expiry)) return stay(p, { error: REASON["a batch without expiry cannot be received"] });
  if (!/^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$/.test(batchNo)) return stay(p, { error: "Tulis nomor batch (huruf, angka, titik, garis miring atau tanda hubung)." });
  if (!QTY.test(quantity) || Number(quantity) <= 0) return stay(p, { error: `Jumlah harus lebih dari 0. ${QTY_HINT}` });
  if (reason !== "stok_awal" && reason !== "penerimaan") return stay(p, { error: COPY.ERR_INVALID_INPUT });
  // Review L4: integer rupiah through the shared money parser (parseWhole, settings/spec.ts): plain digits or id-ID
  // thousands ("12.500", "1.250.000"), an optional "Rp" prefix; a decimal ("12.50", "1,5") is refused, never shifted.
  const cost = parseWhole(str(f, "unit_cost").replace(/^Rp\s*/i, ""), true);
  const costOk = typeof cost === "number" && cost >= 0 && cost <= 1_000_000_000;
  // HYG-AUDIT-46 (11: an uncosted receipt posts nothing; 0147 forces a second approval on uncosted disposals): Stok awal carries its
  // unit cost too (stock_receive_costed, Dr inventory / Cr opening_balance_equity, 0150), so opening stock is valued.
  // N08: typed per pack (2 boxes of 100), stored in the use unit.
  const amounts = async (db: Db) => (str(f, "per") === "pack" ? await packLine(db, item, quantity, cost as number) : { quantity, unitPrice: cost as number });
  if (reason === "stok_awal") {
    return run(p, f, "Stok awal dicatat.", async (db, key) => {
      const x = await amounts(db);
      return receiveCosted(db, key, branchOf(f), { itemId: item, batchNo, expiry, quantity: x.quantity, reason, unitCost: x.unitPrice });
    }, undefined, costOk ? undefined : REASON.unit_cost_required);
  }
  // DEC-145 (4) (BILL-34, 11 posting table: goods receipt → GRNI, always): a Penerimaan names its supplier and unit cost, Dr inventory / Cr GRNI
  // that the supplier invoice clears. It is the same receipt as Pembelian ▸ Terima Barang (goods_receipt_submit, 0234): listed there, asked of
  // the owner from SET-43, prepared for the pharmacist where the medicine rules hold, and open to Koreksi Penerimaan. Refused by run(), after the
  // key and rendered-context checks, so a stale form is still reported as stale.
  const supplier = str(f, "supplier");
  const note = str(f, "note");
  return run(p, f, "Stok diterima.", async (db, key) => {
    const x = await amounts(db);
    return submitReceipt(db, key, branchOf(f), { supplierId: supplier, deliveryNote: note || null, lines: [{ itemId: item, batchNo, expiry, quantity: x.quantity, unitCost: x.unitPrice }] });
  },
    (r) => (r.draftId ? { ok: "Penerimaan disiapkan. Apoteker mengonfirmasinya sebelum barang masuk stok." } : {}), !UUID.test(supplier) ? REASON.supplier_required : costOk ? undefined : REASON.unit_cost_required);
}

export async function holdAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const batch = str(f, "batch");
  const state = str(f, "state") as BatchState;
  const reason = str(f, "reason");
  if (!UUID.test(batch)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!["quarantined", "temperature_excursion", "recalled", "active"].includes(state)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  // T-065 (PR-18): every hold and release carries the pharmacist's reason (kept in the batch's hold history).
  if (reason.length < 3) return stay(p, { error: "Tulis alasan (minimal 3 huruf)." });
  const ok = state === "active" ? "Batch dilepas dan dapat dipakai lagi." : state === "recalled" ? "Batch ditarik di semua cabang."
    : state === "temperature_excursion" ? "Batch ditahan: suhu menyimpang." : "Batch dikarantina.";
  if (state === "active") { // STOCK-14: a release carries the temperature record or the maker's answer
    const file = f.get("file");
    if (!(file instanceof File) || file.size === 0) return stay(p, { error: REASON.release_evidence });
    if (file.size > 5 * 1024 * 1024) return stay(p, { error: "Berkas lebih dari 5 MB. Pilih berkas yang lebih kecil." });
    const evidence = { name: file.name, content: Buffer.from(await file.arrayBuffer()) };
    return run(p, f, ok, (db, key) => releaseBatch(db, key, batch, reason, evidence));
  }
  return run(p, f, ok, async (db, key) => {
    // P14: what the letter says, written with the recall when somebody has it at hand; the same transaction, so both stand or neither
    const letter = letterOf(f), written = state === "recalled" && Object.values(letter).some(Boolean);
    const r = await holdBatch(db, key, batch, state, reason, written ? letter : undefined);
    if (written) await saveRecallLetter(db, `${key}:letter`, batch, letter);
    return r;
  });
}
const letterOf = (f: FormData) => ({ class: (str(f, "class") || null) as RecallClass | null, letterNo: str(f, "letter_no"), letterDate: str(f, "letter_date"), returnBy: str(f, "return_by"), returnedOn: str(f, "returned_on"), note: str(f, "note") });
/** Surat Penarikan (P14): the newest entry counts, so the form sends everything it shows. */
export async function recallLetterAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const batch = str(f, "batch");
  if (!UUID.test(batch)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return keepTyped(await run(p, f, "Surat penarikan disimpan.", (db, key) => saveRecallLetter(db, key, batch, letterOf(f))), f, ["class", "letter_no", "letter_date", "return_by", "returned_on", "note"]);
}

// Buka Vial in the depot that holds the batch (HYG-AUDIT-46: stock_vial_open always used the default gudang, so a vial held in a room
// depot could not be opened there); the page offers the depots holding the batch without an open vial in use.
export async function openVialAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const batch = str(f, "batch");
  const depot = str(f, "depot");
  if (!UUID.test(batch)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(depot)) return stay(p, { error: "Pilih depot tempat vial dibuka." });
  return run(p, f, "Vial dibuka. Batas pakainya mulai berjalan.", (db, key) => openVialIn(db, key, batch, depot));
}

// Buang Sisa Vial (HYG-AUDIT-45, PR-18): the pharmacist wastes an opened vial's remainder in its depot with a witness and a reason.
// DEC-157 (0167): a lapsed leftover under the SET-43 thresholds posts at once; otherwise a second approval (owner from SET-43).
export async function disposeVialAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const vial = str(f, "vial");
  const witness = str(f, "witness");
  const reason = str(f, "reason");
  if (!UUID.test(vial)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(witness)) return stay(p, { error: "Pilih saksi." });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: "Tulis alasan membuang sisa vial (3–500 huruf)." });
  return run(p, f, "", (db, key) => disposeVial(db, key, { vialId: vial, witnessId: witness, reason }), (r) => ({
    ok: r.state === "posted" ? "Sisa vial dibuang. Stok depot berkurang."
      : r.level === "owner" ? "Diajukan. Sisa vial dibuang setelah Owner menyetujuinya di Persetujuan."
      : "Diajukan. Sisa vial dibuang setelah disetujui di Persetujuan.",
  }));
}

export async function levelAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  return keepTyped(await level(p, f), f, ["min", "target"]);
}
async function level(p: StockFormState, f: FormData): Promise<StockFormState> {
  const item = str(f, "item");
  const min = dec(str(f, "min"));
  const target = dec(str(f, "target"));
  if (!UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!QTY.test(min) || !QTY.test(target) || Number(target) < Number(min)) return stay(p, { error: `Isi minimum dan target. Target tidak boleh di bawah minimum. ${QTY_HINT}` });
  return run(p, f, "Batas stok disimpan.", (db, key) => setLevel(db, key, branchOf(f), item, min, target));
}

export async function startCountAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const items = f.getAll("items").filter((x): x is string => typeof x === "string" && UUID.test(x));
  const depot = str(f, "depot");
  if (depot && !UUID.test(depot)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const blind = f.get("blind") === "on";
  const r = await run(p, f, "Hitungan dimulai.", (db, key) => (depot ? startDepotCount(db, key, blind, items, depot) : startCount(db, key, blind, items)), (x) => ({ id: x.countId }));
  if (r.id) redirect(`/stok/opname/${r.id}`);
  return r;
}

// The reason of a line after the decision (a blind count cannot ask before: it would tell which line differs).
export async function noteLineAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const count = str(f, "count");
  const line = str(f, "line");
  const note = str(f, "note");
  if (!UUID.test(count) || !UUID.test(line)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (note.length < 3 || note.length > 300) return keepTyped(stay(p, { error: REASON["line reason"] }), f, ["note"]);
  return keepTyped(await run(p, f, "Alasan disimpan.", (db, key) => noteCountLine(db, key, count, line, note)), f, ["note"]);
}

// Barang temuan (STOCK-13, STOCK-30): a batch the system does not have, or not in this depot; always decided in Persetujuan.
export async function addFoundAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  return keepTyped(await addFound(p, f), f, ["found_item", "batch_no", "expiry", "found_depot", "counted", "note", "source"]);
}
async function addFound(p: StockFormState, f: FormData): Promise<StockFormState> {
  const [count, item, depot, batchNo, expiry, note, source] = ["count", "found_item", "found_depot", "batch_no", "expiry", "note", "source"].map((k) => str(f, k));
  const counted = dec(str(f, "counted"));
  if (!UUID.test(count)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(item)) return stay(p, { error: "Pilih item yang ditemukan." });
  if (depot && !UUID.test(depot)) return stay(p, { error: REASON["depot not found"] });
  if (!/^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$/.test(batchNo)) return stay(p, { error: "Tulis nomor batch (huruf, angka, titik, garis miring atau tanda hubung)." });
  if (!DATE.test(expiry)) return stay(p, { error: REASON["found stock needs a readable expiry"] });
  if (!QTY.test(counted) || Number(counted) <= 0) return stay(p, { error: `Jumlah harus lebih dari 0. ${QTY_HINT}` });
  if (note.length < 3 || note.length > 300) return stay(p, { error: "Tulis di mana dan bagaimana barang ditemukan (3–300 huruf)." });
  if (source !== "jelas" && source !== "belum") return stay(p, { error: "Pilih apakah asal barang jelas." });
  return run(p, f, source === "jelas" ? "Barang temuan masuk hitungan ini. Stok bertambah setelah disetujui." : "Barang temuan masuk hitungan ini dan dikarantina sampai asalnya jelas.",
    (db, key) => addFoundBatch(db, key, count, { itemId: item, batchNo, expiry, depotId: depot || null, counted, note, sourceKnown: source === "jelas" }), undefined, async (db) => { const i = await stockUnit(db, item); return i && partOfPiece({ name: "Barang temuan", unit: i, has: 0 }, counted); });
}

// Sampel (P03, rulebook 26): a tester or sachet leaves stock with who used it. The database refuses a medicine.
export async function sampleAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const [batch, depot] = str(f, "batch").split(":");
  const usedBy = str(f, "used_by");
  const quantity = dec(str(f, "quantity"));
  const note = str(f, "note");
  if (!UUID.test(batch ?? "") || !UUID.test(depot ?? "")) return stay(p, { error: "Pilih produk yang dipakai." });
  if (str(f, "kind") === "tester") {
    if (!UUID.test(usedBy)) return stay(p, { error: "Pilih staf yang membuka." });
    if (note && (note.length < 3 || note.length > 300)) return stay(p, { error: "Keterangan 3 sampai 300 huruf, atau kosongkan." });
    return run(p, f, "Tester dicatat. Stok berkurang satu.", (db, key) => openTester(db, key, { batchId: batch, depotId: depot, usedBy, note: note || null }));
  }
  if (!QTY.test(quantity) || Number(quantity) <= 0) return stay(p, { error: `Jumlah harus lebih dari 0. ${QTY_HINT}` });
  if (!UUID.test(usedBy)) return stay(p, { error: "Pilih staf yang memakai." });
  if (note && (note.length < 3 || note.length > 300)) return stay(p, { error: "Keterangan 3–300 huruf, atau kosongkan." });
  return run(p, f, "Sampel dicatat. Stok berkurang.", (db, key) => takeSample(db, key, { batchId: batch, depotId: depot, quantity, usedBy, note: note || null }));
}

// Ganti Tester and Buang Tester (GF-7).
export async function testerSwapAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const [batch, depot] = str(f, "batch").split(":"), tester = str(f, "tester"), usedBy = str(f, "used_by"), note = str(f, "note");
  if (!UUID.test(tester) || !UUID.test(batch ?? "") || !UUID.test(depot ?? "")) return stay(p, { error: "Pilih batch yang dibuka." });
  if (!UUID.test(usedBy)) return stay(p, { error: "Pilih staf yang membuka." });
  if (note && (note.length < 3 || note.length > 300)) return stay(p, { error: "Keterangan 3 sampai 300 huruf, atau kosongkan." });
  return run(p, f, "Tester diganti. Stok berkurang satu.", (db, key) => openTester(db, key, { batchId: batch, depotId: depot, usedBy, note: note || null, replaces: tester }));
}
export async function testerCloseAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const tester = str(f, "tester"), reason = str(f, "reason");
  if (!UUID.test(tester)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3 || reason.length > 200) return stay(p, { error: "Tulis alasannya, 3 sampai 200 huruf." });
  return run(p, f, "Tester dibuang dari daftar.", (db, key) => closeTester(db, key, tester, reason));
}

// Catat Barang Keluar (0388): broken, or used by the clinic itself. What was typed stays in the form's own state.
export async function takeOutAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const [batch, depot] = str(f, "batch").split(":");
  const quantity = dec(str(f, "quantity"));
  const reason = str(f, "reason") as OutReason;
  const note = str(f, "note");
  if (!OUT_REASONS.includes(reason)) return stay(p, { error: "Pilih alasannya." });
  if (!UUID.test(batch ?? "") || !UUID.test(depot ?? "")) return stay(p, { error: "Pilih batch yang keluar." });
  if (!QTY.test(quantity) || Number(quantity) <= 0) return stay(p, { error: `Jumlah harus lebih dari 0. ${QTY_HINT}` });
  if (Number(quantity) > 1000) return stay(p, { error: "Paling banyak 1.000 sekali catat. Periksa jumlahnya." }); // the limit of stock_take_out
  if (note && (note.length < 3 || note.length > 300)) return stay(p, { error: "Keterangan 3 sampai 300 huruf, atau kosongkan." });
  return run(p, f, "Barang keluar dicatat. Stok berkurang.", (db, key) => takeOut(db, key, { batchId: batch, depotId: depot, quantity, reason, note: note || null }));
}

// Berkas pemusnahan (STOCK-18): a correction is a new entry; the newest one is printed.
export async function disposalPapersAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const id = str(f, "disposal");
  const handler = str(f, "handler");
  const no = str(f, "handover_no");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if ((handler === "") !== (no === "")) return keepTyped(stay(p, { error: REASON["disposal papers"] }), f, ["handler", "handover_no"]);
  return keepTyped(await run(p, f, "Berkas pemusnahan disimpan.", (db, key) =>
    saveDisposalPapers(db, key, id, { packagingDestroyed: f.get("packaging") === "on", handlerName: handler || null, handoverNo: no || null })), f, ["handler", "handover_no"]);
}

// Laporan pemusnahan (P15): to whom, when and under which number. The app sends nothing itself.
export async function disposalNoticeAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const id = str(f, "disposal");
  const [to, on, number] = ["reported_to", "reported_on", "report_no"].map((k) => str(f, k));
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const wrong = to.length < 3 ? REASON.disposal_notice : !DATE.test(on) ? "Pilih tanggal laporannya." : null;
  if (wrong) return keepTyped(stay(p, { error: wrong }), f, ["reported_to", "reported_on", "report_no"]);
  return keepTyped(await run(p, f, "Laporan pemusnahan dicatat.", (db, key) => saveDisposalNotice(db, key, id, { to, on, number: number || null })), f, ["reported_to", "reported_on", "report_no"]);
}

// One form for the whole count: "Simpan Dulu" (do=save) keeps what was typed so far, "Ajukan Hitungan" keeps it and submits, so a number typed
// but not saved is never left out of the count. Fields per line: c: counted, w: what the page showed, n: reason, m: the reason shown, t: its name.
// Only a line changed on this page is written, so the number of a colleague on another line stays.
/** A10-05: the first line that counts a part of a piece ("2,5 pcs"). */
async function brokenPiece(db: Db, lines: { id: string; name: string; counted: string; was: string }[]) {
  const typed = lines.filter((l) => l.counted !== l.was && !Number.isInteger(Number(l.counted)));
  const at = typed.length ? await countUnits(db, typed.map((l) => l.id)) : null;
  for (const l of typed) { const no = at?.get(l.id) && partOfPiece({ name: l.name, ...at.get(l.id)! }, l.counted); if (no) return no; }
}
export async function submitCountAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const count = str(f, "count");
  const reason = str(f, "reason");
  const save = str(f, "do") === "save";
  if (!UUID.test(count)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const lines = [...f.keys()].filter((k) => k.startsWith("c:") && UUID.test(k.slice(2))).map((k) => {
    const id = k.slice(2);
    return { id, name: str(f, `t:${id}`), counted: dec(str(f, k)), was: dec(str(f, `w:${id}`)), why: str(f, `n:${id}`), had: str(f, `m:${id}`) };
  }).filter((l) => l.counted !== l.was || l.why !== l.had);
  const odd = lines.find((l) => !QTY.test(l.counted));
  if (odd) return stay(p, { error: `${odd.name}: isi jumlah terhitung (0 atau lebih). ${QTY_HINT}` });
  const vague = lines.find((l) => l.why !== l.had && (l.why.length < 3 || l.why.length > 300));
  if (vague) return stay(p, { error: `${vague.name}: ${REASON["line reason"]}` });
  if (!save && reason.length < 3) return stay(p, { error: "Tulis keterangan hitungan (minimal 3 huruf)." });
  if (save && !lines.length) return stay(p, { error: "Belum ada jumlah baru yang diisi." });
  if (lines.length) {
    const kept = await run(p, f, `${lines.length} batch tercatat.`, (db, key) => saveCountLines(db, key, count,
      lines.map((l) => ({ lineId: l.id, ...(l.counted !== l.was ? { counted: l.counted } : {}), ...(l.why !== l.had ? { note: l.why } : {}) }))), undefined, (db) => brokenPiece(db, lines));
    if (save || kept.error) return kept;
  }
  return run(p, f, "", (db, key) => submitCount(db, key, count, reason), (r) => ({
    ok: r.state === "applied" ? "Selisih dalam batas. Stok sudah disesuaikan." : "Hitungan diajukan dan menunggu persetujuan. Stok belum berubah.",
  }));
}

export async function cancelCountAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const count = str(f, "count");
  if (!UUID.test(count)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Hitungan dibatalkan.", (db, key) => cancelCount(db, key, count));
}

// E2-08: the material class is its own command with its own key (never shared with Simpan Item); the database gates
// the role (pharmacist, purchasing, Admin Pusat) and audits the change.
export async function setClassAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const item = str(f, "item");
  const cls = str(f, "class") as MaterialClass;
  if (!UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!["bulk", "standard", "precise"].includes(cls)) return stay(p, { error: "Pilih kelas bahan." });
  return run(p, f, "Kelas bahan disimpan. Berlaku untuk permintaan bahan berikutnya.", (db, key) => setItemClass(db, key, item, cls));
}

// P27 (rulebook 147): how many days one unit of a cosmetic lasts; empty ends the refill reminder. The database refuses a medicine or a device.
export async function refillDaysAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const item = str(f, "item");
  const days = str(f, "days");
  if (!UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (days && (!/^\d{1,3}$/.test(days) || Number(days) < 1 || Number(days) > 365)) return stay(p, { error: "Isi 1 sampai 365 hari, atau kosongkan.", values: { days } });
  return keepTyped(await run(p, f, days ? "Lama pakai disimpan. Berlaku untuk penyerahan berikutnya." : "Pengingat isi ulang untuk produk ini dihentikan.",
    (db, key) => setRefillDays(db, key, item, days ? Number(days) : null)), f, ["days"]);
}

// E2-04 (CD-21, SET-43): Catat Pemusnahan on a disposal candidate; the database checks the batch, the witness and the approval level.
export async function disposeAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const batch = str(f, "batch");
  const witness = str(f, "witness");
  const quantity = dec(str(f, "quantity"));
  const reason = str(f, "reason");
  if (!UUID.test(batch)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!QTY.test(quantity) || Number(quantity) <= 0) return stay(p, { error: `Jumlah harus lebih dari 0. ${QTY_HINT}` });
  if (!UUID.test(witness)) return stay(p, { error: "Pilih saksi." });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: "Tulis keterangan pemusnahan (3–500 huruf)." });
  return run(p, f, "", (db, key) => disposeBatch(db, key, { batchId: batch, quantity, witnessId: witness, reason }), (r) => ({
    ok: r.state === "posted" ? "Pemusnahan dicatat. Stok batch berkurang." : `Diajukan. Stok berkurang setelah ${r.level === "owner" ? "Owner" : "atasan"} menyetujui.`,
  }));
}

// PR-18 Tandai Obat Khusus (HYG-AUDIT-22): the pharmacist lists a narcotic/psychotropic catalog item (special_item_add:
// pharmacist only; it is then never prescribed, dispensed or used as a room material). A wrong mark is retired with
// Cabut Tanda Khusus below (HYG-AUDIT-25), never deleted.
export async function specialAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const catalog = str(f, "catalog");
  const reason = str(f, "reason");
  if (!UUID.test(catalog)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: "Tulis alasan (3–300 huruf)." });
  return run(p, f, "Item ditandai sebagai obat khusus. Item tidak dapat diresepkan atau diserahkan lagi.", (db, key) => addSpecialItem(db, key, catalog, reason));
}

// HYG-AUDIT-25 Cabut Tanda Khusus: the pharmacist (APJ) retires a wrong special mark with a reason (special_item_retire:
// pharmacist only; the row stays with who, when and why; the item can be marked again).
export async function retireSpecialAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const catalog = str(f, "catalog");
  const reason = str(f, "reason");
  if (!UUID.test(catalog)) return stay(p, { error: REASON["not listed"] }); // same copy as the database refusal (review nit)
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: "Tulis alasan (3–300 huruf)." });
  return run(p, f, "Tanda obat khusus dicabut. Item dapat diresepkan, diserahkan, dan dipakai di ruang tindakan lagi.", (db, key) => retireSpecialItem(db, key, catalog, reason));
}
