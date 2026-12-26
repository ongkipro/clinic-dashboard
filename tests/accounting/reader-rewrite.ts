// HYG-AUDIT-109 (drizzle/0187): the rewritten dashboard readers return exactly what the bodies they replace return. The old bodies are read
// from their migration files, created under another name inside a transaction that is rolled back, and called side by side with the new ones
// for every tenant of the calling file's fixture database: the K1 / K2 facts, the ledger with and without a choice of ledgers, dashboard_kpi
// K1-K18 (tenant-wide, for two branches and as a branch manager, with and without detail), the reconciliation, the roll-forward, the lead list,
// the survey summary, the treatment room and the target actuals (tenant-wide and per branch), and the refusals of a period out of range. The
// busiest tenants (the two with the most visits, the one with the most leads, the one with commission in the most branches): windows of 1, 7 and 31 days and of a year at the end of the
// facts and shorter ones at the start and the middle; every other tenant: 31 days and a year, tenant-wide.
// Then 7 and 31 days again after edits fixtures rarely reach (guards off, rolled back; on those tenants; an edit a constraint refuses is reported):
// - `edge`: check-ins, payments, plan items, leads, selections and surveys at 20:00 UTC, already the next day in every branch time zone;
// - `zones`: the branches in three time zones and those facts at 15:30 UTC, the next day in Asia/Jayapura alone, with every
//   package session performed at the branch that sold it (0211 dates one of another branch by the performing branch);
// - `today`: every visit checked in or closed today, and one treated plan item of each visit removed (the treatment room);
// - `closing`: one staff member closed every sale, and the refunds, applied deposits, substitutions, package closes, interrupted moves and half
//   of the allocations fall 40 days later, so a line can have a reduction and no payment in the window; those payments 100 times larger, so the sum stays above 0
//   (the closing value);
// - `merged`: every closed visit belongs to one of two patients, and the second is merged into the first, and the first into a third, a chain
//   the guard refuses (K10, K11);
// - `late`: selections confirmed 45 days after the recommendation, and one plan item removed (K9).
import { BEFORE_0256 } from "./ledger-rewrite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { expect } from "vitest";
import { MIGRATIONS_FOLDER } from "../../src/db/migrate";

const OLD: [file: string, fns: string[]][] = [
  ["0186_dashboard_reads.sql", ["subledger_performance", "subledger_movements", "kpi_k2_facts", "dashboard_kpi"]],
  ["0131_owner_digest.sql", ["kpi_k1_facts"]],
  ["0129_recon_report.sql", ["recon_report"]],
  ["0121_subledgers.sql", ["subledger_rollforward"]],
  ["0107_leads.sql", ["lead_list"]],
  ["0113_surveys.sql", ["survey_summary"]],
  ["0081_treatment.sql", ["treatment_room_list"]],
  ["0103_staff_targets.sql", ["target_closing_value", "target_plans_selected"]],
];
// 0235 changed two figures on purpose, so the replaced bodies are compared with those changes named here:
// - the VAT of an interruption before the cutover is cut to whole rupiah as its writer cuts it (HYG-AUDIT-110);
// - K4 ages a receivable from its bill from kpi_definition_since on: the comparison runs without such a day (`since` null: the old age);
// - K12 and K18 answer with more in `extra` (the clinic's own cancellations; shortages and surpluses), which the old bodies do not have.
// 0366 (Hubungi Lagi): the lead list also counts the leads to call today and the late ones (`calls`).
export const CUT: [string, string] = ["(x.rec * b.amount) / x.line_total)", "div(x.rec * b.amount, x.line_total))"];
// 0639 changed K2 on purpose, named here in its plainest words and put into the old bodies: a consultation fee is earned when it is charged (before: at the
// close of the visit), the paid difference of a dearer swap is earned with its session (before: never),
// and a treatment or product bill voided on a later day has both days (before: none), read here from the journal itself: its entry and the mirror. tests/accounting/recon-kinds.test.ts holds both.
export function as0639(body: string): string {
  const fee = "FROM public.consultation_fees f JOIN", session = "    UNION ALL\n    SELECT s.redeemed_branch_id";
  if (!body.includes(fee) && !body.includes(session)) throw new Error("no consultation fee and no session in this body");
  // a voided fee stands on its day and is taken back on the day of the void
  const signed = body.replace(/-\((\w)\.line_total - \1\.vat_amount\), 'consultation_fee'/, "f.sign * ($1.line_total - $1.vat_amount), 'consultation_fee'");
  if (body.includes(fee) && signed === body) throw new Error("the amount of a consultation fee moved");
  return signed.replace(fee, () => `FROM (SELECT l.tenant_id, i.branch_id, coalesce(c.id, l.id) AS id, l.id AS fee_line_id, 'charged' AS state, w.at AS decided_at, w.at AS recharged_at, w.sign
      FROM public.invoices i CROSS JOIN LATERAL (VALUES (i.issued_at, -1), (i.voided_at, 1)) w(at, sign) JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id LEFT JOIN public.consultation_fees c ON c.tenant_id = l.tenant_id AND c.fee_line_id = l.id
     WHERE i.consultation AND i.issued_at IS NOT NULL AND w.at IS NOT NULL) f JOIN`).replace(session, () => `    UNION ALL
    SELECT x.branch_id, public.tax_local_date(p_tenant, x.finished_at, x.branch_id), 'session', x.net, 'treatment_execution', x.id
      FROM (SELECT e.id, e.branch_id, e.finished_at,
                   (SELECT coalesce(sum(a.amount - a.vat_portion), 0) FROM public.payment_allocations a WHERE a.invoice_line_id IN (SELECT l.id FROM public.invoice_lines l WHERE l.substitution_id = ANY (u.ids)) AND NOT a.is_simulated AND a.created_at <= e.finished_at)::bigint
                   - (SELECT coalesce(sum(r.amount - r.vat_reversed), 0) FROM public.refunds r WHERE r.invoice_line_id IN (SELECT l.id FROM public.invoice_lines l WHERE l.substitution_id = ANY (u.ids)) AND r.state = 'paid' AND r.paid_at <= e.finished_at)::bigint AS net
              FROM public.treatment_executions e JOIN public.package_sessions s ON s.reserved_execution_id = e.id AND s.state = 'redeemed'
             CROSS JOIN LATERAL (SELECT array_agg(x.id) AS ids FROM public.package_substitutions x WHERE x.session_id = s.id) u
             WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted) x WHERE x.net <> 0
    UNION ALL
    SELECT l.branch_id, y.business_date, CASE o.source_kind WHEN 'dispensing' THEN 'product' ELSE 'treatment' END, (l.credit - l.debit)::bigint, o.source_kind, o.source_id
      FROM public.journal_entries m JOIN public.journal_entries o ON o.id = m.reverses_entry_id AND o.source_kind IN ('treatment_execution', 'dispensing') AND o.business_date <> m.business_date
     CROSS JOIN LATERAL (VALUES (o.id, o.business_date), (m.id, m.business_date)) y(id, business_date)
      JOIN public.journal_lines l ON l.entry_id = y.id JOIN public.ledger_accounts c ON c.id = l.account_id AND c.key LIKE 'revenue%'
     WHERE m.tenant_id = p_tenant AND m.event = 'InvoiceVoided'
${session}`);
}
// 0189 and 0207 changed on purpose when `p_to` counts as over for a check against today's stored columns: once it has ended at the first
// branch where it ends (Asia/Jayapura at 22:00 WIB), because those columns may hold the next day of that branch from then on. The 0121 body
// waits for midnight in Jakarta, so the two differed between 22:00 and 24:00 WIB. The old body asks the new question here, in these places only.
const FIRST_END = "coalesce((SELECT min((p_to + 1)::timestamp AT TIME ZONE b.timezone) FROM public.branches b WHERE b.tenant_id = a.tenant_id), v_end)";
// The ages of the open receivables are shown until the tenant's own day ends (its earliest branch, as tax_local_date).
const OWN_END = "((p_to + 1)::timestamp AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta'))";
const OVER: [string, string][] = [
  ["'aging', CASE WHEN v_end > clock_timestamp()", `'aging', CASE WHEN ${OWN_END} > clock_timestamp()`],
  ["'package_liability', CASE WHEN p_branch IS NOT NULL OR v_end <= clock_timestamp()", `'package_liability', CASE WHEN p_branch IS NOT NULL OR ${FIRST_END} <= clock_timestamp()`],
  ["'stored_now', CASE WHEN v_end > clock_timestamp()", `'stored_now', CASE WHEN ${FIRST_END} > clock_timestamp()`],
  ["'stored_mismatches', CASE WHEN v_end > clock_timestamp()", `'stored_mismatches', CASE WHEN ${FIRST_END} > clock_timestamp()`],
];
// 0639 in the old reconciliation: the difference of a dearer swap from the K2 facts above, and a waiting consultation fee that is not decided yet, by its bill line.
const RECON_0639: [string, string][] = [
  ["      SELECT 'k2', 'package_session', s.id,", `      SELECT 'k2', k.source_kind, k.source_id, k.source_id::text, k.day, k.branch_id, k.amount FROM public.kpi_k2_facts_old(t) k WHERE k.dim = 'session' AND k.source_kind = 'treatment_execution'
      UNION ALL
      SELECT 'k2', 'package_session', s.id,`],
  ["WHEN 'ConsultationFeeCharged' THEN (SELECT f.id FROM", "WHEN 'ConsultationFeeCharged' THEN coalesce((SELECT f.id FROM"],
  ["f.fee_line_id = (ev.payload ->> 'invoice_line_id')::uuid) END", "f.fee_line_id = (ev.payload ->> 'invoice_line_id')::uuid), (ev.payload ->> 'invoice_line_id')::uuid) END"],
];
const NO_DAY = "create or replace function public.kpi_definition_since(p_kpi text) returns date language sql immutable set search_path = pg_catalog, pg_temp as $$ select null::date $$";
const ADDED = ["clinic_cause", "doctor_decision", "since", "short", "surplus", "by_branch", "short_value", "surplus_value", "uncosted"];
function without(v: unknown): unknown {
  const r = v as { kpi?: string; extra?: Record<string, unknown> | null; calls?: unknown; sla_minutes?: unknown; packages_expiring_30?: unknown; unbilled?: unknown; unsplit?: unknown } | null;
  if (r?.unbilled !== undefined) return Object.fromEntries(Object.entries(r).filter(([k]) => k !== "unbilled" && k !== "unsplit")); // 0622, 0633: two new lists (tests/cashier/later-visit.test.ts, ledger.test.ts)
  if (r?.packages_expiring_30 !== undefined) return Object.fromEntries(Object.entries(r).filter(([k]) => k !== "packages_expiring_30")); // 0478: compared with K5 where it is read
  if (r?.calls && r.sla_minutes !== undefined) return Object.fromEntries(Object.entries(r).filter(([k]) => k !== "calls" && k !== "late" && k !== "total")); // 0577: how many wait too long, and in all (tests/crm)
  if (!r?.extra || (r.kpi !== "k12" && r.kpi !== "k18")) return v;
  const extra = Object.fromEntries(Object.entries(r.extra).filter(([k]) => !ADDED.includes(k)));
  return { ...r, extra: Object.keys(extra).length > 0 ? extra : null };
}
// 0238 changed what the treatment room lists on purpose (treatments only, the room set for a waiting patient): the 0187 body is compared, put back inside
// the same rolled-back transaction. tests/treatment/treatment-record.test.ts holds the new list.
const PUT_BACK: [file: string, fn: string] = ["0187_dashboard_windows.sql", "treatment_room_list"];
const KPIS = Array.from({ length: 18 }, (_, i) => `k${i + 1}`);

const bodyOf = (file: string, f: string): string => {
  const s = readFileSync(join(MIGRATIONS_FOLDER, file), "utf8");
  const i = s.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${f}\\(`));
  if (i < 0) throw new Error(`${f} is not in ${file}`);
  return s.slice(i, s.indexOf("$$;", s.indexOf("AS $$", i) + 5) + 3);
};
function oldBodies(): string[] {
  const names = OLD.flatMap(([, f]) => f);
  return OLD.flatMap(([file, fns]) => {
    return fns.map((f) => {
      const body = bodyOf(file, f);
      const old = names.reduce((b, n) => b.replaceAll(`public.${n}(`, `public.${n}_old(`), body);
      if (f === "subledger_movements") {
        if (!old.includes(CUT[0])) throw new Error("the 0186 reversal of an interruption moved");
        return old.replace(CUT[0], CUT[1]);
      }
      if (f === "subledger_rollforward" || f === "recon_report") {
        return (f === "recon_report" ? RECON_0639 : OVER).reduce((b, [was, now]) => {
          if (!b.includes(was)) throw new Error(`the text of the old ${f} that a later migration changed on purpose moved`);
          return b.replace(was, () => now);
        }, old);
      }
      if (f === "subledger_performance" || f === "kpi_k2_facts") return as0639(old);
      if (f !== "treatment_room_list") return old;
      // PostgreSQL 16 can answer the 0081 body wrongly: it copies this EXISTS, as one shared hashed subplan, into a scan filter and a join
      // filter, and only the first is rebuilt for the next visit, so a removed item that was treated can be missing. OFFSET 0 keeps the
      // EXISTS from being hashed: the old body as it reads. The new body has no such OR.
      const or = "e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'";
      if (!old.includes(or)) throw new Error("the 0081 items filter moved");
      return old.replace(or, "e.visit_id = v.id AND e.plan_item_id = t.id OFFSET 0))), '[]'");
    });
  });
}

// the clock of the call is not a result. An array whose SQL order leaves ties (named in `ties` with what orders it) is compared as a set and by
// the sequence of what orders it: rows may only trade places inside a tie.
type Row = Record<string, unknown> & { ref?: { kind: string; id: string } };
type Ties = Record<string, (x: Row) => unknown[]>;
const ROWS: Ties = { rows: (x) => [x.day, x.dim, x.source_id] };
const RECON: Ties = { facts: (x) => [x.day, x.metric, x.ref?.kind, x.ref?.id], postings: (x) => [x.business_day, x.metric, x.ref?.kind, x.ref?.id, x.entry_id] };
// 0637: a session has a second fact, the VAT not recognised yet when it was counted, and that VAT is a document of its own later (session_vat); the old body knows only the session's own net value (tests/accounting/recon-kinds.test.ts).
function onlyBases(v: unknown, bases: Map<string, number>): unknown {
  type Line = { ref: { kind: string; id: string }; amount: number };
  const r = v as { facts?: Line[]; postings: Line[] } | null;
  const other = (f: Line) => f.ref.kind !== "session_vat";
  return r?.facts ? { ...r, facts: r.facts.filter((f) => other(f) && (f.ref.kind !== "package_session" || f.amount === bases.get(f.ref.id))), postings: r.postings.filter(other) } : v;
}
const CHECKS: Ties = { mismatched: () => [] }; // no order in 0121
// 0577 orders the lead list on purpose: who waits too long first (the longest first), then the late calls, the calls of today and the rest, each as before.
// The old list is put in that order and still compared row for row.
function lateFirst(v: unknown): unknown {
  const r = v as { leads?: Row[] } | null;
  if (!r?.leads) return v;
  const rank = (x: Row) => (x.sla_overdue ? 0 : x.contact_due === "late" ? 1 : x.contact_due === "today" ? 2 : 3);
  const waits = (x: Row) => String(x.created_at);
  return { ...r, leads: [...r.leads].sort((a, b) => rank(a) - rank(b) || (rank(a) > 0 || waits(a) === waits(b) ? 0 : waits(a) < waits(b) ? -1 : 1)) };
}
function norm(v: unknown, ties: Ties, key = ""): unknown {
  if (Array.isArray(v)) {
    const a = v.map((x) => norm(x, ties));
    const by = ties[key];
    return by ? { set: a.map((x) => JSON.stringify(x)).sort(), order: v.map((x) => by(x as Row)) } : a;
  }
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "as_of" && k !== "now").map(([k, x]) => [k, norm(x, ties, k)]));
  return v;
}

export type ReaderCheck = { tenants: number; calls: number; hours: number; k9: number; k10: number; k11: number; edits: string[]; refused: string[]; roles: string[];
  filled: Record<string, number> }; // answers that were not empty, by reader: a comparison of two empty answers proves nothing

// the readers of `names` that answered nothing in every call
export const emptyReaders = (r: ReaderCheck, names: string[]) => names.filter((n) => !r.filled[n]);

export async function expectReadersUnchanged(db: pg.Client): Promise<ReaderCheck> {
  const out: ReaderCheck = { tenants: 0, calls: 0, hours: 0, k9: 0, k10: 0, k11: 0, edits: [], refused: [], roles: [], filled: {} };
  const filled = (reader: string, yes: unknown) => { out.filled[reader] = (out.filled[reader] ?? 0) + (yes ? 1 : 0); };
  const seen = new Set<string>();
  // One savepoint per actor, not per call: dashboard_kpi truncates its temporary table, and a TRUNCATE in a new subtransaction gives the
  // table a new file and drops every cached plan on it (12-20 ms a call against about 1 ms). Every call only reads, so going back to
  // the savepoint after a refusal loses nothing but that table, which the next call creates again.
  const json = async (sql: string, args: unknown[]) => {
    try {
      return (await db.query<{ r: unknown }>(sql, args)).rows[0]?.r;
    } catch (e) {
      await db.query("rollback to savepoint actor");
      return { error: (e as Error).message }; // both bodies must refuse alike
    }
  };
  const same = async (what: string, sql: string, args: unknown[], ties: Ties = {}, meant = (v: unknown) => v, now0637 = (v: unknown) => v) => {
    const now = await json(sql, args);
    const old = await json(sql.replace(/^select (\w+)\(/, "select $1_old("), args);
    expect(norm(without(now0637(now)), ties), what).toEqual(norm(meant(old), ties));
    out.calls++;
    return now;
  };
  const rows = async (what: string, now: string, old: string, args: unknown[]) => {
    // each side is computed once, then compared both ways
    const r = (await db.query<{ added: number; missing: number }>(`with n as materialized (${now}), o as materialized (${old})
      select (select count(*)::int from (select * from n except all select * from o) x) as added,
             (select count(*)::int from (select * from o except all select * from n) x) as missing`, args)).rows[0]!;
    expect(r, what).toEqual({ added: 0, missing: 0 });
    out.calls++;
  };
  const actor = async (tenant: string, role: string) => {
    const a = (await db.query<{ staff: string; branch: string | null; allowed: string }>(
      `select s.id as staff, min(b.branch_id::text) as branch, coalesce(string_agg(distinct b.branch_id::text, ','), '*') as allowed
         from public.staff s join public.memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id and m.effective_from <= clock_timestamp()
          and (m.effective_to is null or m.effective_to > clock_timestamp())
         join public.staff_roles r on r.tenant_id = s.tenant_id and r.staff_id = s.id and r.role = $2
         left join public.staff_branches b on b.tenant_id = s.tenant_id and b.staff_role_id = r.id
        where s.tenant_id = $1 group by s.id order by s.id limit 1`, [tenant, role])).rows[0];
    if (!a) return false;
    const own = ["manager", "bc", "nurse", "therapist", "doctor"].includes(role);
    await db.query("release savepoint actor");
    await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.staff_id', $2, true), set_config('app.roles', $3, true),
      set_config('app.active_branch_id', $4, true), set_config('app.allowed_branch_ids', $5, true)`, [tenant, a.staff, role, own ? (a.branch ?? "") : "", own ? a.allowed : "*"]);
    await db.query("savepoint actor"); // after the settings, so a refusal keeps them
    seen.add(role);
    return true;
  };

  const compare = async (tenant: string, when: string, depth: "all" | "edited" | "wide") => {
    const at = `${tenant} ${when}`;
    for (const k of ["k1", "k2"]) {
      const f = `public.kpi_${k}_facts`;
      await rows(`${k} facts of ${at}`, `select * from ${f}($1)`, `select * from ${f}_old($1)`, [tenant]);
    }
    await rows(`performance of ${at}`, "select * from public.subledger_performance($1)", "select * from public.subledger_performance_old($1)", [tenant]);
    await rows(`ledger of ${at}`, "select * from public.subledger_movements($1)", "select * from public.subledger_movements_old($1)", [tenant]);
    for (const l of [["paid_not_delivered", "package_liability", "patient_balance", "booking_dp"], ["cash_bank"], ["vat", "inter_branch"], ["receivables", "commission_payable"]]) {
      await rows(`ledgers ${l.join()} of ${at}`, "select * from public.subledger_movements($1, $2)", "select * from public.subledger_movements_old($1) where ledger = any ($2)", [tenant, l]);
    }
    const days = (await db.query<{ d: string }>(
      `select distinct d::text as d from (
         select public.tax_local_date($1, x.at, x.branch_id) d from (
           select received_at as at, branch_id from public.payments where tenant_id = $1 union all select checked_in_at, branch_id from public.visits where tenant_id = $1
           union all select created_at, branch_id from public.plan_items where tenant_id = $1 union all select created_at, branch_id from public.leads where tenant_id = $1
           union all select accrued_at, branch_id from public.commission_entitlements where tenant_id = $1 union all select recorded_at, branch_id from public.surveys where tenant_id = $1
           union all select created_at, branch_id from public.payment_allocations where tenant_id = $1 union all select closed_at, branch_id from public.stock_counts where tenant_id = $1 and closed_at is not null) x) y order by 1`, [tenant])).rows.map((r) => r.d);
    if (days.length === 0) return;
    const bases = new Map((await db.query<{ id: string; b: string }>("select id, vat_base::text as b from public.package_sessions where tenant_id = $1", [tenant])).rows.map((x) => [x.id, Number(x.b)]));
    const last = days[days.length - 1]!;
    // Facts of a fixture with fixed dates may lie more than a year before the last day: then the year from the first day is read too.
    const early = (await db.query<{ d: string }>("select ($1::date + 365)::text as d where $1::date + 365 < $2::date", [days[0], last])).rows.map((r): [string, number] => [r.d, -365]);
    const windows: [string, number][] = [[days[0]!, 0], [days[days.length >> 1]!, -6], ...early, [last, 0], [last, -6], [last, -30], [last, -365]];
    for (const [to, back] of depth === "all" ? windows : depth === "wide" ? windows.slice(-2) : windows.slice(-3, -1)) {
      const w = (await db.query<{ f: string }>("select ($1::date + $2::int)::text as f", [to, back])).rows[0]!.f;
      for (const k of ["k1", "k2"]) {
        await rows(`${k} facts of ${at} ${w}..${to}`, `select * from public.kpi_${k}_facts($1, $2::date, $3::date)`,
          `select * from public.kpi_${k}_facts_old($1) where day between $2::date and $3::date`, [tenant, w, to]);
      }
      if (depth !== "wide" && await actor(tenant, "manager")) { // the branch the manager stands in, without asking for one
        for (const k of KPIS) await same(`${k} of ${at} ${w}..${to} as manager`, "select dashboard_kpi($1, $2, $3, null, true) as r", [k, w, to], ROWS);
      }
      if (!(await actor(tenant, "owner"))) continue;
      const branches: (string | null)[] = [null, ...(await db.query<{ id: string }>("select id from public.branches where tenant_id = $1 order by id limit $2", [tenant, depth === "wide" ? 0 : depth === "edited" ? 1 : 2])).rows.map((r) => r.id)];
      for (const b of branches) {
        let expiring = 0;
        for (const k of KPIS) for (const detail of k === "k5" || k === "k17" || depth === "all" && !b && to === last && back === -365 ? [false, true] : [true]) { // detail adds `rows`; 0187 sums K5 and K17 without it
          const r = (await same(`${k} of ${at} ${w}..${to} branch ${b} detail ${detail}`, "select dashboard_kpi($1, $2, $3, $4, $5) as r", [k, w, to, b, detail], ROWS)) as { by_dim?: Record<string, number> };
          if (k === "k5") expiring = r.by_dim?.packages_expiring_30 ?? 0;
          filled(k, Object.keys(r.by_dim ?? {}).length);
          if (b) filled(`${k} of a branch`, Object.keys(r.by_dim ?? {}).length);
          if (k === "k9" && r.by_dim?.selected_60_count) out.k9++;
          if (k === "k10" && r.by_dim?.returning) out.k10++;
          if (k === "k11" && r.by_dim?.second_visit) out.k11++;
        }
        const roll = (await same(`roll-forward of ${at} ${w}..${to} branch ${b}`, "select subledger_rollforward($1, $2, $3) as r", [w, to, b], CHECKS)) as { packages_expiring_30: number };
        // 0478: the expiry slice of K5, read from the roll-forward's own movements
        expect(roll.packages_expiring_30, `packages about to expire of ${at} ${w}..${to} branch ${b}`).toBe(expiring);
        // the answer may turn on whether `to` is over: read it at fixed hours of that day (WIB), whatever the hour of this run
        for (const hour of [12, 23, 25]) {
          await db.query("select set_config('test.now', (($1::date + make_interval(hours => $2)) at time zone 'Asia/Jakarta')::text, true)", [to, hour]);
          await same(`roll-forward of ${at} ${w}..${to} branch ${b} read at hour ${hour} WIB`, "select subledger_rollforward_at($1, $2, $3) as r", [w, to, b], CHECKS);
          out.hours++;
        }
        await same(`reconciliation of ${at} ${w}..${to} branch ${b}`, "select recon_report($1, $2, $3) as r", [w, to, b], RECON, undefined, (v) => onlyBases(v, bases));
        for (const [f, u] of [[w, to], [w, null], [null, w]]) filled("surveys", ((await same(`surveys of ${at} ${f}..${u} branch ${b}`, "select survey_summary($1, $2, $3) as r", [b, f, u])) as unknown[]).length);
      }
      for (const s of (await db.query<{ id: string }>("select id from public.staff where tenant_id = $1 order by id", [tenant])).rows) {
        const span = "($3::date::timestamp at time zone 'Asia/Jakarta'), (($4::date + 1)::timestamp at time zone 'Asia/Jakarta')";
        for (const b of branches) filled(b ? "closing value of a branch" : "closing value", Number(await same(`closing value of ${s.id} ${w}..${to} branch ${b} ${when}`, `select target_closing_value($1, $2, ${span}, $5) as r`, [tenant, s.id, w, to, b])));
        filled("plans selected", await same(`plans selected of ${s.id} ${w}..${to} ${when}`, `select target_plans_selected($1, $2, ${span}) as r`, [tenant, s.id, w, to]));
      }
    }
    for (const role of ["owner", "manager", "central_cs", "marketing", "bc", "auditor"]) {
      if (!(await actor(tenant, role))) continue;
      for (const [stage, scope] of [["open", "all"], ["all", "all"], ["lost", "unassigned"], [null, "mine"]]) {
        filled("leads", ((await same(`leads of ${at} as ${role}`, "select lead_list($1, $2) as r", [stage, scope], {}, lateFirst)) as { leads?: unknown[] }).leads?.length);
      }
      await same(`all surveys of ${at} as ${role}`, "select survey_summary($1, $2, $3) as r", [null, null, null]);
    }
    for (const role of ["nurse", "therapist", "doctor"]) if (await actor(tenant, role)) {
      const r = (await same(`treatment room of ${at} as ${role}`, "select treatment_room_list() as r", [])) as { visits?: { items: unknown[] }[] };
      filled("treatment room", r.visits?.some((v) => v.items.length > 0));
    }
  };

  // a refusal is an answer too: the KPI, the right and the period are judged in this order, before any instant is computed from the period
  const refusals = async (tenant: string) => {
    for (const role of ["owner", "nurse"]) {
      if (!(await actor(tenant, role))) continue;
      for (const [k, from, to] of [["bad", "300000-01-01", "300000-01-01"], ["k1", "2026-01-01", "300000-01-01"], ["k1", "2026-02-01", "2026-01-01"], ["k1", null, null]]) {
        const r = await same(`${k} ${from}..${to} as ${role}`, "select dashboard_kpi($1, $2, $3) as r", [k, from, to]);
        expect(r, `${k} ${from}..${to} as ${role}`).toHaveProperty("error");
        if (k !== "bad") expect(await same(`reconciliation ${from}..${to} as ${role}`, "select recon_report($1, $2, null) as r", [from, to])).toHaveProperty("error");
      }
    }
  };

  const AT = (c: string, time: string) => `(date_trunc('day', ${c} at time zone 'UTC') + interval '${time}') at time zone 'UTC'`;
  const NEXT20 = (c: string) => AT(c, "20 hours");
  const EDITS: [name: string, sqls: string[]][] = [
    ["edge", [
      `update public.visits set checked_in_at = ${NEXT20("checked_in_at")}, closed_at = closed_at + interval '2 days' where tenant_id = $1`,
      `update public.payments set received_at = ${NEXT20("received_at")} where tenant_id = $1`,
      `update public.plan_items set created_at = ${NEXT20("created_at")} where tenant_id = $1`,
      `update public.leads set created_at = ${NEXT20("created_at")} - interval '1 day' where tenant_id = $1`,
      `update public.selections set confirmed_at = ${NEXT20("confirmed_at")} where tenant_id = $1`,
      `update public.surveys set recorded_at = ${NEXT20("recorded_at")} where tenant_id = $1`,
    ]],
    ["zones", [
      `update public.branches b set timezone = (array['Asia/Jakarta','Asia/Jayapura','Asia/Makassar'])[1 + x.n % 3]
         from (select id, row_number() over (order by id) - 1 as n from public.branches where tenant_id = $1) x where b.id = x.id`,
      ...[["visits", "checked_in_at"], ["payments", "received_at"], ["plan_items", "created_at"], ["leads", "created_at"], ["selections", "confirmed_at"], ["surveys", "recorded_at"],
        ["payment_allocations", "created_at"], ["commission_entitlements", "accrued_at"]].map(([t, c]) => `update public.${t} set ${c} = ${AT(c!, "15 hours 30 minutes")} where tenant_id = $1`),
      // 0211 dates a session of another branch by the performing branch on both sides (the 0187 body by each side's own zone): performed at home here
      `update public.package_sessions s set redeemed_branch_id = p.sold_branch_id from public.packages p
        where p.tenant_id = s.tenant_id and p.id = s.package_id and s.tenant_id = $1 and s.redeemed_branch_id <> p.sold_branch_id`,
    ]],
    ["today", [
      `update public.visits set checked_in_at = now(), closed_at = case when closed_at is not null then now() end where tenant_id = $1`,
      `update public.plan_items set removed_at = created_at where id in (select max(plan_item_id::text)::uuid from public.treatment_executions where tenant_id = $1 group by visit_id)`,
    ]],
    ["closing", [
      `insert into public.commission_sale_attributions (tenant_id, branch_id, invoice_id, state, source)
       select tenant_id, branch_id, id, 'active', 'selection' from public.invoices where tenant_id = $1 and state = 'issued' and not counter and not consultation on conflict do nothing`,
      `update public.commission_sale_attributions set closing_bc_staff_id = (select id from public.staff where tenant_id = $1 order by id limit 1) where tenant_id = $1 and state = 'active'`,
      `update public.payment_allocations set created_at = created_at + interval '40 days', amount = amount * 100 where tenant_id = $1 and get_byte(uuid_send(invoice_line_id), 15) % 2 = 0`,
      ...[["refunds", "paid_at"], ["booking_deposits", "decided_at"], ["package_substitutions", "decided_at"], ["packages", "closed_at"]].map(([t, c]) => `update public.${t} set ${c} = ${c} + interval '40 days' where tenant_id = $1 and ${c} is not null`),
      `update public.balance_entries set created_at = created_at + interval '40 days' where tenant_id = $1 and kind = 'from_interrupted_treatment'`,
    ]],
    ["merged", [
      `with p as (select patient_id as id, row_number() over (order by patient_id) as n from (select distinct patient_id from public.visits where tenant_id = $1) x)
       update public.visits v set patient_id = (select p.id from p where p.n = 1 + (get_byte(uuid_send(v.id), 15) % 2)) where v.tenant_id = $1 and v.closed_at is not null and (select count(*) from p) > 1`,
      `insert into public.patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as)
       select $1, x.ids[1], x.ids[2], 'fixture merge for 0187', (select id from public.staff where tenant_id = $1 order by id limit 1), 'records_officer'
         from (select array_agg(patient_id order by patient_id) as ids from (select distinct patient_id from public.visits where tenant_id = $1 and closed_at is not null) y) x where cardinality(x.ids) > 1
       on conflict do nothing`,
      `insert into public.patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as)
       select m.tenant_id, third.id, m.survivor_id, m.reason, m.merged_by, m.merged_as
         from public.patient_merges m cross join lateral (select p.id from public.patients p where p.tenant_id = $1 and p.id not in (m.survivor_id, m.merged_id) order by p.id limit 1) third
        where m.tenant_id = $1 and m.reason = 'fixture merge for 0187'`,
    ]],
    ["late", [
      `update public.selections set confirmed_at = confirmed_at + interval '45 days' where tenant_id = $1`,
      `update public.plan_items set removed_at = created_at where id = (select id from public.plan_items where tenant_id = $1 and removed_at is null order by id desc limit 1)`,
    ]],
  ];

  await db.query("begin");
  await db.query(BEFORE_0256);
  try {
    await db.query("set local jit = off");
    for (const b of oldBodies()) await db.query(b);
    // both roll-forwards once more with the clock read from test.now (as the function stands in the database, not as one file has it)
    for (const f of ["subledger_rollforward", "subledger_rollforward_old"]) {
      const def = (await db.query<{ d: string }>("select pg_get_functiondef(oid) as d from pg_proc where oid = $1::regproc", [`public.${f}`])).rows[0]!.d;
      if (!def.includes("clock_timestamp()")) throw new Error(`${f} no longer reads the clock`);
      await db.query(def.replace(`FUNCTION public.${f}(`, `FUNCTION public.${f.replace("rollforward", "rollforward_at")}(`).replaceAll("clock_timestamp()", "current_setting('test.now')::timestamptz"));
    }
    await db.query(NO_DAY);
    await db.query(bodyOf(...PUT_BACK));
    await db.query("savepoint actor");
    const tenants = (await db.query<{ id: string }>("select id from public.tenants order by id")).rows.map((r) => r.id);
    out.tenants = tenants.length;
    // every tenant; the busiest over every window and per branch, and with the edits
    const busiest = (await db.query<{ id: string }>(
      `select id from ((select tenant_id as id from public.visits group by 1 order by count(*) desc, 1 limit 2)
        union (select tenant_id from public.leads group by 1 order by count(*) desc, 1 limit 1)
        union (select tenant_id from public.commission_entitlements group by 1 order by count(distinct branch_id) desc, count(*) desc, 1 limit 1)) x order by id`)).rows.map((r) => r.id);
    // no fixture of the two files records a survey: one per visit of the busiest tenants, in the visit's hour
    await db.query("alter table public.surveys disable trigger all");
    await db.query(`insert into public.surveys (tenant_id, branch_id, visit_id, patient_id, score, review_eligible, followup_id, command_key, recorded_by, recorded_as, recorded_at)
      select v.tenant_id, v.branch_id, v.id, v.patient_id, x.score, x.score >= 4, case when x.score <= 2 then gen_random_uuid() end, 'reader-rewrite-' || v.id,
             (select s.id from public.staff s where s.tenant_id = v.tenant_id order by s.id limit 1), 'owner', v.checked_in_at
        from public.visits v cross join lateral (select 1 + get_byte(uuid_send(v.id), 15) % 5 as score) x where v.tenant_id = any ($1) on conflict do nothing`, [busiest]);
    for (const id of tenants) await compare(id, "(fixtures)", busiest.includes(id) ? "all" : "wide");
    for (const id of busiest) await refusals(id);
    for (const [name, sqls] of EDITS) {
      await db.query("savepoint edits");
      // the append-only guards (ENABLE ALWAYS) and the foreign keys off, inside this rolled-back transaction only
      for (const t of ["branches", "visits", "payments", "payment_allocations", "plan_items", "leads", "selections", "surveys", "commission_entitlements", "commission_sale_attributions",
        "refunds", "booking_deposits", "package_substitutions", "packages", "package_sessions", "balance_entries", "patient_merges"]) await db.query(`alter table public.${t} disable trigger all`);
      for (const [n, sql] of sqls.entries()) for (const id of busiest) {
        await db.query("savepoint edit");
        try {
          if ((await db.query(sql, [id])).rowCount) out.edits.push(`${name}${n}`);
        } catch (e) {
          await db.query("rollback to savepoint edit");
          if (!String((e as { code?: unknown }).code ?? "").startsWith("23")) throw e;
          out.refused.push(`${name}${n}`);
        }
      }
      await db.query("savepoint actor"); // inside `edits`: releasing the one outside it would release `edits` too
      for (const id of busiest) await compare(id, `(${name})`, "edited");
      await db.query("rollback to savepoint edits");
    }
  } finally {
    await db.query("rollback");
  }
  out.edits = [...new Set(out.edits)].sort();
  out.refused = [...new Set(out.refused)].sort();
  out.roles = [...seen].sort();
  return out;
}
