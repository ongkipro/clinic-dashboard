-- 0364_row_readers_keep_their_plan: s-speed
-- Measured on the walk clinic copied twenty times (6,400 bills, about three years of one small clinic). Rules, owners, grants, volatility, security and
-- search_path stay; only how the answer is found changes. Expand-only.
-- 1. stock_member_now is asked once per row by the read policies of some sixty tables. Written in SQL and called inside another SQL function it was planned
--    again for every row (0.29 ms); plpgsql keeps the plan (0.02 ms). The three functions that other *_readable functions wrap likewise.
-- 2. package_execution_covered, treatment_item_chain and treatment_visit_units (Ruang asks them hundreds of times): likewise, and covered as two questions.
-- 3. kasir_queue: the open bills are found once for the branch; before, kasir_outstanding was asked for every bill ever issued.
-- 4. Indexes for what these read: bills of a patient, dispensings and SATUSEHAT rows of a visit, starts of a plan item, sessions given back.
CREATE INDEX "invoices_patient_idx" ON "invoices" USING btree ("tenant_id","patient_id","issued_at");--> statement-breakpoint
CREATE INDEX "dispensings_visit_idx" ON "dispensings" USING btree ("tenant_id","visit_id");--> statement-breakpoint
CREATE INDEX "treatment_executions_item_idx" ON "treatment_executions" USING btree ("tenant_id","plan_item_id");--> statement-breakpoint
CREATE INDEX "package_sessions_returned_idx" ON "package_sessions" USING btree ("tenant_id") WHERE cardinality("returned_execution_ids") > 0;--> statement-breakpoint
CREATE INDEX "satusehat_outbox_visit_idx" ON "satusehat_outbox" USING btree ("tenant_id","visit_id");--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_member_now(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN coalesce(p_tenant = public.app_tenant_id() AND EXISTS (
    SELECT 1 FROM public.staff s
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
      JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = public.app_acting_role()
     WHERE s.tenant_id = p_tenant AND s.id = public.app_staff_id()
       AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())), false);
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_readable(p_tenant uuid, p_branch uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN coalesce(public.stock_member_now(p_tenant) AND (
    public.app_role_in(ARRAY['owner','finance','auditor'])
    OR public.app_role_in(ARRAY['manager','fo_cashier']) AND public.app_branch_allowed(p_branch) AND EXISTS (
      SELECT 1 FROM public.staff_branches sb
       WHERE sb.tenant_id = p_tenant AND sb.staff_id = public.app_staff_id() AND sb.role = public.app_acting_role() AND sb.branch_id = p_branch)), false);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_readable(p_tenant uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN coalesce(public.stock_member_now(p_tenant) AND (
    public.app_role_in(ARRAY['owner','finance','auditor'])
    OR public.app_role_in(ARRAY['manager','fo_cashier']) AND EXISTS (
      SELECT 1 FROM public.staff_branches sb
       WHERE sb.tenant_id = p_tenant AND sb.staff_id = public.app_staff_id() AND sb.role = public.app_acting_role()
         AND sb.branch_id = NULLIF(current_setting('app.active_branch_id', true), '')::uuid)), false);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_readable(p_tenant uuid, p_branch uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN coalesce(public.stock_member_now(p_tenant) AND (
    public.app_role_in(ARRAY['owner','admin_pusat','finance','purchasing','auditor'])
    OR public.app_role_in(ARRAY['manager','pharmacist']) AND public.app_branch_allowed(p_branch) AND EXISTS (
      SELECT 1 FROM public.staff_branches sb
       WHERE sb.tenant_id = p_tenant AND sb.staff_id = public.app_staff_id() AND sb.role = public.app_acting_role() AND sb.branch_id = p_branch)), false);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_queue(p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(p_branch);
  b public.branches;
  v_mask boolean := a.role = 'auditor';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND (x.id = a.branch_id OR a.branch_id IS NULL) ORDER BY x.name, x.id LIMIT 1;
  a.branch_id := b.id;
  RETURN jsonb_build_object('now', clock_timestamp(), 'branch', jsonb_build_object('id', b.id, 'name', b.name), 'role', a.role,
    'ready', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1)) j,
               v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND v.selection = 'done'
           -- only the bill of the choice itself hides the visit (invoice_issue's own rule), not its consultation fee or an addition's bill
           AND NOT public.visit_choice_billed(v.tenant_id, v.id)
           AND NOT public.visit_selection_covered(v.tenant_id, v.id) AND NOT public.visit_choice_dropped(v.tenant_id, v.id)
         ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb),
    -- P03: not the visits of 'ready' (their products are on that bill); 'handed': something already left the pharmacy
    'products', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'handed', public.product_unbilled(v.tenant_id, v.id, true),
                 'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1)) j,
               v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND public.product_unbilled(v.tenant_id, v.id, false)
           AND (v.selection <> 'done' OR public.visit_choice_billed(v.tenant_id, v.id) OR public.visit_selection_covered(v.tenant_id, v.id) OR public.visit_choice_dropped(v.tenant_id, v.id))
         ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb),
    'packages', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'item_id', c.item_id, 'bc_id', c.chosen_by, 'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = c.tenant_id AND cv.item_id = c.item_id
                                                   ORDER BY (cv.state = 'active') DESC, cv.version DESC LIMIT 1)) j, c.chosen_at t
          FROM public.visit_package_choices c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id
         WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id AND c.withdrawn_at IS NULL AND v.closed_at IS NULL AND public.visit_package_choice_sale(c) IS NULL
         ORDER BY c.chosen_at LIMIT 200) x), '[]'::jsonb),
    -- T-079 (r1 P1-1): consultation visits that owe the fee (the "Pasien Tidak Membeli" route, 17:341), only with SET-6 set.
    'consultation_due', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'amount', public.consultation_fee_amount(clock_timestamp()),
                 -- why it is early: the package or the choice still has to be billed (either makes the fee fall away), or the examination is not signed
                 'waits', CASE WHEN EXISTS (SELECT 1 FROM public.visit_package_choices c WHERE c.tenant_id = v.tenant_id AND c.visit_id = v.id AND c.withdrawn_at IS NULL) THEN 'package'
                               WHEN v.selection = 'done' AND NOT public.visit_choice_billed(v.tenant_id, v.id) AND NOT public.visit_choice_dropped(v.tenant_id, v.id) OR public.product_unbilled(v.tenant_id, v.id, false) THEN 'bill'
                               WHEN NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'signed') THEN 'unsigned' END) j, v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND public.consultation_fee_amount(clock_timestamp()) IS NOT NULL
           -- every visit whose close asks for the fee (consultation_fee_on_close), signed or not, so that the close never names a bill nobody can make
           AND public.consultation_visit(v.tenant_id, v.id)
           AND NOT EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id)
           AND public.consultation_live_invoice(v.tenant_id, v.id) IS NULL
           AND cardinality(public.consultation_qualifying_lines(v, clock_timestamp())) = 0 AND NOT public.package_on_visit(v.tenant_id, v.id)
         ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb),
    'open', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, v_mask) ORDER BY i.issued_at)
        FROM (SELECT * FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state = 'issued'
                -- kasir_outstanding > 0, read once for the whole branch: a line whose payments (kasir_line_paid) leave something
                AND i.id IN (SELECT l.invoice_id FROM public.invoices o
                               JOIN public.invoice_lines l ON l.tenant_id = o.tenant_id AND l.invoice_id = o.id
                               LEFT JOIN (SELECT p.invoice_line_id, sum(p.amount) AS amount FROM public.payment_allocations p
                                           WHERE p.tenant_id = a.tenant_id AND NOT p.is_simulated AND p.invoice_line_id IS NOT NULL GROUP BY p.invoice_line_id) p ON p.invoice_line_id = l.id
                               LEFT JOIN (SELECT d.applied_line_id, sum(d.amount) AS amount FROM public.booking_deposits d
                                           WHERE d.tenant_id = a.tenant_id AND d.state = 'applied' AND d.applied_line_id IS NOT NULL GROUP BY d.applied_line_id) d ON d.applied_line_id = l.id
                              WHERE o.tenant_id = a.tenant_id AND o.branch_id = a.branch_id AND o.state = 'issued'
                                AND l.line_total - l.cancelled_amount - l.receivable_amount - coalesce(p.amount, 0) - coalesce(d.amount, 0) > 0)
              ORDER BY i.issued_at LIMIT 200) i), '[]'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, v_mask) ORDER BY i.issued_at DESC)
        FROM (SELECT * FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state IN ('issued','void')
                AND i.issued_at >= clock_timestamp() - interval '2 days' AND public.kasir_outstanding(i.tenant_id, i.id) = 0
              ORDER BY i.issued_at DESC LIMIT 50) i), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_execution_covered(p_tenant uuid, p_execution uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.reserved_execution_id = p_execution)
      OR EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND cardinality(s.returned_execution_ids) > 0 AND p_execution = ANY (s.returned_execution_ids))
      -- P06: or linked care, which nothing pays
      OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.visit_free_items f ON f.tenant_id = e.tenant_id AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL
                  WHERE e.tenant_id = p_tenant AND e.id = p_execution);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_item_chain(p_tenant uuid, p_item uuid, OUT items uuid[], OUT services uuid[])
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  WITH RECURSIVE c AS (
    SELECT t.id, t.plan_id, t.request_id, t.catalog_version_id FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item
    UNION ALL
    SELECT o.id, o.plan_id, o.request_id, o.catalog_version_id FROM c JOIN public.plan_items o
        ON o.tenant_id = p_tenant AND o.plan_id = c.plan_id AND o.removed_by_request_id = c.request_id)
  SELECT array_agg(c.id), array_agg(DISTINCT cv.item_id) INTO items, services FROM c JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = c.catalog_version_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_visit_units(p_tenant uuid, p_visit uuid, p_services uuid[], OUT billed numeric, OUT taken numeric, OUT taken_new numeric, OUT lines uuid[], OUT paid_lines uuid[], OUT unpaid numeric)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  WITH l AS (SELECT il.id, il.quantity, il.line_total - il.cancelled_amount - il.receivable_amount - public.kasir_line_paid(il.tenant_id, il.id) <= 0 AS paid
               FROM public.invoices i JOIN public.invoice_lines il ON il.tenant_id = i.tenant_id AND il.invoice_id = i.id
              WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND il.item_id = ANY (p_services)
                AND il.plan_item_id IS NULL AND il.substitution_id IS NULL),
  e AS (SELECT public.treatment_item_units(p_tenant, p_visit, x.plan_item_id) AS units, x.started_at FROM public.treatment_executions x
         WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND public.treatment_billed_service(p_tenant, x.plan_item_id) = ANY (p_services)
           AND (x.state <> 'finished' OR x.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'treatment_execution' AND b.source_id = x.id))
           AND NOT public.package_execution_covered(p_tenant, x.id) AND NOT public.addition_of_visit(p_tenant, p_visit, x.plan_item_id)
           -- its own line, unless that was used up by an earlier start, asked back before this one, or is not paid: then the start took a unit of this visit's bill (treatment_payment_blocker)
           AND NOT EXISTS (SELECT 1 FROM public.treatment_own_line(p_tenant, p_visit, x.plan_item_id) o
                            WHERE o.id IS NOT NULL AND public.kasir_line_paid(p_tenant, o.id) >= o.line_total - o.cancelled_amount
                              AND public.treatment_line_units_at(p_tenant, ARRAY[o.id],
                                    (SELECT coalesce(sum(public.treatment_item_units(p_tenant, y.visit_id, y.plan_item_id)), 0)
                                       FROM public.treatment_item_chain(p_tenant, x.plan_item_id) k JOIN public.treatment_executions y ON y.plan_item_id = ANY (k.items)
                                      WHERE y.tenant_id = p_tenant AND (y.started_at, y.id) < (x.started_at, x.id) AND NOT public.package_execution_covered(p_tenant, y.id)
                                        AND (y.state <> 'finished' OR y.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p_tenant
                                               AND b.source_kind = 'treatment_execution' AND b.source_id = y.id))), x.started_at) >= public.treatment_item_units(p_tenant, p_visit, x.plan_item_id)))
  SELECT (SELECT coalesce(sum(l.quantity), 0) FROM l), (SELECT coalesce(sum(e.units), 0) FROM e),
         (SELECT coalesce(sum(e.units) FILTER (WHERE e.started_at >= public.refund_net_cutover()), 0) FROM e),
         (SELECT coalesce(array_agg(l.id), '{}') FROM l), (SELECT coalesce(array_agg(l.id) FILTER (WHERE l.paid), '{}') FROM l),
         (SELECT coalesce(sum(l.quantity) FILTER (WHERE NOT l.paid), 0) FROM l)
    INTO billed, taken, taken_new, lines, paid_lines, unpaid;
END
$function$;
