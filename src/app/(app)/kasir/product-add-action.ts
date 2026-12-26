"use server";
// Tambah Produk on the bill of a visit (MW-12): the products Jual Cepat sells, by name, code or barcode. kasir_counter_items decides the roles, the branch and what
// may be sold without a prescription; the price is the one of this branch now.
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { unsure } from "../../../lib/unsure";
import { type CounterItem, kasirCounterItems } from "../../../modules/cashier/kasir/kasir";
import { UUID } from "../../../lib/form";
import { freeStock } from "../../../modules/inventory/free";
import { itemPhotos } from "../../../modules/org/photos/photos";
import { appPool, requestContext } from "../../../modules/org/context/store";

export type ProductHits = { hits?: CounterItem[]; q?: string; error?: string };
const MAX = 12;

export async function findProductAction(branch: string | null, text: string): Promise<ProductHits> {
  const q = typeof text === "string" ? text.trim().slice(0, 80) : "";
  if (q.length < 2) return { error: "Tulis minimal 2 huruf nama produk, kode, atau pindai barcode.", q };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Anda tidak memiliki akses untuk menjual produk.", q };
  const c = rc.active.context;
  try {
    const at = c.activeBranchId ?? (typeof branch === "string" && UUID.test(branch) ? branch : null);
    return { q, hits: await withTenantContext(await appPool(), c, async (db) => {
      const hits = ((await kasirCounterItems(db, at as string, q)) as CounterItem[]).slice(0, MAX);
      const stock = await freeStock(db, at as string, hits.map((x) => x.item_id));
      const photos = await itemPhotos(db, hits.map((x) => x.item_id));
      return hits.map((x) => ({ ...x, stock: stock[x.item_id] ?? null, photo: photos[x.item_id] ?? null }));
    }) };
  } catch (e) {
    if (e instanceof CommandError) return { error: "Anda tidak memiliki akses untuk menjual produk di cabang ini.", q };
    return { error: unsure("kasir produk", e, "Pencarian belum berhasil. Coba lagi."), q };
  }
}
