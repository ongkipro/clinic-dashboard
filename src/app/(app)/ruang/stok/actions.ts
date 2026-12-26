"use server";
// Stok Ruang (GF-2, 0493): Minta Isi Ruang and its answer from the pharmacy, Buka Kemasan, Batas Isi and Hitung Ruang. Each refuses a form rendered in another context
// first (HYG-009 B2-1) and carries the form's key; the database decides who may do what.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { refusedFields, str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { closeRefill, countRoom, issueRefill, openPack, requestRefill, roomStock, setRoomLevel } from "../../../../modules/inventory/rooms";
import { partOfPiece, QTY_HINT, qtyField } from "../../../../modules/import/sheet";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";

export type RoomStockState = { error?: string; ok?: string; n?: number; /** the refused inputs */ fields?: Record<string, string> };
const QTY = /^\d{1,7}(\.\d{1,4})?$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini di Stok Ruang.",
  ERR_NOT_FOUND: "Ruang atau barangnya tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Isi ruang sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_STOCK_INSUFFICIENT: "Stok di depot asal tidak cukup. Kurangi jumlahnya atau pilih depot lain.",
  ERR_STOCK_UNFIT: "Batch ini kedaluwarsa atau ditahan. Beri tahu apoteker.",
};
const REASON: Record<string, string> = {
  refill_open: "Ruang ini masih punya permintaan yang menunggu apoteker. Tunggu dijawab, atau batalkan dulu.",
  refill_answered: "Permintaan ini sudah dijawab. Muat ulang halaman.",
  pharmacist_opens: "Barang ini dibuka oleh apoteker.",
  "a vial of this batch is already open": "Kemasan dari batch ini sudah ada yang terbuka. Habiskan dulu.",
  "a lapsed vial is open": "Kemasan terbuka dari batch ini sudah lewat batas pakai. Minta apoteker membuangnya dulu.",
  "the vial waits for its disposal decision": "Kemasan terbuka dari batch ini menunggu persetujuan untuk dibuang.",
  "the batch is empty": "Batch ini sudah habis di ruang.",
  "no stock to count": "Tidak ada barang yang bisa dihitung di ruang ini.",
  room_changed: "Isi ruang berubah selama dihitung. Muat ulang halaman lalu hitung lagi.",
  "a batch is already in an open count": "Ruang ini sedang dihitung atau hitungan sebelumnya menunggu keputusan.",
  reason: "Tulis alasannya, 3 sampai 300 huruf.",
  note: "Tulis catatan 3 sampai 300 huruf, atau kosongkan.",
};
const next = (p: RoomStockState, s: RoomStockState): RoomStockState => ({ ...s, n: (p.n ?? 0) + 1 });
const stay = (p: RoomStockState, s: RoomStockState): RoomStockState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("ruang/stok", e);
};
async function run(p: RoomStockState, f: FormData, fn: (db: Db, key: string) => Promise<string | /** refused before anything was written */ RoomStockState>): Promise<RoomStockState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  let ok: string | RoomStockState;
  try {
    ok = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    return known(e) ? next(p, { error: message(e) }) : { ...p, error: message(e), ok: undefined, n: p.n ?? 0 };
  }
  if (typeof ok !== "string") return stay(p, ok);
  revalidatePath("/ruang", "layout");
  revalidatePath("/apotek", "layout");
  return next(p, { ok });
}
/** The fields q:<id>; the refusal, with every wrong field, when one of them is no quantity. Empty ones are left out. */
function quantities(f: FormData, zero = false): { id: string; quantity: string }[] | NonNullable<ReturnType<typeof refusedFields>> {
  const out: { id: string; quantity: string }[] = [], wrong: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    if (!k.startsWith("q:") || typeof v !== "string") continue;
    const id = k.slice(2), q = qtyField(v);
    if (q === "") continue;
    if (!UUID.test(id) || !QTY.test(q)) wrong[k] = `Tulis jumlahnya dengan benar. ${QTY_HINT}`;
    else if (zero || Number(q) > 0) out.push({ id, quantity: q });
  }
  return refusedFields(wrong) ?? out;
}

export async function refillAction(p: RoomStockState, f: FormData): Promise<RoomStockState> {
  const depot = str(f, "depot"), note = str(f, "note"), ls = quantities(f);
  if (!UUID.test(depot)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!Array.isArray(ls)) return stay(p, ls);
  if (ls.length === 0) return stay(p, { error: "Isi jumlah minimal satu barang." });
  if (note && (note.length < 3 || note.length > 300)) return stay(p, { error: REASON.note });
  return run(p, f, async (db, key) => { await requestRefill(db, key, depot, { lines: ls.map((l) => ({ itemId: l.id, quantity: l.quantity })), note: note || null }); return "Permintaan dikirim ke apoteker."; });
}
export async function issueRefillAction(p: RoomStockState, f: FormData): Promise<RoomStockState> {
  const refill = str(f, "refill"), from = str(f, "from"), ls = quantities(f);
  if (!UUID.test(refill)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(from)) return stay(p, { error: "Pilih depot asal barangnya." });
  if (!Array.isArray(ls)) return stay(p, ls);
  if (ls.length === 0) return stay(p, { error: "Isi jumlah yang dikeluarkan, atau tolak permintaannya." });
  return run(p, f, async (db, key) => { await issueRefill(db, key, refill, { fromDepotId: from, lines: ls.map((l) => ({ itemId: l.id, quantity: l.quantity })) }); return "Barang dipindahkan ke ruang."; });
}
export async function closeRefillAction(p: RoomStockState, f: FormData): Promise<RoomStockState> {
  const refill = str(f, "refill"), reason = str(f, "reason");
  if (!UUID.test(refill)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, async (db, key) => ((await closeRefill(db, key, refill, reason || null)).result === "refused" ? "Permintaan ditolak. Alasannya terlihat di Stok Ruang." : "Permintaan dibatalkan."));
}
export async function openPackAction(p: RoomStockState, f: FormData): Promise<RoomStockState> {
  const depot = str(f, "depot"), batch = str(f, "batch");
  if (!UUID.test(depot) || !UUID.test(batch)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, async (db, key) => { await openPack(db, key, depot, batch); return "Kemasan dicatat dibuka. Batas pakainya terlihat di daftar."; });
}
export async function levelAction(p: RoomStockState, f: FormData): Promise<RoomStockState> {
  const depot = str(f, "depot"), item = str(f, "item"), par = qtyField(str(f, "par")) || "0";
  if (!UUID.test(depot) || !UUID.test(item)) return stay(p, { error: "Pilih barangnya." });
  if (!QTY.test(par)) return stay(p, { error: `Tulis batas isinya dengan benar. ${QTY_HINT}` });
  return run(p, f, async (db, key) => { await setRoomLevel(db, key, depot, item, par); return Number(par) === 0 ? "Batas isi dihapus." : "Batas isi disimpan."; });
}
export async function countAction(p: RoomStockState, f: FormData): Promise<RoomStockState> {
  const depot = str(f, "depot"), note = str(f, "note"), ls = quantities(f, true), asked = f.getAll("batch").map(String);
  if (!UUID.test(depot)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!Array.isArray(ls)) return stay(p, ls);
  const empty = refusedFields(Object.fromEntries(asked.filter((b) => !ls.some((l) => l.id === b)).map((b) => [`q:${b}`, "Isi jumlahnya. Tulis 0 bila tidak ada."])));
  if (empty || asked.length === 0) return stay(p, { fields: empty?.fields, error: "Isi jumlah semua barang. Tulis 0 bila tidak ada." });
  if (note && (note.length < 3 || note.length > 300)) return stay(p, { error: REASON.note });
  return run(p, f, async (db, key) => {
    const parts = ls.filter((l) => !Number.isInteger(Number(l.quantity)));
    const items = parts.length ? (await roomStock(db)).rooms.find((r) => r.id === depot)?.items ?? [] : [];
    const broken = refusedFields(Object.fromEntries(parts.map((l) => {
      const i = items.find((x) => x.batches.some((b) => b.batch_id === l.id));
      return [`q:${l.id}`, i && partOfPiece({ name: i.name, unit: i.unit, has: i.batches.find((b) => b.batch_id === l.id)!.quantity }, l.quantity)];
    })));
    if (broken) return broken;
    return (await countRoom(db, key, depot, { lines: ls.map((l) => ({ batchId: l.id, counted: l.quantity })), note: note || null })).state === "applied"
      ? "Hitungan cocok dengan catatan." : "Hitungan terkirim. Ada selisih, jadi manajer yang memutuskan.";
  });
}
