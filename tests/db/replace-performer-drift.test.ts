// 0275 drift check (c-base-3): the repair of appointment_replace_staff replaces two functions and adds none; owner, grants, volatility, security and
// search_path stay. The key it drops is still held for active rows by the exclusion constraint of 0061.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

let h: Harness;
let dirs: string[] = [];
type Fn = { k: string; name: string; def: string; attrs: string };
const functions = async () => new Map(((await h.admin.query(
  `select p.oid::regprocedure::text as k, p.proname as name, md5(p.prosrc) as def, concat_ws('|', p.proowner, p.provolatile, p.prosecdef, array_to_string(p.proconfig, ';'), p.proacl::text) as attrs
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`)).rows as Fn[]).map((x) => [x.k, x]));
const keys = async () => (await h.admin.query(`select indexrelid::regclass::text n from pg_index where indrelid = 'public.resource_reservations'::regclass order by 1`)).rows.map((r) => r.n as string);
let before: Map<string, Fn>; let after: Map<string, Fn>;
let keysBefore: string[]; let keysAfter: string[];

beforeAll(async () => {
  dirs = ["0274_commission_recovery_repairs", "0275_replace_performer_repairs"].map(migrationsUpTo);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  before = await functions(); keysBefore = await keys();
  await runMigrations(url, { folder: dirs[1] });
  after = await functions(); keysAfter = await keys();
}, 300_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

it("replaces only the two claimed functions, with their attributes and grants, and adds none", () => {
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  expect([...after.values()].filter((f) => before.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual(["appointment_replace_staff", "appointments_guard"]);
  expect([...after.values()].filter((f) => before.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
});
it("exchanges one key for an index, and keeps the exclusion constraint", () => {
  expect(keysBefore.filter((k) => !keysAfter.includes(k))).toEqual(["resource_reservations_appointment_resource_key"]);
  expect(keysAfter.filter((k) => !keysBefore.includes(k))).toEqual(["resource_reservations_appointment_idx"]);
  expect(keysAfter).toContain("resource_reservations_no_overlap");
});
