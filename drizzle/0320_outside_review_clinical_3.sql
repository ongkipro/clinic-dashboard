-- 0320_outside_review_clinical_3: r-clinical
-- Second look of the outside review (24 Dec 2026): repairs of the functions 0298 and 0303 had changed, and of the release before payment.

-- 1. New, internal: the units of these lines that were still paid at p_at, less p_taken. Money asked back by then counts as gone, also while
--    the refund still waits; money back for a treatment already given does not (that treatment is in p_taken).
CREATE FUNCTION public.treatment_line_units_at(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamptz) RETURNS numeric
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(CASE WHEN l.line_total = 0 THEN l.quantity ELSE ceil(greatest(0, l.line_total - l.cancelled_amount - r.back)::numeric * l.quantity / l.line_total) END), 0) - p_taken
    FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(f.amount), 0) AS back FROM public.refunds f
                        WHERE f.tenant_id = l.tenant_id AND f.invoice_line_id = l.id AND NOT f.delivered AND f.state IN ('requested','approved','paid') AND f.requested_at <= p_at) r
   WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)
$$;
REVOKE ALL ON FUNCTION public.treatment_line_units_at(uuid, uuid[], numeric, timestamptz) FROM PUBLIC;
--> statement-breakpoint
-- 2. treatment_visit_units (0298): the own bill of an item holds one start per unit, and none once its money was asked back.
CREATE OR REPLACE FUNCTION public.treatment_visit_units(p_tenant uuid, p_visit uuid, p_services uuid[],
                                             OUT billed numeric, OUT taken numeric, OUT taken_new numeric, OUT lines uuid[], OUT paid_lines uuid[], OUT unpaid numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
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
$$;
--> statement-breakpoint
-- 3. treatment_units_left (0298): a unit is lent once, also when the lender has another bill open or the borrower had its own money back,
--    and a new treatment does not use what an earlier visit holds for its own plan.
CREATE OR REPLACE FUNCTION public.treatment_units_left(v public.visits, p_item uuid, p_mode text) RETURNS numeric
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k record;
  o record;
  w record;
  u record;
  v_left numeric := 0;
  v_early numeric := 0;
  v_late numeric := 0;
  v_others numeric;
  v_took numeric;
  v_related boolean;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(v.tenant_id, p_item);
  SELECT * INTO o FROM public.treatment_visit_units(v.tenant_id, v.id, k.services);
  FOR w IN SELECT DISTINCT x.id, x.checked_in_at < v.checked_in_at AS early FROM public.examinations e JOIN public.visits x ON x.tenant_id = e.tenant_id AND x.id = e.visit_id
            WHERE e.tenant_id = v.tenant_id AND x.id <> v.id
              AND e.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) LOOP
    SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, k.services);
    -- only an earlier visit lends a paid unit: a later one, open at another branch, would spend it a second time
    -- an unpaid line lends nothing to another visit, nor does it free a unit that visit has used (0320)
    v_left := v_left + CASE WHEN w.early OR p_mode = 'billed' THEN 1 ELSE 0 END * greatest(0, CASE WHEN p_mode = 'billed' THEN u.billed - u.unpaid - u.taken
                                        ELSE public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', p_mode = 'free') END);
    -- what that visit took beyond its own bill, as that bill stood at its last start
    v_took := greatest(0, CASE WHEN p_mode = 'billed' THEN u.taken_new - u.billed
                               ELSE 0 - public.treatment_line_units_at(v.tenant_id, u.lines, u.taken_new, (SELECT coalesce(max(e.started_at), 'infinity') FROM public.treatment_executions e
                                                                                                            WHERE e.tenant_id = v.tenant_id AND e.visit_id = w.id)) END);
    IF w.early THEN
      v_early := v_early + v_took;
    ELSE
      v_late := v_late + v_took;
    END IF;
  END LOOP;
  v_others := greatest(0, v_left - v_early) - v_late;
  v_related := NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (k.items) AND e.visit_id <> v.id
                             AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id
                                    AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)))
    AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.examinations e ON e.tenant_id = t.tenant_id AND e.id = t.examination_id
                  WHERE t.tenant_id = v.tenant_id AND t.id = ANY (k.items) AND e.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = ANY (k.items) AND s.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (k.items) AND e.visit_id <> v.id));
  IF NOT v_related THEN -- its own bill only, less this visit's treatments of an earlier plan, which an earlier bill holds
    o.taken := greatest(0, o.taken - least(greatest(0, v_others),
      (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0) FROM public.treatment_executions e
        WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND public.treatment_billed_service(e.tenant_id, e.plan_item_id) = ANY (k.services)
          AND (EXISTS (SELECT 1 FROM public.treatment_item_chain(e.tenant_id, e.plan_item_id) c JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = ANY (c.items)
                         JOIN public.examinations x ON x.tenant_id = t.tenant_id AND x.id = t.examination_id WHERE x.visit_id <> v.id)
               OR EXISTS (SELECT 1 FROM public.treatment_item_chain(e.tenant_id, e.plan_item_id) c JOIN public.selection_items s ON s.tenant_id = e.tenant_id AND s.plan_item_id = ANY (c.items)
                           WHERE s.visit_id <> v.id)))));
    v_others := least(0, v_others);
  END IF;
  RETURN v_others + CASE WHEN p_mode = 'billed' THEN o.billed - o.taken ELSE public.line_units_left(v.tenant_id, o.lines, o.taken, 'infinity', p_mode = 'free') END;
END
$$;
--> statement-breakpoint
-- 4. dispensing_release and its options (0232): only for a medicine of the visit; before, a pick-up was "released" and stayed blocked.
CREATE OR REPLACE FUNCTION public.dispensing_release(p_key text, p_dispensing uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','doctor']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_kind text := p ->> 'kind';
  v_reason text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_complaint uuid;
  v_incident uuid;
  v_cluster uuid[];
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'reason' - 'complaint_id' - 'incident_id' <> '{}'::jsonb OR v_kind IS NULL OR v_kind NOT IN ('safety','complaint')
     OR v_reason IS NOT NULL AND length(v_reason) NOT BETWEEN 3 AND 300 OR v_kind = 'safety' AND (v_reason IS NULL OR p ? 'complaint_id' OR p ? 'incident_id')
     OR v_kind = 'complaint' AND (p ? 'complaint_id') = (p ? 'incident_id')
     OR coalesce(p ->> 'complaint_id', p ->> 'incident_id', '00000000-0000-0000-0000-000000000000') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release' USING ERRCODE = '22023';
  END IF;
  IF d.prescription_item_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release_medicine_only' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  IF d.visit_id IS NULL THEN -- 0320: a pick-up or a later part has its own bill; only its payment lets it go (dispensing_blocker)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: release_visit_only' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF d.queued_at < public.product_gate_from() THEN -- the older rule: nothing holds it for its bill
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: release_not_needed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_released' USING ERRCODE = '55000';
  END IF;
  IF v_kind = 'complaint' THEN
    v_cluster := public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id));
    SELECT c.id INTO v_complaint FROM public.complaint_tasks c WHERE c.tenant_id = d.tenant_id AND c.branch_id = d.branch_id AND c.id = (p ->> 'complaint_id')::uuid
       AND c.kind = 'klinis' AND c.patient_id = ANY (v_cluster);
    SELECT c.id INTO v_incident FROM public.clinical_incidents c WHERE c.tenant_id = d.tenant_id AND c.branch_id = d.branch_id AND c.id = (p ->> 'incident_id')::uuid
       AND c.patient_id = ANY (v_cluster);
    IF v_complaint IS NULL AND v_incident IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.product_units_open(d) < ceil(d.quantity) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.dispensing_releases (tenant_id, branch_id, dispensing_id, kind, reason, complaint_id, incident_id, command_key, released_by, released_as)
    VALUES (d.tenant_id, d.branch_id, d.id, v_kind, v_reason, v_complaint, v_incident, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a release with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.product_declines SET ended = 'released', ended_by = a.staff_id, ended_as = a.role, ended_at = clock_timestamp()
   WHERE tenant_id = d.tenant_id AND dispensing_id = d.id AND ended_at IS NULL;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_released');
  RETURN v_id;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dispensing_release_options(p_dispensing uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor']);
  d public.dispensings;
  v_cluster uuid[];
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF d.id IS NULL OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.prescription_item_id IS NULL OR d.visit_id IS NULL OR d.state NOT IN ('queued','prepared') OR d.queued_at < public.product_gate_from()
     OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.closed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id) THEN
    RETURN NULL;
  END IF;
  v_cluster := public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id));
  PERFORM public.audit_append('clinical_read', 'dispensing', d.id, 'success', 'release_options_viewed');
  RETURN jsonb_build_object('billed', public.product_units_open(d) < ceil(d.quantity),
    'complaints', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'triage', x.triage) ORDER BY x.created_at DESC)
                              FROM (SELECT * FROM public.complaint_tasks c WHERE c.tenant_id = d.tenant_id AND c.branch_id = d.branch_id AND c.kind = 'klinis' AND c.patient_id = ANY (v_cluster)
                                     ORDER BY c.created_at DESC LIMIT 20) x), '[]'::jsonb),
    'incidents', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.occurred_at, 'classification', x.classification) ORDER BY x.occurred_at DESC)
                             FROM (SELECT * FROM public.clinical_incidents c WHERE c.tenant_id = d.tenant_id AND c.branch_id = d.branch_id AND c.patient_id = ANY (v_cluster)
                                    ORDER BY c.occurred_at DESC LIMIT 20) x), '[]'::jsonb));
END
$$;
--> statement-breakpoint
-- 5. dispensing_split (0298): the limit of parts.
CREATE OR REPLACE FUNCTION public.dispensing_split(p_key text, p_dispensing uuid, p_quantity numeric) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  pi public.prescription_items;
  s record;
  v_line uuid;
  v_block text;
  v_done integer;
  v_limit integer;
  v_rest uuid;
  v_days integer;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR p_quantity <> trunc(p_quantity) OR d.quantity <> trunc(d.quantity) OR NOT (p_quantity > 0 AND p_quantity < d.quantity) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: split_quantity' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  IF (public.dispensing_compounding(d)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_made' USING ERRCODE = '55000';
  END IF;
  v_line := coalesce(d.invoice_line_id, public.dispensing_exact_line(d));
  IF d.prescription_item_id IS NOT NULL THEN
    SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
    SELECT * INTO s FROM public.prescription_item_state(pi);
    v_done := s.parts; v_limit := s.part_limit;
  ELSE
    SELECT count(*) INTO v_done FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND x.invoice_line_id = v_line;
    v_done := v_done + CASE WHEN d.part > 1 AND NOT EXISTS (SELECT 1 FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = v_line AND x.part = 1) THEN 1 ELSE 0 END;
    v_limit := coalesce((public.setting_value_at('SET-48', NULL, clock_timestamp()) ->> 'sebagian')::integer, 4);
  END IF;
  -- the parts that still wait count too: this one is counted below
  v_done := v_done + (SELECT count(*) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.id <> d.id AND x.state IN ('queued','prepared')
                         AND (x.invoice_line_id = v_line OR x.prescription_item_id = d.prescription_item_id));
  -- 0320: and what a split before the bill left on the prescription is one more to come
  IF d.prescription_item_id IS NOT NULL AND v_line IS NOT NULL THEN
    IF (SELECT sum(x.quantity) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.prescription_item_id = d.prescription_item_id AND x.state IN ('queued','prepared')) < s.left_qty THEN
      v_done := v_done + 1;
    END IF;
  END IF;
  -- this part and at least one more after it
  IF v_done + 2 > v_limit THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_part' USING ERRCODE = '55000';
  END IF;
  v_days := ceil(d.supply_days * p_quantity / d.quantity);
  IF v_line IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_taken' USING ERRCODE = '55000';
    ELSIF d.prescription_item_id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_after_payment' USING ERRCODE = '55000';
    END IF;
    IF d.prescription_item_id IS NULL OR public.product_units_open(d) < d.quantity THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_not_possible' USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
  ELSE
    v_block := public.dispensing_blocker(d);
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, prescription_item_id, stock_item_id, quantity, external_use, supply_days, part, queued_at)
    SELECT d.tenant_id, d.branch_id, NULL, i.patient_id, l.id, d.prescription_item_id, d.stock_item_id, d.quantity - p_quantity, d.external_use, CASE WHEN d.supply_days IS NOT NULL THEN greatest(1, d.supply_days - v_days) END,
           1 + coalesce((SELECT max(x.part) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = l.id), 1),
           d.queued_at -- the rules of the day it was asked for
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE l.tenant_id = d.tenant_id AND l.id = v_line
    RETURNING id INTO v_rest;
  END IF;
  BEGIN
    INSERT INTO public.dispensing_splits (tenant_id, branch_id, dispensing_id, rest_dispensing_id, quantity_before, quantity_now, command_key, by, "as")
    VALUES (d.tenant_id, d.branch_id, d.id, v_rest, d.quantity, p_quantity, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_split');
  RETURN v_id;
END
$$;
--> statement-breakpoint
-- 6. prescription_item_state (0303): a product the patient does not take waits for no paid unit.
CREATE OR REPLACE FUNCTION public.prescription_item_state(pi public.prescription_items, OUT handed numeric, OUT round_no integer, OUT kind text, OUT left_qty numeric, OUT parts integer,
  OUT part_limit integer, OUT normal_from date, OUT last_at timestamptz, OUT blocker text) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rx public.prescriptions;
  v_in numeric;
  v_pct integer;
  x record;
BEGIN
  SELECT * INTO rx FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id;
  part_limit := coalesce((rx.set48_snapshot ->> 'sebagian')::integer, 4);
  v_pct := coalesce((rx.set48_snapshot ->> 'jeda')::integer, 75);
  SELECT coalesce(sum(d.quantity), 0), max(d.handed_at) INTO handed, last_at FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed';
  round_no := floor(handed / pi.quantity);
  v_in := handed - round_no * pi.quantity;
  kind := CASE WHEN v_in > 0 OR handed = 0 THEN 'rest' ELSE 'repeat' END;
  left_qty := CASE WHEN handed >= pi.quantity * (pi.repeats + 1) THEN 0 ELSE pi.quantity - v_in END;
  SELECT count(*) INTO parts FROM (SELECT sum(d.quantity) OVER (ORDER BY d.handed_at, d.id) AS upto FROM public.dispensings d
                                    WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed') y WHERE y.upto > round_no * pi.quantity;
  IF kind = 'repeat' AND left_qty > 0 THEN
    -- the last full round: counted from its first hand-over over all its days, and never before 75% of the last part
    SELECT min(y.day) AS first_day, max(y.day) AS last_day, sum(y.supply_days) AS days, (array_agg(y.supply_days ORDER BY y.handed_at DESC, y.id DESC))[1] AS last_days INTO x
      FROM (SELECT d.id, d.handed_at, d.supply_days, public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at) AS day, sum(d.quantity) OVER (ORDER BY d.handed_at, d.id) AS upto
              FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed') y WHERE y.upto > (round_no - 1) * pi.quantity;
    normal_from := greatest(x.first_day + ceil(x.days * v_pct / 100.0)::integer, x.last_day + ceil(x.last_days * v_pct / 100.0)::integer);
  END IF;
  blocker := CASE WHEN rx.state <> 'signed' OR pi.removed_at IS NOT NULL THEN 'prescription_unsigned'
                  WHEN EXISTS (SELECT 1 FROM public.prescription_copies c WHERE c.tenant_id = rx.tenant_id AND c.prescription_id = rx.id AND c.purpose = 'beli_lain') THEN 'copy_closed'
                  WHEN left_qty <= 0 THEN 'all_taken'
                  WHEN rx.valid_until <= clock_timestamp() THEN 'prescription_expired'
                  WHEN EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state = 'doctor') THEN 'ask_doctor'
                  WHEN EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state IN ('queued','prepared'))
                    OR EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state = 'waiting') THEN 'still_waiting'
                  WHEN EXISTS (SELECT 1 FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = coalesce(d.invoice_line_id, public.dispensing_exact_line(d))
                                 JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                                WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'cancelled'
                                  AND (public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity')).units_left > 0)
                    -- 0303: or on a line that bills the medicine without naming its hand-over: units nobody else still waits for
                    OR EXISTS (SELECT 1 FROM public.dispensings d JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued' AND NOT i.consultation
                                 JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.dispensing_id IS NULL AND l.selection_item_id IS NULL
                                WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'cancelled' AND public.dispensing_billed_by(d, l)
                                  AND (public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity')).units_left
                                      > (SELECT coalesce(sum(ceil(o.quantity)), 0) FROM public.dispensings o
                                          WHERE o.tenant_id = d.tenant_id AND o.visit_id = d.visit_id AND o.state IN ('queued','prepared') AND public.dispensing_billed_by(o, l)
                                            AND NOT EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = o.tenant_id AND n.dispensing_id = o.id AND n.ended_at IS NULL))) THEN 'refund_first'
                  WHEN left_qty <> trunc(left_qty) THEN 'broken_quantity' END;
END
$$;
--> statement-breakpoint
-- 7. exam_cautions (0218): "tidak ada alergi" typed by hand warns nobody either.
CREATE OR REPLACE FUNCTION public.exam_cautions(p_tenant uuid, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('fact_id', x.id, 'kind', x.kind, 'value', x.value, 'provenance', x.provenance, 'sent_at', x.sent_at)
         || CASE WHEN x.w_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('verified_at', x.verified_at, 'decision', x.decision) END
         || CASE WHEN x.author_role IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reported_as', x.author_role) END
         ORDER BY x.sent_at DESC, x.id DESC), '[]'::jsonb)
    FROM (SELECT DISTINCT ON (lower(y.value)) y.*
            FROM (SELECT f.id, f.kind, f.author_role,
                         CASE WHEN w.id IS NULL THEN f.value ELSE coalesce(w.corrected_value, f.value) END AS value,
                         CASE WHEN w.id IS NULL THEN f.provenance ELSE w.provenance END AS provenance,
                         coalesce(i.sent_at, f.created_at) AS sent_at, w.id AS w_id, w.verified_at, w.decision
                    FROM public.intake_facts f
                    LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
                    LEFT JOIN LATERAL (SELECT x.* FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id
                                        ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
                   WHERE f.tenant_id = p_tenant AND f.kind = 'allergy' AND (i.id IS NOT NULL AND f.provenance = 'bc_captured_unverified' OR f.provenance = 'staff_reported')
                     AND f.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))) y
           WHERE lower(btrim(y.value)) NOT IN ('tidak ada alergi','tidak tahu')
           ORDER BY lower(y.value), (y.w_id IS NOT NULL) DESC, y.sent_at DESC, y.id DESC) x
$$;
--> statement-breakpoint
-- 8. complaint_triage (0303): a level changed by somebody else is always said, else the note of the second doctor was lost without a word.
CREATE OR REPLACE FUNCTION public.complaint_triage(p_task uuid, p_triage text, p_note text, p_seen text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  v_now text;
BEGIN
  SELECT x.triage INTO v_now FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task FOR UPDATE;
  -- first the command with its own checks: who may not see the complaint learns nothing from the level
  PERFORM public.complaint_triage(p_task, p_triage, p_note);
  IF v_now IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: triage_changed' USING ERRCODE = '55000';
  END IF;
END
$$;
--> statement-breakpoint
-- 9. incident_treated_by (0227): also who treated according to the corrected record.
CREATE OR REPLACE FUNCTION public.incident_treated_by(p_tenant uuid, p_visit uuid, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND p_staff IN (e.performer_staff_id, e.assisting_staff_id, e.supervisor_staff_id, public.treatment_performer_of(e.tenant_id, e.id)))
      OR EXISTS (SELECT 1 FROM public.examinations x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND p_staff IN (x.author_id, x.signed_by)), false)
$$;
--> statement-breakpoint
-- 10. incident_report_line_step (0227): the pharmacist sends the reports about medicine, cosmetics and devices, not those of the facility head.
CREATE OR REPLACE FUNCTION public.incident_report_line_step(p_incident uuid, p_line uuid, p_step text, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.incident_report_line_actor(p_incident);
  l public.clinical_incident_reports;
  v_on date;
BEGIN
  SELECT * INTO l FROM public.clinical_incident_reports x WHERE x.tenant_id = (a.i).tenant_id AND x.incident_id = (a.i).id AND x.id = p_line FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: report not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role = 'pharmacist' AND l.channel NOT IN ('bpom_obat','bpom_kosmetik','kemenkes_alat') AND l.added_by <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the facility head sends this report' USING ERRCODE = '42501';
  END IF;
  IF l.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_withdrawn' USING ERRCODE = '55000';
  END IF;
  IF p_step = 'send' THEN
    IF l.sent_on IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_sent' USING ERRCODE = '55000';
    END IF;
    v_on := public.safety_date(p, 'sent_on');
    IF v_on > public.safety_today(l.tenant_id, l.branch_id) OR v_on < ((a.i).occurred_at AT TIME ZONE 'Asia/Jakarta')::date - 1 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: sent_on' USING ERRCODE = '22023';
    END IF;
    UPDATE public.clinical_incident_reports SET sent_on = v_on, sent_by = a.staff_id, sent_as = a.role, reference = public.safety_text(p, 'reference', 1, 120, false) WHERE tenant_id = l.tenant_id AND id = l.id;
  ELSIF p_step = 'number' THEN
    IF l.sent_on IS NULL OR l.reference IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_number' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incident_reports SET reference = public.safety_text(p, 'reference', 1, 120, true) WHERE tenant_id = l.tenant_id AND id = l.id;
  ELSIF p_step = 'withdraw' THEN
    IF l.sent_on IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_sent' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incident_reports SET withdrawn_at = clock_timestamp(), withdrawn_by = a.staff_id, withdraw_reason = public.safety_text(p, 'reason', 3, 500, true) WHERE tenant_id = l.tenant_id AND id = l.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: step' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.clinical_incident_events (tenant_id, branch_id, incident_id, kind, actor_id, actor_role)
  VALUES (l.tenant_id, l.branch_id, l.incident_id, CASE p_step WHEN 'withdraw' THEN 'report_withdrawn' ELSE 'report_sent' END, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'clinical_incident', l.incident_id, 'success', 'incident_report_' || p_step);
END
$$;
--> statement-breakpoint
-- 11. incident_masked and incident_print (0227): the paper for outside also hides the record numbers of merged files, the patient of the complaint,
--     the performer of the corrected record, who closed it, and telephone numbers written with brackets.
CREATE OR REPLACE FUNCTION public.incident_masked(p_text text, p_names text[], p_mrn text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w text;
BEGIN
  p_text := regexp_replace(p_text, '[[:alnum:]._%+-]+@[[:alnum:].-]+', '[disamarkan]', 'g');
  p_text := regexp_replace(p_text, '(\+62|\m62|\m0)[ ().-]*8([ ().-]*\d){7,11}\M|\(0\d{2,3}\)[ .-]*\d([ .-]*\d){4,7}\M|\m\d{16}\M', '[disamarkan]', 'g');
  IF p_mrn IS NOT NULL THEN
    p_text := regexp_replace(p_text, regexp_replace(p_mrn, '([^[:alnum:]])', '\\\1', 'g'), '[disamarkan]', 'gi');
  END IF;
  FOR w IN SELECT x FROM (SELECT DISTINCT btrim(regexp_replace(n, '[^[:alnum:]]+', ' ', 'g')) x FROM unnest(p_names) n) y WHERE x ~ ' ' ORDER BY length(x) DESC LOOP
    p_text := regexp_replace(p_text, '\m' || replace(w, ' ', '[^[:alnum:]]+') || '\M', '[disamarkan]', 'gi');
  END LOOP;
  FOR w IN SELECT DISTINCT x FROM unnest(p_names) n CROSS JOIN LATERAL regexp_split_to_table(n, '[^[:alnum:]]+') x WHERE length(x) >= 2 LOOP
    p_text := CASE WHEN length(w) > 2 THEN regexp_replace(p_text, '\m' || w || '\M', '[disamarkan]', 'gi')
                   ELSE regexp_replace(p_text, '\m(' || initcap(w) || '|' || upper(w) || ')\M', '[disamarkan]', 'g') END;
  END LOOP;
  RETURN regexp_replace(p_text, '(\[disamarkan\])([[:space:].,]*\[disamarkan\])+', '[disamarkan]', 'g');
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.incident_print(p_incident uuid, p_outside boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['facility_head','owner','auditor']);
  i public.clinical_incidents;
  v jsonb;
  v_names text[];
  k text;
  v_mrn text;
  v_patients uuid[];
BEGIN
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = a.tenant_id AND x.id = p_incident;
  IF NOT FOUND OR NOT public.app_branch_allowed(i.branch_id) OR a.role = 'facility_head' AND a.branch_id IS DISTINCT FROM i.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'clinical_incident', i.id, 'success', CASE WHEN p_outside THEN 'incident_print_outside' ELSE 'incident_print' END);
  v := public.incident_json(i, true, NOT coalesce(p_outside, true) AND a.role = 'facility_head') || jsonb_build_object('outside', coalesce(p_outside, true),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id), 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'reports', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('channel', l.channel, 'recipient', l.recipient, 'due_on', l.due_on, 'batch_no', l.batch_no, 'sent_on', l.sent_on, 'reference', l.reference)) ORDER BY l.added_at, l.id)
      FROM public.clinical_incident_reports l WHERE l.tenant_id = i.tenant_id AND l.incident_id = i.id AND l.withdrawn_at IS NULL), '[]'::jsonb));
  IF coalesce(p_outside, true) THEN
    v_patients := public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id,
      coalesce(i.patient_id, (SELECT c.patient_id FROM public.complaint_tasks c WHERE c.tenant_id = i.tenant_id AND c.id = i.complaint_id))));
    SELECT array_agg(n) INTO v_names FROM (
      SELECT p.full_name AS n FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (v_patients)
      UNION SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND (s.id IN (i.reported_by, i.officer_id, i.closed_by) OR EXISTS (
        SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = i.tenant_id AND e.visit_id = i.visit_id AND s.id IN (e.performer_staff_id, e.assisting_staff_id, e.supervisor_staff_id, public.treatment_performer_of(e.tenant_id, e.id)))
        OR EXISTS (SELECT 1 FROM public.examinations m WHERE m.tenant_id = i.tenant_id AND m.visit_id = i.visit_id AND s.id IN (m.author_id, m.signed_by)))
      UNION SELECT i.reviewer_name) x WHERE n IS NOT NULL;
    FOREACH k IN ARRAY ARRAY['summary','immediate_response','investigation','root_cause','corrective_action'] LOOP
      IF v ? k THEN
        FOR v_mrn IN SELECT p.mrn FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (v_patients) UNION ALL SELECT NULL LOOP
          v := jsonb_set(v, ARRAY[k], to_jsonb(public.incident_masked(v ->> k, v_names, v_mrn)));
        END LOOP;
      END IF;
    END LOOP;
    v := v - ARRAY['reported_name','officer_name','reviewer_name','patient_id','patient_name','patient_mrn','complaint_id','mine','printed_by'];
  END IF;
  RETURN v;
END
$$;
--> statement-breakpoint
-- 12. treatment_room_list and treatment_get (0238): the performer of the corrected record.
CREATE OR REPLACE FUNCTION public.treatment_room_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  b public.branches;
  v_today date;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  IF NOT FOUND OR NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := v_today::timestamp AT TIME ZONE b.timezone;
  v_hi := (v_today + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN jsonb_build_object('now', clock_timestamp(), 'today', v_today, 'branch_name', b.name, 'visits', coalesce((
    SELECT jsonb_agg(x.j ORDER BY x.checked_in_at, x.id) FROM (
      SELECT v.id, v.checked_in_at, jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
               'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'blocker', v.blocker,
               'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                           'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing),
               'room', coalesce(
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.treatment_executions e JOIN public.rooms r ON r.tenant_id = e.tenant_id AND r.id = e.room_id
                   WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id ORDER BY e.started_at DESC LIMIT 1),
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.id = vr.room_id), -- 0238
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.resource_reservations rr JOIN public.rooms r ON r.tenant_id = rr.tenant_id AND r.id = rr.resource_id
                   WHERE v.appointment_id IS NOT NULL AND rr.tenant_id = v.tenant_id AND rr.appointment_id = v.appointment_id AND rr.kind = 'room' AND r.kind = 'treatment'
                   ORDER BY rr.active DESC, rr.id LIMIT 1)),
               'taken_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = vr.staff_id),
               -- "Tugas saya": who treats, assists or supervises, who was set for the patient, or who is booked for the appointment
               'mine', coalesce(vr.staff_id = a.staff_id, false)
                 OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), e.assisting_staff_id, e.supervisor_staff_id))
                 OR vr.staff_id IS NULL AND v.appointment_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id AND ap.performer_staff_id = a.staff_id),
               'items', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage,
                          'execution', (SELECT jsonb_build_object('id', e.id, 'state', e.state, 'stage', e.stage, 'stage_started_at', e.stage_started_at,
                                                                  'paused_at', e.paused_at, 'outcome', e.outcome)
                                          FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
                          ORDER BY t.stage, cv.name, t.id)
                   FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                  WHERE t.tenant_id = v.tenant_id AND t.id IN ( -- 0187: the two sources by their own index; one OR read every plan item
                          SELECT q.id FROM public.care_plans k JOIN public.plan_items q ON q.tenant_id = k.tenant_id AND q.plan_id = k.id AND q.removed_at IS NULL
                           WHERE k.tenant_id = v.tenant_id AND k.state = 'active' AND k.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, q.id)
                          UNION SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)), '[]'::jsonb)
             ) AS j
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        CROSS JOIN LATERAL (SELECT public.patient_cluster(v.tenant_id, pt.id) AS ids OFFSET 0) cl
        LEFT JOIN LATERAL public.visit_room_now(v.tenant_id, v.id) vr ON true
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi OR v.closed_at >= v_lo AND v.closed_at < v_hi)
         AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                       WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, t.id))
              OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id))) x), '[]'::jsonb));
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  pt public.patients;
  b public.branches;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_viewed');
  RETURN jsonb_build_object('now', clock_timestamp(),
    'visit', jsonb_build_object('id', v.id, 'closed', v.closed_at IS NOT NULL, 'blocker', v.blocker,
                                'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                                            'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage, 'qty', t.qty,
               'blockers', to_jsonb(public.treatment_item_blockers(v, t.id)),
               'performers', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'mode', m.mode,
                          'credential_ok', public.credential_valid(s.id, v.branch_id, clock_timestamp())) ORDER BY s.display_name, s.id)
                   FROM public.staff s
                   CROSS JOIN LATERAL (SELECT public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) AS mode) m
                  WHERE s.tenant_id = v.tenant_id AND m.mode IN ('performs','supervised')), '[]'::jsonb),
               'execution', (SELECT to_jsonb(e) - 'tenant_id' - 'start_command_key' - 'finish_command_key' || jsonb_build_object('performer_staff_id', public.treatment_performer_of(e.tenant_id, e.id))
                               FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
             ORDER BY t.stage, cv.name, t.id)
        FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id)) AND public.treatment_item_listed(v, t.id)
             OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb),
    'assigned', (SELECT jsonb_build_object('room_id', r.room_id, 'staff_id', r.staff_id) FROM public.visit_room_now(v.tenant_id, v.id) r WHERE r.id IS NOT NULL), -- 0238
    'supervisors', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
         AND public.credential_valid(s.id, v.branch_id, clock_timestamp())), '[]'::jsonb),
    'assistants', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND (public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
             OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'therapist'))), '[]'::jsonb),
    'rooms', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id)
        FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.kind = 'treatment' AND r.is_active), '[]'::jsonb),
    'material_requests', coalesce((
      SELECT jsonb_agg(public.material_request_json(r) ORDER BY r.requested_at, r.id)
        FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.visit_id = v.id), '[]'::jsonb),
    'room_depots', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'room_id', d.room_id) ORDER BY d.name, d.id)
        FROM public.depots d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.kind = 'ruang' AND d.active), '[]'::jsonb),
    'stock_items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'code', lb.code, 'name', lb.name, 'unit', i.unit, 'class', i.material_class) ORDER BY lb.name, i.id)
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE i.tenant_id = v.tenant_id AND i.active), '[]'::jsonb),
    'open_vials', coalesce((
      SELECT jsonb_agg(jsonb_build_object('batch_id', o.batch_id, 'depot_id', o.depot_id, 'remaining', o.remaining, 'use_by', o.use_by,
               'lapsed', public.stock_vial_unfit(o) IS NOT NULL, 'item_name', lb.name, 'unit', si.unit, 'batch_no', sb.batch_no,
               'disposal_pending', EXISTS (SELECT 1 FROM public.stock_disposals sd WHERE sd.tenant_id = o.tenant_id AND sd.vial_id = o.id AND sd.state = 'pending_approval')) ORDER BY o.use_by, o.id)
        FROM public.opened_vials o JOIN public.depots d ON d.tenant_id = o.tenant_id AND d.id = o.depot_id AND d.kind = 'ruang'
        JOIN public.stock_batches sb ON sb.tenant_id = o.tenant_id AND sb.id = o.batch_id
        JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
       WHERE o.tenant_id = v.tenant_id AND o.branch_id = v.branch_id AND o.state = 'open'
         AND o.batch_id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = v.tenant_id
                              AND il.request_id IN (SELECT r.id FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id))), '[]'::jsonb));
END
$$;
