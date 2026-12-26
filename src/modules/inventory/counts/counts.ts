// Counting rules around stock.ts (P16, N08; STOCK-11 to STOCK-13, STOCK-30; migration 0217): the reason of a line that differs, stock found
// while counting, the investigation report, what is due to be counted, and costly items without a mark. The database decides who may.
import type pg from "pg";
import { fingerprint, type Json } from "../../../lib/command";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { command, type CountState, type Qty, qty, read, recordCount, StockError, type WaitCode } from "../stock";

export async function noteCountLine(db: pg.ClientBase, key: string, countId: string, lineId: string, note: string) {
  const out = await command<string>(db, "stock_count_line_note", key, { count_id: countId, line_id: lineId, note }, `select stock_count_line_note($1, $2, $3) as r`, [countId, lineId, note]);
  return { noteId: out.result, replayed: out.replayed };
}

/** AU-goods-14: what the approver may answer to "why does it differ"; the words are written by the database (stock_count_decide_reason, 0587). */
export const COUNT_CAUSES = { terpakai: "Terpakai, belum dicatat", rusak: "Rusak atau tumpah", salah_hitung: "Salah hitung sebelumnya", hilang: "Hilang" } as const;
export type CountCause = keyof typeof COUNT_CAUSES;
export const isCountCause = (v: string): v is CountCause => Object.hasOwn(COUNT_CAUSES, v);
/** In the transaction of the approval, before it: the reason of every difference that has none (`lines` by line id, else `cause`). */
export const nameCountCauses = (db: pg.ClientBase, approvalId: string, cause: CountCause | null, lines: Record<string, CountCause>) =>
  read<number>(db, `select stock_count_decide_reason($1, $2, $3::jsonb) as r`, [approvalId, cause, JSON.stringify(lines)]);

/** The unit of an item, and per line of a count its unit and what the batch holds: read before a count is written (A10-05). */
export const stockUnit = async (db: pg.ClientBase, item: string) => (await db.query<{ unit: string }>(`select unit from stock_items where id = $1`, [item])).rows[0]?.unit;
export const countUnits = async (db: pg.ClientBase, lines: string[]) => new Map((await db.query<{ id: string; unit: string; has: string }>(
  `select l.id, i.unit, b.quantity::text as has from stock_count_lines l join stock_items i on i.id = l.item_id join stock_batches b on b.id = l.batch_id where l.id = any($1::uuid[])`, [lines]))
  .rows.map((r) => [r.id, { unit: r.unit, has: Number(r.has) }]));

export type CountLine = { lineId: string; counted?: Qty; note?: string };
/** Several lines of one count: the commands, keys, records and order of recordCount and noteCountLine line by line, in a handful of queries instead of
 *  fourteen per line, because the clinic's lock is held meanwhile. A key used before (a second sending) or any refusal goes line by line, so the answer is the same. */
export async function saveCountLines(db: pg.ClientBase, key: string, countId: string, lines: CountLine[]): Promise<void> {
  if (lines.length > 1 && (await allAtOnce(db, key, countId, lines))) return;
  for (const l of lines) {
    if (l.counted !== undefined) await recordCount(db, `${key}:${l.lineId}`, countId, l.lineId, l.counted);
    if (l.note !== undefined) await noteCountLine(db, `${key}:${l.lineId}:note`, countId, l.lineId, l.note);
  }
}
async function allAtOnce(db: pg.ClientBase, key: string, countId: string, lines: CountLine[]): Promise<boolean> {
  await assertProductionGoLive(db);
  const claims = lines.flatMap((l) => [
    ...(l.counted === undefined ? [] : [{ command: "stock_count_record", key: `${key}:${l.lineId}`, body: { count_id: countId, line_id: l.lineId, counted: qty(l.counted) } }]),
    ...(l.note === undefined ? [] : [{ command: "stock_count_line_note", key: `${key}:${l.lineId}:note`, body: { count_id: countId, line_id: l.lineId, note: l.note } }]),
  ]);
  await db.query("savepoint count_lines");
  const undo = async () => {
    await db.query("rollback to savepoint count_lines");
    await db.query("release savepoint count_lines");
    return false;
  };
  try {
    const mine = await db.query<{ id: string; key: string }>(
      `insert into idempotency_records (command, key, fingerprint) select * from unnest($1::text[], $2::text[], $3::text[])
       on conflict (tenant_id, command, key) do nothing returning id, key`,
      [claims.map((c) => c.command), claims.map((c) => c.key), claims.map((c) => fingerprint(c.command, c.body))]);
    if (mine.rows.length !== claims.length) return await undo();
    const done = await db.query<{ n: number; counted: string | null; note: string | null }>(
      `select x.n::int as n, case when x.counted is not null then stock_count_record($1, x.line, x.counted)::text end as counted,
              case when x.note is not null then stock_count_line_note($1, x.line, x.note)::text end as note
         from unnest($2::uuid[], $3::numeric[], $4::text[]) with ordinality x(line, counted, note, n)`,
      [countId, lines.map((l) => l.lineId), lines.map((l) => l.counted ?? null), lines.map((l) => l.note ?? null)]);
    const result = new Map<string, string | null>(done.rows.flatMap((r) => [[`${key}:${lines[r.n - 1].lineId}`, r.counted], [`${key}:${lines[r.n - 1].lineId}:note`, r.note]] as const));
    await db.query(
      `update idempotency_records i set status = 'succeeded', result = to_jsonb(x.result), completed_at = now()
         from unnest($1::uuid[], $2::text[]) x(id, result) where i.id = x.id`,
      [mine.rows.map((r) => r.id), mine.rows.map((r) => result.get(r.key) ?? null)]);
    await db.query("release savepoint count_lines");
    return true;
  } catch (e) {
    if (!/^ERR_/.test((e as { message?: string }).message ?? "")) throw e; // a collision or a lost connection: the caller's transaction decides
    return undo();
  }
}

export type FoundBatch = { itemId: string; batchNo: string; expiry: string; depotId: string | null; counted: Qty; note: string; sourceKnown: boolean };
/** Stock found while counting: a line at system quantity 0. It always waits for approval; without a known source the batch is held. */
export async function addFoundBatch(db: pg.ClientBase, key: string, countId: string, f: FoundBatch) {
  if (!/^\d{1,10}(\.\d{1,4})?$/.test(f.counted)) throw new StockError("ERR_INVALID_INPUT", "quantity");
  const p: Record<string, Json> = { item_id: f.itemId, batch_no: f.batchNo, expiry: f.expiry, depot_id: f.depotId, counted: f.counted, note: f.note, source_known: f.sourceKnown };
  const out = await command<string>(db, "stock_count_add_batch", key, { count_id: countId, found: p }, `select stock_count_add_batch($1, $2::jsonb) as r`, [countId, JSON.stringify(p)]);
  return { lineId: out.result, replayed: out.replayed };
}

export type CountReport = {
  id: string; state: CountState; blind: boolean; reason: string; threshold_pct: number | null; wait_codes: WaitCode[] | null; clinic: string; branch: string;
  started_at: string; submitted_at: string; closed_at: string | null; started_by: string | null; counted_by: string[]; decided_by: string | null; decided_at: string | null;
  lines_total: number;
  lines: { id: string; name: string; unit: string; toxin: boolean; high_value: boolean; batch_no: string; expiry: string; depot: string | null; system_qty: number; counted_qty: number;
    difference: number; note: string | null; note_by: string | null }[];
  shortage_from: string; shortage_to: string; shortages: { item_id: string; name: string; unit: string; quantity: number; counts: number }[];
};
export const countReport = (db: pg.ClientBase, countId: string) => read<CountReport>(db, `select stock_count_report($1) as r`, [countId]);

export type DueItem = { item_id: string; name: string; why: "toxin" | "open_vial" | "high_value" | "other"; every: "harian" | "mingguan" | "bulanan"; last_counted: string | null; due_on: string; days_late: number };
export const countDue = (db: pg.ClientBase, branchId: string | null) => read<{ today: string; items: DueItem[] }>(db, `select stock_count_due($1) as r`, [branchId]);

export type CostlyItem = { item_id: string; name: string; unit: string; vial_size: number | null; cost: number };
export const unmarkedCostly = (db: pg.ClientBase) => read<{ from_rupiah: number; items: CostlyItem[] }>(db, `select stock_unmarked_costly() as r`, []);
