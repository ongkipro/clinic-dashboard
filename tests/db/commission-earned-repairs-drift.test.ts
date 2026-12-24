// 0265 drift check (c-com-1): the repair replaces only the claimed functions; owner, grants, volatility, security and search_path stay; none is added.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

let h: Harness;
let dirs: string[] = [];
type Fn = { k: string; name: string; def: string; attrs: string };
const capture = async () => new Map(((await h.admin.query(
  `select p.oid::regprocedure::text as k, p.proname as name, md5(p.prosrc) as def, concat_ws('|', p.proowner, p.provolatile, p.prosecdef, array_to_string(p.proconfig, ';'), p.proacl::text) as attrs
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`)).rows as Fn[]).map((x) => [x.k, x]));
let before: Map<string, Fn>;
let after: Map<string, Fn>;
beforeAll(async () => {
  dirs = ["0264_timed_clearing_draft", "0265_commission_earned_repairs"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  before = await capture();
  await runMigrations(url, { folder: dirs[1] });
  after = await capture();
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
it("replaces only the claimed functions, with their attributes and grants", () => {
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  expect([...after.values()].filter((f) => before.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual(["commission_attribute_sale", "commission_line_earn",
    "commission_performers_sync", "package_session_reversal_answers", "package_session_reversal_get", "package_session_reversal_tell", "satusehat_materialize", "treatment_note_write", "treatment_notes_due", "treatment_record"]);
  expect([...after.values()].filter((f) => before.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
});
