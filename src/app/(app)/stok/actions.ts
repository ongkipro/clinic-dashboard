"use server";
// Stok actions (UX-11, PR-17; T-060): Simpan Item, Terima Stok, Tahan / Tarik / Lepas batch, Buka Vial, Atur
// Min/Target, Hitung Stok (mulai, catat, ajukan, batalkan). Each refuses a form rendered in another context first
// (HYG-009 B2-1), carries the form's idempotency key (rotated after a known answer: n; kept after an unknown outcome so a
// retry replays, and after a refusal before the database call), and lets the database decide authority and validity.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import {
  cancelCount, disposeBatch, disposeVial, holdBatch, recordCount, saveItem, setLevel, startCount, submitCount, type BatchState,
  type ReceiveReason, type Storage,
} from "../../../modules/inventory/stock";
import { receiveFromSupplier } from "../../../modules/purchasing/suppliers/suppliers";
import { QTY_HINT, qtyField } from "../../../modules/import/sheet";
import { parseWhole } from "../../../modules/settings/spec";
import { openVialIn, startDepotCount } from "../../../modules/inventory/depots/depots";
import { receiveCosted } from "../../../modules/inventory/costing/costing";
import { type MaterialClass, setItemClass } from "../../../modules/inventory/materials/materials";
import { addSpecialItem, retireSpecialItem } from "../../../modules/pharmacy/pharmacy";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry";

// values (round 4, review R3-m1): on a refusal the typed fields come back, so a remounted form keeps them.
export type StockFormState = { error?: string; ok?: string; n?: number; id?: string; values?: Record<string, string> };
const keepTyped = (r: StockFormState, f: FormData, names: string[]): StockFormState =>
  r.error ? { ...r, values: Object.fromEntries(names.map((k) => [k, str(f, k)])) } : r;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat mengubah stok.",
  ERR_NOT_FOUND: "Item, batch, atau hitungan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data stok sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mengubah stok.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_STOCK_UNFIT: "Stok kedaluwarsa, ditarik, atau melewati batas pakai.",
  ERR_STOCK_INSUFFICIENT: "Stok tidak cukup.",
};
const REASON: Record<string, string> = {
  "the unit is in use": "Satuan tidak dapat diubah: item sudah punya batch, batas stok, atau hitungan.",
  "vials of this item were opened": "Ukuran vial tidak dapat dihapus: vial item ini pernah dibuka.",
  "a batch without expiry cannot be received": "Batch tanpa tanggal kedaluwarsa tidak dapat diterima.",
  expired: "Batch sudah kedaluwarsa dan tidak dapat diterima.",
  recalled: "Batch ini sudah ditarik dan tidak dapat diterima lagi.",
  "a vial of this batch is already open": "Masih ada vial terbuka dari batch ini di depot itu.",
  // HYG-AUDIT-47 (0166): a lapsed open vial is wasted first.
  "a lapsed vial is open": "Vial batch ini di depot itu sudah lewat batas pakai. Ajukan Buang Sisa Vial dulu; vial baru bisa dibuka setelah disetujui.",
  "depot not found": "Depot tidak ditemukan di cabang ini. Muat ulang halaman.",
  "vial not found": "Vial tidak ditemukan di cabang ini. Muat ulang halaman.",
  "the vial is closed": "Vial ini sudah habis atau ditutup. Muat ulang halaman.",
  "the vial changed since the request": "Isi vial sudah berubah sejak diajukan. Muat ulang halaman.",
  "the vial waits for its disposal decision": "Vial ini menunggu persetujuan untuk dibuang; vial baru dibuka setelah diputuskan.",
  "the witness cannot approve this disposal": "Saksi tidak boleh Owner untuk nilai setinggi ini; pilih staf lain.",
  "unit cost": "Isi harga satuan (rupiah, angka bulat).",
  "not a vial item": "Item ini bukan vial.",
  "the batch is empty": "Batch ini kosong.",
  "a batch is already in an open count": "Sebagian batch masih dalam hitungan lain yang belum selesai.",
  "no stock to count": "Tidak ada stok untuk dihitung.",
  "every line must be counted": "Isi jumlah terhitung untuk setiap batch.",
  "stock moved since the count started": "Stok bergerak sejak hitungan dimulai. Batalkan dan mulai hitungan baru.",
  "the catalog item already has a stock item": "Item katalog ini sudah ada di Master Item.",
  "the item is inactive": "Item ini nonaktif.",
  "the batch is fit": "Batch ini masih layak pakai; pemusnahan hanya untuk batch kedaluwarsa, ditarik, dikarantina, atau suhu menyimpang.",
  "more than the batch holds": "Jumlah melebihi sisa batch.",
  "the batch no longer holds the quantity": "Sisa batch sudah berubah. Muat ulang halaman.",
  "a disposal of this batch is waiting for approval": "Pemusnahan batch ini masih menunggu persetujuan.",
  "the witness is the requester": "Saksi harus staf lain, bukan Anda sendiri.",
  "witness not found": "Saksi tidak ditemukan atau tidak aktif di cabang ini.",
  supplier_required: "Pilih pemasok. Penerimaan selalu dicatat dengan pemasoknya; tanpa pemasok hanya untuk stok awal.",
  unit_cost_required: "Isi harga satuan (rupiah, angka bulat).",
  "supplier not found": "Pemasok tidak ditemukan. Muat ulang halaman.",
  "the supplier is inactive": "Pemasok ini nonaktif.",
  "already listed": "Item ini sudah tercatat sebagai obat khusus.",
  "not listed": "Tanda obat khusus item ini sudah dicabut. Muat ulang halaman.",
  "catalog item not found": "Item katalog tidak ditemukan. Muat ulang halaman.",
  reason: "Tulis alasan (3–300 huruf).",
  "unit cost or delivery note": "Periksa harga satuan dan nomor surat jalan (huruf, angka, titik, garis miring, spasi atau tanda hubung).",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
// Round 3: one Indonesian quantity rule for every stock form, shared with the spreadsheet import (parseQtyId): "." groups thousands,
// "," is the decimal separator (up to 4 decimals, as the schema); a mixed or invalid grouping becomes "x", which every check below
// refuses (an empty field stays empty for the optional vial size).
const dec = (s: string) => qtyField(s);
const next = (p: StockFormState, s: StockFormState): StockFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-96 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep
// after an unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: StockFormState, s: StockFormState): StockFormState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("stok: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
// refused: a field refusal reported after the key and rendered-context checks (a stale form is still reported as stale) and before the
// database call, so it keeps n like any refusal before the database (HYG-AUDIT-96; thrown inside fn it was a known answer and rotated).
async function run<R>(p: StockFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<R>, extra?: (r: R) => Partial<StockFormState>,
  refused?: string): Promise<StockFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  if (refused) return stay(p, { error: refused });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-2 MINOR-4).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, n: p.n ?? 0 };
    return next(p, { error: message(e) });
  }
  revalidatePath("/stok", "layout");
  return next(p, { ok, ...(extra ? extra(r) : {}) });
}
const branchOf = (f: FormData) => {
  const b = str(f, "branch");
  return UUID.test(b) ? b : null;
};

export async function saveItemAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const item = str(f, "item");
  const cat = str(f, "catalog_item");
  const unit = str(f, "unit");
  const vial = dec(str(f, "vial_size"));
  const hours = str(f, "opened_use_hours");
  const storage = str(f, "storage") as Storage;
  if (item && !UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!item && !UUID.test(cat)) return stay(p, { error: "Pilih item katalog." });
  if (!/^[a-zA-Z][a-zA-Z0-9.]{0,11}$/.test(unit)) return stay(p, { error: "Tulis satuan pakai (mis. ml, U, pcs)." });
  if ((vial === "") !== (hours === "") || (vial && !QTY.test(vial)) || (hours && !/^\d{1,4}$/.test(hours)))
    return stay(p, { error: `Untuk vial isi ukuran vial dan batas pakai (jam) bersama; kosongkan keduanya untuk item lain. ${QTY_HINT}` });
  if (!["ruang", "sejuk", "dingin"].includes(storage)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, item ? "Item disimpan." : "Item ditambahkan ke Master Item.", (db, key) =>
    saveItem(db, key, item || null, {
      catalogItemId: item ? undefined : cat, unit, vialSize: vial || null, openedUseHours: hours ? Number(hours) : null, storage,
      registrationNo: str(f, "registration_no") || null, highValue: f.get("high_value") === "on", active: item ? f.get("active") === "on" : true,
    }), (r) => ({ id: r.itemId }));
}

export async function receiveAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  return keepTyped(await receive(p, f), f, ["reason", "supplier", "batch_no", "expiry", "quantity", "unit_cost", "note"]);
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
  if (reason === "stok_awal") {
    return run(p, f, "Stok awal diterima dengan nilainya.", (db, key) =>
      receiveCosted(db, key, branchOf(f), { itemId: item, batchNo, expiry, quantity, reason, unitCost: cost as number }), undefined, costOk ? undefined : REASON.unit_cost_required);
  }
  // DEC-145 (4) (BILL-34, 11 posting table: goods receipt → GRNI, always): a Penerimaan is a direct supplier receipt
  // (supplier_receive: the supplier, its unit cost, Dr inventory / Cr GRNI that the supplier invoice clears). Refused by
  // run(), after the key and rendered-context checks, so a stale form is still reported as stale.
  const supplier = str(f, "supplier");
  const note = str(f, "note");
  return run(p, f, "Stok diterima.", (db, key) =>
    receiveFromSupplier(db, key, branchOf(f), { supplierId: supplier, itemId: item, batchNo, expiry, quantity, unitCost: cost as number, reason, deliveryNote: note || null }),
    undefined, !UUID.test(supplier) ? REASON.supplier_required : costOk ? undefined : REASON.unit_cost_required);
}

export async function holdAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const batch = str(f, "batch");
  const state = str(f, "state") as BatchState;
  const reason = str(f, "reason");
  if (!UUID.test(batch)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!["quarantined", "temperature_excursion", "recalled", "active"].includes(state)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  // T-065 (PR-18): every hold and release carries the pharmacist's reason (kept in the batch's hold history).
  if (reason.length < 3) return stay(p, { error: "Tulis alasan (minimal 3 huruf)." });
  const ok = state === "active" ? "Batch dilepas; dapat dipakai lagi." : state === "recalled" ? "Batch ditarik."
    : state === "temperature_excursion" ? "Batch ditahan: suhu menyimpang." : "Batch dikarantina.";
  return run(p, f, ok, (db, key) => holdBatch(db, key, batch, state, reason));
}

// Buka Vial in the depot that holds the batch (HYG-AUDIT-46: stock_vial_open always used the default gudang, so a vial held in a room
// depot could not be opened there); the page offers the depots holding the batch without an open vial in use.
export async function openVialAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const batch = str(f, "batch");
  const depot = str(f, "depot");
  if (!UUID.test(batch)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(depot)) return stay(p, { error: "Pilih depot tempat vial dibuka." });
  return run(p, f, "Vial dibuka; batas pakai mulai berjalan.", (db, key) => openVialIn(db, key, batch, depot));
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
    ok: r.state === "posted" ? "Sisa vial dibuang; stok depot dikurangi."
      : r.level === "owner" ? "Diajukan; sisa vial dibuang setelah Owner menyetujui di Persetujuan."
      : "Diajukan; sisa vial dibuang setelah persetujuan kedua di Persetujuan.",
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
  if (!QTY.test(min) || !QTY.test(target) || Number(target) < Number(min)) return stay(p, { error: `Isi minimum dan target; target harus sama atau lebih dari minimum. ${QTY_HINT}` });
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

export async function recordCountAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const count = str(f, "count");
  const line = str(f, "line");
  const counted = dec(str(f, "counted"));
  if (!UUID.test(count) || !UUID.test(line)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!QTY.test(counted)) return stay(p, { error: `Isi jumlah terhitung (0 atau lebih). ${QTY_HINT}` });
  return run(p, f, "Tercatat.", (db, key) => recordCount(db, key, count, line, counted));
}

export async function submitCountAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const count = str(f, "count");
  const reason = str(f, "reason");
  if (!UUID.test(count)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3) return stay(p, { error: "Tulis keterangan hitungan (minimal 3 huruf)." });
  return run(p, f, "", (db, key) => submitCount(db, key, count, reason), (r) => ({
    ok: r.state === "applied" ? "Selisih dalam batas; penyesuaian stok diterapkan." : "Selisih melewati batas; menunggu persetujuan di Persetujuan.",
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
  return run(p, f, "Kelas bahan disimpan; berlaku untuk permintaan bahan berikutnya.", (db, key) => setItemClass(db, key, item, cls));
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
    ok: r.state === "posted" ? "Pemusnahan dicatat; stok batch dikurangi." : r.level === "owner" ? "Menunggu persetujuan Owner di Persetujuan." : "Menunggu persetujuan kedua di Persetujuan.",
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
  return run(p, f, "Item ditandai sebagai obat khusus; tidak dapat diresepkan atau diserahkan.", (db, key) => addSpecialItem(db, key, catalog, reason));
}

// HYG-AUDIT-25 Cabut Tanda Khusus: the pharmacist (APJ) retires a wrong special mark with a reason (special_item_retire:
// pharmacist only; the row stays with who, when and why; the item can be marked again).
export async function retireSpecialAction(p: StockFormState, f: FormData): Promise<StockFormState> {
  const catalog = str(f, "catalog");
  const reason = str(f, "reason");
  if (!UUID.test(catalog)) return stay(p, { error: REASON["not listed"] }); // same copy as the database refusal (review nit)
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: "Tulis alasan (3–300 huruf)." });
  return run(p, f, "Tanda obat khusus dicabut; item kembali dapat diresepkan, diserahkan, dan dipakai di ruang tindakan.", (db, key) => retireSpecialItem(db, key, catalog, reason));
}
