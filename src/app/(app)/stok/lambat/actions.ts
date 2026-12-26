"use server";
// Lambat dan Hampir Kedaluwarsa (GF-8, 0522): one decision per batch; it leaves the list until its date.
import { str, UUID } from "../../../../lib/form";
import { decideBatch, SLOW_ACTIONS, type SlowAction } from "../../../../modules/inventory/slow";
import { goodsRun, type GoodsState, stay } from "../run";

export async function decideAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const batch = str(f, "batch"), action = str(f, "action") as SlowAction, until = str(f, "until"), note = str(f, "note");
  if (!UUID.test(batch)) return stay(p, "Periksa kembali isian.");
  if (!SLOW_ACTIONS.includes(action)) return stay(p, "Pilih yang akan dilakukan.", "action");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return stay(p, "Pilih kapan barang ini dilihat lagi.", "until");
  if (note && (note.length < 3 || note.length > 300)) return stay(p, "Tulis catatan 3 sampai 300 huruf, atau kosongkan.", "note");
  const next: Record<SlowAction, string> = { first: "Dicatat untuk didahulukan.", send: "Dicatat. Lanjutkan dengan Kirim Transfer.", return: "Dicatat. Lanjutkan dengan Catat Retur.", promo: "Usulan terkirim ke Marketing.", leave: "Dibiarkan sampai tanggal itu." };
  return goodsRun(p, f, { ok: `${next[action]} Barisnya pindah ke Sudah diputuskan.`, where: "stok/lambat", reason: {
    until: "Pilih tanggal mulai besok, paling jauh satu tahun.", batch_gone: "Batch ini sudah habis atau tidak layak pakai lagi. Muat ulang halaman.", promo_cosmetic: "Hanya kosmetik yang bisa diusulkan untuk promo.",
    no_return: "Pemasok tidak lagi menerima retur batch ini. Pilih yang lain.",
  } }, (db, key) => decideBatch(db, key, { batchId: batch, action, until, note: note || null }));
}
