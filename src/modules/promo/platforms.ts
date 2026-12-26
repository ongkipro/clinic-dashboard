// Voucher Platform (MF-6, 0529): a platform sold a voucher for this clinic; its code pays a bill here and the platform pays the clinic later, less its fee.
// An offer is a price of one treatment there: a promo code of its own that asks for this way of paying. Off until the owner switches a platform on.
import type pg from "pg";
import { type Json, runCommand } from "../../lib/command";
import { call } from "../cashier/kasir/kasir";

export type PlatformOffer = { id: string; name: string; item_id: string; item: string | null; price: number; active: boolean; code: string; used: number };
export type VoucherPlatform = { id: string; name: string; active: boolean; offers: PlatformOffer[] };
export const voucherPlatforms = (db: pg.ClientBase) => call(async () => (await db.query(`select voucher_platforms_list() as r`)).rows[0].r as VoucherPlatform[]);

async function command(db: pg.ClientBase, name: string, key: string, body: Json, sql: string, args: unknown[]): Promise<string> {
  const out = await call(() => runCommand<{ r: Json }>(db, { command: name, key, body }, async (c) => ({ r: (await c.query(sql, args)).rows[0].r as string })));
  if (!out.ok) throw out.error;
  return out.result.r as string;
}
export const addPlatform = (db: pg.ClientBase, key: string, name: string) => command(db, "voucher_platform_add", key, { name }, `select voucher_platform_add($1, $2) as r`, [key, name]);
export const switchPlatform = (db: pg.ClientBase, id: string, active: boolean) => call(async () => { await db.query(`select voucher_platform_switch($1, $2)`, [id, active]); });
export type NewOffer = { platformId: string; name: string; itemId: string; price: number };
export const createOffer = (db: pg.ClientBase, key: string, o: NewOffer) => {
  const p = { platform_id: o.platformId, name: o.name, item_id: o.itemId, price: o.price };
  return command(db, "platform_offer_create", key, p, `select platform_offer_create($1, $2::jsonb) as r`, [key, JSON.stringify(p)]);
};
export const endOffer = (db: pg.ClientBase, id: string) => call(async () => { await db.query(`select platform_offer_end($1)`, [id]); });
