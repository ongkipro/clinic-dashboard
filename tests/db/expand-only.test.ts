// HYG-AUDIT-80: the expand-only guard behind RELEASE.md's application-only rollback ("the previous image runs on the current
// schema"). A database is migrated to ROLLBACK_BASE_MIGRATION, then one migration at a time to HEAD; after each step the catalog
// is compared with the step before. A step fails when it would break an image built before it:
// - a table, view or column dropped (or renamed), or a function signature dropped, unless a function of the same name and
//   result accepts the old call (the old arguments lead, every extra one has a DEFAULT) with at least the old grants;
// - a column's type changed, NOT NULL added to an existing column, or the default of a NOT NULL column dropped;
// - a new NOT NULL column without a default (or identity / generated value) on a table that already existed;
// - a function lost its result type or one of its argument defaults, or a new overload makes an existing call ambiguous;
// - a grant lost on a table, view, column or function.
// Stepwise, not base-to-HEAD only: a rollback can target any image since the base (staging rolls back one wave), and
// something added and dropped inside the window still breaks the image in between (0170 → 0172).
// Deliberate exceptions live in expand-only.allow.json ({migration, rule, object, reason}); an entry that matches nothing is
// stale and fails, so bumping the base forces the cleanup. Bump rule (RELEASE.md, Rollback procedure): at each production
// release, set ROLLBACK_BASE_MIGRATION to the last migration that release shipped. Before Release 1 it pins 0143
// (50ecb157, the wave 30 audit window), so every staging image since then is covered.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_FOLDER, runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";

const ROLLBACK_BASE_MIGRATION = "0143_dec117_hardening";

type Journal = { entries: { idx: number; tag: string }[] };
type Fn = { name: string; args: string[]; defaults: number; result: string; acl: string[] };
type Catalog = { rels: Map<string, string[]>; cols: Map<string, { type: string; notnull: boolean; def: boolean; acl: string[] }>; fns: Map<string, Fn> };
type Violation = { migration: string; rule: string; object: string };
type Allow = Violation & { reason: string };

// Every privilege as "grantee:PRIVILEGE" (a NULL acl means the owner's defaults, which acldefault spells out).
const ACL = (acl: string, kind: string, owner: string) =>
  `coalesce((select array_agg(case when x.grantee = 0 then 'PUBLIC' else x.grantee::regrole::text end || ':' || x.privilege_type order by 1)
              from aclexplode(${kind === "" ? acl : `coalesce(${acl}, acldefault('${kind}', ${owner}))`}) x), '{}')`;

async function capture(db: pg.ClientBase): Promise<Catalog> {
  const rels = await db.query<{ k: string; acl: string[] }>(
    `select c.relname as k, ${ACL("c.relacl", "r", "c.relowner")} as acl
       from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')`);
  const cols = await db.query<{ k: string; type: string; notnull: boolean; def: boolean; acl: string[] }>(
    `select c.relname || '.' || a.attname as k, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as notnull,
            (a.atthasdef or a.attidentity <> '' or a.attgenerated <> '') as def, ${ACL("a.attacl", "", "")} as acl
       from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and a.attnum > 0 and not a.attisdropped`);
  const fns = await db.query<{ k: string; name: string; args: string[]; defaults: number; result: string; acl: string[] }>(
    `select p.oid::regprocedure::text as k, p.proname as name, p.pronargdefaults as defaults,
            coalesce(pg_get_function_result(p.oid), '') as result, ${ACL("p.proacl", "f", "p.proowner")} as acl,
            coalesce((select array_agg(format_type(t, null) order by i) from unnest(p.proargtypes::oid[]) with ordinality u(t, i)), '{}') as args
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')`);
  return {
    rels: new Map(rels.rows.map((r) => [r.k, r.acl])),
    cols: new Map(cols.rows.map((r) => [r.k, { type: r.type, notnull: r.notnull, def: r.def, acl: r.acl }])),
    fns: new Map(fns.rows.map((r) => [r.k, { name: r.name, args: r.args, defaults: r.defaults, result: r.result, acl: r.acl }])),
  };
}

const lost = (before: string[], after: string[]) => before.filter((x) => !after.includes(x));
// `f` takes every call `g` takes: same name, g's arguments lead, every extra argument has a default.
const accepts = (f: Fn, g: Fn) =>
  f.name === g.name && f.args.length >= g.args.length && g.args.every((t, i) => f.args[i] === t) && f.args.length - f.defaults <= g.args.length;

function compare(migration: string, a: Catalog, b: Catalog): Violation[] {
  const out: Violation[] = [];
  const v = (rule: string, object: string) => out.push({ migration, rule, object });
  for (const [rel, acl] of a.rels) {
    const now = b.rels.get(rel);
    if (!now) v("dropped_relation", rel);
    else for (const g of lost(acl, now)) v("lost_grant", `${rel} ${g}`);
  }
  for (const [col, x] of a.cols) {
    const y = b.cols.get(col);
    if (!y) {
      if (b.rels.has(col.split(".")[0])) v("dropped_column", col);
      continue;
    }
    if (y.type !== x.type) v("changed_type", `${col} ${x.type} -> ${y.type}`);
    if (y.notnull && !x.notnull) v("added_not_null", col);
    if (y.notnull && x.def && !y.def) v("dropped_default", col);
    for (const g of lost(x.acl, y.acl)) v("lost_grant", `${col} ${g}`);
  }
  for (const [col, y] of b.cols) {
    if (!a.cols.has(col) && a.rels.has(col.split(".")[0]) && y.notnull && !y.def) v("new_not_null_without_default", col);
  }
  for (const [k, f] of a.fns) {
    const same = b.fns.get(k);
    const now = same ?? [...b.fns.values()].find((g) => accepts(g, f) && g.result === f.result);
    if (!now) {
      v("dropped_function", k);
      continue;
    }
    if (same && same.result !== f.result) v("changed_result", `${k} ${f.result} -> ${same.result}`);
    if (same && same.defaults < f.defaults) v("dropped_argument_default", k);
    for (const g of lost(f.acl, now.acl)) v("lost_grant", `${k} ${g}`);
  }
  for (const [k, f] of b.fns) {
    if (a.fns.has(k)) continue;
    for (const [old, g] of a.fns) if (b.fns.has(old) && f.args.length > g.args.length && accepts(f, g)) v("ambiguous_overload", `${k} vs ${old}`);
  }
  return out;
}

const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, "meta/_journal.json"), "utf8")) as Journal;
const baseAt = journal.entries.findIndex((e) => e.tag === ROLLBACK_BASE_MIGRATION);
const allow = JSON.parse(readFileSync(join(import.meta.dirname, "expand-only.allow.json"), "utf8")) as Allow[];
const key = (x: Violation) => `${x.migration} ${x.rule} ${x.object}`;

let h: Harness;
let dir = "";
const found: Violation[] = [];

beforeAll(async () => {
  // A light copy of drizzle/ (the SQL files as links, no snapshots) whose journal is cut at each step.
  dir = mkdtempSync(join(tmpdir(), "expand-only-"));
  mkdirSync(join(dir, "meta"));
  for (const e of journal.entries) symlinkSync(join(MIGRATIONS_FOLDER, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  const upTo = (at: number) => writeFileSync(join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.slice(0, at + 1) }));
  upTo(baseAt);
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dir }); } });
  let before = await capture(h.admin);
  for (let at = baseAt + 1; at < journal.entries.length; at++) {
    upTo(at);
    await runMigrations(url, { folder: dir });
    const after = await capture(h.admin);
    found.push(...compare(journal.entries[at].tag, before, after));
    before = after;
  }
}, 600_000);

afterAll(async () => {
  await h?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("HYG-AUDIT-80: migrations after the rollback base are expand-only", () => {
  it("the base is a journal entry and every allow-list entry names a reason", () => {
    expect(baseAt, ROLLBACK_BASE_MIGRATION).toBeGreaterThanOrEqual(0);
    for (const a of allow) expect(a.reason.length, key(a)).toBeGreaterThan(20);
  });

  it("no step breaks the image before it, except the allow-listed ones; no allow-list entry is stale", () => {
    const allowed = new Set(allow.map(key));
    expect(found.filter((x) => !allowed.has(key(x))).map(key), "not expand-only (fix the migration, or allow-list it with a reason)").toEqual([]);
    const seen = new Set(found.map(key));
    expect(allow.filter((a) => !seen.has(key(a))).map(key), "stale allow-list entries (remove them)").toEqual([]);
  });

  it("the comparison bites: a dropped column, a dropped signature without a defaulted successor and a lost grant are reported", () => {
    const fn = (args: string[], defaults: number, acl = ["clinic_app:EXECUTE"]): Fn => ({ name: "f", args, defaults, result: "jsonb", acl });
    const cat = (cols: Record<string, { notnull?: boolean; def?: boolean; type?: string }>, fns: Record<string, Fn>): Catalog => ({
      rels: new Map([["t", ["clinic_app:SELECT"]]]),
      cols: new Map(Object.entries(cols).map(([k, c]) => [k, { type: c.type ?? "text", notnull: c.notnull ?? false, def: c.def ?? false, acl: [] }])),
      fns: new Map(Object.entries(fns)),
    });
    const a = cat({ "t.a": {}, "t.b": {} }, { "f(uuid)": fn(["uuid"], 0), "g(text)": { ...fn(["text"], 0), name: "g" } });
    // b dropped, a typed and NOT NULL, a new NOT NULL c without default; f(uuid) → f(uuid,text) without default; g lost its grant
    const b = cat({ "t.a": { notnull: true, type: "integer" }, "t.c": { notnull: true } }, { "f(uuid,text)": fn(["uuid", "text"], 0), "g(text)": { ...fn(["text"], 0, []), name: "g" } });
    expect(compare("x", a, b).map((x) => `${x.rule} ${x.object}`).sort()).toEqual([
      "added_not_null t.a", "changed_type t.a text -> integer", "dropped_column t.b", "dropped_function f(uuid)",
      "lost_grant g(text) clinic_app:EXECUTE", "new_not_null_without_default t.c",
    ]);
    // the 0153 shape passes: the successor's extra argument has a default and keeps the grant
    expect(compare("x", a, cat({ "t.a": {}, "t.b": {} }, { "f(uuid,text)": fn(["uuid", "text"], 1), "g(text)": { ...fn(["text"], 0), name: "g" } }))).toEqual([]);
  });
});
