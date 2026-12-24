// Leftover room materials (PR-16, PR-17; PLAN rank 25; migration 0199): the room's list and one request with its ledger, and the
// pharmacist's waiting list of returns. The commands are returnLeftovers, wasteMaterials and decideReturn of materials.ts. For every request:
// issued = used + returned + discarded + waiting for the pharmacist + left + gone (it left the room another way: a disposal, a count, a transfer).
import type pg from "pg";
import type { ErrorCode } from "../../../lib/command";
import { MaterialError, type MaterialRequest, type ReturnCondition, type ReturnState } from "./materials";

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND"]);
async function read<T>(db: pg.ClientBase, sql: string, args: unknown[]): Promise<T> {
  try {
    return (await db.query(sql, args)).rows[0].r as T;
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    throw m && KNOWN.has(m[1]) ? new MaterialError(m[1] as ErrorCode, m[2]) : e;
  }
}

export type LeftoverMove = {
  id: string; kind: "return" | "waste"; at: string; state: ReturnState; condition: ReturnCondition | null; reason: string | null; by: string | null;
  lines: { item_id: string; batch_no: string; quantity: number }[];
};
export type Leftover = MaterialRequest & {
  patient_name: string; patient_mrn: string; visit_closed: boolean; ready: boolean;
  room: { line: string; batch: string; left: number; gone: number }[]; // per request line and batch, only what is not settled yet
  vial_sizes: Record<string, number>; // per item that comes in vials
  moves: LeftoverMove[];
};
export const leftoverList = (db: pg.ClientBase) => read<{ total: number; requests: Leftover[] }>(db, `select material_leftover_list() as r`, []);
export const getLeftover = (db: pg.ClientBase, requestId: string) => read<Leftover>(db, `select material_leftover_get($1) as r`, [requestId]);

export type ReturnBlock = "damaged" | "opened" | "part_vial" | "not_sealed" | "recalled" | "quarantined" | "temperature_excursion" | "expired";
export type WaitingReturn = {
  id: string; request_id: string; condition: ReturnCondition; proposed_at: string; proposed_by: string | null; room: string; blocked: ReturnBlock | null;
  lines: { item_id: string; name: string; unit: string; batch_no: string; expiry: string; quantity: number }[];
};
export type ReturnList = { depots: { id: string; name: string }[]; returns: WaitingReturn[] };
export const returnList = (db: pg.ClientBase) => read<ReturnList>(db, `select material_return_list() as r`, []);

export type LineSums = { issued: number; used: number; returned: number; discarded: number; pending: number; left: number; gone: number };
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
/** What is still in the room of a request line: per batch, or of all its batches. */
export const leftOf = (r: Leftover, lineId: string, batchId?: string) =>
  r4(r.room.reduce((n, x) => (x.line === lineId && (batchId === undefined || x.batch === batchId) ? n + Number(x.left) : n), 0));
/** The ledger of one request line. A used bulk line has no batch and nothing left: what the room keeps belongs to the room counts (0079), so
 *  its used quantity is the issued one minus what went back or was discarded. */
export function lineSums(r: Leftover, line: Leftover["lines"][number]): LineSums {
  const sum = (f: (b: Leftover["lines"][number]["batches"][number]) => number) => r4(line.batches.reduce((n, b) => n + Number(f(b)), 0));
  const s = { issued: sum((b) => b.issued), used: sum((b) => b.consumed), returned: sum((b) => b.returned), discarded: sum((b) => b.wasted), pending: sum((b) => b.pending), left: leftOf(r, line.id),
    gone: r4(r.room.reduce((n, x) => (x.line === line.id ? n + Number(x.gone) : n), 0)) };
  return bulkUsed(line) ? { ...s, used: r4(s.issued - s.returned - s.discarded - s.pending) } : s;
}
export const bulkUsed = (line: Leftover["lines"][number]) => line.class === "bulk" && Number(line.consumed_estimate ?? 0) > 0;
