#!/usr/bin/env node
// Makes one reading of the app fail, and puts it right again: the ERROR_HOOK of a browser spec (scripts/ui-run.sh). The spec's header names what
// fails, `// Breaks: table approvals` or `// Breaks: function compliance_register`; the spec calls `$ERROR_HOOK break`, looks at the error state,
// calls `$ERROR_HOOK fix` and presses "Coba Lagi". "break" writes the grants down and takes them away; "fix" gives exactly those back. Only the
// throwaway database of the run (rls_<12 hex>) is ever touched.
//   ADMIN_URL=... node scripts/ui-break.mjs <db> <table|function> <name> <state file> <break|fix>
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
const [db, kind, name, file, step] = process.argv.slice(2);
if (!/^rls_[0-9a-f]{12}$/.test(db ?? "") || !["table", "function"].includes(kind) || !/^[a-z][a-z0-9_]*$/.test(name ?? "") || !file || !["break", "fix"].includes(step)) {
  console.error("usage: ui-break.mjs <rls db> <table|function> <name> <state file> <break|fix>");
  process.exit(2);
}
const url = new URL(process.env.ADMIN_URL);
url.pathname = `/${db}`;
const c = new pg.Client({ connectionString: url.toString() });
await c.connect();
try {
  if (step === "fix") {
    for (const sql of JSON.parse(readFileSync(file, "utf8"))) await c.query(sql);
  } else {
    // Column grants go with a table's: REVOKE on the table takes them too.
    const { rows } = await c.query(kind === "table"
      ? `select format('%I.%I', n.nspname, r.relname) as obj, g.role, g.cols from pg_class r join pg_namespace n on n.oid = r.relnamespace
           cross join lateral (select a.grantee::regrole::text as role, null::text as cols from aclexplode(r.relacl) a where a.privilege_type = 'SELECT' and a.grantee not in (0, r.relowner)
             union all select a.grantee::regrole::text, string_agg(quote_ident(t.attname), ', ') from pg_attribute t, aclexplode(t.attacl) a where t.attrelid = r.oid and a.privilege_type = 'SELECT' group by 1) g
          where n.nspname = 'public' and r.relname = $1`
      : `select p.oid::regprocedure::text as obj, a.grantee::regrole::text as role, null as cols from pg_proc p cross join lateral aclexplode(p.proacl) a
          where p.pronamespace = 'public'::regnamespace and p.proname = $1 and a.privilege_type = 'EXECUTE' and a.grantee not in (0, p.proowner)`, [name]);
    if (!rows.length) throw new Error(`nobody was granted ${kind} ${name}`);
    const what = (r) => (kind === "table" ? `select${r.cols ? ` (${r.cols})` : ""} on ${r.obj}` : `execute on function ${r.obj}`);
    writeFileSync(file, JSON.stringify(rows.map((r) => `grant ${what(r)} to ${r.role}`)));
    await c.query(rows.map((r) => `revoke ${what({ ...r, cols: null })} from ${r.role}`).join("; "));
  }
} finally {
  await c.end();
}
