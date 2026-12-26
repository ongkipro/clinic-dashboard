"use server";
// Akan Habis (GF-5, 0503): accept the proposed limits, one by one or all.
import { str, UUID } from "../../../../lib/form";
import { setLevels } from "../../../../modules/inventory/run-out";
import { goodsRun, type GoodsState, stay } from "../run";

/** Ticked rows arrive as `pick` = <item id>:<minimum>:<target>, the figures the person saw. */
export async function acceptLimits(p: GoodsState, f: FormData): Promise<GoodsState> {
  const branch = str(f, "branch");
  const lines = f.getAll("pick").flatMap((v) => {
    const [itemId, min, target] = String(v).split(":");
    return UUID.test(itemId) && /^\d{1,9}$/.test(min ?? "") && /^\d{1,9}$/.test(target ?? "") ? [{ itemId, min, target }] : [];
  });
  if (lines.length === 0) return stay(p, "Centang minimal satu usulan.");
  if (lines.length !== f.getAll("pick").length || lines.length > 500 || (branch && !UUID.test(branch))) return stay(p, "Periksa kembali isian.");
  return goodsRun(p, f, { ok: (n: { count: number }) => `Batas ${n.count} barang disimpan. Buat PO memakai batas yang baru.`, where: "stok/akan-habis" }, (db, key) => setLevels(db, key, branch || null, lines));
}
