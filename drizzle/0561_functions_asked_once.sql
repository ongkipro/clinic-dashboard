-- 0561_functions_asked_once: phang. The cause of 0546 in the other functions under the lock of the clinic (finish a treatment, take a payment, open the room): a function with one answer for the whole
-- statement stood in a filter and was asked again for each row, or each pair of rows, while the planner knew nothing of the tables. (SELECT f(...)) and OFFSET 0: asked once. Same answers.
CREATE OR REPLACE FUNCTION public.commission_execution_sync(p_tenant uuid, p_execution uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  l public.invoice_lines;
  m record;
  c record;
  v_staff uuid;
  v_assistant uuid;
  v_issued timestamptz;
  v_new boolean;
  v_earns boolean;
  v_value bigint := 0;
  v_done numeric;
  v_qty numeric;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  IF e.id IS NULL OR e.state <> 'finished' OR NOT e.counted OR public.package_execution_covered(p_tenant, e.id) THEN
    RETURN;
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = (SELECT public.commission_execution_line(p_tenant, e.id)); -- asked once, not per line of the clinic
  IF l.id IS NULL THEN
    RETURN;
  END IF;
  SELECT i.issued_at, i.issued_at >= public.commission_earned_from() INTO v_issued, v_new FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  v_staff := public.commission_performer_of(p_tenant, e.id);
  v_assistant := public.commission_assistant_of(p_tenant, e.id);
  SELECT * INTO m FROM public.commission_line_money(p_tenant, l.id);
  IF v_new THEN
    SELECT sum(x.qty), sum(x.qty) FILTER (WHERE x.execution_id = e.id) INTO v_done, v_qty FROM public.commission_line_executions(p_tenant, l.id) x;
    -- its share of the price, and of the money kept: money that went back for units not done leaves the done ones whole
    v_value := least(round(m.full_net::numeric * least(v_qty, l.quantity) / l.quantity), round(m.kept_net::numeric * v_qty / v_done))::bigint;
    v_earns := m.settled AND v_value > 0;
  ELSE
    v_earns := public.commission_line_fully_paid(p_tenant, l.id);
  END IF;
  IF v_earns THEN
    PERFORM public.commission_contribution(p_tenant, e.branch_id, v_staff, 'performer', 'treatment_execution', e.id, l.id, v_issued);
    IF v_new THEN
      PERFORM public.commission_contribution(p_tenant, e.branch_id, v_assistant, 'assistant', 'treatment_execution', e.id, l.id, v_issued);
    END IF;
  END IF;
  FOR c IN SELECT cc.id, cc.staff_id, cc.contribution_type, cc.rule_version_id, v.kind, v.fixed_amount FROM public.commission_contributions cc
             JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.source_kind = 'treatment_execution' AND cc.source_id = e.id ORDER BY (cc.staff_id = v_staff), cc.id LOOP
    PERFORM public.commission_settle(p_tenant, c.id,
      CASE WHEN NOT v_earns OR c.staff_id IS DISTINCT FROM CASE c.contribution_type WHEN 'assistant' THEN v_assistant ELSE v_staff END THEN 0
           WHEN c.contribution_type = 'assistant' THEN least(c.fixed_amount, v_value) -- on top of the performer's
           WHEN v_new THEN public.commission_performer_amount(p_tenant, c.rule_version_id, v_value, public.commission_line_sales(p_tenant, l.id), m.kept_net)
           WHEN c.kind = 'fixed' THEN c.fixed_amount ELSE 0 END,
      CASE WHEN c.kind = 'percent' THEN v_value ELSE 0 END, p_cause, p_fact_kind, p_fact, 'execution', e.id);
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_line_executions(p_tenant uuid, p_line uuid) RETURNS TABLE (execution_id uuid, qty numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.id, CASE WHEN l.plan_item_id IS NOT NULL THEN l.quantity ELSE t.qty END::numeric
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
    CROSS JOIN LATERAL (SELECT x.* FROM public.treatment_executions x WHERE x.tenant_id = i.tenant_id AND x.visit_id = i.visit_id AND x.state = 'finished' AND x.counted OFFSET 0) e -- OFFSET 0: the treatments of this visit first, then the two questions about each
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
   WHERE l.tenant_id = p_tenant AND l.id = p_line AND NOT i.consultation AND public.commission_execution_line(e.tenant_id, e.id) = l.id
     AND NOT public.package_execution_covered(e.tenant_id, e.id)
   ORDER BY e.id
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.interval_last_on(p_tenant uuid, p_patient uuid, p_item uuid, p_not uuid) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT max((e.finished_at AT TIME ZONE b.timezone)::date)
    FROM public.visits v
    JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND e.id IS DISTINCT FROM p_not AND v.id IS DISTINCT FROM p_not
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id AND cv.item_id = p_item
    JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
   WHERE v.tenant_id = p_tenant AND v.patient_id = ANY ((SELECT public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))::uuid[])
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.interval_early_here(p_tenant uuid, p_branch uuid, p_patient uuid, p_item uuid, p_on date, p_not uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('days', p_on - l.d, 'min_days', r.min_days, 'last_on', l.d, 'from', l.d + r.min_days, 'rule_id', r.id)
    FROM public.interval_rule_here(p_tenant, p_branch, p_item, p_on) r, (SELECT public.interval_last_on(p_tenant, p_patient, p_item, p_not) AS d OFFSET 0) l
   WHERE r.min_days IS NOT NULL AND l.d IS NOT NULL AND p_on >= l.d AND p_on < l.d + r.min_days
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pair_early_here(p_tenant uuid, p_branch uuid, p_patient uuid, p_item uuid, p_on date, p_not uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('name', q.name, 'days', p_on - q.d, 'min_days', q.n, 'last_on', q.d, 'from', q.d + q.n, 'rule_id', q.rule_id)
    FROM (SELECT x.name, x.d, k.id AS rule_id, (k.pairs ->> (public.pair_kind((public.interval_rule_here(p_tenant, p_branch, x.item_id, p_on)).sort) || '>' || t.kind))::integer AS n
            FROM (SELECT public.pair_kind((public.interval_rule_here(p_tenant, p_branch, p_item, p_on)).sort) AS kind) t
            CROSS JOIN LATERAL public.pair_rules_here(p_tenant, p_branch, p_on) k
            CROSS JOIN LATERAL (
              SELECT cv.item_id, (array_agg(cv.name ORDER BY e.finished_at DESC, e.id DESC))[1] AS name, max((e.finished_at AT TIME ZONE b.timezone)::date) AS d
                FROM public.visits v
                JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND e.id IS DISTINCT FROM p_not AND v.id IS DISTINCT FROM p_not
                JOIN public.plan_items i ON i.tenant_id = e.tenant_id AND i.id = e.plan_item_id
                JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id AND cv.item_id <> p_item
                JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
               WHERE v.tenant_id = p_tenant AND v.patient_id = ANY ((SELECT public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))::uuid[])
               GROUP BY cv.item_id) x
           WHERE t.kind IS NOT NULL AND k.id IS NOT NULL) q
   WHERE q.n IS NOT NULL AND p_on >= q.d AND p_on < q.d + q.n
   ORDER BY q.d + q.n DESC, q.d DESC, q.name LIMIT 1
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.interval_visit(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'adopted', EXISTS (SELECT 1 FROM public.clinical_values_adopted x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id),
    'early', coalesce((SELECT jsonb_object_agg(t.id, x.j - 'rule_id')
       FROM (SELECT t.id, cv.item_id FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
               JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
              WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))::uuid[])
                AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id) OFFSET 0) t -- this patient's items first
       CROSS JOIN LATERAL (SELECT public.interval_early_here(v.tenant_id, v.branch_id, v.patient_id, t.item_id, v_today, v.id) AS j) x
      WHERE x.j IS NOT NULL), '{}'::jsonb),
    'pairs', coalesce((SELECT jsonb_object_agg(t.id, x.j - 'rule_id')
       FROM (SELECT t.id, cv.item_id FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
               JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
              WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))::uuid[])
                AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id) OFFSET 0) t -- this patient's items first
       CROSS JOIN LATERAL (SELECT public.pair_early_here(v.tenant_id, v.branch_id, v.patient_id, t.item_id, v_today, v.id) AS j) x
      WHERE x.j IS NOT NULL), '{}'::jsonb),
    'skin', (SELECT jsonb_build_object('name', cv.name, 'on', (e.finished_at AT TIME ZONE b.timezone)::date)
       FROM public.visits w JOIN public.treatment_executions e ON e.tenant_id = w.tenant_id AND e.visit_id = w.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND w.id <> v.id
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
      WHERE w.tenant_id = v.tenant_id AND w.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))::uuid[])
        AND cv.category IN ('peeling_chemical','laser_ablative','laser_non_ablative','microneedling') ORDER BY e.finished_at DESC, e.id LIMIT 1),
    'reasons', coalesce((SELECT jsonb_object_agg(e.plan_item_id, jsonb_build_object('reason', r.reason, 'days', r.days, 'last_on', r.last_on,
         'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.written_by)))
       FROM public.treatment_interval_reasons r JOIN public.treatment_executions e ON e.tenant_id = r.tenant_id AND e.id = r.execution_id WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id), '{}'::jsonb),
    'controls', coalesce((SELECT jsonb_object_agg(e.plan_item_id, m.days) FROM public.treatment_executions e
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
       CROSS JOIN LATERAL (SELECT jsonb_agg((e.finished_at AT TIME ZONE b.timezone)::date + (x ->> 'day')::integer ORDER BY (x ->> 'day')::integer) AS days
          FROM public.interval_rule_here(e.tenant_id, e.branch_id, cv.item_id, (e.finished_at AT TIME ZONE b.timezone)::date) r, jsonb_array_elements(r.moments) x WHERE x ->> 'by' = 'kontrol') m
      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND m.days IS NOT NULL), '{}'::jsonb),
    -- the finished filler treatments: each gets a card for the patient (rulebook 118)
    'filler', coalesce((SELECT jsonb_agg(e.plan_item_id ORDER BY e.finished_at, e.id) FROM public.treatment_executions e
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND cv.category = 'filler'), '[]'::jsonb));
END
$$;
