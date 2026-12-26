// HYG-AUDIT-108 (drizzle/0186): the rewritten sub-ledger readers return exactly the rows of the bodies they replace. The 0174 body of
// subledger_movements and the 0131 body of kpi_k2_facts are read from their migration files, created under another name inside a
// transaction that is rolled back, and compared row for row (EXCEPT ALL, both ways) for every tenant of the calling file's fixture
// database: the whole ledger, the K2 facts of every day, the one-day window of every day with K2 facts and of the days either side
// (a row must not leak into a neighbour), and the window of all days.
// Then, in the same rolled-back transaction, two edits reach what fixtures rarely do, and everything is compared again:
// - `returned`: an execution with a performance row is put in a package session's returned_execution_ids (package_execution_covered's
//   second arm, which 0186 writes as an anti-join); the old body must lose that row;
// - `edge`: one such execution is moved to 20:00 UTC, which is 03:00-05:00 the next day in every branch time zone, so its local day is
//   not its UTC day (the K2 window's edge).
// Called at the end of the files whose fixtures reach the most ledger arms (ledger, accounting, VAT delivery, opening import, M8).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { expect } from "vitest";
import { MIGRATIONS_FOLDER } from "../../src/db/migrate";
import { as0639, CUT } from "./reader-rewrite";

function body(file: string, head: string): string {
  const s = readFileSync(join(MIGRATIONS_FOLDER, file), "utf8");
  const i = s.indexOf(head);
  if (i < 0) throw new Error(`${head} is not in ${file}`);
  return s.slice(i, s.indexOf("$$;", s.indexOf("AS $$", i) + 5) + 3);
}

// 0211 moves money of a package between two branches (a difference billed, a session performed or a swap decided at another branch than the
// seller) and dates it by the branch whose fact it is; what a fact is worth does not change. The rows of such a package are compared per
// fact, summed over the branches; every other row stays compared as it is. `rows` is a query of the twelve ledger columns, $1 the tenant.
export const branchBlind = (rows: string) => `
  with r as (${rows}),
  two as (
    select p.id from public.packages p where p.tenant_id = $1 and (
      exists (select 1 from public.package_sessions s where s.tenant_id = p.tenant_id and s.package_id = p.id and s.redeemed_branch_id <> p.sold_branch_id)
      or exists (select 1 from public.package_substitutions u left join public.invoice_lines l on l.tenant_id = u.tenant_id and l.substitution_id = u.id
                  where u.tenant_id = p.tenant_id and u.package_id = p.id and (u.branch_id <> p.sold_branch_id or l.branch_id <> p.sold_branch_id)))),
  k as (
    select r.*, r.ledger in ('package_liability', 'inter_branch', 'vat') and (r.object_id in (select id from two)
             or r.object_id in (select s.id from public.package_sessions s where s.tenant_id = $1 and s.package_id in (select id from two))) as moved from r)
  select ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete from k where moved is not true
  union all
  select ledger, term, null, at, null, dim, sum(amount)::bigint, source_kind, source_id, object_kind, object_id, incomplete from k where moved
   group by ledger, term, at, dim, source_kind, source_id, object_kind, object_id, incomplete having sum(amount) <> 0`;

// 0256 (rulebook 75) books a balance used at another branch through clearing from its start date on, which the bodies before it do not know. Inside the
// comparison (rolled back after it) that rule has not started, so every other row is compared.
export const BEFORE_0256 = `create or replace function public.ledger_rule_since(p_rule text) returns date language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when p_rule = 'balance_branches' then date '9999-01-01' when p_rule in ('deposit_forfeit_net','supplier_credit') then date '2026-12-24' end $$`;

export type RewriteCheck = {
  ledger: number; // old ledger rows compared, all tenants, before the edits
  k2: number; // old K2 fact rows compared, all tenants, before the edits
  sources: Record<string, number>; // old performance rows by source_kind, before the edits: "dispensing" is a counter sale's
  // hand-over (its invoice line stored), "dispensing:visit" a visit's (no line stored: the ledger infers it from the visit's
  // invoice, 0186's DISTINCT ON arm)
  returned: boolean; // the returned-execution edit ran and removed a row from the old body
  edge: boolean; // the 20:00 UTC edit ran and gave a local day other than the UTC day
};

export async function expectLedgerRewriteUnchanged(db: pg.Client): Promise<RewriteCheck> {
  let cut = false;
  const movements = as0639(body("0174_gateway_settlement.sql", "CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid)"))
    .replace("public.subledger_movements(", "public.subledger_movements_0174(")
    // 0235 cuts the VAT of an interruption before the cutover to whole rupiah, as its writer does (HYG-AUDIT-110); the old body rounded it
    .replace(CUT[0], () => { cut = true; return CUT[1]; });
  if (!cut) throw new Error("the 0174 reversal of an interruption moved");
  const k2 = as0639(body("0131_owner_digest.sql", "CREATE FUNCTION public.kpi_k2_facts(p_tenant uuid)"))
    .replace("public.kpi_k2_facts(", "public.kpi_k2_facts_0131(")
    .replaceAll("public.subledger_movements(", "public.subledger_movements_0174(");
  const one = async <T extends pg.QueryResultRow>(sql: string, args: unknown[]): Promise<T | undefined> => (await db.query<T>(sql, args)).rows[0];
  const count = async (sql: string, args: unknown[]) => (await one<{ n: number }>(`select count(*)::int as n from (${sql}) x`, args))?.n ?? 0;
  // rows of `a` missing from `b`, and of `b` missing from `a`
  const differ = async (a: string, b: string, args: unknown[]) =>
    [await count(`(${a}) except all (${b})`, args), await count(`(${b}) except all (${a})`, args)];
  const OLD = "select * from public.subledger_movements_0174($1)";
  const OLD_K2 = "select * from public.kpi_k2_facts_0131($1)";
  const same = async (id: string, what: string) => {
    expect(await differ(branchBlind(OLD), branchBlind("select * from public.subledger_movements($1)"), [id]), `ledger of ${id} ${what}`).toEqual([0, 0]);
    expect(await differ(OLD_K2, "select * from public.kpi_k2_facts($1)", [id]), `K2 facts of ${id} ${what}`).toEqual([0, 0]);
    const days = (await db.query<{ day: string }>(
      `select distinct (f.day + n)::text as day from public.kpi_k2_facts_0131($1) f cross join generate_series(-1, 1) n order by 1`, [id])).rows.map((r) => r.day);
    for (const day of days) {
      expect(await differ(`${OLD_K2} where day = $2::date`, "select * from public.kpi_k2_facts($1, $2::date, $2::date)", [id, day]), `K2 of ${id} on ${day} ${what}`).toEqual([0, 0]);
    }
    if (days.length > 0) {
      const [from, to] = [days[0], days[days.length - 1]];
      expect(await differ(`${OLD_K2} where day between $2::date and $3::date`, "select * from public.kpi_k2_facts($1, $2::date, $3::date)", [id, from, to]), `K2 of ${id} ${from}..${to} ${what}`).toEqual([0, 0]);
    }
  };
  const out: RewriteCheck = { ledger: 0, k2: 0, sources: {}, returned: false, edge: false };
  await db.query("begin");
  await db.query(BEFORE_0256);
  try {
    await db.query(movements);
    await db.query(k2);
    const tenants = (await db.query<{ id: string }>("select id from public.tenants order by id")).rows.map((r) => r.id);
    for (const id of tenants) {
      await same(id, "(fixtures)");
      out.ledger += await count(OLD, [id]);
      out.k2 += await count(OLD_K2, [id]);
      for (const r of (await db.query<{ k: string; n: number }>(
        `select m.source_kind || case when d.id is not null and d.invoice_line_id is null then ':visit' else '' end as k, count(*)::int as n
           from public.subledger_movements_0174($1) m
           left join public.dispensings d on m.source_kind = 'dispensing' and d.tenant_id = $1 and d.id = m.source_id
          where m.term = 'performance' group by 1`, [id])).rows) {
        out.sources[r.k] = (out.sources[r.k] ?? 0) + r.n;
      }
    }
    // The edits: guards off inside this transaction only (it is rolled back), each under a savepoint. An edit a constraint
    // refuses (SQLSTATE class 23) is skipped and reported as not run; any other error fails, and so does a difference after an
    // edit (only the edit statement itself is caught).
    const edit = async (name: string, sql: string, args: unknown[]) => {
      await db.query(`savepoint ${name}`);
      try {
        await db.query(sql, args);
        return true;
      } catch (e) {
        await db.query(`rollback to savepoint ${name}`);
        if (!String((e as { code?: unknown }).code ?? "").startsWith("23")) throw e;
        return false;
      }
    };
    await db.query("alter table public.treatment_executions disable trigger all");
    await db.query("alter table public.package_sessions disable trigger all");
    for (const id of tenants) {
      const exec = (await db.query<{ e: string }>(
        `select source_id as e from public.subledger_movements_0174($1) where term = 'performance' and source_kind = 'treatment_execution' order by source_id limit 2`, [id])).rows.map((r) => r.e);
      const session = (await one<{ s: string }>(`select id as s from public.package_sessions where tenant_id = $1 order by id limit 1`, [id]))?.s;
      if (!out.returned && exec[0] && session) {
        if (await edit("returned", `update public.package_sessions set returned_execution_ids = array_append(returned_execution_ids, $2::uuid) where id = $1`, [session, exec[0]])) {
          if ((await count(`${OLD} where source_kind = 'treatment_execution' and source_id = $2::uuid`, [id, exec[0]])) === 0) {
            await same(id, "(an execution returned to a session)");
            out.returned = true;
          }
          await db.query("rollback to savepoint returned");
        }
      }
      const moved = exec[1] ?? exec[0];
      // the next 20:00 UTC at or after the delivery (never earlier, so started_at <= finished_at still holds)
      const at = "(date_trunc('day', finished_at at time zone 'UTC') + interval '20 hours') at time zone 'UTC'";
      if (!out.edge && moved && (await edit("edge",
        `update public.treatment_executions set finished_at = ${at} + case when ${at} < finished_at then interval '1 day' else interval '0' end
          where tenant_id = $1 and id = $2`, [id, moved]))) {
        const r = await one<{ local: string; utc: string }>(
          `select f.day::text as local, (e.finished_at at time zone 'UTC')::date::text as utc
             from public.kpi_k2_facts_0131($1) f join public.treatment_executions e on e.tenant_id = $1 and e.id = f.source_id
            where f.source_kind = 'treatment_execution' and f.source_id = $2::uuid`, [id, moved]);
        if (r && r.local !== r.utc) {
          await same(id, "(a delivery at 20:00 UTC)");
          out.edge = true;
        }
        await db.query("rollback to savepoint edge");
      }
    }
  } finally {
    await db.query("rollback");
  }
  return out;
}
