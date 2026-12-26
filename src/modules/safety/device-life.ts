// The life of a device on Kartu Alat (GF-6, migration 0515): heads and cartridges whose shots are counted from the signed sessions, what a repair took, a service trip (an outage, which
// Janji Terdampak reads), the move to another branch, and what it cost (owner and finance).
import { createHash } from "node:crypto";
import type pg from "pg";
import type { Json } from "../../lib/command";
import { startOutage } from "../scheduling/outages/outages";
import { command, type DeviceResult, read } from "./safety";

export type Head = {
  id: string; name: string; serial_no: string | null; size_mm: number | null; batch_no: string | null; /** shots or lines it is good for */ rated: number | null; used: number; low: boolean;
  installed_at: string; installed_by: string; removed_at: string | null; removed_reason: string | null; reading: { at: string; machine: number; counted: number; reason: string | null } | null;
};
export type RepairNote = { parts: string | null; file_id: string | null; expense_id: string | null; /** only for who reads Biaya */ cost: number | null };
export type DeviceLife = {
  can_head: boolean; can_note: boolean; can_move: boolean; heads: Head[]; /** shots with a cartridge size no head has */ loose: number;
  trip: { id: string; from: string; until: string | null; note: string | null } | null; repairs: Record<string, RepairNote>;
  moves: { at: string; from: string; to: string; reason: string; by: string }[]; earlier: { id: string; kind: "calibration" | "maintenance"; performed_on: string; result: DeviceResult; performer_name: string; branch: string }[];
};
export type LifeRow = { left: number | null; low: boolean; out: boolean; back: string | null };
export const deviceLife = (db: pg.ClientBase, deviceId: string) => read<DeviceLife>(db, `select device_life_get($1) as r`, [deviceId]);
export const deviceLives = (db: pg.ClientBase, branchId: string) => read<Record<string, LifeRow>>(db, `select device_life_list($1) as r`, [branchId]);

export type HeadInput = { deviceId: string; name: string; serialNo?: string; sizeMm?: string; batchNo?: string; ratedShots?: number; startShots?: number; installedOn: string; replaces?: string; reason?: string };
export async function installHead(db: pg.ClientBase, key: string, branchId: string, h: HeadInput) {
  const p: Record<string, Json> = { device_id: h.deviceId, name: h.name, installed_on: h.installedOn };
  for (const [k, v] of [["serial_no", h.serialNo], ["size_mm", h.sizeMm], ["batch_no", h.batchNo], ["rated_shots", h.ratedShots], ["start_shots", h.startShots], ["replaces", h.replaces], ["reason", h.reason]] as const) if (v !== undefined && v !== "") p[k] = v;
  const out = await command<string>(db, "device_head_install", key, { branch_id: branchId, head: p }, `select device_head_install($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { headId: out.result!, replayed: out.replayed };
}
export const removeHead = (db: pg.ClientBase, key: string, branchId: string, headId: string, reason: string) =>
  command<null>(db, "device_head_remove", key, { branch_id: branchId, head_id: headId, reason }, `select device_head_remove($1, $2, $3) as r`, [branchId, headId, reason]);
/** `seen`: the count the person compared the machine with; a session noted since refuses (count_changed). */
export const readCounter = (db: pg.ClientBase, key: string, branchId: string, r: { headId: string; machine: number; seen: number; reason: string | null }) =>
  command<string>(db, "device_counter_record", key, { branch_id: branchId, ...r }, `select device_counter_record($1, $2, $3, $4, $5, $6) as r`, [key, branchId, r.headId, r.machine, r.seen, r.reason]);
export async function noteRepair(db: pg.ClientBase, key: string, branchId: string, r: { entryId: string; parts?: string; expenseId?: string; file?: { name: string; content: Buffer } }) {
  const p: Record<string, Json> = { entry_id: r.entryId };
  if (r.parts) p.parts = r.parts;
  if (r.expenseId) p.expense_id = r.expenseId;
  if (r.file) { p.file_name = r.file.name; p.sha256 = createHash("sha256").update(r.file.content).digest("hex"); }
  const out = await command<string>(db, "device_repair_note", key, { branch_id: branchId, note: p }, `select device_repair_note($1, $2, $3::jsonb, $4) as r`, [key, branchId, JSON.stringify(p), r.file?.content ?? null]);
  return { noteId: out.result!, replayed: out.replayed };
}
export const repairFile = async (db: pg.ClientBase, id: string) =>
  read<{ file_name: string; media_type: string; sha256: string; content: string }>(db, `select jsonb_build_object('file_name', f.file_name, 'media_type', f.media_type, 'sha256', encode(sha256(f.content), 'hex'), 'content', encode(f.content, 'base64')) as r from device_repair_file($1) f`, [id])
    .then((f) => ({ fileName: f.file_name, mediaType: f.media_type, sha256: f.sha256, content: Buffer.from(f.content, "base64") }));
/** The expenses of the branch that a repair may be linked to: the last 120 days, only for who reads Biaya. */
export const repairExpenses = async (db: pg.ClientBase, branchId: string) =>
  (await db.query<{ id: string; on: string; amount: number; description: string }>(`select id, business_date::text as on, amount::float8 as amount, description from expenses where branch_id = $1 and state = 'recorded' and business_date >= current_date - 120 order by business_date desc, recorded_at desc limit 100`, [branchId])).rows;
/** Away for service: no place is given with it until `back` (the day it is there again; null: not known yet). The appointments stand on Janji Terdampak. */
export const sendToService = (db: pg.ClientBase, key: string, t: { branchId: string; deviceId: string; who: string; back: string | null }) =>
  startOutage(db, key, { branchId: t.branchId, kind: "device", resourceId: t.deviceId, from: null, until: t.back ? `${t.back} 00:00` : null, note: `Dibawa servis: ${t.who}` });
export async function moveDevice(db: pg.ClientBase, key: string, m: { deviceId: string; toBranchId: string; reason: string }) {
  const out = await command<string>(db, "device_move", key, m, `select device_move($1, $2, $3, $4) as r`, [key, m.deviceId, m.toBranchId, m.reason]);
  return { deviceId: out.result!, replayed: out.replayed };
}

export type DevicePrice = { id: string; label: string; type: string; branch: string; bought_on: string | null; price: number | null; installment: number | null; installment_day: number | null; installment_until: string | null; running: boolean; set_at: string | null };
export const devicePrices = (db: pg.ClientBase) => read<DevicePrice[]>(db, `select device_price_list() as r`, []);
export const setDevicePrice = (db: pg.ClientBase, key: string, deviceId: string, p: { price: number | null; installment: number | null; installmentDay: number | null; installmentUntil: string | null }) =>
  command<string>(db, "device_price_set", key, { device_id: deviceId, ...p }, `select device_price_set($1, $2, $3::jsonb) as r`,
    [key, deviceId, JSON.stringify({ price: p.price, installment: p.installment, installment_day: p.installmentDay, installment_until: p.installmentUntil })]);
