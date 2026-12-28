// Leftover room materials (PR-16, PR-17; PLAN rank 25; migration 0199): the room's list and one request with its ledger, and the
// pharmacist's waiting list of returns. The commands are returnLeftovers, wasteMaterials and decideReturn of materials.ts; settleLeftovers sends the first two together. For every request:
// issued = used + returned + discarded + waiting for the pharmacist + left + gone (it left the room another way: a disposal, a count, a transfer).
import type pg from "pg";
import { type ErrorCode, type Json, lockClinic, runCommand } from "../../../lib/command";
import { MaterialError, type MaterialRequest, type ReturnCondition, returnLeftovers, type ReturnState, type UseLine, wasteMaterials } from "./materials";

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

export type SettleLine = UseLine & { to: ReturnCondition | "waste" };
const CONDITIONS: ReturnCondition[] = ["unopened", "opened", "damaged"];
/** The room's form in one go: some lines back to the pharmacist (one return command per condition), the others discarded for one reason. All or
 *  nothing: a refusal of any part undoes the parts before it. The outer record holds the whole content under the form's key, because the keys of
 *  the parts differ per part: without it the same key with another choice would run as a new command. */
export async function settleLeftovers(db: pg.ClientBase, key: string, requestId: string, s: { reason: string; lines: SettleLine[] }) {
  if (s.lines.length === 0) throw new MaterialError("ERR_INVALID_INPUT", "lines");
  await lockClinic(db);
  // Before the record: who may not read this request (role, branch, clinic) gets no stored answer either.
  if (!(await getLeftover(db, requestId)).ready) throw new MaterialError("ERR_VERSION_CONFLICT", "not_ready");
  const of = (to: SettleLine["to"]): UseLine[] => s.lines.filter((l) => l.to === to).map(({ itemId, quantity, batchId }) => ({ itemId, quantity, batchId: batchId ?? null }));
  const waste = of("waste");
  const body: Json = { request_id: requestId, reason: waste.length > 0 ? s.reason : null, lines: s.lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity, batch_id: l.batchId ?? null, to: l.to })) };
  const out = await runCommand<{ returns: string[]; waste: string | null }>(db, { command: "material_leftover_settle", key, body }, async (c) => {
    const returns: string[] = [];
    for (const condition of CONDITIONS) {
      const lines = of(condition);
      if (lines.length > 0) returns.push(...(await returnLeftovers(c, `${key}:return:${condition}`, requestId, { condition, lines })).returnIds);
    }
    return { returns, waste: waste.length > 0 ? (await wasteMaterials(c, `${key}:waste`, requestId, { reason: s.reason, lines: waste })).wasteId : null };
  });
  if (!out.ok) throw out.error;
  return { returnIds: out.result.returns, wasteId: out.result.waste, replayed: out.replayed };
}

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
