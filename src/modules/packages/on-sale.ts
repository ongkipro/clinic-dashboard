// Package sale stop/resume (0664_package_sale_stop): stop selling a package template clinic-wide and resume it with who, when and why;
// catalog_stopped lists stopped packages and inactive stock items (one definition of "stopped" across the app).
import type pg from "pg";
import { call, command } from "./packages";

export type StoppedItem = {
  item_id: string;
  version_id: string | null;
  kind: string;
  since: string | null;
  by_name: string | null;
  reason: string | null;
};

export const stoppedItems = async (db: pg.ClientBase): Promise<Map<string, StoppedItem>> => {
  const rows = await call(async () => ((await db.query(`select catalog_stopped() as r`)).rows[0]?.r ?? []) as StoppedItem[]);
  return new Map(rows.map((r) => [r.item_id, r]));
};

export async function setPackageSale(db: pg.ClientBase, key: string, itemId: string, onSale: boolean, reason: string): Promise<{ on_sale: boolean; changed: boolean }> {
  const out = await command<{ on_sale: boolean; changed: boolean; version?: number }>(
    db,
    "package_sale_set",
    key,
    { item_id: itemId, on_sale: onSale, reason },
    `select package_sale_set($1, $2, $3) as r`,
    [itemId, onSale, reason],
  );
  return out.result;
}
