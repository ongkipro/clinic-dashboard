// 0295, 0305 and 0314 drift check (r-stock): the repairs of the outside review of stock and purchasing replace these functions and add none; owner, grants,
// volatility, security and search_path stay.
import { rmSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

const hs: Harness[] = [];
const dirs: string[] = [];
type Fn = { k: string; name: string; def: string; attrs: string };
const functions = async (h: Harness) => new Map(((await h.admin.query(
  `select p.oid::regprocedure::text as k, p.proname as name, md5(p.prosrc) as def,
          concat_ws('|', p.proowner, p.provolatile, p.prosecdef, array_to_string(p.proconfig, ';'), p.proacl::text, pg_get_expr(p.proargdefaults, 0)) as attrs
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`)).rows as Fn[]).map((x) => [x.k, x]));
afterAll(async () => {
  for (const h of hs) await h.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

it.each([
  ["0294_po_close_short", "0295_outside_review_stock", [
    "goods_receipt_reverse", "goods_receipt_submit", "receipt_review_open", "stock_cost_before_receipt", "stock_count_add_batch",
    "stock_count_get", "stock_count_hidden", "stock_count_submit", "stock_receive_into", "supplier_advance_block",
    "supplier_credit_apply", "supplier_credit_note_record", "supplier_invoice_record", "supplier_payable_reverse", "transfer_loss_sync"]],
  ["0304_commission_review_2", "0305_outside_review_stock_2", [
    "material_consume", "material_issue", "material_return_decide", "stock_batch_state_set", "stock_dispose",
    "stock_vial_dispose", "stock_witness_ok", "supplier_payable_reverse"]],
  ["0313_supplier_debt_after_refund", "0314_outside_review_stock_3", [
    "goods_receipt_submit", "material_issue", "stock_cost_before_receipt", "stock_disposal_sync", "stock_item_save", "supplier_advance_block", "supplier_credit_apply"]],
])("%s, then %s: replaces only the claimed functions, with their attributes and grants, and adds none", async (from, to, names) => {
  dirs.push(...[from, to].map(migrationsUpTo));
  const [d0, d1] = dirs.slice(-2);
  let url = "";
  const h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: d0 }); } });
  hs.push(h);
  const before = await functions(h);
  await runMigrations(url, { folder: d1 });
  const after = await functions(h);
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  expect([...after.values()].filter((f) => before.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual(names);
  expect([...after.values()].filter((f) => before.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
}, 300_000);
