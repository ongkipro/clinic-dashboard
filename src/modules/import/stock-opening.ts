// Opening stock (stok awal) import from a spreadsheet (GAP-07, HYG-AUDIT-63; PR-17, PR-46, DEC-143 (1), DEC-161; PR-85 model of T-128).
// - Dry run: each row checked (item code, batch, expiry, quantity in the item's use unit, unit cost in integer rupiah), then
//   planned against the branch's Master Item; a catalog product or material without a Master Item is added when the row
//   names its unit (satuan). The branch must still be open for opening stock (stock_opening_open, migration 0177).
// - Apply: one keyed command (runCommand "stock_opening_import"): the plan is made again in the transaction, missing Master
//   Items are added (stock_item_save), then stock_opening_import receives every row through stock_receive_costed with reason
//   stok_awal (Dr inventory / Cr opening balance equity). All rows or none; a refused row names its spreadsheet row.
import type pg from "pg";
import { lockClinic, runCommand, type Json } from "../../lib/command";
import { itemOptions, listItems } from "../inventory/stock";
import { assertProductionGoLive } from "../vendor/profile/profile";
import { ImportRowError, rowError } from "./row-error";
import { isIsoDate, parseQtyId, parseRupiah, parseSheet, STOCK_COLUMNS, STOCK_REQUIRED, type SheetIssue } from "./sheet";

export type StockImportRow = { rowNo: number; code: string; batchNo: string; expiry: string; quantity: string; unitCost: number; unit: string | null };

const CODE = /^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/;
const BATCH = /^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$/;
const UNIT = /^[a-zA-Z][a-zA-Z0-9.]{0,11}$/;

// YYYY-MM-DD, or the Indonesian spreadsheet form DD/MM/YYYY (or DD-MM-YYYY).
function isoOf(raw: string): string | null {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw);
  const iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : raw;
  return isIsoDate(iso) ? iso : null;
}

export function readStockSheet(text: string): { ok: true; rows: StockImportRow[] } | { ok: false; issues: SheetIssue[] } {
  const sheet = parseSheet(text, STOCK_REQUIRED, STOCK_COLUMNS);
  if (!sheet.ok) return sheet;
  const issues: SheetIssue[] = [];
  const rows: StockImportRow[] = [];
  const seen = new Set<string>();
  for (const { rowNo, cells } of sheet.rows) {
    const bad = (code: string) => issues.push({ rowNo, code });
    const code = (cells.kode_item ?? "").toUpperCase();
    const batchNo = cells.no_batch ?? "";
    const expiry = isoOf(cells.kedaluwarsa ?? "");
    // Review M1 / round 3: the shared Indonesian quantity rule (parseQtyId, also used by Terima Stok); the import keeps a whole-number
    // ceiling, so a fractional quantity is refused with its own code and goes through manual Stok awal.
    const q = parseQtyId(cells.jumlah ?? "");
    const qty = q !== null && !q.includes(".") ? Number(q) : null;
    const unitCost = parseRupiah(cells.harga_pokok_satuan ?? "", 1_000_000_000);
    const unit = (cells.satuan ?? "") || null;
    if (!CODE.test(code)) bad("invalid_code");
    if (!BATCH.test(batchNo)) bad("invalid_batch_no");
    if (!expiry) bad("invalid_expiry");
    if (q !== null && q.includes(".")) bad("fractional_quantity");
    else if (qty === null || qty <= 0) bad("invalid_quantity");
    if (unitCost === null) bad("invalid_unit_cost");
    if (unit !== null && !UNIT.test(unit)) bad("invalid_unit");
    const key = `${code}|${batchNo}|${expiry}`;
    if (seen.has(key)) bad("duplicate_batch_row");
    seen.add(key);
    if (issues.some((i) => i.rowNo === rowNo)) continue;
    rows.push({ rowNo, code, batchNo, expiry: expiry!, quantity: String(qty), unitCost: unitCost!, unit });
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, rows };
}

export type StockPlanRow = StockImportRow & { name: string; itemId: string | null; catalogItemId: string | null; newItem: boolean; itemUnit: string };
export type StockPlan = { rows: StockPlanRow[]; newItems: number; valueIdr: string };

// quantity × unit cost in BigInt (a row can exceed 2^53).
const rowValue = (q: string, cost: number) => BigInt(q) * BigInt(cost);

// The plan at `branchId` as the caller (stock_actor decides role and branch: a pharmacist only its active branch).
export async function planStockImport(db: pg.ClientBase, branchId: string, rows: StockImportRow[]):
  Promise<{ ok: true; plan: StockPlan } | { ok: false; issues: SheetIssue[] }> {
  const open = await db.query<{ ok: boolean }>(`select stock_opening_open($1) as ok`, [branchId]).then((r) => r.rows[0]?.ok, (e) => {
    throw rowError(e, 0); // role or branch refused (stock_actor): a known answer for the whole file
  });
  if (!open) return { ok: false, issues: [{ rowNo: 0, code: "opening_closed" }] };
  const today = (await db.query<{ d: string }>(`select to_char(clock_timestamp() at time zone b.timezone, 'YYYY-MM-DD') as d from branches b where b.id = $1`, [branchId])).rows[0]?.d;
  const items = new Map((await listItems(db, branchId)).map((i) => [i.code.toUpperCase(), i]));
  const options = new Map((await itemOptions(db)).map((o) => [o.code.toUpperCase(), o]));
  // A batch already at the branch is never received again by an import (a second run of the same file would double the stock);
  // more of an existing batch is a Terima Stok receipt.
  const held = new Set((await db.query<{ k: string }>(`select item_id::text || '|' || batch_no || '|' || expiry::text as k from stock_batches where branch_id = $1`, [branchId])).rows.map((r) => r.k));
  const issues: SheetIssue[] = [];
  const out: StockPlanRow[] = [];
  const units = new Map<string, string>(); // a new Master Item gets one unit from the whole file
  for (const r of rows) {
    const bad = (code: string) => issues.push({ rowNo: r.rowNo, code });
    if (today && r.expiry <= today) { bad("expired"); continue; }
    const have = items.get(r.code);
    if (have) {
      if (!have.active) { bad("item_inactive"); continue; }
      if (r.unit !== null && r.unit !== have.unit) { bad("unit_mismatch"); continue; }
      if (held.has(`${have.id}|${r.batchNo}|${r.expiry}`)) { bad("batch_exists"); continue; }
      out.push({ ...r, name: have.name, itemId: have.id, catalogItemId: null, newItem: false, itemUnit: have.unit });
      continue;
    }
    const opt = options.get(r.code);
    if (!opt) { bad("unknown_item"); continue; }
    const unit = r.unit ?? units.get(r.code) ?? null;
    if (!unit) { bad("unit_required"); continue; }
    if (units.has(r.code) && units.get(r.code) !== unit) { bad("unit_mismatch"); continue; }
    units.set(r.code, unit);
    out.push({ ...r, name: opt.name, itemId: null, catalogItemId: opt.catalog_item_id, newItem: true, itemUnit: unit });
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, plan: { rows: out, newItems: units.size, valueIdr: out.reduce((s, r) => s + rowValue(r.quantity, r.unitCost), BigInt(0)).toString() } };
}

export type StockImportResult = { rows: number; batches: number; newItems: number };
// What the person confirmed after the dry run (review m6): the apply refuses a plan that no longer matches it.
export type StockExpectation = { rows: number; newItems: number; valueIdr: string };
export const stockExpectation = (p: StockPlan): StockExpectation => ({ rows: p.rows.length, newItems: p.newItems, valueIdr: p.valueIdr });

// The keyed apply (inside the caller's withTenantContext). A replay of the key with the same file and branch returns the stored
// counts and receives nothing twice. Stock is real-world data, so the production go-live gate applies (as Terima Stok); the
// catalog import has no such gate (configuration, like Katalog).
export async function applyStockImport(db: pg.ClientBase, key: string, branchId: string, rows: StockImportRow[], expect: StockExpectation) {
  await assertProductionGoLive(db);
  const body = { branch_id: branchId, rows: rows as unknown as Json, expect: expect as unknown as Json };
  const out = await runCommand<StockImportResult>(db, { command: "stock_opening_import", key, body }, async (c) => {
    await lockClinic(c); // the same sheet sent twice at once is planned one after the other
    const planned = await planStockImport(c, branchId, rows);
    if (!planned.ok) throw new ImportRowError("ERR_INVALID_INPUT", planned.issues[0].rowNo, planned.issues[0].code);
    const now = stockExpectation(planned.plan);
    if (now.rows !== expect.rows || now.newItems !== expect.newItems || now.valueIdr !== expect.valueIdr) {
      throw new ImportRowError("ERR_VERSION_CONFLICT", 0, "plan_changed");
    }
    const created = new Map<string, string>();
    for (const r of planned.plan.rows.filter((x) => x.newItem)) {
      if (created.has(r.code)) continue;
      try {
        const p = { catalog_item_id: r.catalogItemId, unit: r.itemUnit, storage: "ruang", high_value: false, active: true };
        created.set(r.code, (await c.query<{ r: string }>(`select stock_item_save(null, $1::jsonb) as r`, [JSON.stringify(p)])).rows[0].r);
      } catch (e) {
        throw rowError(e, r.rowNo);
      }
    }
    const payload = planned.plan.rows.map((r) => ({ item_id: r.itemId ?? created.get(r.code), batch_no: r.batchNo, expiry: r.expiry, quantity: r.quantity, unit_cost: r.unitCost }));
    try {
      const res = (await c.query<{ r: { rows: number; batches: number } }>(`select stock_opening_import($1, $2::jsonb) as r`, [branchId, JSON.stringify(payload)])).rows[0].r;
      return { rows: res.rows, batches: Number(res.batches), newItems: created.size };
    } catch (e) {
      // "ERR_X: row <n>: reason" names the n-th row sent (1-based); the screen shows its spreadsheet row.
      const m = /^(ERR_[A-Z_]+): row (\d+): (.*)$/.exec((e as { message?: string })?.message ?? "");
      if (m) throw rowError(new Error(`${m[1]}: ${m[3]}`), planned.plan.rows[Number(m[2]) - 1]?.rowNo ?? 0);
      throw rowError(e, 0);
    }
  });
  if (!out.ok) throw out.error;
  return { ...out.result, replayed: out.replayed };
}
