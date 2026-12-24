// Kas Kecil and the money around a shift (P13; rulebook 38, 85, 86; migration 0273). Server code over the cash definers: the database decides who
// (petty cash and the way to the bank: owner, finance, manager of the branch; dividing a shift's cash: its cashier, a manager, the owner), the branch,
// the balances and whether a difference waits for approval. Integer rupiah; every command carries its key; corrections are new rows.
import { createHash } from "node:crypto";
import type pg from "pg";
import { CommandError, runCommand, type ErrorCode, type Json } from "../../../lib/command";
import { MAX_BYTES, sniffType } from "../../compliance/compliance";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { isCalendarDate } from "../subledgers/subledgers";
import type { CashPlace } from "./schema";

export class CashError extends CommandError {
  constructor(code: ErrorCode, readonly reason?: string) {
    super(code);
  }
}
const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_NOT_AVAILABLE", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);
export async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new CashError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}
export async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[]) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => ((await c.query(sql, args)).rows[0]?.r ?? null) as T));
  if (!out.ok) throw out.error;
  return { result: out.result, replayed: out.replayed };
}
export const isRupiah = (n: number, min = 0) => Number.isSafeInteger(n) && n >= min;

// ── the cash of a shift ──
export type HandOver = { toBank: number; toPetty: number; receivedBy: string | null; note: string | null; countedAgain?: number | null };
export async function handOver(db: pg.ClientBase, key: string, shiftId: string, h: HandOver) {
  if (![h.toBank, h.toPetty, h.countedAgain ?? 0].every((n) => isRupiah(n))) throw new CashError("ERR_INVALID_INPUT", "amounts");
  const p: Record<string, Json> = { to_bank: h.toBank, to_petty: h.toPetty };
  if (h.receivedBy) p.received_by = h.receivedBy;
  if (h.note) p.note = h.note;
  if (h.countedAgain !== undefined && h.countedAgain !== null) p.counted_again = h.countedAgain;
  const out = await command<string>(db, "cash_shift_hand_over", key, { shift_id: shiftId, handover: p }, `select cash_shift_hand_over($1, $2, $3::jsonb) as r`, [key, shiftId, JSON.stringify(p)]);
  return { handoverId: out.result, replayed: out.replayed };
}
export type ShiftCash = {
  counted: number | null; can_hand_over: boolean; needs_second: boolean; counted_by_me: boolean; explain_only: number | null; late_float: number; filled: number; // filled: change from petty cash put in during the shift
  handover: { float_left: number; to_bank: number; to_petty: number; note: string | null; handed_at: string; handed_by: string; received_by: string | null } | null;
  float: { left: number; added: number; opening: number; difference: number; from_shift: string | null; from_cashier: string | null } | null;
  receivers: { id: string; name: string }[];
  dp_tomorrow: { patient: { id: string; name: string | null; mrn: string } | null; starts_at: string; amount: number }[];
};
export const shiftCash = (db: pg.ClientBase, shiftId: string) => call(async () => (await db.query(`select cash_shift_cash($1) as r`, [shiftId])).rows[0].r as ShiftCash);
/** The drawer money the acting cashier's next shift would start with, per branch; a branch where nothing waits is left out. */
export type FloatWaiting = { branch_id: string; left: number; added: number; from_cashier: string | null; own: boolean }; // own: left by the person who opens, not by a colleague
// N8: the first payment of a cashier without an open shift opens one, and takes over the one drawer a colleague left money in (0282). `during` runs the
// payment; the answer says whose drawer it became, or null. Called in the payment's transaction, so nobody else can have taken it in between.
export type TakenFloat = { shift: string; amount: number; from: string | null };
export async function withTakenFloat<R>(db: pg.ClientBase, during: () => Promise<R>): Promise<{ r: R; taken: TakenFloat | null }> {
  const mine = () => call(async () => (await db.query(`select cash_shift_mine(null) as r`)).rows[0].r as { id: string; opening_float: number; auto_opened: boolean } | null);
  const had = await mine();
  const left = had ? [] : (await floatWaiting(db, null)).filter((x) => !x.own);
  const r = await during();
  const now = left.length === 1 ? await mine() : null;
  return { r, taken: now?.auto_opened && now.opening_float > 0 ? { shift: now.id, amount: now.opening_float, from: left[0].from_cashier } : null };
}
export const floatWaiting = (db: pg.ClientBase, branchId: string | null) => call(async () => (await db.query(`select cash_shift_float($1) as r`, [branchId])).rows[0].r as FloatWaiting[]);

/** Counted cash that nobody divided yet, for who may divide it (0282). */
export type Undivided = { id: string; branch: string; cashier: string; closed_at: string; counted: number };
export const undivided = (db: pg.ClientBase, branchId: string | null) => call(async () => (await db.query(`select cash_shift_undivided($1) as r`, [branchId])).rows[0].r as Undivided[]);

// ── petty cash ──
// fill: bank to petty cash; fill_transit: from the money on its way to the bank; drawer: change for one person's drawer (drawerOf); deposit: the slip of that money; return: petty cash to the bank
export const MOVE_KINDS = ["fill", "fill_transit", "drawer", "deposit", "return"] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];
export type MoveInput = { kind: MoveKind; amount: number; date: string; reference?: string | null; note?: string | null; receipt?: { fileName: string; content: Buffer } | null; drawerOf?: string | null };
export async function recordMove(db: pg.ClientBase, key: string, branchId: string | null, m: MoveInput) {
  if (!isRupiah(m.amount, 1)) throw new CashError("ERR_INVALID_INPUT", "amount");
  if (!isCalendarDate(m.date)) throw new CashError("ERR_INVALID_INPUT", "date");
  const p: Record<string, Json> = { kind: m.kind, amount: m.amount, date: m.date };
  if (m.reference) p.reference = m.reference;
  if (m.note) p.note = m.note;
  if (m.drawerOf) p.drawer_of = m.drawerOf;
  let bytes: Buffer | null = null;
  if (m.receipt) {
    const type = m.receipt.content.length > 0 && m.receipt.content.length <= MAX_BYTES ? sniffType(m.receipt.content) : null;
    if (!type) throw new CashError("ERR_INVALID_INPUT", "receipt");
    bytes = m.receipt.content;
    p.receipt_file_name = m.receipt.fileName.replace(/[/\\]/g, "_").trim().slice(0, 200) || "slip";
    p.receipt_media_type = type;
    p.receipt_size = bytes.length;
    p.receipt_sha256 = createHash("sha256").update(bytes).digest("hex");
  }
  const out = await command<string>(db, "cash_move_record", key, { branch_id: branchId, move: p }, `select cash_move_record($1, $2, $3::jsonb, $4) as r`, [key, branchId, JSON.stringify(p), bytes]);
  return { moveId: out.result, replayed: out.replayed };
}
export async function reverseMove(db: pg.ClientBase, key: string, moveId: string, reason: string) {
  const out = await command<string>(db, "cash_move_reverse", key, { move_id: moveId, reason }, `select cash_move_reverse($1, $2, $3) as r`, [key, moveId, reason]);
  return { moveId: out.result, replayed: out.replayed };
}
export const moveReceipt = (db: pg.ClientBase, moveId: string) =>
  call(async () => (await db.query(`select file_name, media_type, content from cash_move_receipt($1)`, [moveId])).rows[0] as { file_name: string; media_type: string; content: Buffer });

export type CountState = "start" | "matched" | "pending" | "approved" | "rejected" | "cancelled";
export async function countPettyCash(db: pg.ClientBase, key: string, branchId: string | null, c: { counted: number; reason?: string | null; start?: boolean }) {
  if (!isRupiah(c.counted)) throw new CashError("ERR_INVALID_INPUT", "counted");
  const p: Record<string, Json> = { counted: c.counted };
  if (c.reason) p.reason = c.reason;
  if (c.start) p.start = true;
  const { result, replayed } = await command<{ count_id: string; state: CountState; approval_id: string | null }>(db, "petty_cash_count", key, { branch_id: branchId, count: p },
    `select petty_cash_count($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { countId: result.count_id, state: result.state, approvalId: result.approval_id, replayed };
}
export type PettyBranch = {
  id: string; name: string; start: { amount: number; at: string } | null; book: number | null; transit: number; last_count: string | null; drawers: { id: string; name: string; open: boolean }[];
  pending: { counted: number; book: number; approval_id: string } | null;
};
export type PettyRow = { branch_id: string; day: string; at: string; term: string; amount: number; source_kind: string; source_id: string; label: string | null };
export type CashMove = {
  id: string; branch_id: string; from: CashPlace; to: CashPlace; amount: number; day: string; at: string; reference: string | null; note: string | null; has_receipt: boolean;
  shift_id: string | null; reversal_of: string | null; reversed: boolean; by: string; received_by: string | null; drawer_of: string | null;
};
export type PettyCount = { id: string; branch_id: string; counted: number; book: number | null; state: CountState; at: string; reason: string | null; by: string };
export type PettyCash = { role: string; staff_id: string; can_write: boolean; branches: PettyBranch[]; rows: PettyRow[]; moves: CashMove[]; counts: PettyCount[] };
export const pettyCash = (db: pg.ClientBase, o: { branchId: string | null; from: string; to: string }) => {
  if (!isCalendarDate(o.from) || !isCalendarDate(o.to)) throw new CashError("ERR_INVALID_INPUT", "period");
  return call(async () => (await db.query(`select petty_cash_get($1, $2::date, $3::date) as r`, [o.branchId, o.from, o.to])).rows[0].r as PettyCash);
};
