// Stok Ruang (GF-2, 0493): what lies in the treatment rooms of the branch, a refill without a patient, opening a pack, the nurse's blind count and ordinary goods used
// from the room itself. Quantities and dates only: no price or value leaves the database here.
import type pg from "pg";
import { command, type Qty, qty, read } from "./stock";

export type RoomBatch = { batch_id: string; batch_no: string; expiry: string; quantity: number; unfit: string | null; near: boolean; opened: { at: string; use_by: string; remaining: number; lapsed: boolean } | null };
/** `ordinary`: no toxin, nothing of high value; only these are counted and opened by the room. `usable`: also no medicine, so the room may use it without the pharmacist. `free`: fit and not issued for a patient. */
export type RoomItem = { item_id: string; name: string; unit: string; storage: "ruang" | "sejuk" | "dingin"; ordinary: boolean; usable: boolean; openable: boolean; par: number | null; quantity: number; free: number; batches: RoomBatch[] };
export type RefillLine = { item_id: string; name: string; unit: string; quantity: number; issued: number | null; /** what lies in the room now */ there: number };
export type Refill = { id: string; state: "requested" | "issued" | "refused" | "cancelled"; depot_id: string; depot: string; note: string | null; reason: string | null; requested_at: string; closed_at: string | null; by: string | null; lines: RefillLine[] };
export type StockRoom = { id: string; name: string; refill: Refill | null; last_refill: Refill | null; count_waits: boolean; counted_at: string | null; items: RoomItem[] };
export type RoomStock = { today: string; goods: { id: string; name: string; unit: string }[]; rooms: StockRoom[] };

export const roomStock = (db: pg.ClientBase) => read<RoomStock>(db, `select room_stock_list() as r`, []);
export const openRefills = (db: pg.ClientBase) => read<Refill[]>(db, `select room_refill_list() as r`, []);
/** What to ask for: what is missing up to the level of the room. */
export const refillProposal = (r: StockRoom) => r.items.flatMap((i) => {
  const fit = i.batches.filter((b) => !b.unfit && !b.opened?.lapsed).reduce((n, b) => n + b.quantity, 0);
  return i.par !== null && fit < i.par ? [{ itemId: i.item_id, quantity: Math.round((i.par - fit) * 10_000) / 10_000 }] : [];
});

type Ask = { itemId: string; quantity: Qty };
const lines = (xs: Ask[]) => xs.map((x) => ({ item_id: x.itemId, quantity: qty(x.quantity) }));
export const setRoomLevel = (db: pg.ClientBase, key: string, depotId: string, itemId: string, par: Qty) =>
  command<null>(db, "room_level_set", key, { depot_id: depotId, item_id: itemId, par: qty(par) }, `select room_level_set($1, $2, $3) as r`, [depotId, itemId, par]);
export async function requestRefill(db: pg.ClientBase, key: string, depotId: string, p: { lines: Ask[]; note?: string | null }) {
  const body = { lines: lines(p.lines), note: p.note ?? null };
  const out = await command<string>(db, "room_refill_request", key, { depot_id: depotId, ...body }, `select room_refill_request($1, $2, $3::jsonb) as r`, [key, depotId, JSON.stringify(body)]);
  return { refillId: out.result!, replayed: out.replayed };
}
export async function issueRefill(db: pg.ClientBase, key: string, refillId: string, p: { fromDepotId: string; lines: Ask[] }) {
  const body = { from_depot_id: p.fromDepotId, lines: lines(p.lines) };
  const out = await command<string>(db, "room_refill_issue", key, { refill_id: refillId, ...body }, `select room_refill_issue($1, $2, $3::jsonb) as r`, [key, refillId, JSON.stringify(body)]);
  return { transferId: out.result!, replayed: out.replayed };
}
/** The pharmacist refuses with a reason; the room takes its request back. */
export const closeRefill = (db: pg.ClientBase, key: string, refillId: string, reason: string | null) =>
  command<string>(db, "room_refill_close", key, { refill_id: refillId, reason }, `select room_refill_close($1, $2) as r`, [refillId, reason]);
export const openPack = (db: pg.ClientBase, key: string, depotId: string, batchId: string) =>
  command<string>(db, "room_pack_open", key, { depot_id: depotId, batch_id: batchId }, `select room_pack_open($1, $2) as r`, [depotId, batchId]);
export const useFromRoom = (db: pg.ClientBase, key: string, u: { visitId: string; planItemId: string | null; depotId: string; itemId: string; quantity: Qty }) =>
  command<string>(db, "room_use", key, { visit_id: u.visitId, plan_item_id: u.planItemId, depot_id: u.depotId, item_id: u.itemId, quantity: qty(u.quantity) },
    `select room_use($1, $2, $3, $4, $5, $6) as r`, [key, u.visitId, u.planItemId, u.depotId, u.itemId, u.quantity]);
export async function countRoom(db: pg.ClientBase, key: string, depotId: string, p: { lines: { batchId: string; counted: Qty }[]; note?: string | null }) {
  const body = { lines: p.lines.map((x) => ({ batch_id: x.batchId, counted: qty(x.counted) })), note: p.note ?? null };
  const out = await command<"applied" | "pending_approval">(db, "room_count", key, { depot_id: depotId, ...body }, `select room_count($1, $2, $3::jsonb) as r`, [key, depotId, JSON.stringify(body)]);
  return { state: out.result!, replayed: out.replayed };
}
