// Transfers between branches with a difference (0247; rulebook LEDGER-10, STOCK-14, STOCK-17). The receiver counts good and damaged units per
// batch; what is neither is missing. Only good units enter its stock; the rest is an open difference of the sender, decided by the manager of
// the sending branch or the owner, never by who sent or received. The database decides authority, limits and values. Same call path as stock.ts.
import { createHash } from "node:crypto";
import type pg from "pg";
import type { Json } from "../../../lib/command";
import type { TransferRow } from "../depots/depots";
import { command, read, StockError } from "../stock";
import type { DIFFERENCE_KINDS, SHORTAGES } from "./schema";

export type Upload = { name: string; content: Buffer };
const file = (u: Upload) =>
  ({ file_name: u.name.replace(/[/\\]/g, "_").trim().slice(0, 200) || "dokumen", sha256: createHash("sha256").update(u.content).digest("hex") });
const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const qty = (q: string) => {
  if (!QTY.test(q)) throw new StockError("ERR_INVALID_INPUT", "quantity");
  return q;
};

export type ReceivedLine = { lineId: string; good: string; damaged: string };
export type TransferCheck = { depotId: string | null; checked: boolean; temperature?: string | null; reason?: string | null; lines: ReceivedLine[]; photo?: Upload | null };
export async function receiveChecked(db: pg.ClientBase, key: string, transferId: string, r: TransferCheck) {
  const p: Record<string, Json> = { depot_id: r.depotId, checked: r.checked, temperature: r.temperature || null, reason: r.reason || null,
    lines: r.lines.map((l) => ({ line_id: l.lineId, good: qty(l.good), damaged: qty(l.damaged) })) };
  if (r.photo) p.photo = file(r.photo);
  const out = await command<{ receipt_id: string; short: boolean }>(db, "branch_transfer_receive_checked", key, { transfer_id: transferId, receipt: p },
    `select branch_transfer_receive_checked($1, $2, $3::jsonb, $4) as r`, [key, transferId, JSON.stringify(p), r.photo?.content ?? null]);
  return { receiptId: out.result.receipt_id, short: out.result.short, replayed: out.replayed };
}

export type DecisionLevel = "none" | "second" | "owner";
export type DecisionState = "posted" | "pending_approval" | "rejected" | "cancelled";
export async function decideDifference(db: pg.ClientBase, key: string, differenceId: string, d: { foundFrom?: string; foundTo?: string; lost?: string; reason: string }) {
  const p = { found_from: qty(d.foundFrom || "0"), found_to: qty(d.foundTo || "0"), lost: qty(d.lost || "0"), reason: d.reason };
  const out = await command<{ id: string; state: DecisionState; level: DecisionLevel }>(db, "transfer_difference_decide", key, { difference_id: differenceId, decision: p },
    `select transfer_difference_decide($1, $2, $3::jsonb) as r`, [key, differenceId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}
export async function releaseDamaged(db: pg.ClientBase, key: string, differenceId: string, d: { quantity: string; reason: string; file: Upload | null }) {
  const p = { quantity: qty(d.quantity), reason: d.reason, file: d.file ? file(d.file) : null };
  const out = await command<string>(db, "transfer_damage_release", key, { difference_id: differenceId, release: p }, `select transfer_damage_release($1, $2, $3::jsonb, $4) as r`,
    [key, differenceId, JSON.stringify(p), d.file?.content ?? null]);
  return { decisionId: out.result, replayed: out.replayed };
}
export async function disposeDamaged(db: pg.ClientBase, key: string, decisionId: string, d: { witnessId: string; packagingDestroyed: boolean; handler?: string | null; handoverNo?: string | null }) {
  const p = { witness_id: d.witnessId, packaging_destroyed: d.packagingDestroyed, handler: d.handler || null, handover_no: d.handoverNo || null };
  const out = await command<string>(db, "transfer_damage_dispose", key, { decision_id: decisionId, disposal: p }, `select transfer_damage_dispose($1, $2, $3::jsonb) as r`, [key, decisionId, JSON.stringify(p)]);
  return { disposalId: out.result, replayed: out.replayed };
}
export type Bearer = "from" | "to";
export async function moveLoss(db: pg.ClientBase, key: string, decisionId: string, bearer: Bearer, reason: string) {
  const out = await command<string>(db, "transfer_loss_move", key, { decision_id: decisionId, bearer, reason }, `select transfer_loss_move($1, $2, $3, $4) as r`, [key, decisionId, bearer, reason]);
  return { moveId: out.result, replayed: out.replayed };
}

export type Shortage = (typeof SHORTAGES)[number];
export type RequestInput = { shortage: Shortage; requestNo: string; requestedOn: string; pharmacistName: string; file?: Upload | null };
export async function noteRequest(db: pg.ClientBase, key: string, transferId: string, r: RequestInput) {
  const p: Record<string, Json> = { shortage: r.shortage, request_no: r.requestNo, requested_on: r.requestedOn, pharmacist_name: r.pharmacistName };
  if (r.file) p.file = file(r.file);
  const out = await command<string>(db, "transfer_request_note", key, { transfer_id: transferId, request: p }, `select transfer_request_note($1, $2, $3::jsonb, $4) as r`,
    [key, transferId, JSON.stringify(p), r.file?.content ?? null]);
  return { requestId: out.result, replayed: out.replayed };
}

/** STOCK-14: a held batch goes back on sale only with a reason and a file (temperature record or the maker's answer). */
export async function releaseBatch(db: pg.ClientBase, key: string, batchId: string, reason: string, evidence: Upload | null) {
  const f = evidence ? file(evidence) : null;
  const out = await command<string>(db, "stock_batch_release", key, { batch_id: batchId, reason, file: f }, `select stock_batch_release($1, $2, $3, $4::jsonb, $5) as r`,
    [key, batchId, reason, JSON.stringify(f), evidence?.content ?? null]);
  return { holdId: out.result, replayed: out.replayed };
}

// ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────
export type TransferDecision = {
  id: string; kind: "decide" | "release"; found_from: number; found_to: number; lost: number; lost_value: number | null; reason: string; level: DecisionLevel; state: DecisionState;
  approval_id: string | null; at: string; by: string | null; answer: string | null; bearer: Bearer | null; moved: { reason: string; at: string } | null;
  disposal: { at: string; packaging_destroyed: boolean; handler: string | null; handover_no: string | null; by: string | null; witness: string | null } | null;
};
export type TransferDifference = {
  id: string; line_id: string; kind: (typeof DIFFERENCE_KINDS)[number]; quantity: number; special: boolean; open: number; value: number | null; uncosted: boolean; waiting: boolean; decisions: TransferDecision[];
};
export type TransferCase = TransferRow & {
  money: boolean; today: string; involved: boolean; closed_by_name: string | null; can_receive: boolean; can_cancel: boolean; can_decide: boolean; alone: boolean; /** who decides when this owner sent or received it; null: nobody else */ decided_by: "owner" | "manager" | null; can_handle: boolean; can_move: boolean; can_note: boolean;
  medicine: string[]; cold: boolean; depots: { id: string; name: string }[]; witnesses: { id: string; name: string }[];
  receipt: { labels_checked: boolean; temperature: number | null; reason: string | null; due_on: string | null; received_at: string } | null;
  request: { id: string; shortage: Shortage; request_no: string; requested_on: string; pharmacist_name: string; recorded_at: string; recorded_by: string | null } | null;
  papers: { id: string; purpose: "parcel" | "request" | "release"; subject_id: string; file_name: string; uploaded_at: string }[];
  differences: TransferDifference[];
};
export type OpenTransfer = {
  id: string; from_branch_id: string; to_branch_id: string; from_branch: string; to_branch: string; received_at: string; due_on: string; late: boolean; open: number; waiting: number; to_destroy: number;
};
export const transferCase = (db: pg.ClientBase, id: string) => read<TransferCase>(db, `select transfer_case($1) as r`, [id]);
/** Today in each branch, by its own clock: the server judges the date of a written request by the day of the branch that asks (transfer_request_note). */
export const branchDays = async (db: pg.ClientBase): Promise<Record<string, string>> =>
  Object.fromEntries((await db.query<{ id: string; day: string }>(`select id, to_char(clock_timestamp() at time zone timezone, 'YYYY-MM-DD') as day from branches`)).rows.map((b) => [b.id, b.day]));
export const openTransfers = (db: pg.ClientBase, branchId: string | null) => read<OpenTransfer[]>(db, `select transfer_difference_list($1) as r`, [branchId]);
export type ReleasePaper = { id: string; batch_id: string; file_name: string; reason: string; at: string; by: string | null };
export const releasePapers = (db: pg.ClientBase, itemId: string, branchId: string | null) => read<ReleasePaper[]>(db, `select stock_release_list($1, $2) as r`, [itemId, branchId]);
export async function transferFile(db: pg.ClientBase, kind: "transfer" | "release", id: string): Promise<{ fileName: string; mediaType: string; content: Buffer; sha256: string }> {
  const r = await read<{ fileName: string; mediaType: string; sha256: string; content: string }>(db,
    `select json_build_object('fileName', file_name, 'mediaType', media_type, 'sha256', sha256, 'content', encode(content, 'base64')) as r from transfer_file($1, $2)`, [kind, id]);
  return { ...r, content: Buffer.from(r.content, "base64") };
}
