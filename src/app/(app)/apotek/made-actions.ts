"use server";
// Pakai Racikan Persediaan (GF-10, 0548): one prescription filled from a batch made ahead. Stock leaves at the hand-over.
import { str, UUID } from "../../../lib/form";
import { fillFromMaking } from "../../../modules/inventory/making";
import { goodsRun, type GoodsState, stay } from "../stok/run";
import { BLOCKER_LABEL } from "./labels";
import { RX_REASON } from "./rx-reasons";

export async function madeAction(p: GoodsState, f: FormData): Promise<GoodsState> {
  const id = str(f, "dispensing"), batch = str(f, "batch");
  if (!UUID.test(id) || !UUID.test(batch)) return stay(p, "Pilih racikannya. Muat ulang halaman bila daftarnya kosong.");
  return goodsRun(p, f, { ok: "Racikan dipilih. Siapkan obatnya, lalu cetak etiketnya.", where: "apotek/racik", path: "/apotek", reason: { ...BLOCKER_LABEL, ...RX_REASON, use_by: "Batas pakai racikan ini lebih pendek dari lama pemakaian pasien." } }, (db, key) => fillFromMaking(db, key, id, batch));
}
