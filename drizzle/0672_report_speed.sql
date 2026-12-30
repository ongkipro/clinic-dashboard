-- 0672_report_speed: reports and lists that took seconds on three years of data (199k visits) answer in about one second or less, with the same rows (wave 39, data trial of wave 35).
-- Expand-only: 22 indexes and new bodies of existing functions; signatures, owners, grants, roles and results stay. R3 (reads of money, patients and the clearing of contacts), REVIEW_REQUIRED.
-- Lock: each CREATE INDEX holds SHARE on its table until this file ends, so writes to that table wait and reads go on. On the filled data the 22 builds took
-- 0.13 s together, the longest 27 ms; the runner puts one file in one transaction, so CONCURRENTLY is not possible and not needed.

-- 1. The lists that look one patient, plan, chat or number up at a time.
CREATE INDEX guiding_bc_assignments_plan_idx ON public.guiding_bc_assignments USING btree (tenant_id, care_plan_id);--> statement-breakpoint
CREATE INDEX followups_patient_idx ON public.followups USING btree (tenant_id, patient_id);--> statement-breakpoint
CREATE INDEX leads_patient_idx ON public.leads USING btree (tenant_id, patient_id) WHERE patient_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX leads_conversation_idx ON public.leads USING btree (tenant_id, conversation_id) WHERE conversation_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX leads_phone_idx ON public.leads USING btree (tenant_id, contact_phone) WHERE contact_phone IS NOT NULL;--> statement-breakpoint
CREATE INDEX conversations_contact_idx ON public.conversations USING btree (tenant_id, contact_wa_id);--> statement-breakpoint
CREATE INDEX conversations_patient_idx ON public.conversations USING btree (tenant_id, patient_id) WHERE patient_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX contact_points_value_idx ON public.contact_points USING btree (tenant_id, value);--> statement-breakpoint
CREATE INDEX contact_points_patient_idx ON public.contact_points USING btree (tenant_id, patient_id);--> statement-breakpoint
-- 2. Batalkan Kedatangan (visit_arrival_cancel, 0667) asks every table with a visit. The tables a visit fills have an index now; those that stay small in a clinic do not
--    (tests/reporting/report-speed.test.ts holds the list).
CREATE INDEX treatment_execution_events_visit_idx ON public.treatment_execution_events USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX treatment_notes_visit_idx ON public.treatment_notes USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX treatment_points_visit_idx ON public.treatment_points USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX treatment_marks_visit_idx ON public.treatment_marks USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX treatment_observations_visit_idx ON public.treatment_observations USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX selection_items_visit_idx ON public.selection_items USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX prescription_items_visit_idx ON public.prescription_items USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX intake_facts_visit_idx ON public.intake_facts USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX procedure_explanations_visit_idx ON public.procedure_explanations USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX visit_package_choices_visit_idx ON public.visit_package_choices USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX satusehat_links_visit_idx ON public.satusehat_links USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX leads_visit_idx ON public.leads USING btree (tenant_id, visit_id) WHERE visit_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX lead_events_visit_idx ON public.lead_events USING btree (tenant_id, visit_id) WHERE visit_id IS NOT NULL;--> statement-breakpoint

-- 3. Functions.
-- package_report_rows. Newest body before this file: 0544_package_report.sql:9. Change: the list of sessions and the money owed are no longer worked out again for each package.
CREATE OR REPLACE FUNCTION public.package_report_rows(p_tenant uuid, p_branch uuid, p_item uuid, p_at timestamptz, OUT id uuid, OUT open_id uuid, OUT item_id uuid, OUT month text, OUT branch_id uuid, OUT patient_id uuid, OUT sold_at timestamptz,
  OUT price bigint, OUT used integer, OUT sessions integer, OUT last_at timestamptz, OUT last_day date, OUT fate text, OUT again boolean, OUT owed bigint) RETURNS SETOF record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE c AS (
    SELECT pk.id AS root, pk.id AS leaf, 1 AS n FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.restored_from_id IS NULL AND (p_branch IS NULL OR pk.sold_branch_id = p_branch) AND (p_item IS NULL OR pk.item_id = p_item)
    UNION ALL SELECT c.root, r.id, c.n + 1 FROM c JOIN public.packages r ON r.tenant_id = p_tenant AND r.restored_from_id = c.leaf),
  l AS (SELECT c.root, (array_agg(c.leaf ORDER BY c.n DESC))[1] AS leaf, array_agg(c.leaf) AS ids FROM c GROUP BY c.root),
  m AS (SELECT c.root, sum(v.amount)::bigint AS owed FROM public.subledger_movements(p_tenant, ARRAY['package_liability']) v JOIN c ON c.leaf = v.object_id WHERE v.ledger = 'package_liability' GROUP BY 1),
  r AS MATERIALIZED (SELECT l.root, l.leaf, l.ids, m.owed FROM l LEFT JOIN m ON m.root = l.root)
  SELECT pk.id, k.id, pk.item_id, CASE WHEN NOT pk.is_opening THEN to_char(pk.created_at AT TIME ZONE b.timezone, 'YYYY-MM') END, pk.sold_branch_id, public.patient_canonical(p_tenant, pk.patient_id), pk.created_at, pk.price,
         coalesce(s.used, 0), coalesce(s.used + s.free + s.held + s.lost, 0), s.last_at, public.package_last_day(k),
         CASE WHEN k.state = 'cancelled' THEN 'cancelled'
              WHEN coalesce(s.free + s.held + s.lost, 0) = 0 THEN 'finished'
              WHEN k.state = 'expired' OR public.package_ends_at(k) <= p_at THEN 'ended'
              WHEN s.held = 0 AND greatest(pk.created_at, k.created_at, s.last_at) < p_at - interval '60 days' THEN 'asleep'
              ELSE 'running' END,
         EXISTS (SELECT 1 FROM public.packages o WHERE o.tenant_id = p_tenant AND o.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, pk.patient_id))) AND o.id <> pk.id
                   AND o.restored_from_id IS NULL AND NOT o.is_opening AND o.state <> 'cancelled' AND o.created_at > pk.created_at AND o.created_at <= coalesce(s.last_at, pk.created_at) + interval '60 days'),
         coalesce(r.owed, 0)
    FROM r JOIN public.packages pk ON pk.tenant_id = p_tenant AND pk.id = r.root JOIN public.packages k ON k.tenant_id = p_tenant AND k.id = r.leaf JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = pk.sold_branch_id
    -- 0672: the sessions are read by the key of their package, once per row; as a grouped list they were counted again for every package
    CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.state = 'redeemed')::integer AS used, max(x.redeemed_at) FILTER (WHERE x.state = 'redeemed') AS last_at,
               count(*) FILTER (WHERE x.state = 'available' AND x.package_id = r.leaf)::integer AS free, count(*) FILTER (WHERE x.state = 'reserved' AND x.package_id = r.leaf)::integer AS held,
               count(*) FILTER (WHERE x.state = 'closed' AND x.package_id = r.leaf)::integer AS lost
          FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.package_id = ANY (r.ids)) s
$$;--> statement-breakpoint

-- material_usage_rows. Newest body before this file: 0502_material_usage.sql:18. Change: the moves of a request are joined by its id; before, every request read all moves.
CREATE OR REPLACE FUNCTION public.material_usage_rows(p_tenant uuid, p_branch uuid, p_from date, p_to date)
RETURNS TABLE(visit_id uuid, plan_item_id uuid, request_id uuid, catalog_version_id uuid, times numeric, item_id uuid, standard numeric, used numeric, wasted numeric, estimated numeric, value bigint, uncosted numeric, last_at timestamp with time zone)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH w AS (SELECT p_from::timestamp AT TIME ZONE b.timezone AS lo, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS hi FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch),
  moves AS (
    SELECT coalesce(c.request_id, x.request_id, y.request_id) AS request_id, m.item_id, CASE WHEN m.kind = 'consume' THEN -m.quantity ELSE 0 END AS used, CASE WHEN m.kind = 'waste' THEN -m.quantity ELSE 0 END AS wasted, 0::numeric AS estimated,
           abs(coalesce(v.value, 0)) AS value, abs(coalesce(v.uncosted_qty, 0)) AS uncosted, m.created_at AS at
      FROM w, public.stock_movements m
      LEFT JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
      LEFT JOIN public.material_consumptions c ON m.source_kind = 'material_consumption' AND c.tenant_id = m.tenant_id AND c.id = m.source_id
      LEFT JOIN public.material_wastes x ON m.source_kind = 'material_waste' AND x.tenant_id = m.tenant_id AND x.id = m.source_id
      LEFT JOIN public.material_returns y ON m.source_kind = 'material_return' AND y.tenant_id = m.tenant_id AND y.id = m.source_id
     WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND m.created_at >= w.lo AND m.created_at < w.hi
       AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'waste' AND m.source_kind IN ('material_waste','material_return'))
    UNION ALL
    SELECT l.request_id, l.item_id, 0, 0, l.quantity, 0, 0, c.consumed_at FROM w, public.material_consumption_lines l JOIN public.material_consumptions c ON c.tenant_id = l.tenant_id AND c.id = l.consumption_id
     WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.estimated AND l.quantity > 0 AND c.consumed_at >= w.lo AND c.consumed_at < w.hi),
  req AS (
    SELECT r.id, r.visit_id, coalesce(r.plan_item_id, s.plan_item_id, (SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = r.tenant_id AND e.material_request_id = r.id ORDER BY e.started_at LIMIT 1)) AS plan_item_id, s.catalog_version_id, s.quantity
      FROM public.material_requests r LEFT JOIN public.selection_items s ON s.tenant_id = r.tenant_id AND s.material_request_id = r.id
     WHERE r.tenant_id = p_tenant AND r.id IN (SELECT m.request_id FROM moves m)),
  one AS (
    SELECT req.visit_id, req.plan_item_id, CASE WHEN req.plan_item_id IS NULL THEN req.id END AS request_id, max(coalesce(req.catalog_version_id, p.catalog_version_id)::text)::uuid AS version,
           coalesce(max(req.quantity), max((SELECT max(s.quantity) FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.visit_id = req.visit_id AND s.plan_item_id = req.plan_item_id)), 1) AS times, array_agg(DISTINCT req.id) AS requests, row_number() OVER () AS n
      FROM req LEFT JOIN public.plan_items p ON p.tenant_id = p_tenant AND p.id = req.plan_item_id GROUP BY 1, 2, 3),
  used AS (
    SELECT o.n, o.visit_id, o.plan_item_id, o.request_id, o.version, o.times, m.item_id, sum(m.used) AS used, sum(m.wasted) AS wasted, sum(m.estimated) AS estimated, sum(m.value) AS value, sum(m.uncosted) AS uncosted, max(m.at) AS at
      FROM one o CROSS JOIN LATERAL unnest(o.requests) q(id) JOIN moves m ON m.request_id = q.id GROUP BY 1, 2, 3, 4, 5, 6, 7), -- 0672: joined by equality, so by hash
  last AS (SELECT u.n, max(u.at) AS at FROM used u GROUP BY u.n),
  recipe AS (
    SELECT o.visit_id, o.plan_item_id, o.request_id, o.version, o.times, l.stock_item_id AS item_id, sum(l.quantity) AS standard, max(t.at) AS at
      FROM one o LEFT JOIN last t ON t.n = o.n CROSS JOIN LATERAL public.pharmacy_recipe_lines(p_tenant, o.version, o.times) l WHERE l.stock_item_id IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6)
  SELECT coalesce(u.visit_id, r.visit_id), coalesce(u.plan_item_id, r.plan_item_id), coalesce(u.request_id, r.request_id), coalesce(u.version, r.version), coalesce(u.times, r.times), coalesce(u.item_id, r.item_id),
         r.standard, coalesce(u.used, 0), coalesce(u.wasted, 0), coalesce(u.estimated, 0), coalesce(u.value, 0)::bigint, coalesce(u.uncosted, 0), coalesce(u.at, r.at)
    FROM used u FULL JOIN recipe r ON r.visit_id = u.visit_id AND r.item_id = u.item_id AND coalesce(r.plan_item_id, r.request_id) = coalesce(u.plan_item_id, u.request_id)
$$;--> statement-breakpoint

-- dashboard_kpi. Newest body before this file: 0667_desk_undo_search_calls.sql:785. Change: K10 and K11 read the imported patients once; every call is planned for its own dates (K4 took 22 s from the sixth call on one connection).
CREATE OR REPLACE FUNCTION public.dashboard_kpi(p_kpi text, p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid, p_detail boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  -- 07 "Dashboards": owner, admin pusat, manager (own branch), finance full; auditor read; marketing K13; purchasing and pharmacist K18;
  -- central CS K13 (PR-33e). K5 keeps the sub-ledger readers' roles (owner, finance, auditor).
  v_roles text[] := CASE p_kpi
    WHEN 'k5' THEN ARRAY['owner','finance','auditor']
    WHEN 'k13' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k14' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k18' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','purchasing','pharmacist']
    ELSE ARRAY['owner','admin_pusat','manager','finance','auditor'] END;
  a record;
  t uuid;
  v_now timestamptz := clock_timestamp();
  v_extra jsonb;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_kpi IS NULL OR p_kpi NOT IN ('k1','k2','k3','k4','k5','k6','k7','k8','k9','k10','k11','k12','k13','k14','k15','k16','k17','k18') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kpi' USING ERRCODE = '22023';
  END IF;
  a := public.dashboard_actor(v_roles, p_branch);
  t := a.tenant_id;
  PERFORM public.subledger_period_ok(p_from, p_to);
  -- every instant whose local day can be in [p_from, p_to] in any time zone (0186, kpi_k2_facts): an index range; the exact local day decides below
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.dash_f (branch_id uuid, day date, dim text, amount bigint, money boolean, source_kind text, source_id uuid,
                                                  grp1 text, grp2 text, refs jsonb) ON COMMIT DROP;
  TRUNCATE pg_temp.dash_f;

  -- K1 Uang masuk: payments received (not simulated, not balance usage) − cash refunds (the cash entry of a paid refund, a refunded DP);
  -- by payment / refund local date, branch where paid
  IF p_kpi = 'k1' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k1_facts(t, p_from, p_to) f;
  END IF;

  -- K2 Layanan selesai (and the K2 part of K7): the delivered net value the sub-ledger already derives at performance (a counted single
  -- treatment's line, a handed product's line, a charged consultation fee; T-104) + redeemed package sessions at their VAT-exclusive
  -- allocated value (BILL-7), by performance local date, executing branch.
  -- 0186: only the performances of [p_from, p_to] are read (subledger_performance).
  IF p_kpi IN ('k2','k7') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k2_facts(t, p_from, p_to) f;
  END IF;

  -- K3 Penjualan: lines of issued invoices after discount, excl. VAT (frozen at issue), by issue local date, selling branch; − the cancelled
  -- unpaid package remainder (net share) in the month of the close; − refunded sale value (net of reversed VAT) in the month of the refund.
  -- A voided invoice is excluded entirely.
  IF p_kpi = 'k3' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, (i.issued_at AT TIME ZONE b.timezone)::date, CASE WHEN pk.id IS NULL THEN 'line' ELSE 'package' END,
           l.line_total - l.vat_amount, true, 'invoice_line', l.id, NULL, NULL
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
      JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
      LEFT JOIN public.packages pk ON pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id
     WHERE l.tenant_id = t AND i.issued_at >= v_lo AND i.issued_at < v_hi
    UNION ALL
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'cancelled_remainder',
           -((pk.remainder_cancelled * (l.line_total - l.vat_amount)) / l.line_total), true, 'package', pk.id, NULL, NULL
      FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE pk.tenant_id = t AND pk.remainder_cancelled > 0 AND l.line_total > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi
    UNION ALL
    -- 0313: the unpaid part of an item taken off a bill, by the day it was taken off, as in report_sale_facts (its paid part is the refund below)
    SELECT l.branch_id, public.tax_local_date(t, k.taken_at, l.branch_id), 'cancelled_remainder',
           -((k.cancelled_amount * (l.line_total - l.vat_amount)) / l.line_total), true, 'invoice_line_take_off', k.id, NULL, NULL
      FROM public.invoice_line_take_offs k JOIN public.invoice_lines l ON l.tenant_id = k.tenant_id AND l.id = k.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE k.tenant_id = t AND k.cancelled_amount > 0 AND l.line_total > 0 AND k.taken_at >= v_lo AND k.taken_at < v_hi
    UNION ALL
    SELECT l.branch_id, public.tax_local_date(t, r.paid_at, l.branch_id), 'refund', -(r.amount - r.vat_reversed), true, 'refund', r.id, NULL, NULL
      FROM public.refunds r JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi;
  END IF;

  -- K4 Piutang at p_to (Panel 2 decision 1 (b)): open patient receivables (amount − collections − write-offs up to p_to), aged from
  -- the oldest bill they hold (0235, LEDGER-33; an opening balance from its own date; receivables.created_at for a p_to before kpi_definition_since); plus the unpaid part of lines on issued invoices of visits closed by p_to, aged from invoices.issued_at.
  -- Unpaid package remainders and in-progress visits are excluded. dim = aging bucket (0-30, 31-60, 61-90, >90 days at p_to); branch of the
  -- invoice / receivable. r3 (review 3ba1bf52 F2; Sol 2026-11-20): every subtraction is a DATED fact up to p_to, so a later fact never
  -- changes an earlier report — real allocations (created_at), applied deposits (decided_at), conversions (the receivable's created_at), and
  -- a cancellation by its writer's dated fact. One writer of a closed visit line's cancelled_amount (0121 interrupted_to_balance,
  -- addition branch) posts balance_entries 'from_interrupted_treatment' with source = the execution of the line's plan item on this visit;
  -- its created_at dates the cancellation (package_close_do cancels a package line or a substitution difference line, neither a visit line).
  -- 0252: Batalkan Item (invoice_line_take_off) is the second writer; each take-off is dated by its own taken_at, several may stand on one line.
  -- A cancelled_amount no dated fact explains is never valued: K4 is then incomplete (no total, no aging; extra.undated_cancellations).
  IF p_kpi = 'k4' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH lc AS MATERIALIZED (
      SELECT l.id AS line_id, l.cancelled_amount,
             (SELECT min(b.created_at) FROM public.treatment_executions e
                JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
               WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.plan_item_id = l.plan_item_id) AS cancelled_at
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = t AND l.cancelled_amount > 0 AND l.plan_item_id IS NOT NULL AND i.visit_id IS NOT NULL),
    -- 0187: `at <= p_to` in a branch is `at` before the end of p_to there; each subtraction is summed once per line / receivable
    bt AS (SELECT b.id, b.timezone AS tz, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS till FROM public.branches b WHERE b.tenant_id = t),
    tk AS MATERIALIZED (SELECT k.invoice_line_id AS id, sum(k.cancelled_amount) AS s, coalesce(sum(k.cancelled_amount) FILTER (WHERE k.taken_at < b.till), 0) AS till
             FROM public.invoice_line_take_offs k JOIN bt b ON b.id = k.branch_id WHERE k.tenant_id = t GROUP BY 1),
    rv AS MATERIALIZED (SELECT r.id, r.branch_id, r.created_at, r.amount, b.tz,
                  CASE WHEN p_to >= public.kpi_definition_since('k4') THEN
                    CASE WHEN r.is_opening THEN (SELECT min(f.effective_date) FROM public.import_opening_facts f WHERE f.tenant_id = r.tenant_id AND f.entity_id = r.id)
                         ELSE (SELECT min((i.issued_at AT TIME ZONE b.tz)::date) FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                                 JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) END END AS billed
             FROM public.receivables r JOIN bt b ON b.id = r.branch_id WHERE r.tenant_id = t AND r.created_at < b.till AND r.state <> 'opening_reversed'), -- 0245: a debt of an import that was undone was never owed, as in the receivables ledger
    co AS MATERIALIZED (SELECT c.receivable_id AS id, sum(c.amount) AS s FROM public.receivable_collections c JOIN bt b ON b.id = c.branch_id
            WHERE c.tenant_id = t AND c.received_at < b.till GROUP BY 1),
    wo AS MATERIALIZED (SELECT w.receivable_id AS id, sum(w.amount) AS s FROM public.write_offs w JOIN bt b ON b.id = w.branch_id
            WHERE w.tenant_id = t AND w.created_at < b.till GROUP BY 1),
    pd AS MATERIALIZED (SELECT pa.invoice_line_id AS id, sum(pa.amount) AS s FROM public.payment_allocations pa JOIN bt b ON b.id = pa.branch_id
            WHERE pa.tenant_id = t AND pa.invoice_line_id IS NOT NULL AND NOT pa.is_simulated AND pa.created_at < b.till GROUP BY 1),
    dp AS MATERIALIZED (SELECT d.applied_line_id AS id, sum(d.amount) AS s FROM public.booking_deposits d JOIN bt b ON b.id = d.branch_id
            WHERE d.tenant_id = t AND d.applied_line_id IS NOT NULL AND d.state = 'applied' AND d.decided_at < b.till GROUP BY 1),
    rc AS MATERIALIZED (SELECT rl.invoice_line_id AS id, sum(rl.amount) AS s FROM public.receivable_lines rl JOIN rv ON rv.id = rl.receivable_id WHERE rl.tenant_id = t GROUP BY 1),
    x AS (
      SELECT rv.branch_id, least(rv.billed, (rv.created_at AT TIME ZONE rv.tz)::date) AS day, 'receivable'::text AS sk, rv.id AS sid,
             rv.amount - coalesce(co.s, 0) - coalesce(wo.s, 0) AS owed
        FROM rv LEFT JOIN co ON co.id = rv.id LEFT JOIN wo ON wo.id = rv.id
      UNION ALL
      SELECT l.branch_id, (i.issued_at AT TIME ZONE lb.tz)::date, CASE WHEN l.cancelled_amount > coalesce(tk.s, 0) AND lc.cancelled_at IS NULL THEN 'undated' ELSE 'invoice_line' END, l.id,
             l.line_total - coalesce(tk.till, 0) - CASE WHEN lc.cancelled_at < lb.till THEN l.cancelled_amount - coalesce(tk.s, 0) ELSE 0 END - coalesce(pd.s, 0) - coalesce(dp.s, 0) - coalesce(rc.s, 0)
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id
        JOIN bt vb ON vb.id = v.branch_id AND v.closed_at < vb.till
        JOIN bt lb ON lb.id = l.branch_id
        LEFT JOIN lc ON lc.line_id = l.id LEFT JOIN tk ON tk.id = l.id LEFT JOIN pd ON pd.id = l.id LEFT JOIN dp ON dp.id = l.id LEFT JOIN rc ON rc.id = l.id
       WHERE l.tenant_id = t
         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id))
    SELECT x.branch_id, x.day, CASE WHEN x.sk = 'undated' THEN 'undated' WHEN p_to - x.day <= 30 THEN '0-30' WHEN p_to - x.day <= 60 THEN '31-60' WHEN p_to - x.day <= 90 THEN '61-90' ELSE '>90' END,
           x.owed, true, x.sk, x.sid, NULL, NULL, NULL::jsonb
      FROM x WHERE x.owed > 0 OR x.sk = 'undated';
  END IF;

  -- K5 Kewajiban prabayar at p_to: paid-not-delivered + package liability + patient balance + booking DP, from the T-104 sub-ledger
  -- movements up to p_to (branch view = where the liability arose); expiry slice: the package liability of packages whose validity ends
  -- within 30 days after p_to; `incomplete` rows count movements inside a pre-cutover residue (the roll-forward's completeness rule).
  IF p_kpi = 'k5' THEN
    -- 0187: only these four ledgers are computed; without p_detail one row per (branch, ledger, package), dated p_to, is kept
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH m AS MATERIALIZED (
      SELECT x.* FROM public.subledger_movements(t, ARRAY['paid_not_delivered','package_liability','patient_balance','booking_dp']) x WHERE x.day <= p_to)
    SELECT m.branch_id, m.day, m.ledger, m.amount, true, m.source_kind, m.source_id, m.object_kind, m.object_id::text, NULL::jsonb FROM m WHERE p_detail
    UNION ALL
    SELECT m.branch_id, p_to, m.ledger, sum(m.amount)::bigint, true, NULL, NULL, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END::text, NULL
      FROM m WHERE NOT p_detail GROUP BY m.branch_id, m.ledger, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END
    UNION ALL
    SELECT m.branch_id, m.day, 'incomplete', 1, false, m.source_kind, m.source_id, NULL, NULL, NULL FROM m WHERE m.incomplete;
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, 'packages_expiring_30', f.amount, false, f.source_kind, f.source_id, f.grp1, f.grp2
      FROM pg_temp.dash_f f JOIN public.packages pk ON pk.tenant_id = t AND pk.id = f.grp2::uuid CROSS JOIN LATERAL (SELECT public.package_end_at(pk, p_to) AS ends OFFSET 0) y
     WHERE f.dim = 'package_liability' AND f.grp1 = 'package' AND y.ends > p_to AND y.ends <= p_to + 30
       -- 0658: package_end_at is asked only where its answer can fall in those 30 days: a package never extended ends on the local day of validity_end (or not at all),
       -- and these bounds hold every time zone, as v_lo and v_hi do; one that was extended is always asked
       AND (pk.validity_end >= v_lo AND pk.validity_end < (p_to + 32)::timestamp AT TIME ZONE 'UTC'
            OR pk.id IN (SELECT x.package_id FROM public.package_extensions x WHERE x.tenant_id = t));
  END IF;

  -- K6 Paket kedaluwarsa ke saldo: paid-unused value moved to balance at expiry, by close local date, selling branch
  IF p_kpi = 'k6' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'expired_to_balance', pk.paid_unused_moved, true, 'package', pk.id, NULL, NULL
      FROM public.packages pk WHERE pk.tenant_id = t AND pk.state = 'expired' AND pk.paid_unused_moved > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi;
  END IF;

  -- K7 Kontribusi = K2 − material cost − product cost (moving-average movement values) − performer commission (entitlements and their
  -- adjustments), executing branch. Flags (counts, not money): `estimasi` = a bulk-estimated consumption line (0079), `uncosted` = a
  -- movement valued without a known cost (A-13: "biaya belum lengkap"), never shown as zero cost.
  IF p_kpi = 'k7' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), CASE m.kind WHEN 'consume' THEN 'material_cost' ELSE 'product_cost' END,
           v.value, true, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), 'uncosted', 1, false, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND v.uncosted_qty <> 0
       AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT c.branch_id, public.tax_local_date(t, c.consumed_at, c.branch_id), 'estimasi', 1, false, 'material_consumption_line', x.id, NULL, NULL
      FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id
     WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi
    UNION ALL
    SELECT e.branch_id, public.tax_local_date(t, e.accrued_at, e.branch_id), 'performer_commission', -e.amount, true, 'commission_entitlement', e.id, NULL, NULL
      FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi AND c.contribution_type IN ('performer','assistant')
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, x.adjusted_at, x.branch_id), 'performer_commission', -x.amount, true, 'commission_adjustment', x.id, NULL, NULL
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi AND c.contribution_type IN ('performer','assistant');
  END IF;

  -- K8 Konsultasi jadi pembelian: consultation visits (a consultation-fee decision exists) and those waived by a qualifying purchase on
  -- that visit (BILL-4); visit check-in local date, visit branch
  IF p_kpi = 'k8' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.consultation_fees f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
      CROSS JOIN LATERAL (SELECT 'consultation' UNION ALL SELECT 'purchase' WHERE f.state = 'waived' AND f.waiver = 'purchase') d(dim)
     WHERE f.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi;
  END IF;

  -- K9 Rencana dipilih: plan items recommended (not removed) by recommendation local date, plan item branch; count and value (the branch
  -- price effective at the recommendation, else the version's normal price, × quantity); selected = on a confirmed selection within
  -- 30 / 60 / 90 days
  IF p_kpi = 'k9' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    WITH r AS (
      SELECT p.id, p.branch_id, public.tax_local_date(t, p.created_at, p.branch_id) AS day,
             p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = p.tenant_id AND bp.branch_id = p.branch_id AND bp.item_id = cv.item_id
                                  AND bp.state = 'active' AND bp.effective_from <= p.created_at ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price) AS value,
             (SELECT min(public.tax_local_date(t, s.confirmed_at, p.branch_id)) FROM public.selection_items si
                JOIN public.selections s ON s.tenant_id = si.tenant_id AND s.id = si.selection_id AND s.confirmed_at IS NOT NULL
               WHERE si.tenant_id = p.tenant_id AND si.plan_item_id = p.id) AS sel_day
        FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
       WHERE p.tenant_id = t AND p.created_at >= v_lo AND p.created_at < v_hi AND p.removed_at IS NULL)
    SELECT r.branch_id, r.day, d.dim, d.amount, false, 'plan_item', r.id, NULL, NULL
      FROM r CROSS JOIN LATERAL (
        SELECT 'recommended_count', 1::bigint UNION ALL SELECT 'recommended_value', r.value
        UNION ALL SELECT 'selected_' || w || '_count', 1 FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w
        UNION ALL SELECT 'selected_' || w || '_value', r.value FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w) d(dim, amount);
  END IF;

  -- K10 / K11: visits of the canonical patient (merges followed); the first visit in the tenant is "new". K11: new patients of the period
  -- with a completed (closed) later visit within the SET-22 second-visit window in force at the first visit (D-06), first-visit branch.
  IF p_kpi IN ('k10','k11') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    -- 0187: only the patients with a visit in the window, with every visit of theirs (the merged records too): the first visit and the
    -- earliest completed later day decide
    WITH p AS (SELECT DISTINCT public.patient_canonical(t, x.patient_id) AS cp FROM (
                 SELECT DISTINCT y.patient_id FROM public.visits y JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id
                  WHERE y.tenant_id = t AND y.cancel_reason IS NULL AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi AND (y.checked_in_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to) x),
         r AS (SELECT p.cp, p.cp AS pid FROM p WHERE public.patient_canonical(t, p.cp) = p.cp
               UNION ALL
               SELECT p.cp, m.merged_id FROM p JOIN public.patient_merges m ON m.tenant_id = t AND m.survivor_id = p.cp AND m.undone_at IS NULL),
         v AS (SELECT x.id, x.branch_id, x.checked_in_at, x.closed_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day, r.cp
                 FROM r JOIN public.visits x ON x.tenant_id = t AND x.patient_id = r.pid AND x.cancel_reason IS NULL JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id),
         o AS (SELECT v.*, row_number() OVER (PARTITION BY v.cp ORDER BY v.checked_in_at, v.id) AS n FROM v),
         -- 0672: the imported patients, read once and not once for each visit
         i AS MATERIALIZED (SELECT DISTINCT r.cp FROM r JOIN public.patients p ON p.tenant_id = t AND p.id = r.pid AND p.opening_batch_id IS NOT NULL AND NOT p.opening_reversed),
         s AS (SELECT o.cp, min(o.day) AS day FROM o WHERE o.n > 1 AND o.closed_at IS NOT NULL GROUP BY o.cp)
    SELECT o.branch_id, o.day, CASE WHEN o.n = 1 AND i.cp IS NULL THEN 'new' ELSE 'returning' END, 1, false, 'visit', o.id, NULL, NULL FROM o LEFT JOIN i ON i.cp = o.cp WHERE p_kpi = 'k10' AND o.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT o.branch_id, o.day, d.dim, 1, false, 'visit', o.id, NULL, NULL
      FROM o LEFT JOIN s ON s.cp = o.cp LEFT JOIN i ON i.cp = o.cp CROSS JOIN LATERAL (
        SELECT 'new' UNION ALL
        SELECT 'second_visit' WHERE s.day - o.day <= coalesce((public.setting_value_at('SET-22', NULL, o.checked_in_at) ->> 'kunjungan_kedua')::integer, 60)) d(dim)
     WHERE p_kpi = 'k11' AND o.n = 1 AND i.cp IS NULL AND o.day BETWEEN p_from AND p_to;
  END IF;

  -- K12 Tidak datang / batal < 24 jam (Panel 2 decision 2 (b)): appointments by start local date, booking branch. Numerator = no_show + a
  -- cancel less than 24 hours before the start (fixed KPI window, not SET-10). Denominator = the appointments that stayed on the book: not
  -- rescheduled, not cancelled 24 hours or more before the start, not an expired hold (held).
  -- 0235 (rulebook 20, amends DEC-121): an appointment the clinic cancelled is in neither, at any time before the start; it is its own dim, clinic_cause
  -- (Kendala klinik) or doctor_decision (Keputusan dokter). A cancellation without a stored cause counts as before.
  IF p_kpi = 'k12' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT ap.branch_id, public.tax_local_date(t, ap.starts_at, ap.branch_id), d.dim, 1, false, 'appointment', ap.id, NULL, NULL
      FROM public.appointments ap CROSS JOIN LATERAL (
        SELECT 'booked' WHERE ap.cancel_cause IS NULL UNION ALL
        SELECT 'no_show' WHERE ap.state = 'no_show' UNION ALL
        SELECT 'late_cancel' WHERE ap.state = 'cancelled' AND ap.cancel_cause IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.decision_code = 'visited_not_served') UNION ALL
        SELECT CASE ap.cancel_cause WHEN 'doctor' THEN 'doctor_decision' ELSE 'clinic_cause' END WHERE ap.cancel_cause IS NOT NULL) d(dim)
     WHERE ap.tenant_id = t AND ap.starts_at >= v_lo AND ap.starts_at < v_hi AND ap.state NOT IN ('rescheduled','held')
       AND NOT (ap.state = 'cancelled' AND ap.cancel_cause IS NULL AND ap.state_changed_at <= ap.starts_at - interval '24 hours')
       -- 0667: made by the walk-in form and undone with its arrival (visit_arrival_cancel): the clinic let nobody down
       AND NOT (ap.state = 'cancelled' AND ap.channel = 'walk_in' AND coalesce(ap.state_reason, '') = 'Kedatangan dibatalkan'
                AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.patient_id = ap.patient_id AND v.cancelled_appointment_id = ap.id));
  END IF;

  -- K14 Respons lead (Panel 2 decision 3 (a)): leads created inside the branch's opening hours (branch_is_open: weekly hours minus
  -- closures), by creation local date, lead branch; minutes to first response. Median and both on-time shares in `extra`: within 15 minutes
  -- (Appendix A literal) and within SET-20 (tenant SLA at creation). A lead without a branch or a response yet is counted as unanswered.
  -- r3 (review 3ba1bf52 F7) / r4 (re-review 3dcdb005 #2): amount = elapsed MICROSECONDS internally (timestamptz precision, lossless), so
  -- the thresholds compare exactly (<= 900 s, <= SET-20 × 60 s) and the median is taken before rounding; the public unit of the K14 amounts
  -- (by_dim / by_branch / rows) stays SECONDS (fraction kept), converted once at serialization; minutes only for display.
  IF p_kpi = 'k14' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), CASE WHEN l.first_response_at IS NULL THEN 'unanswered' ELSE 'answered' END,
           CASE WHEN l.first_response_at IS NULL THEN NULL ELSE (extract(epoch FROM l.first_response_at - l.created_at) * 1000000)::bigint END, false, 'lead', l.id,
           coalesce((public.setting_value_at('SET-20', NULL, l.created_at))::text, '15'), NULL
      FROM public.leads l WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi AND l.branch_id IS NOT NULL AND public.branch_is_open(l.branch_id, l.created_at);
  END IF;

  -- K15 Utilisasi performer (Panel 2 decision 4 (b)): per performer and branch-local day, the union of booked intervals (appointments not
  -- cancelled, rescheduled, no-show or an expired hold) and executed intervals (finished counted executions), clipped to the day, ÷ rostered
  -- work minutes less breaks, leave dates excluded (target_scorecard's roster rule, 0103). Rows: dim `covered` / `rostered` minutes, grp1 =
  -- performer staff id. lazy: interval union in SQL per performer-day; a range_agg (PG14+) rewrite if it shows up in a measured read.
  -- r3 (review 3ba1bf52 F4/F6) / r4 (re-review 3dcdb005 #1): the roster is the branch's PERFORMERS only — a staff member for whom
  -- booking_eligible (0061: a role row without a named `assists` demotion, or a named performs / supervised row within the delegation
  -- floor) holds for at least one service version IN EFFECT on the shift's local date (from its activation, coalesce(decided_at,
  -- created_at), until the next active version's) of an item the branch offers (branch_services, the booking rule's offer; it keeps
  -- no history, so today's offer — lazy: a dated offer table if branch menus start changing mid-period). Idle eligible staff count; a
  -- staff member who only assists, a cashier or a manager is not performer capacity. Each row keeps its normalized minutes once;
  -- the contributing appointments / executions / shifts ride along as non-additive `refs` metadata.
  IF p_kpi = 'k15' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH perf AS (
      SELECT DISTINCT s.branch_id, s.staff_id, s.shift_date FROM public.staff_shifts s
        JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
       WHERE s.tenant_id = t AND s.shift_date BETWEEN p_from AND p_to
         AND EXISTS (SELECT 1 FROM public.branch_services bs
                       JOIN public.catalog_items i ON i.tenant_id = bs.tenant_id AND i.id = bs.item_id AND i.kind = 'service'
                       JOIN public.catalog_versions v ON v.tenant_id = bs.tenant_id AND v.item_id = bs.item_id AND v.state IN ('active','superseded')
                      WHERE bs.tenant_id = t AND bs.branch_id = s.branch_id
                        AND coalesce(v.decided_at, v.created_at) < ((s.shift_date + 1)::timestamp AT TIME ZONE b.timezone)
                        AND NOT EXISTS (SELECT 1 FROM public.catalog_versions nx
                                         WHERE nx.tenant_id = v.tenant_id AND nx.item_id = v.item_id AND nx.version > v.version AND nx.state IN ('active','superseded')
                                           AND coalesce(nx.decided_at, nx.created_at) <= (s.shift_date::timestamp AT TIME ZONE b.timezone))
                        AND public.booking_eligible(t, s.branch_id, v.id, v.category, s.staff_id))),
    iv AS (
      SELECT ap.branch_id, ap.performer_staff_id AS staff, ap.starts_at AS s, ap.ends_at AS e, 'appointment'::text AS sk, ap.id AS sid
        FROM public.appointments ap WHERE ap.tenant_id = t AND ap.starts_at < v_hi AND ap.ends_at >= v_lo AND ap.state IN ('booked','confirmed','arrived')
      UNION ALL
      SELECT e.branch_id, e.performer_staff_id, e.started_at, e.finished_at, 'treatment_execution', e.id
        FROM public.treatment_executions e WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at > e.started_at
         AND e.started_at < v_hi AND e.finished_at >= v_lo),
    dd AS (
      SELECT iv.branch_id, iv.staff, iv.sk, iv.sid, d::date AS day,
             greatest(iv.s, (d::date)::timestamp AT TIME ZONE b.timezone) AS s,
             least(iv.e, ((d::date) + 1)::timestamp AT TIME ZONE b.timezone) AS e
        FROM iv JOIN public.branches b ON b.tenant_id = t AND b.id = iv.branch_id
        CROSS JOIN LATERAL generate_series((iv.s AT TIME ZONE b.timezone)::date, ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date, interval '1 day') d
       WHERE (iv.s AT TIME ZONE b.timezone)::date <= p_to AND ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date >= p_from),
    ord AS (SELECT dd.*, max(dd.e) OVER (PARTITION BY dd.branch_id, dd.staff, dd.day ORDER BY dd.s, dd.e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_e FROM dd),
    grp AS (SELECT ord.*, sum(CASE WHEN ord.prev_e IS NULL OR ord.s > ord.prev_e THEN 1 ELSE 0 END)
                            OVER (PARTITION BY ord.branch_id, ord.staff, ord.day ORDER BY ord.s, ord.e ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS g FROM ord),
    merged AS (SELECT grp.branch_id, grp.staff, grp.day, min(grp.s) AS s, max(grp.e) AS e FROM grp GROUP BY grp.branch_id, grp.staff, grp.day, grp.g)
    SELECT m.branch_id, m.day, 'covered', (sum(extract(epoch FROM m.e - m.s)) / 60)::bigint, false, 'performer_day', NULL::uuid, m.staff::text, NULL::text,
           (SELECT jsonb_agg(DISTINCT jsonb_build_object('source_kind', d.sk, 'source_id', d.sid)) FROM dd d
             WHERE d.branch_id = m.branch_id AND d.staff = m.staff AND d.day = m.day)
      FROM merged m GROUP BY m.branch_id, m.day, m.staff
    UNION ALL
    SELECT s.branch_id, s.shift_date, 'rostered',
           sum(CASE WHEN s.kind = 'work' THEN 1 ELSE -1 END
               * (extract(epoch FROM public.roster_instant(s.shift_date, s.ends, b.timezone) - public.roster_instant(s.shift_date, s.starts, b.timezone)))::bigint / 60)::bigint,
           false, 'performer_day', NULL::uuid, s.staff_id::text, NULL::text,
           jsonb_agg(jsonb_build_object('source_kind', 'staff_shift', 'source_id', s.id) ORDER BY s.starts, s.id)
      FROM public.staff_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
      JOIN perf ON perf.branch_id = s.branch_id AND perf.staff_id = s.staff_id AND perf.shift_date = s.shift_date
     WHERE s.tenant_id = t
       AND NOT EXISTS (SELECT 1 FROM public.staff_leave lv WHERE lv.tenant_id = s.tenant_id AND lv.staff_id = s.staff_id AND lv.cancelled_at IS NULL
                         AND s.shift_date BETWEEN lv.from_date AND lv.to_date)
     GROUP BY s.branch_id, s.shift_date, s.staff_id;
  END IF;

  -- K13 Konversi lead: leads by creation local date, lead branch; stages reached (booked, arrived, paid = converted); group 1 = source,
  -- group 2 = assignee staff id
  IF p_kpi = 'k13' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), d.dim, 1, false, 'lead', l.id, l.source, l.assignee_staff_id::text
      FROM public.leads l CROSS JOIN LATERAL (
        SELECT 'lead' UNION ALL SELECT 'booked' WHERE l.booked_at IS NOT NULL UNION ALL SELECT 'arrived' WHERE l.arrived_at IS NOT NULL
        UNION ALL SELECT 'paid' WHERE l.converted_at IS NOT NULL) d(dim)
     WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi;
  END IF;

  -- K16 Lampiran produk: visits with a finished counted treatment, and those with a product line on an issued invoice of the visit
  IF p_kpi = 'k16' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.visits v CROSS JOIN LATERAL (
        SELECT 'treatment_visit' UNION ALL
        SELECT 'with_product' WHERE EXISTS (
          SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND ci.kind = 'product')) d(dim)
     WHERE v.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi
       AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id
                                         AND e.state = 'finished' AND e.counted);
  END IF;

  -- K17 Komisi terutang (Panel 2 decision 5 (a); r3 review 3ba1bf52 F3, Sol 2026-11-20): owed at p_to from DATED movements, the
  -- commission_payable roll-forward (0121): entitlements (accrued_at) + adjustments (adjusted_at) + the net actually paid, signed negative,
  -- dated payout_batches.paid_at (payout_batch_lines.net_payable — carry-forward and staff receivables already inside the batch line, never
  -- subtracted again). dims accrued / adjusted / paid_net are money and sum to the owed total. The batches' CURRENT workflow state is not
  -- history (a rejection deletes a batch's items, 0102), so it is reported apart in extra.current_workflow (gross rupiah as of now,
  -- informational, never part of owed). grp1 = staff id, grp2 = contribution type (paid_net: '-', a batch line has none).
  IF p_kpi = 'k17' THEN
    -- 0187: refs carries the state of the row's batch now (extra.current_workflow). Without p_detail one row per (branch, part, staff, type,
    -- batch state) is kept, dated p_to for the period and the day before p_from for everything earlier.
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH x AS (
      SELECT e.branch_id, (e.accrued_at AT TIME ZONE b.timezone)::date AS day, 'accrued' AS dim, e.amount, 'commission_entitlement' AS sk, e.id AS sid,
             e.staff_id, c.contribution_type AS ct, pb.state
        FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = e.tenant_id AND bi.entitlement_id = e.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE e.tenant_id = t AND e.amount <> 0 AND e.accrued_at < v_hi
      UNION ALL
      SELECT ad.branch_id, (ad.adjusted_at AT TIME ZONE b.timezone)::date, CASE WHEN ad.after_payout AND p_to >= public.kpi_definition_since('k17') THEN 'taken_back' ELSE 'adjusted' END, ad.amount, 'commission_adjustment', ad.id, ad.staff_id, c.contribution_type, pb.state
        FROM public.commission_adjustments ad JOIN public.commission_entitlements e ON e.tenant_id = ad.tenant_id AND e.id = ad.entitlement_id
        JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = ad.tenant_id AND bi.adjustment_id = ad.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE ad.tenant_id = t AND ad.amount <> 0 AND ad.adjusted_at < v_hi
      UNION ALL
      SELECT NULL::uuid, public.tax_local_date(t, pb.paid_at, NULL), 'paid_net', -l.net_payable, 'payout_batch', pb.id, l.staff_id, NULL, NULL
        FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
       WHERE pb.tenant_id = t AND pb.state = 'paid' AND l.net_payable > 0 AND (p_to >= public.kpi_definition_since('k17')) IS NOT TRUE
      UNION ALL -- P11 (rulebook 105): what the paid batches cleared of commission owed, what turned into a debt, and the staff debts
      SELECT m.branch_id, m.day, CASE WHEN m.ledger = 'staff_receivable' THEN 'staff_debt' WHEN m.term = 'moved' THEN 'moved' ELSE 'paid_net' END, m.amount, m.source_kind, m.source_id, m.object_id, NULL, NULL
        FROM public.subledger_movements(t, ARRAY['commission_payable','staff_receivable']) m
       WHERE p_to >= public.kpi_definition_since('k17') AND (m.ledger = 'staff_receivable' OR m.term IN ('paid','moved')))
    SELECT x.branch_id, x.day, x.dim, x.amount, true, x.sk, x.sid, x.staff_id::text, x.ct, to_jsonb(x.state) FROM x WHERE p_detail AND x.day <= p_to
    UNION ALL
    SELECT x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, sum(x.amount)::bigint, true, NULL, NULL, x.staff_id::text, x.ct, to_jsonb(x.state)
      FROM x WHERE NOT p_detail AND x.day <= p_to GROUP BY x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, x.staff_id, x.ct, x.state;
  END IF;

  -- K18 Risiko stok: now (dated p_to) — items whose fit quantity is below the branch minimum; fit batches expiring within the branch's
  -- SET-27 warning days; and, in the period, count lines with a variance on applied counts (by close local date)
  IF p_kpi = 'k18' THEN
    -- 0657: the day and the warning days once per branch, the batches read once. stock_unfit_reason decides only where it can say more than state and expiry: another state, or an item that ever had
    -- a pack without a number, or that the clinic makes itself. A new reason there needs its items in `ask` (tests/reporting/owner-speed.test.ts compares with the rule itself).
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    WITH d AS MATERIALIZED (
      SELECT br.id AS branch_id, public.stock_local_date(t, br.id, v_now) AS today, public.stock_expiry_days(t, br.id, v_now) AS days FROM public.branches br WHERE br.tenant_id = t),
    ask AS MATERIALIZED (
      SELECT x.item_id FROM public.stock_item_profiles x WHERE x.tenant_id = t AND x.no_pack_number UNION SELECT m.item_id FROM public.stock_makings m WHERE m.tenant_id = t),
    vial AS MATERIALIZED ( -- what stock_fit_qty takes off a fit batch
      SELECT v.batch_id, sum(v.remaining) AS lapsed FROM public.opened_vials v WHERE v.tenant_id = t AND v.state = 'open' AND public.stock_vial_unfit(v, v_now) IS NOT NULL GROUP BY v.batch_id),
    fit AS MATERIALIZED (
      SELECT b.id, b.branch_id, b.item_id, b.expiry, b.quantity, d.today + d.days AS until
        FROM public.stock_batches b JOIN d ON d.branch_id = b.branch_id
       WHERE b.tenant_id = t AND CASE WHEN b.state IN ('recalled','quarantined','temperature_excursion') OR b.expiry <= d.today THEN false
                                      WHEN b.state <> 'active' OR b.item_id IN (SELECT k.item_id FROM ask k) THEN public.stock_unfit_reason(b, v_now) IS NULL
                                      ELSE true END)
    SELECT l.branch_id, p_to, 'below_min', 1, false, 'stock_item', l.item_id, NULL, NULL
      FROM public.stock_levels l
      LEFT JOIN (SELECT f.branch_id, f.item_id, sum(f.quantity - coalesce(v.lapsed, 0)) AS qty FROM fit f LEFT JOIN vial v ON v.batch_id = f.id GROUP BY f.branch_id, f.item_id) h
             ON h.branch_id = l.branch_id AND h.item_id = l.item_id
     WHERE l.tenant_id = t AND l.min_qty IS NOT NULL AND coalesce(h.qty, 0) < l.min_qty
    UNION ALL
    SELECT f.branch_id, p_to, 'expiring', 1, false, 'stock_batch', f.id, NULL, NULL
      FROM fit f WHERE f.quantity > 0 AND f.expiry <= f.until
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, c.closed_at, c.branch_id), 'variance', 1, false, 'stock_count_line', x.id, NULL, CASE WHEN x.counted_qty < x.system_qty THEN 'short' ELSE 'surplus' END
      FROM public.stock_count_lines x JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
     WHERE x.tenant_id = t AND c.state = 'applied' AND c.closed_at >= v_lo AND c.closed_at < v_hi AND x.counted_qty IS NOT NULL AND x.counted_qty <> x.system_qty;
  END IF;

  -- the period (K4, K5 and K17 rows are a stock at p_to; K18's current rows are dated p_to) and the branch view
  IF p_kpi = 'k17' THEN  -- earned in the period: gross + adjustments with their date inside it (target_scorecard's commission_net)
    v_extra := jsonb_build_object('earned_net', (SELECT coalesce(sum(f.amount), 0)::bigint FROM pg_temp.dash_f f WHERE f.day BETWEEN p_from AND p_to
                                                   AND f.dim IN ('accrued','adjusted','taken_back') AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)),
      -- informational: gross rupiah of the entitlements / adjustments up to p_to by their batch's state NOW (not history; not owed)
      'current_workflow', (SELECT jsonb_build_object('as_of', v_now,
          'accrued', coalesce(sum(f.amount) FILTER (WHERE f.refs IS NULL OR f.refs #>> '{}' = 'draft'), 0)::bigint,
          'pending_approval', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'pending_approval'), 0)::bigint,
          'approved', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'approved'), 0)::bigint,
          'paid', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'paid'), 0)::bigint)
        FROM pg_temp.dash_f f
       WHERE f.dim IN ('accrued','adjusted','taken_back') AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)));
    IF p_to >= public.kpi_definition_since('k17') THEN
      v_extra := v_extra || (SELECT jsonb_build_object('since', public.kpi_definition_since('k17'), 'staff_debt', coalesce(sum(x.s), 0)::bigint,
          'staff_debt_by_staff', coalesce(jsonb_object_agg(x.g, x.s) FILTER (WHERE x.s <> 0), '{}'::jsonb))
        FROM (SELECT f.grp1 g, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.dim = 'staff_debt' AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id) GROUP BY f.grp1) x);
      DELETE FROM pg_temp.dash_f f WHERE f.dim IN ('staff_debt','taken_back'); -- never part of commission owed
      UPDATE pg_temp.dash_f SET dim = 'adjusted' WHERE dim = 'moved';
    END IF;
  END IF;
  DELETE FROM pg_temp.dash_f f WHERE NOT (f.day BETWEEN p_from AND p_to OR p_kpi IN ('k4','k5','k17') AND f.day <= p_to)
                                  OR a.branch_id IS NOT NULL AND f.branch_id IS DISTINCT FROM a.branch_id;
  IF p_kpi = 'k14' THEN
    v_extra := (SELECT jsonb_build_object('leads', count(*), 'answered', count(f.amount),
                  'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY f.amount) FILTER (WHERE f.amount IS NOT NULL) / 60000000.0)::numeric, 1),
                  'within_15m', count(*) FILTER (WHERE f.amount <= 900000000), 'within_sla', count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000),
                  'sla_minutes', (public.setting_value_at('SET-20', NULL, v_now))::integer)
                  FROM pg_temp.dash_f f)
              -- r4 (#3): within_sla is per lead against the SET-20 in effect at its entry; sla_mix says which thresholds the count mixes
              -- (sla_minutes is today's setting only, never the label of the historical count)
              || jsonb_build_object('sla_mix', coalesce((SELECT jsonb_agg(jsonb_build_object('minutes', x.m, 'leads', x.n, 'within', x.w) ORDER BY x.m) FROM (
                   SELECT f.grp1::integer m, count(*) n, count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000) w FROM pg_temp.dash_f f GROUP BY 1) x), '[]'::jsonb));
  ELSIF p_kpi = 'k15' THEN
    v_extra := (SELECT jsonb_build_object('covered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'covered'), 0)::bigint,
                  'rostered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'rostered'), 0)::bigint) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k4' THEN
    v_extra := jsonb_build_object('undated_cancellations', (SELECT count(*) FROM pg_temp.dash_f f WHERE f.dim = 'undated'),
                                  'complete', NOT EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated'))
               || CASE WHEN p_to >= public.kpi_definition_since('k4') THEN jsonb_build_object('since', public.kpi_definition_since('k4')) ELSE '{}'::jsonb END;
    IF EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated') THEN TRUNCATE pg_temp.dash_f; END IF;  -- never a partial total or aging
  ELSIF p_kpi = 'k12' THEN
    v_extra := (SELECT jsonb_build_object('booked', count(*) FILTER (WHERE f.dim = 'booked'), 'failed', count(*) FILTER (WHERE f.dim IN ('no_show','late_cancel')),
                  'clinic_cause', count(*) FILTER (WHERE f.dim = 'clinic_cause'), 'doctor_decision', count(*) FILTER (WHERE f.dim = 'doctor_decision'),
                  'since', public.kpi_definition_since('k12')) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k18' THEN  -- 0235 (LEDGER-11): shortages and surpluses apart, per branch too
    v_extra := (SELECT jsonb_build_object('short', count(*) FILTER (WHERE f.grp2 = 'short'), 'surplus', count(*) FILTER (WHERE f.grp2 = 'surplus'),
                  'by_branch', coalesce((SELECT jsonb_object_agg(y.branch_id, jsonb_build_object('short', y.s, 'surplus', y.p)) FROM (
                     SELECT g.branch_id, count(*) FILTER (WHERE g.grp2 = 'short') s, count(*) FILTER (WHERE g.grp2 = 'surplus') p FROM pg_temp.dash_f g WHERE g.dim = 'variance' GROUP BY g.branch_id) y), '{}'::jsonb))
                  FROM pg_temp.dash_f f WHERE f.dim = 'variance');
    IF a.role IN ('owner','finance','purchasing','manager','admin_pusat','auditor') THEN  -- at average cost, for the roles that read stock value; uncosted: movements without a known cost
      v_extra := v_extra || (SELECT jsonb_build_object('short_value', coalesce(-sum(v.value) FILTER (WHERE m.quantity < 0), 0)::bigint, 'surplus_value', coalesce(sum(v.value) FILTER (WHERE m.quantity > 0), 0)::bigint,
                    'uncosted', count(*) FILTER (WHERE v.uncosted_qty <> 0))
                    FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                   WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= v_lo AND m.created_at < v_hi AND (a.branch_id IS NULL OR m.branch_id = a.branch_id)
                     AND public.tax_local_date(t, m.created_at, m.branch_id) BETWEEN p_from AND p_to);
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'kpi', p_kpi, 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', v_now, 'extra', v_extra,
    'total', (SELECT sum(f.amount) FILTER (WHERE f.money) FROM pg_temp.dash_f f),
    'by_dim', coalesce((SELECT jsonb_object_agg(x.dim, x.s) FROM (SELECT f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.dim) x), '{}'::jsonb),
    'by_branch', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT coalesce(x.branch_id::text, '-') k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.branch_id, f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.branch_id, f.dim) x GROUP BY x.branch_id) y), '{}'::jsonb),
    'by_grp1', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp1 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.grp1, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.grp1 IS NOT NULL AND p_kpi IN ('k13','k15','k17') GROUP BY f.grp1, f.dim) x GROUP BY x.grp1) y), '{}'::jsonb),
    'by_grp2', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp2 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT coalesce(f.grp2, '-') grp2, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE p_kpi IN ('k13','k17') GROUP BY 1, f.dim) x GROUP BY x.grp2) y), '{}'::jsonb),
    'rows', CASE WHEN p_detail THEN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', f.branch_id, 'day', f.day, 'dim', f.dim, 'amount', CASE WHEN p_kpi = 'k14' THEN trim_scale(f.amount / 1000000.0) ELSE f.amount END,
                                                                                  'source_kind', f.source_kind, 'source_id', f.source_id)
                                                          || CASE WHEN p_kpi = 'k15' THEN jsonb_build_object('grp1', f.grp1, 'refs', coalesce(f.refs, '[]'::jsonb)) ELSE '{}'::jsonb END
                                                        ORDER BY f.day, f.dim, f.grp1, f.source_id, f.source_kind, f.branch_id, f.amount, f.grp2) FROM pg_temp.dash_f f), '[]'::jsonb) END);
END
$function$;--> statement-breakpoint

-- inbox_send_queue. Newest body before this file: 0246_promo_rules_repairs.sql:327. Change: refuses a template of the category authentication.
CREATE OR REPLACE FUNCTION public.inbox_send_queue(p_key text, p_conversation uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.inbox_actor();
  c public.conversations;
  t public.wa_templates;
  v_now timestamptz;
  v_id uuid;
  v_kind text := p ->> 'kind';
  v_template uuid;
BEGIN
  SELECT m.id INTO v_id FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN (SELECT jsonb_build_object('message_id', m.id, 'status', m.status, 'replayed', true, 'conversation_id', m.conversation_id)
              FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.id = v_id);
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR v_kind NOT IN ('text','template')
     OR p - 'kind' - 'body_enc' - 'body_dek_ref' - 'template_id' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: message' USING ERRCODE = '22023';
  END IF;
  c := public.inbox_conversation_for(a.tenant_id, p_conversation);
  v_now := clock_timestamp();
  IF NOT public.inbox_can_send(c.tenant_id, c.waba_id, c.wa_number_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: number_not_sending' USING ERRCODE = '55000';
  END IF;
  IF v_kind = 'text' THEN
    IF c.window_expires_at IS NULL OR v_now >= c.window_expires_at THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: window_closed' USING ERRCODE = '55000';
    END IF;
    IF NOT public.tenant_capability('care_message') THEN
      RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: messaging is not available now' USING ERRCODE = '42501';
    END IF;
  ELSE
    BEGIN
      v_template := (p ->> 'template_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: template' USING ERRCODE = '22023';
    END;
    SELECT * INTO t FROM public.wa_templates x WHERE x.tenant_id = c.tenant_id AND x.id = v_template AND x.waba_id = c.waba_id;
    IF t.id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
    END IF;
    -- 0672: only the system sends codes (codeMessage), and never through this queue
    IF t.category = 'authentication' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: code_template' USING ERRCODE = '55000';
    END IF;
    IF t.status <> 'approved' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: template_not_approved' USING ERRCODE = '55000';
    END IF;
    IF NOT public.tenant_capability(CASE WHEN t.category = 'marketing' THEN 'marketing_message' ELSE 'care_message' END) THEN
      RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: messaging is not available now' USING ERRCODE = '42501';
    END IF;
    -- P27 (rules 186, 187). The answer never says which part is missing, so nobody links a stranger's chat to a patient who agreed.
    IF t.name = 'ajakan_ulasan' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: review_template' USING ERRCODE = '55000';
    END IF;
    IF t.category = 'marketing' THEN
      IF NOT public.campaign_gate_open(c.tenant_id) THEN
        RAISE EXCEPTION 'ERR_GATE_CLOSED: campaign_sending' USING ERRCODE = '42501';
      END IF;
      IF c.patient_id IS NULL OR NOT public.promo_number_recorded(c.tenant_id, c.patient_id, c.contact_wa_id) OR NOT public.promo_allowed(c.tenant_id, c.patient_id) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_not_allowed' USING ERRCODE = '55000';
      END IF;
      IF NOT public.promo_hours(c.tenant_id, c.branch_id, v_now) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_hours' USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;
  INSERT INTO public.messages (tenant_id, conversation_id, direction, sent_via, kind, body_enc, body_dek_ref, template_id, template_category,
                               status, author_staff_id, author_as, command_key, created_at)
  VALUES (c.tenant_id, c.id, 'out', 'cloud_api', v_kind, p ->> 'body_enc', p ->> 'body_dek_ref', t.id, t.category, 'queued', a.staff_id, a.role,
          p_key, v_now)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('message_id', v_id, 'status', 'queued', 'replayed', false, 'conversation_id', c.id, 'waba_id', c.waba_id,
    'wa_number_id', c.wa_number_id, 'template_name', t.name, 'template_language', t.language);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: message' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint

-- promo_allowed. Newest body before this file: 0243_promo_rules.sql:127. Change: one look at the chats with BERHENTI; before, the numbers of the patient were looked up again for each such chat.
CREATE OR REPLACE FUNCTION public.promo_allowed(p_tenant uuid, p_patient uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  -- an active marketing consent of the patient cluster, given at 18 or older (a guardian's consent never counts, rule 191; the age is this one
  -- number), and no BERHENTI / STOP written after it from a chat of the patient or from one of the recorded numbers
  SELECT EXISTS (
    SELECT 1 FROM public.patients pt
      -- the person once: every record of theirs, and the recorded numbers as WhatsApp writes them (promo_number_recorded)
      CROSS JOIN LATERAL (SELECT public.patient_cluster(p_tenant, pt.id) AS ids OFFSET 0) g
      CROSS JOIN LATERAL (SELECT ARRAY(SELECT substr(x.value, 2) FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.kind = 'phone' AND x.patient_id = ANY (g.ids) AND left(x.value, 1) = '+') AS wa OFFSET 0) n
      JOIN public.consents k ON k.tenant_id = pt.tenant_id AND k.patient_id = ANY (g.ids) AND k.purpose = 'marketing_wa' AND k.withdrawn_at IS NULL
     WHERE pt.tenant_id = p_tenant AND pt.id = public.patient_canonical(p_tenant, p_patient)
       AND extract(year FROM age((k.granted_at AT TIME ZONE 'Asia/Jakarta')::date, pt.birth_date)) >= 18
       AND NOT EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.stop_requested_at >= k.granted_at
             AND (c.patient_id = ANY (g.ids) OR c.contact_wa_id = ANY (n.wa))))
  );
END
$$;--> statement-breakpoint

-- patient_contact_state. Newest body before this file: 0535_lost_patients.sql:14. Change: as promo_allowed.
CREATE OR REPLACE FUNCTION public.patient_contact_state(p_tenant uuid, p_patient uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CASE WHEN public.promo_allowed(p_tenant, p_patient) THEN 'ok'
              WHEN EXISTS (
                SELECT 1 FROM (SELECT public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)) AS ids OFFSET 0) g
                 CROSS JOIN LATERAL (SELECT ARRAY(SELECT substr(x.value, 2) FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.kind = 'phone' AND x.patient_id = ANY (g.ids) AND left(x.value, 1) = '+') AS wa OFFSET 0) n
                  JOIN public.conversations c ON c.tenant_id = p_tenant AND c.stop_requested_at IS NOT NULL AND (c.patient_id = ANY (g.ids) OR c.contact_wa_id = ANY (n.wa))) THEN 'stopped'
              ELSE 'no_promo' END
  );
END
$$;--> statement-breakpoint

-- patient_canonical. Newest body before this file: 0067_patient_merges.sql:77. Change: the same query in plpgsql, which keeps its plan (as 0378).
CREATE OR REPLACE FUNCTION public.patient_canonical(p_tenant uuid, p_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT coalesce((SELECT m.survivor_id FROM public.patient_merges m WHERE m.tenant_id = p_tenant AND m.merged_id = p_id AND m.undone_at IS NULL), p_id)
  );
END
$$;--> statement-breakpoint

-- commission_left_at. Newest body before this file: 0269_commission_recovery.sql:355. Change: the same query in plpgsql, which keeps its plan (as 0378).
CREATE OR REPLACE FUNCTION public.commission_left_at(p_tenant uuid, p_staff uuid, p_at timestamptz) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE s.tenant_id = p_tenant AND s.id = p_staff AND m.effective_to IS NOT NULL AND m.effective_to <= p_at)
  );
END
$$;--> statement-breakpoint

-- commission_guiding_at. Newest body before this file: 0269_commission_recovery.sql:362. Change: the same query in plpgsql, which keeps its plan (as 0378).
CREATE OR REPLACE FUNCTION public.commission_guiding_at(p_tenant uuid, p_patient uuid, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CASE WHEN public.commission_left_at(p_tenant, x.staff_id, p_at) THEN NULL ELSE x.staff_id END FROM (
  SELECT g.staff_id FROM public.guiding_bc_assignments g
    JOIN public.care_plans cp ON cp.tenant_id = g.tenant_id AND cp.id = g.care_plan_id
   WHERE g.tenant_id = p_tenant AND g.state IN ('active','superseded') AND cp.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
     AND g.effective_from <= p_at AND (g.effective_to IS NULL OR g.effective_to > p_at)
   ORDER BY cp.created_at DESC, g.effective_from DESC
   LIMIT 1) x
  );
END
$$;--> statement-breakpoint

-- followup_guiding_bc. Newest body before this file: 0108_followups.sql:66. Change: the same questions in the same order, each asked once; as one SQL query the last one was worked out up to three times and planned again for each patient.
CREATE OR REPLACE FUNCTION public.followup_guiding_bc(p_tenant uuid, p_patient uuid, p_invoice uuid, p_plan uuid, p_branch uuid, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_staff uuid;
BEGIN
  IF p_plan IS NOT NULL THEN
    SELECT g.staff_id INTO v_staff FROM public.guiding_bc_assignments g
     WHERE g.tenant_id = p_tenant AND g.care_plan_id = p_plan AND g.state = 'active'
       AND g.effective_from <= p_at AND (g.effective_to IS NULL OR g.effective_to > p_at)
     ORDER BY g.effective_from DESC LIMIT 1;
  END IF;
  IF v_staff IS NULL AND p_invoice IS NOT NULL THEN
    SELECT a.guiding_bc_staff_id INTO v_staff FROM public.commission_sale_attributions a
     WHERE a.tenant_id = p_tenant AND a.invoice_id = p_invoice AND a.guiding_bc_staff_id IS NOT NULL AND a.state = 'active'
     ORDER BY a.attributed_at DESC, a.id DESC LIMIT 1;
  END IF;
  v_staff := coalesce(v_staff, public.commission_guiding_at(p_tenant, p_patient, p_at));
  IF v_staff IS NOT NULL AND EXISTS (
     SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
      WHERE s.tenant_id = p_tenant AND s.id = v_staff AND m.effective_from <= p_at AND (m.effective_to IS NULL OR m.effective_to > p_at)
        AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.role = 'bc' AND sb.branch_id = p_branch)) THEN
    RETURN v_staff;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- contact_clearing_scope. Newest body before this file: 0467_outside_review_repairs.sql:416. Change: messages are found by their chat, and one plan serves every number: 1.5 ms of planning went to each lookup by key.
CREATE OR REPLACE FUNCTION public.contact_clearing_scope(p_tenant uuid, p_lead uuid, p_conversation uuid, OUT wa text, OUT leads uuid[], OUT conversations uuid[], OUT blocked text)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
-- Everything that carries this person's number: the asked lead or chat, and every lead and chat of the same number. `blocked` says why it may
-- not be cleared now: 'patient' (linked to a patient, or the number of a registered patient or guardian), 'complaint' (an open one from the chat),
-- 'processing' (a webhook of the chat still waits for its worker, or a reply queued in the last 10 minutes has no answer yet).
DECLARE
  v_chats uuid[]; -- 0672: the chats of the person and those of their leads, as one list, so that messages are found by their chat
BEGIN
  SELECT coalesce(c.contact_wa_id, ltrim(l.contact_phone, '+')) INTO wa
    FROM (SELECT 1) one
    LEFT JOIN public.leads l ON l.tenant_id = p_tenant AND l.id = p_lead
    LEFT JOIN public.conversations c ON c.tenant_id = p_tenant AND c.id = coalesce(p_conversation, l.conversation_id);
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO conversations FROM public.conversations c
   WHERE c.tenant_id = p_tenant AND c.clearing_id IS NULL
     AND (c.id = p_conversation OR c.contact_wa_id = wa OR c.id = (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = p_lead));
  SELECT coalesce(array_agg(l.id ORDER BY l.id), '{}') INTO leads FROM public.leads l
   WHERE l.tenant_id = p_tenant AND l.clearing_id IS NULL
     AND (l.id = p_lead OR l.conversation_id = ANY (contact_clearing_scope.conversations) OR l.contact_phone = '+' || wa);
  v_chats := contact_clearing_scope.conversations || ARRAY(SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads) AND l.conversation_id IS NOT NULL);
  blocked := CASE
    WHEN EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads) AND l.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.id = ANY (contact_clearing_scope.conversations) AND c.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.leads l JOIN public.conversations c ON c.tenant_id = l.tenant_id AND c.id = l.conversation_id WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads) AND c.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.outbound_messages o WHERE o.tenant_id = p_tenant
                   AND o.conversation_id = ANY (v_chats))
      OR EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads)
                  AND (EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = l.contact_phone)
                    OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = l.contact_phone))) THEN 'patient'
    WHEN EXISTS (SELECT 1 FROM public.complaint_tasks t JOIN public.messages m ON m.tenant_id = t.tenant_id AND m.id = t.message_id
                  WHERE t.tenant_id = p_tenant AND t.state <> 'resolved' AND m.conversation_id = ANY (v_chats)) THEN 'complaint'
    WHEN EXISTS (SELECT 1 FROM public.meta_webhook_receipts r JOIN public.messages m ON m.provider_message_id IN (r.provider_event_id, r.target_message_id)
                  WHERE m.tenant_id = p_tenant AND m.conversation_id = ANY (v_chats) AND r.tenant_id = p_tenant AND r.state = 'received')
      OR EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id = p_tenant AND m.conversation_id = ANY (v_chats)
                  AND m.status = 'queued' AND m.created_at > clock_timestamp() - interval '10 minutes') THEN 'processing' END;
END $function$;--> statement-breakpoint

-- contact_clearing_last. Newest body before this file: 0551_clearing_notice_order.sql:4. Change: the same query in plpgsql, which keeps its plan (as 0378).
CREATE OR REPLACE FUNCTION public.contact_clearing_last(p_tenant uuid, p_leads uuid[], p_conversations uuid[]) RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  -- The last contact of this person. A message of the clinic counts, except the one that tells about the clearing: sent within the day before a recorded notice
  -- (7 days when the person was reached in the end; or the hour after), or, while the person was not told in this round, in the last 7 days (so that the officer has the time to record it). A round starts with
  -- the last contact before those 7 days. "Keep my data" counts from its record.
  WITH n AS (SELECT x.outcome, x.told_at, x.created_at FROM public.contact_clearing_notices x WHERE x.tenant_id = p_tenant AND (x.lead_id = ANY (p_leads) OR x.conversation_id = ANY (p_conversations)
       OR x.conversation_id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))),
  c AS (SELECT k.* FROM public.conversations k WHERE k.tenant_id = p_tenant
       AND (k.id = ANY (p_conversations) OR k.id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))),
  o AS (SELECT q.at, q.at >= clock_timestamp() - interval '7 days' AS fresh
          FROM (SELECT c.last_outbound_at AS at FROM c UNION ALL SELECT m.created_at FROM public.messages m JOIN c ON m.conversation_id = c.id WHERE m.tenant_id = p_tenant AND m.direction = 'out') q
         WHERE NOT EXISTS (SELECT 1 FROM n WHERE n.outcome <> 'keep' AND q.at BETWEEN n.told_at - CASE n.outcome WHEN 'told' THEN interval '7 days' ELSE interval '1 day' END AND n.told_at + interval '1 hour')),
  s AS (SELECT max(x.at) AS at FROM (
    SELECT greatest(c.created_at, c.last_inbound_at, c.stop_requested_at) AS at FROM c
    UNION ALL SELECT o.at FROM o WHERE NOT o.fresh
    UNION ALL SELECT greatest(l.created_at, l.updated_at) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)
    UNION ALL SELECT e.created_at FROM public.lead_events e WHERE e.tenant_id = p_tenant AND e.lead_id = ANY (p_leads)
    UNION ALL SELECT n.created_at FROM n WHERE n.outcome = 'keep') x)
  SELECT greatest(s.at, (SELECT max(o.at) FROM o WHERE o.fresh AND EXISTS (SELECT 1 FROM n WHERE n.outcome = 'told' AND n.told_at >= s.at))) FROM s
  );
END
$$;--> statement-breakpoint

-- lost_patient_rows. Newest body before this file: 0667_desk_undo_search_calls.sql:1661. Change: the local day and the merged record are only worked out for visits of the year asked.
CREATE OR REPLACE FUNCTION public.lost_patient_rows(p_tenant uuid, p_as_of date, p_branch uuid, OUT patient_id uuid, OUT branch_id uuid, OUT day date, OUT visit_id uuid, OUT lost boolean) RETURNS SETOF record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH d AS (SELECT coalesce((public.setting_value_at('SET-22', NULL, ((p_as_of + 1)::timestamp AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch),
                      (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta')) - interval '1 microsecond') ->> 'tidak_datang')::integer, 90) AS days),
  v AS (SELECT public.patient_canonical(p_tenant, x.patient_id) AS cp, x.branch_id, public.tax_local_date(p_tenant, x.checked_in_at, x.branch_id) AS day, x.id, x.checked_in_at FROM public.visits x WHERE x.tenant_id = p_tenant AND x.cancel_reason IS NULL
         -- 0672: the days below are of the branch, never three days away from these, whatever the time zone of the session; the local day is only worked out for visits of the year
         AND x.checked_in_at > p_as_of - interval '12 months 3 days' AND x.checked_in_at < p_as_of + interval '3 days'),
  w AS (SELECT DISTINCT ON (v.cp) v.cp, v.branch_id, v.day, v.id FROM v WHERE v.day > (p_as_of - interval '12 months')::date AND v.day <= p_as_of ORDER BY v.cp, v.day DESC, v.branch_id DESC, v.checked_in_at DESC)
  SELECT w.cp, w.branch_id, w.day, w.id, w.day <= p_as_of - d.days FROM w, d WHERE p_branch IS NULL OR w.branch_id = p_branch
$$;
