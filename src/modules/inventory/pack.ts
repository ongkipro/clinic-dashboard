// Purchase packs (N08, 19 Master Item "satuan beli/pakai, konversi"; migration 0217): an item may name the unit it is bought in and how many
// use units one pack holds (1 box = 100 pcs). Stock, costs and movements stay in the use unit; only an amount typed in packs is converted here.
import type pg from "pg";
import { StockError } from "./stock";

export type Pack = { purchase_unit: string | null; pack_size: number | null };
export const hasPack = (p: Pack): p is { purchase_unit: string; pack_size: number } => p.purchase_unit !== null && p.pack_size !== null && p.pack_size > 0;

const [ZERO, ONE] = [BigInt(0), BigInt(10_000)]; // 1 in ten-thousandths
const DEC = /^\d{1,10}(\.\d{1,4})?$/;
// Exact in ten-thousandths (at most 4 decimals on both sides), so no float ever rounds a quantity.
const scaled = (s: string) => {
  const [a, b = ""] = s.split(".");
  return BigInt(a) * ONE + BigInt(b.padEnd(4, "0"));
};
/** Packs to use units: "2" boxes of 100 = "200"; null when it is no quantity, or not representable with 4 decimals. */
export function packToUnits(packs: string, packSize: string | number): string | null {
  const size = String(packSize);
  if (!DEC.test(packs) || !DEC.test(size) || Number(size) <= 0) return null;
  const x = scaled(packs) * scaled(size);
  if (x % ONE !== ZERO) return null;
  const v = x / ONE;
  const frac = (v % ONE).toString().padStart(4, "0").replace(/0+$/, "");
  const out = `${v / ONE}${frac ? `.${frac}` : ""}`;
  return DEC.test(out) ? out : null;
}
/** The price of one use unit from the price of a pack, in whole rupiah; null when it does not divide (the caller asks for the unit price). */
export function packPriceToUnit(packPrice: number, packSize: string | number): number | null {
  if (!DEC.test(String(packSize)) || !Number.isSafeInteger(packPrice) || packPrice < 0) return null;
  const size = scaled(String(packSize));
  if (size <= ZERO) return null;
  const x = BigInt(packPrice) * ONE;
  const unit = x % size === ZERO ? Number(x / size) : null;
  return Number.isSafeInteger(unit) ? unit : null;
}

/** The items that name a pack; the column is readable under the stock_items policy. */
export async function itemPacks(db: pg.ClientBase, itemIds?: string[]): Promise<Map<string, { purchase_unit: string; pack_size: string }>> {
  const { rows } = await db.query<{ id: string; purchase_unit: string; pack_size: string }>(
    `select id, purchase_unit, trim_scale(pack_size)::text as pack_size from stock_items where pack_size is not null and ($1::uuid[] is null or id = any ($1))`, [itemIds ?? null]);
  return new Map(rows.map((r) => [r.id, r]));
}
/** An amount and a price typed per pack, in use units; the pack is read here, never taken from the form. */
export async function packLine(db: pg.ClientBase, itemId: string, packs: string, packPrice: number): Promise<{ quantity: string; unitPrice: number }> {
  const pack = (await itemPacks(db, [itemId])).get(itemId);
  const quantity = pack && packToUnits(packs, pack.pack_size);
  if (!pack || !quantity) throw new StockError("ERR_INVALID_INPUT", "pack");
  const unitPrice = packPriceToUnit(packPrice, pack.pack_size);
  if (unitPrice === null) throw new StockError("ERR_INVALID_INPUT", "pack price");
  return { quantity, unitPrice };
}
