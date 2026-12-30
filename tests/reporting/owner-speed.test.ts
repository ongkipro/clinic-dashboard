// 0657 and 0658: `dashboard_kpi` (K5, K18) and `plan_unscheduled` ask their functions only for the rows whose answer they can change. Their answers must stay those of the bodies they
// replace (0622 and 0648), which are created here under another name, in a transaction that is rolled back, and called side by side: per role, branch and day.
// Real sales, sessions, an extension, a closed and a cancelled package first; then rows no fixture reaches, written with the guards off: last days at both sides of midnight in three
// time zones, batches that are held, expired, empty, without a pack number or made by the clinic, opened vials, plans whose units were given in part, elsewhere, not counted, never
// written down or on a line since replaced. The last test breaks each shortcut and must see the difference. Synthetic data (MIG-2).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_FOLDER } from "../../src/db/migrate";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { extendPackage } from "../../src/modules/packages/extension";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { cancelPackage } from "../../src/modules/packages/packages";
import { dayAt, key, type P, packageWorld, type PackageWorld } from "../packages/package-world";

const file = (name: string) => readFileSync(join(MIGRATIONS_FOLDER, name), "utf8");
// the body of `fn` in a migration, under the name `as`
function body(name: string, fn: string, end: string, as: string): string {
  const s = file(name), i = s.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${fn}\\(`));
  if (i < 0) throw new Error(`${fn} is not in ${name}`);
  return s.slice(i, s.indexOf(end, i) + end.length).replace(/^CREATE (OR REPLACE )?FUNCTION public\.\w+/, `CREATE OR REPLACE FUNCTION public.${as}`);
}
const NEW = "0657_owner_dashboard_speed.sql";
const newKpi = body("0658_prepaid_expiry_speed.sql", "dashboard_kpi", "$function$;", "kpi_other"), newPlans = body(NEW, "plan_unscheduled", "$$;", "plans_other");

let w: PackageWorld;
let stock: string[];
beforeAll(async () => {
  w = await packageWorld();
  const item = await w.packageItem("SPEED", 3_000_000, [{ serviceItemId: w.facial, count: 3 }]);
  const filler = await w.svc("SPEED-F", "Filler Uji", 900_000, "filler");
  // packages: paid in part or whole at three branches, two with a session given (one at another branch), one extended, one expired, one cancelled
  const sold: string[] = [];
  for (const [i, fo] of [w.FO, w.FO, w.FO, w.FO, w.FO2, w.FO2, w.FO3, w.FO3].entries()) {
    const pid = await w.patient(w.A, fo.branch!);
    sold.push((await w.sell(fo, pid, item, i % 3 === 1 ? 1_500_000 : 3_000_000)).pkg);
    if (i === 0) await w.perform(pid, sold[0]);
    if (i === 2) await w.perform(pid, sold[2], w.FO2);
  }
  await w.as(w.MGR, (db) => extendPackage(db, key(), sold[0], { kind: "patient", days: 10, reason: "Pasien sedang di luar kota" }));
  await w.as(w.MGR, (db) => cancelPackage(db, key(), sold[2], "Pasien pindah kota"));
  await w.setEnd(sold[3], `${dayAt(-1)} 12:00:00`);
  await runPackageExpiryScan(w.worker);
  // plans: one line or two, one time or three, and a filler of five units that goes in at once
  for (let i = 0; i < 34; i++) {
    const branch = i % 4 === 3 ? w.A.b2 : w.A.b1;
    await w.visitWith(await w.patient(w.A, branch), branch, i % 5 === 4 ? [filler.versionId] : i % 3 === 2 ? [w.facialV, w.laserV] : [w.facialV], i % 5 === 4 ? 5 : i % 2 ? 3 : 1);
  }
  stock = [];
  for (let i = 0; i < 6; i++) {
    const { itemId: cat } = await w.as(w.OWN, (db) => publish(db, { kind: "material", code: `SPEED-${i}` }, { name: `Bahan ${i}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"));
    stock.push((await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "ampul", storage: "ruang", highValue: false, active: true } as never))).itemId);
  }
}, 300_000);
afterAll(() => w?.close());

const T = ["payment_allocations", "packages", "package_extensions", "stock_batches", "stock_item_profiles", "stock_items", "stock_makings", "stock_making_lines", "stock_levels", "opened_vials", "setting_versions", "treatment_executions", "plan_items",
  "care_plans", "procedure_consents", "procedure_consent_items", "contraindication_reviews", "plan_choice_notes", "plan_details", "appointments", "service_interval_rules", "patient_merges"];

// The rows no fixture reaches. `n` counts the rows of a table, so each kind below falls on some of them.
async function vary(db: pg.Client) {
  const t = w.A.tenantId, by = w.OWN.staffId;
  const run = async (sql: string, ...args: unknown[]) => expect((await db.query(sql, args)).rowCount, sql.slice(0, 90)).toBeGreaterThan(0);
  for (const x of T) await db.query(`alter table public.${x} disable trigger all`);
  // packages end at the first or the last second of a day of their branch
  await run(`update packages p set validity_end = ((current_date + (x.n * 5)::int)::timestamp + case when x.n % 2 = 0 then interval '0' else interval '23:59:59' end) at time zone b.timezone
    from (select id, row_number() over (order by id) n from packages where tenant_id = $1) x, branches b where p.id = x.id and b.id = p.sold_branch_id`, t);
  // paid some weeks ago, so the liability stands on the days before the extension too
  await run(`update payment_allocations a set created_at = a.created_at - make_interval(days => 20 + 20 * (x.n % 3)::int) from (select id, row_number() over (order by id) n from payment_allocations where tenant_id = $1) x where a.id = x.id`, t);
  // extended later than some of the days asked for: the old end counts until then, also one that the new end is far from
  await run(`insert into package_extensions (tenant_id, branch_id, package_id, kind, days, doctor_staff_id, old_end, new_end, reason, command_key, created_by, created_as, created_at)
    select p.tenant_id, p.sold_branch_id, p.id, 'medical', 200, $2, p.validity_end, p.validity_end + interval '200 days', 'Alasan medis', 'speed-ext-' || p.id, $2, 'owner', now() - interval '3 days'
      from packages p where p.tenant_id = $1 and p.state = 'active' and not exists (select 1 from package_extensions e where e.package_id = p.id) order by p.id limit 2`, t, by);
  await run(`update packages p set validity_end = e.new_end from package_extensions e where e.package_id = p.id and e.kind = 'medical' and p.tenant_id = $1`, t);

  await run(`insert into stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity, state, hold_reason, held_by, held_at)
    select $1, b.id, i.id, 'S' || i.n || '-' || e || '-' || q || '-' || left(s, 1), (now() at time zone b.timezone)::date + e, q, s, case when s <> 'active' then 'Ditahan uji' end, case when s <> 'active' then $3::uuid end, case when s <> 'active' then now() end
      from branches b, unnest($2::uuid[]) with ordinality i(id, n), unnest(array[-1, 0, 1, 90, 91, 120, 121, 180, 181, 400]) e, unnest(array[0, 7]) q, unnest(array['active', 'quarantined', 'recalled', 'temperature_excursion']) s
     where b.tenant_id = $1`, t, stock, by);
  // item 1: no number on the pack; 2: that was said once and taken back; 3: said, and the registration number is known since
  await run(`insert into stock_item_profiles (tenant_id, item_id, product_group, injectable, no_pack_number, command_key, by, "as", at)
    select $1, ($2::uuid[])[k], 'otc', false, x, 'speed-profile-' || k || x, $3, 'pharmacist', now() - case when x then interval '2 days' else interval '1 day' end from (values (1, true), (2, true), (2, false), (3, true), (6, false)) v(k, x)`, t, stock, by);
  await run(`update stock_items set registration_no = 'NA12345' where id = $1`, stock[2]);
  // item 4 is made by the clinic from batches of item 5: one recalled, one held, one fine
  await run(`insert into stock_makings (tenant_id, branch_id, formula_id, item_id, batch_id, batch_no, depot_id, planned, quantity, use_by, storage, command_key, by)
    select $1, b.branch_id, gen_random_uuid(), b.item_id, b.id, b.batch_no, gen_random_uuid(), 7, 7, b.expiry, 'ruang', 'speed-making-' || b.id, $3 from stock_batches b
     where b.item_id = $2 and b.state = 'active' and b.quantity > 0 and b.branch_id = $4`, t, stock[3], by, w.A.b1);
  await run(`insert into stock_making_lines (tenant_id, branch_id, making_id, item_id, batch_id, quantity)
    select m.tenant_id, m.branch_id, m.id, $2, (select s.id from stock_batches s where s.item_id = $2 and s.branch_id = m.branch_id and s.state = (array['recalled', 'active', 'quarantined'])[1 + m.n % 3] order by s.id limit 1), 1
      from (select x.*, row_number() over (order by x.id) n from stock_makings x where x.tenant_id = $1) m`, t, stock[4]);
  await run(`insert into opened_vials (tenant_id, branch_id, batch_id, opened_by, opened_as, opened_at, use_by, remaining, state, depot_id, closed_at)
    select b.tenant_id, b.branch_id, b.id, $2, 'nurse', now() - interval '3 days', now() + case when b.n % 3 = 0 then interval '1 day' else interval '-1 day' end, 0.5 + b.n % 4, x.s, gen_random_uuid(), case when x.s <> 'open' then now() end
      from (select y.*, row_number() over (order by y.id) n from stock_batches y where y.tenant_id = $1 and y.batch_no like 'S%') b, unnest(array['open', 'open', 'lapsed']) x(s) where b.n % 4 = 0`, t, by);
  await run(`insert into setting_versions (tenant_id, branch_id, key, value, effective_from, state, changed_by, changed_as, changed_name, reason)
    values ($1, $2, 'SET-27', '{"kedaluwarsa": 120}', now() - interval '1 day', 'active', $3, 'owner', 'Uji', 'Batas uji')`, t, w.A.b2, by);
  // the minimum stands just below, at and just above what the rule itself counts as fit; an item without any batch too
  await run(`insert into stock_levels (tenant_id, branch_id, item_id, min_qty, target_qty, updated_by, updated_as)
    select $1, x.branch_id, x.item_id, greatest(0, x.fit + (x.n % 3 - 1)), 100000, $2, 'owner' from (
      select b.branch_id, b.item_id, sum(stock_fit_qty(b, now())) fit, row_number() over (order by b.item_id, b.branch_id) n from stock_batches b where b.tenant_id = $1 and b.batch_no like 'S%' group by 1, 2) x`, t, by);

  // plans: every line gets one of these stories; `like` is a real finished treatment to copy
  const cols = (await db.query(`select string_agg(quote_ident(attname), ', ') c from pg_attribute where attrelid = 'treatment_executions'::regclass and attnum > 0 and not attisdropped and attgenerated = ''`)).rows[0].c as string;
  const given = (what: string, pick: string) => run(`insert into treatment_executions (${cols}) select ${cols} from (
    select (jsonb_populate_record(null::public.treatment_executions, to_jsonb(e) || jsonb_build_object('id', gen_random_uuid(), 'plan_item_id', i.id, 'visit_id', i.visit_id, 'branch_id', i.branch_id, 'material_request_id', null, 'start_command_key', 'speed-s-' || gen_random_uuid(),
             'finish_command_key', 'speed-f-' || gen_random_uuid()) || ${what})).*
      from (select x.* from treatment_executions x where x.tenant_id = $1 and x.state = 'finished' and x.counted order by x.id limit 1) e,
           (select t.id, t.branch_id, t.qty, x.visit_id, row_number() over (order by t.qty, t.id) n from plan_items t join examinations x on x.id = t.examination_id
             where t.tenant_id = $1 and t.removed_at is null and not exists (select 1 from treatment_executions o where o.plan_item_id = t.id)) i where ${pick}) y on conflict do nothing`, t);
  const at = `(select b.id from branches b where b.tenant_id = $1 and b.id <> i.branch_id order by b.id limit 1)`;
  await given(`jsonb_build_object('units', i.qty)`, `i.n % 9 = 1`); // all given
  await given(`jsonb_build_object('units', i.qty, 'branch_id', ${at})`, `i.n % 9 = 2`); // all given, at another branch
  await given(`jsonb_build_object('units', greatest(1, i.qty - 1))`, `i.qty > 1 and i.n % 4 = 1`); // a part
  await given(`jsonb_build_object('units', i.qty, 'outcome', 'clinic_stop', 'stop_reason', 'Kulit memerah')`, `i.n % 7 = 1`); // stopped by the clinic: does not count
  await given(`jsonb_build_object('units', null)`, `i.n % 6 = 1`); // before 0641: no units written down
  await given(`jsonb_build_object('units', i.qty, 'state', 'started', 'outcome', null, 'finished_at', null, 'finished_by', null, 'finished_as', null, 'finish_command_key', null)`, `i.n % 5 = 1`); // in the room now
  // two lines were replaced after a treatment: what was given on the old line counts for the new one
  await run(`with o as (select t.*, gen_random_uuid() r from plan_items t where t.tenant_id = $1 and t.removed_at is null and exists (select 1 from treatment_executions e where e.plan_item_id = t.id and e.counted) order by t.qty desc, t.id limit 3),
    gone as (update plan_items t set removed_at = now(), removed_by_request_id = o.r from o where t.id = o.id)
    insert into plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty, dose_micro, dose_unit, request_id) select tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty, dose_micro, dose_unit, r from o`, t);
  const open = `(select t.*, row_number() over (order by t.id) n from plan_items t where t.tenant_id = $1 and t.removed_at is null and t.request_id is null and not exists (select 1 from treatment_executions e where e.plan_item_id = t.id))`;
  await run(`insert into contraindication_reviews (tenant_id, branch_id, examination_id, plan_item_id, decision, reason, reviewed_by, reviewed_at)
    select i.tenant_id, i.branch_id, case d when 'blocked' then i.examination_id else gen_random_uuid() end, i.id, d, 'Alasan uji', $2, now() + case d when 'blocked' then interval '0' else interval '1 minute' * (i.n - 2) end from ${open} i, unnest(array['blocked', 'cleared']) d where i.n in (1, 3)`, t, w.DOC.staffId);
  await run(`insert into plan_choice_notes (tenant_id, branch_id, plan_id, plan_item_id, kind, recorded_by, recorded_as) select i.tenant_id, i.branch_id, i.plan_id, i.id, 'silent', $2, 'bc' from ${open} i where i.n = 4`, t, w.BC.staffId);
  await run(`insert into plan_choice_notes (tenant_id, branch_id, plan_id, kind, until_on, recorded_by, recorded_as) select i.tenant_id, i.branch_id, i.plan_id, 'think', current_date + case when i.n = 5 then 6 else -6 end, $2, 'bc' from ${open} i where i.n in (5, 6)`, t, w.BC.staffId);
  await run(`update procedure_consents c set state = 'refused', refuse_reason = 'Pasien menolak' where c.plan_id = (select i.plan_id from ${open} i where i.n = 7)`, t);
  await run(`update care_plans c set state = 'stopped', closed_at = now(), closed_exam_id = created_exam_id where c.id = (select i.plan_id from ${open} i where i.n = 8)`, t);
  // appointments ahead: for the service of the plan, for another one, one that is over, and one of the same person's merged record
  await run(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    select i.tenant_id, i.branch_id, c.patient_id, case when i.n = 10 then $3::uuid else i.catalog_version_id end, $2, now() + d, now() + d + interval '1 hour', 'booked', 'phone', $2, 'fo_cashier'
      from ${open} i join care_plans c on c.id = i.plan_id cross join lateral (select case when i.n = 11 then interval '-3 days' else interval '3 days' end d) y where i.n between 9 and 11`, t, w.DOC.staffId, w.laserV);
  await run(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) select $1, (array_agg(c.patient_id order by i.n))[1], (array_agg(c.patient_id order by i.n))[2], 'Data ganda', $2, 'records_officer'
      from ${open} i join care_plans c on c.id = i.plan_id where i.n in (12, 15)`, t, by);
  await run(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    select i.tenant_id, i.branch_id, m.survivor_id, i.catalog_version_id, $2, now() + interval '4 days', now() + interval '4 days 1 hour', 'booked', 'phone', $2, 'fo_cashier'
      from ${open} i join care_plans c on c.id = i.plan_id join patient_merges m on m.merged_id = c.patient_id where i.n = 15`, t, w.DOC.staffId);
  await run(`insert into plan_details (tenant_id, branch_id, plan_id, examination_id, stage_weeks, session_days, recorded_by, recorded_as)
    select i.tenant_id, i.branch_id, i.plan_id, i.examination_id, jsonb_build_object('1', i.n % 5), case when i.n % 2 = 0 then jsonb_build_object(i.id::text, 11) else '{}' end, $2, 'doctor' from (select t.*, row_number() over (order by t.id) n from plan_items t where t.tenant_id = $1 and t.removed_at is null) i where i.n % 3 = 0`, t, w.DOC.staffId);
  await run(`insert into service_interval_rules (tenant_id, item_id, min_days, source, effective_from, confirmed_by, confirmed_as, branch_id, everywhere, moments)
    values ($1, $2, 14, 'Protokol uji', current_date - 9, $3, 'facility_head', $4, true, '[]'), ($1, $5, 40, 'Protokol uji', current_date - 9, $3, 'facility_head', $4, true, '[]')`, t, w.facial, w.FH.staffId, w.A.b1, w.laser);
}

type Seen = Record<string, number>;
// Every difference between the live readers and the `other` ones, and how much the live ones had to say.
async function compare(db: pg.Client): Promise<{ differ: Set<string>; seen: Seen; calls: number }> {
  const differ = new Set<string>(), seen: Seen = {};
  let calls = 0;
  const count = (k: string, n: unknown) => { seen[k] = (seen[k] ?? 0) + (Number(n) || 0); };
  await db.query("savepoint actor");
  const both = async (what: string, live: string, other: string, args: unknown[]) => {
    const one = async (sql: string) => {
      try { return (await db.query(sql, args)).rows[0].r; } catch (e) { await db.query("rollback to savepoint actor"); return { error: (e as Error).message }; }
    };
    const [a, b] = [await one(live), await one(other)];
    calls++;
    if (JSON.stringify(a) !== JSON.stringify(b)) differ.add(what);
    return a;
  };
  const kpi = (k: string, to: string, b: string | null, detail: boolean) =>
    both(k, "select dashboard_kpi($1, $2::date - 6, $2, $3, $4) - 'as_of' as r", "select kpi_other($1, $2::date - 6, $2, $3, $4) - 'as_of' as r", [k, to, b, detail]);
  const roles: [P, (string | null)[]][] = [[w.OWN, [null, w.A.b1, w.A.b2, w.A.b3, w.B.b1]], [w.FIN, [null]], [w.AU, [w.A.b2]], [w.MGR, [null, w.A.b2]], [w.MGR2, [null]], [w.PH, [null]], [w.FO, [null]], [w.FO3, [null]], [w.DOC, [null]], [w.BOWN, [null, w.A.b1]], [w.BMGR, [null]]];
  for (const [p, branches] of roles) {
    await db.query("release savepoint actor");
    await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.staff_id', $2, true), set_config('app.roles', $3, true), set_config('app.active_branch_id', $4, true), set_config('app.allowed_branch_ids', $5, true)`,
      [p.tenantId, p.staffId, p.role, p.branch ?? "", p.branch ?? "*"]);
    await db.query("savepoint actor");
    for (const b of branches) {
      // K5 on each day, so every last day stands at every distance from the day asked for
      for (let d = -35; d <= 45; d += p === w.OWN && !b ? 1 : 16) count("expiring packages", (await kpi("k5", dayAt(d), b, d % 5 === 0))?.by_dim?.packages_expiring_30);
      const k18 = await kpi("k18", dayAt(), b, true);
      count("expiring batches", k18?.by_dim?.expiring);
      count("below minimum", k18?.by_dim?.below_min);
    }
    const plans = await both("plans", "select plan_unscheduled() as r", "select plans_other() as r", []);
    for (const k of ["running", "booked", "thinking", "due"]) count(k, plans?.[k]);
    if (plans?.error) count("refused", 1);
  }
  return { differ, seen, calls };
}

async function within<R>(fn: (db: pg.Client) => Promise<R>): Promise<R> {
  const db = w.h.admin;
  await db.query("begin");
  try { return await fn(db); } finally { await db.query("rollback"); }
}

describe("0657: the readers of the Owner's dashboard say what they said before", () => {
  it("the old and the new bodies agree on real packages and plans, and on the rows no fixture reaches", async () => {
    await within(async (db) => {
      await db.query(body("0622_bill_of_an_earlier_visit.sql", "dashboard_kpi", "$function$;", "kpi_other"));
      await db.query(body("0648_plan_session_timing.sql", "plan_unscheduled", "$$;", "plans_other"));
      const real = await compare(db);
      expect([...real.differ]).toEqual([]);
      await vary(db);
      const r = await compare(db);
      expect([...r.differ]).toEqual([]);
      expect(r.calls).toBeGreaterThan(150);
      expect(r.seen.refused).toBeGreaterThanOrEqual(3); // finance, auditor, doctor and pharmacist may not read the plans
      for (const k of ["expiring packages", "expiring batches", "below minimum", "running", "booked", "thinking", "due"]) expect(r.seen[k], k).toBeGreaterThan(0); // two empty answers prove nothing
      // rights and settings stay; 0672 adds the plan setting of dashboard_kpi (report-speed.test.ts)
      const [now] = (await db.query(`select array_agg(p.proname || ' ' || p.prosecdef || ' ' || p.provolatile::text || ' ' || array_to_string(p.proconfig, ';') || ' ' || p.prorettype::regtype order by p.proname) r from pg_proc p where p.proname in ('dashboard_kpi', 'plan_unscheduled')`)).rows;
      const [was] = (await db.query(`select array_agg(p.proname || ' ' || p.prosecdef || ' ' || p.provolatile::text || ' ' || array_to_string(p.proconfig, ';') || ' ' || p.prorettype::regtype order by p.proname) r from pg_proc p where p.proname in ('kpi_other', 'plans_other')`)).rows;
      expect(now.r.map((x: string) => x.replace(/^\w+/, "").replace(";plan_cache_mode=force_custom_plan", ""))).toEqual(was.r.map((x: string) => x.replace(/^\w+/, "")));
    });
  }, 300_000);

  const breaks: [name: string, which: "k5" | "k18" | "plans", was: string, now: string][] = [
    ["a package that was extended is not asked", "k5", "pk.id IN (SELECT x.package_id FROM public.package_extensions x WHERE x.tenant_id = t)", "false"],
    ["the bounds forget the time zones", "k5", "(p_to + 32)::timestamp", "(p_to + 30)::timestamp"],
    ["an item without a pack number is not asked", "k18", "x.no_pack_number UNION", "false UNION"],
    ["an item the clinic makes is not asked", "k18", "FROM public.stock_makings m WHERE m.tenant_id = t", "FROM public.stock_makings m WHERE false"],
    ["a lapsed vial still counts", "k18", "f.quantity - coalesce(v.lapsed, 0)", "f.quantity"],
    ["a batch counts on its last day", "k18", "b.expiry <= d.today THEN", "b.expiry < d.today THEN"],
    ["a treatment that does not count is taken as given", "plans", "AND (e.state <> 'finished' OR e.counted) GROUP BY", "GROUP BY"],
    ["any treatment ends the line", "plans", "coalesce(v.units, 0) < t.qty", "v.units IS NULL"],
    ["an appointment for another service books the plan", "plans", "JOIN i x ON x.plan_id = q.id AND x.item_id = o.item_id AND x.left_n > 0", "JOIN i x ON x.plan_id = q.id AND x.left_n > 0"],
    ["a merged record is forgotten", "plans", "unnest(p.people) u(patient_id)", "unnest(ARRAY[p.patient_id]) u(patient_id)"],
  ];
  it.each(breaks)("a wrong figure is seen: %s", async (_, which, was, now) => {
    const from = which === "plans" ? newPlans : newKpi;
    expect(from.split(was)).toHaveLength(2);
    await within(async (db) => {
      await db.query(which === "plans" ? newKpi : from.replace(was, () => now));
      await db.query(which === "plans" ? from.replace(was, () => now) : newPlans);
      await vary(db);
      expect([...(await compare(db)).differ]).toEqual([which]);
    });
  }, 300_000);
});
