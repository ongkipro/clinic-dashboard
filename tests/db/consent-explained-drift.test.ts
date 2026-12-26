// 0271 and 0276 drift check (c-care-2): only the claimed functions are replaced, each with its owner, grants, volatility, security and search_path; the new functions
// are open to the app only where a page calls them; the columns added to signed consents and photos are empty on older rows.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

type Fn = { k: string; name: string; def: string; attrs: string; app: boolean };
let h: Harness;
let dirs: string[] = [];
const at: Map<string, Fn>[] = [];
const functions = async () => new Map(((await h.admin.query(
  `select p.oid::regprocedure::text as k, p.proname as name, md5(p.prosrc) as def, concat_ws('|', p.proowner, p.provolatile, p.prosecdef, array_to_string(p.proconfig, ';'), p.proacl::text) as attrs,
          has_function_privilege('clinic_app', p.oid, 'execute') as app
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`)).rows as Fn[]).map((x) => [x.k, x]));

beforeAll(async () => {
  dirs = ["0270_ledger_postings_repairs", "0271_consent_explained_photo_areas", "0275_replace_performer_repairs", "0276_consent_photo_repairs"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  at.push(await functions());
  for (const d of dirs.slice(1)) {
    await runMigrations(url, { folder: d });
    at.push(await functions());
  }
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const replaced = (a: Map<string, Fn>, b: Map<string, Fn>) => [...b.values()].filter((f) => a.has(f.k) && a.get(f.k)!.def !== f.def).map((f) => f.name).sort();
const added = (a: Map<string, Fn>, b: Map<string, Fn>) => [...b.values()].filter((f) => !a.has(f.k));

it("replaces only the claimed functions and keeps their attributes and grants", () => {
  expect(replaced(at[0], at[1])).toEqual(["consent_document", "consent_state", "media_add", "media_blob_get", "media_blob_get", "media_blob_locate", "media_compare", "media_guard", "media_list",
    "media_token_issue", "media_token_redeem", "procedure_consent_capture", "procedure_consent_text"]);
  expect(replaced(at[2], at[3])).toEqual(["consent_document", "consent_frame_item", "consent_item_cost", "consent_sheet", "consent_terms_changed", "consent_visit_notes", "procedure_consent_capture", "procedure_consent_text"]);
  for (const [a, b] of [[at[0], at[1]], [at[2], at[3]]]) {
    expect([...b.values()].filter((f) => a.has(f.k) && a.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
    expect([...a.keys()].filter((k) => !b.has(k))).toEqual([]);
  }
});
it("opens to the app only what a page calls", () => {
  expect(added(at[0], at[1]).filter((f) => f.app).map((f) => f.name).sort()).toEqual(["consent_rule_set", "consent_rules", "consent_visit_notes", "consent_withdrawal_sign", "consent_withdrawal_text", "media_area_open", "media_area_set", "procedure_explanation_confirm"]);
  expect(added(at[2], at[3]).map((f) => [f.name, f.app])).toEqual([["consent_item_in_package", false]]);
});
it("gives older rows no invented value", async () => {
  const r = (await h.admin.query(`select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'public' and (table_name, column_name) in
    (('procedure_consents','explanation_id'), ('procedure_consents','witnessed'), ('procedure_consent_items','scope'), ('procedure_consent_items','estimated_cost'), ('clinical_media','area')) and is_nullable = 'YES' and column_default is null`)).rows;
  expect(r).toHaveLength(5);
});
