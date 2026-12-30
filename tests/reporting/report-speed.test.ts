// 0672: K10 and K11 of `dashboard_kpi` read the imported patients once, and `lost_patient_rows` works out the local day only for visits of the year asked. Their answers must
// stay those of the bodies they replace (0667), created here under another name in a transaction that is rolled back. (package_report_rows and material_usage_rows are compared
// where their data is: reporting/packages and inventory/material-usage.) And what must not come back: a table of a visit without an index on it, and a K4 planned for no dates in
// particular. // Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { oldBody } from "../db/old-body";
import { dayAt, type P, packageWorld, type PackageWorld } from "../packages/package-world";

const NOW = "0672_report_speed.sql", BEFORE = "0667_desk_undo_search_calls.sql";
let w: PackageWorld;
let people: string[];
beforeAll(async () => {
  w = await packageWorld();
  people = [];
  for (const [i, name] of ["Ani Lama", "Ani Baru", "Budi Impor", "Budi Batal", "Citra Ani", "Dewi", "Tuti Ani", "Eka 100%"].entries()) {
    const branch = i === 4 ? w.A.b2 : w.A.b1, id = await w.patient(w.A, branch, name);
    people.push(id);
    for (let k = 0; k < (i % 3 === 0 ? 2 : 1); k++) {
      const v = await w.visit(id, branch);
      await w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
    }
  }
}, 300_000);
afterAll(() => w?.close());

async function within<R>(fn: (db: pg.Client) => Promise<R>): Promise<R> {
  const db = w.h.admin;
  await db.query("begin");
  try { return await fn(db); } finally { await db.query("rollback"); }
}
const act = (db: pg.Client, p: P) => db.query(`select set_config('app.tenant_id', $1, true), set_config('app.staff_id', $2, true), set_config('app.roles', $3, true), set_config('app.active_branch_id', $4, true), set_config('app.allowed_branch_ids', $5, true)`,
  [p.tenantId, p.staffId, p.role, p.branch ?? "", p.branch ?? "*"]);
// imported (one also undone), merged into another (one also undone), and visits some days apart: rows the fixture does not reach
async function vary(db: pg.Client) {
  const [ani, ani2, impor, undone, citra, dewi] = people;
  for (const t of ["patients", "patient_merges", "visits"]) await db.query(`alter table ${t} disable trigger all`);
  await db.query(`update patients set opening_batch_id = gen_random_uuid(), opening_reversed = (id = $2) where id = any (array[$1, $2, $3]::uuid[])`, [impor, undone, dewi]);
  const merge = `insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as, undone_at, undone_by, undone_as, undo_reason) values ($1, $2, $3, 'Satu orang yang sama', $4, 'records_officer', `;
  await db.query(`${merge} null, null, null, null)`, [w.A.tenantId, ani, ani2, w.OWN.staffId]);
  await db.query(`${merge} null, null, null, null)`, [w.A.tenantId, citra, dewi, w.OWN.staffId]); // the imported record is the merged one
  await db.query(`${merge} clock_timestamp(), $4, 'records_officer', 'Ternyata dua orang')`, [w.A.tenantId, ani, impor, w.OWN.staffId]);
  await db.query(`update visits v set checked_in_at = v.checked_in_at - make_interval(days => 9 * x.n::int), closed_at = v.closed_at - make_interval(days => 9 * x.n::int)
    from (select id, row_number() over (order by id desc) - 1 n from visits where tenant_id = $1) x where v.id = x.id`, [w.A.tenantId]);
}

describe("0672: the same answers, faster", () => {
  it("K10 and K11: imported, merged and separated records, per role, branch and period", async () => {
    await within(async (db) => {
      await db.query(oldBody(BEFORE, "dashboard_kpi", "$function$;", "kpi_other"));
      const seen = { new: 0, returning: 0, second_visit: 0 };
      const compare = async () => {
        for (const [p, branches] of [[w.OWN, [null, w.A.b1, w.A.b2]], [w.MGR, [null]], [w.BOWN, [null]]] as [P, (string | null)[]][]) {
          await act(db, p);
          for (const b of branches) for (const kpi of ["k10", "k11"]) for (const from of [-120, -40, -10]) for (const detail of [true, false]) {
            const [x] = (await db.query(`select dashboard_kpi($1, $2, $3, $4, $5) - 'as_of' as now, kpi_other($1, $2, $3, $4, $5) - 'as_of' as was`, [kpi, dayAt(from), dayAt(), b, detail])).rows;
            expect(x.now, `${kpi} ${p.role} ${b} ${from}`).toEqual(x.was);
            for (const k of Object.keys(seen) as (keyof typeof seen)[]) seen[k] += Number(x.now.by_dim?.[k] ?? 0);
          }
        }
      };
      await compare();
      await vary(db);
      await compare();
      for (const [k, n] of Object.entries(seen)) expect(n, k).toBeGreaterThan(0);
    });
  }, 120_000);

  it("Pasien Hilang: the same rows, also for visits in the hours around both ends of the year, in each time zone", async () => {
    await within(async (db) => {
      await db.query(oldBody(BEFORE, "lost_patient_rows", "$$;", "lost_other"));
      const narrow = oldBody(NOW, "lost_patient_rows", "$$;", "lost_narrow"); // without the three spare days the edge is wrong: the comparison sees it
      expect(narrow.split("interval '12 months 3 days'")).toHaveLength(2);
      await db.query(narrow.replace("interval '12 months 3 days'", "interval '11 months 30 days'"));
      await vary(db);
      const asOf = dayAt(-3);
      let rows = 0, missed = 0;
      // the visits stand an hour apart around the first and the last midnight, first in one branch, then in the next
      // the bounds are read in the time zone of the session: the two ends of the world must give the same rows too
      for (const zone of ["UTC", "Pacific/Kiritimati", "Etc/GMT+12"]) for (const branch of [w.A.b1, w.A.b2, w.A.b3]) for (const edge of [`${asOf}T00:00Z`, `${asOf}T17:00Z`]) for (const year of [0, 12]) {
        await db.query(`select set_config('timezone', $1, true)`, [zone]);
        await db.query(`update visits v set branch_id = $2, checked_in_at = x.at, closed_at = x.at + interval '1 hour'
          from (select id, $3::timestamptz - make_interval(months => $4) + make_interval(hours => (row_number() over (order by id) - 6)::int) as at from visits where tenant_id = $1) x where v.id = x.id`, [w.A.tenantId, branch, edge, year]);
        for (const b of [null, branch, w.B.b1]) for (const d of [-1, 0, 1]) {
          const q = (fn: string) => db.query(`select coalesce(jsonb_agg(to_jsonb(r) order by r.patient_id), '[]') r from ${fn}($1, $2::date + $3::int, $4) r`, [w.A.tenantId, asOf, d, b]).then((x) => x.rows[0].r);
          const now = await q("lost_patient_rows");
          expect(now, `${zone} ${branch} ${edge} ${year} ${b} ${d}`).toEqual(await q("lost_other"));
          rows += now.length;
          missed += now.length - (await q("lost_narrow")).length;
        }
      }
      expect(rows).toBeGreaterThan(100);
      expect(missed).toBeGreaterThan(0);
    });
  }, 120_000);

  it("rights stay: the same owner rights, volatility and result; only a plan setting is new", async () => {
    await within(async (db) => {
      for (const [mig, fn, end] of [[BEFORE, "dashboard_kpi", "$function$;"], [BEFORE, "lost_patient_rows", "$$;"], ["0544_package_report.sql", "package_report_rows", "$$;"], ["0502_material_usage.sql", "material_usage_rows", "$$;"],
        ["0246_promo_rules_repairs.sql", "inbox_send_queue", "$$;"], ["0243_promo_rules.sql", "promo_allowed", "$$;"], ["0535_lost_patients.sql", "patient_contact_state", "$$;"], ["0067_patient_merges.sql", "patient_canonical", "$$;"],
        ["0269_commission_recovery.sql", "commission_left_at", "$$;"], ["0269_commission_recovery.sql", "commission_guiding_at", "$$;"], ["0108_followups.sql", "followup_guiding_bc", "$$;"],
        ["0467_outside_review_repairs.sql", "contact_clearing_scope", "$function$;"], ["0551_clearing_notice_order.sql", "contact_clearing_last", "$$;"]]) {
        await db.query(oldBody(mig, fn, end, "other_body"));
        const [x] = (await db.query(`select array_agg(concat_ws(' ', p.prosecdef, p.provolatile, pg_get_function_arguments(p.oid), pg_get_function_result(p.oid), array_to_string(array(select c from unnest(p.proconfig) c where c not like 'plan_cache_mode=%'), ';')) order by p.proname = 'other_body') r
          from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ($1, 'other_body')`, [fn])).rows;
        expect(x.r, fn).toHaveLength(2);
        expect(x.r[0], fn).toBe(x.r[1]);
        await db.query(`do $$ begin execute (select 'drop function ' || p.oid::regprocedure from pg_proc p where p.proname = 'other_body'); end $$`);
      }
    });
  });
});

describe("what must not come back", () => {
  it("dashboard_kpi is planned for the dates of each call: one plan for all dates made K4 take 22 seconds from the sixth call on a connection", async () => {
    const [r] = (await w.h.admin.query(`select proconfig c from pg_proc where proname = 'dashboard_kpi'`)).rows;
    expect(r.c).toContain("plan_cache_mode=force_custom_plan");
    expect(oldBody(NOW, "dashboard_kpi", "$function$;", "x")).toContain("SET plan_cache_mode TO 'force_custom_plan'");
  });
  it("Batalkan Kedatangan asks every table with a visit: each has an index on it, or is on the short list of tables that stay small", async () => {
    const bare = (await w.h.admin.query(`select c.relname || '.' || a.attname n from pg_class c join pg_attribute a on a.attrelid = c.oid join pg_attribute t on t.attrelid = c.oid and t.attname = 'tenant_id'
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition and c.relname not in ('queue_tickets', 'visit_joined_appointments') and a.attnum > 0 and not a.attisdropped
        and a.atttypid = 'uuid'::regtype and a.attname like '%visit_id'
        -- a partial index counts when it only leaves out the rows without a visit
        and not exists (select 1 from pg_index i where i.indrelid = c.oid and i.indkey[0] = t.attnum and i.indkey[1] = a.attnum and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) = '(' || a.attname || ' IS NOT NULL)'))
      order by 1`)).rows.map((r) => r.n);
    // a handful a month in a clinic, or filled for few visits: reading the rows of the clinic is as quick
    expect(bare).toEqual(["clinical_incidents.visit_id", "complaint_tasks.visit_id", "consultation_controls.used_visit_id", "control_visit_requests.visit_id", "deposit_claims.visit_id", "patient_previsit_answers.visit_id", "receivables.visit_id",
      "routine_checks.visit_id", "selection_withdrawals.visit_id", "treatment_assistant_corrections.visit_id", "treatment_interval_reasons.visit_id", "treatment_performer_corrections.visit_id", "visit_free_items.visit_id", "visit_no_purchases.visit_id"]);
  });
});
