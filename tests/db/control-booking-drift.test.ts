// 0280 and 0281 drift check (c-care-3): only the two claimed readers are replaced, with their owner, grants, security and search_path; the app may call one new command and not
// the trigger function; requests from before keep no invented appointment, and a clinic with settled requests migrates.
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
  dirs = ["0279_booking_day_price", "0280_control_booking_export_lines", "0281_control_record_repairs"].map(migrationsUpTo);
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

it("replaces only control_request_list and export_snapshot_read, attributes and grants unchanged", () => {
  const [a, b] = at;
  expect([...b.values()].filter((f) => a.has(f.k) && a.get(f.k)!.def !== f.def).map((f) => f.name).sort()).toEqual(["control_request_list", "export_snapshot_read"]);
  expect([...b.values()].filter((f) => a.has(f.k) && a.get(f.k)!.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
  expect([...a.keys()].filter((k) => !b.has(k))).toEqual([]);
  expect([...b.values()].filter((f) => !a.has(f.k)).map((f) => [f.name, f.app]).sort()).toEqual([["appointments_control_again", false], ["control_requests_booked", true]]);
});
it("0281 replaces only the close of a request and the record of a treatment, attributes and grants unchanged", () => {
  const [, a, b] = at;
  expect([...b.values()].filter((f) => a.get(f.k)?.def !== f.def).map((f) => f.name).sort()).toEqual(["control_request_close", "treatment_record_json"]);
  expect([...b.values()].filter((f) => a.get(f.k)?.attrs !== f.attrs).map((f) => f.name)).toEqual([]);
  expect(b.size).toBe(a.size);
});
it("the trigger always runs, and the new columns are empty on older rows", async () => {
  expect((await h.admin.query(`select tgenabled from pg_trigger where tgname = 'appointments_control_again'`)).rows).toEqual([{ tgenabled: "A" }]);
  expect((await h.admin.query(`select count(*)::int as n from information_schema.columns where table_schema = 'public' and table_name = 'control_visit_requests' and column_name in ('appointment_id','reopens','again')
    and is_nullable = 'YES' and column_default is null`)).rows[0].n).toBe(3);
});
