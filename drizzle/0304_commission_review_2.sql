-- 0304_commission_review_2: r-commission
-- Second part of the repairs after the outside review of the commission work. Functions, one new for the daily run, and one foreign key. Each body is the newest one plus the lines marked 0304.

-- commission_attribution_sync: a new guiding BC approved after the care plan was closed stayed open without an end and would earn on every later bill of the patient.
CREATE OR REPLACE FUNCTION public.commission_attribution_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  sa public.commission_sale_attributions;
  ga public.guiding_bc_assignments;
  pc public.commission_performer_corrections;
BEGIN
  IF NEW.type <> 'attribution_correction' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NEW.subject_kind = 'commission_sale_attribution' THEN
    SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.subject_id AND x.state = 'pending_approval' FOR UPDATE;
    IF sa.id IS NULL THEN
      RETURN NULL;
    END IF;
    IF NEW.state = 'approved' THEN
      UPDATE public.commission_sale_attributions SET state = 'superseded', ended_at = clock_timestamp()
       WHERE tenant_id = sa.tenant_id AND invoice_id = sa.invoice_id AND state = 'active';
      UPDATE public.commission_sale_attributions SET state = 'active' WHERE tenant_id = sa.tenant_id AND id = sa.id;
      PERFORM public.commission_attribution_reconcile(sa.tenant_id, sa.invoice_id, NEW.decided_by, NEW.decided_as);
    ELSE
      UPDATE public.commission_sale_attributions SET state = 'rejected', ended_at = clock_timestamp() WHERE tenant_id = sa.tenant_id AND id = sa.id;
    END IF;
  ELSIF NEW.subject_kind = 'guiding_bc_assignment' THEN
    SELECT * INTO ga FROM public.guiding_bc_assignments x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.subject_id AND x.state = 'pending_approval' FOR UPDATE;
    IF ga.id IS NULL THEN
      RETURN NULL;
    END IF;
    IF NEW.state = 'approved' THEN
      UPDATE public.guiding_bc_assignments SET state = 'superseded', effective_to = coalesce(effective_to, clock_timestamp())
       WHERE tenant_id = ga.tenant_id AND care_plan_id = ga.care_plan_id AND state = 'active';
      UPDATE public.guiding_bc_assignments SET state = 'active',
             effective_to = (SELECT greatest(ga.effective_from, coalesce(cp.closed_at, clock_timestamp())) FROM public.care_plans cp
                              WHERE cp.tenant_id = ga.tenant_id AND cp.id = ga.care_plan_id AND cp.state <> 'active') -- 0304: it ends with its plan
       WHERE tenant_id = ga.tenant_id AND id = ga.id;
    ELSE
      UPDATE public.guiding_bc_assignments SET state = 'rejected', effective_to = clock_timestamp() WHERE tenant_id = ga.tenant_id AND id = ga.id;
    END IF;
  ELSIF NEW.subject_kind = 'commission_performer_correction' THEN -- 0255 (rule 60)
    SELECT * INTO pc FROM public.commission_performer_corrections x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.subject_id AND x.state = 'pending_approval' FOR UPDATE;
    IF pc.id IS NULL THEN
      RETURN NULL;
    END IF;
    IF NEW.state <> 'approved' THEN
      UPDATE public.commission_performer_corrections SET state = 'rejected', ended_at = clock_timestamp() WHERE tenant_id = pc.tenant_id AND id = pc.id;
      RETURN NULL;
    END IF;
    IF public.treatment_performer_of(pc.tenant_id, pc.execution_id) <> pc.to_staff_id THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: record_differs' USING ERRCODE = '55000';
    END IF;
    UPDATE public.commission_performer_corrections SET state = 'superseded', ended_at = clock_timestamp() WHERE tenant_id = pc.tenant_id AND execution_id = pc.execution_id AND state = 'active';
    UPDATE public.commission_performer_corrections SET state = 'active' WHERE tenant_id = pc.tenant_id AND id = pc.id;
    PERFORM public.commission_execution_sync(pc.tenant_id, pc.execution_id, 'performer_correction', 'performer_correction', pc.id);
    PERFORM public.commission_session_sync(pc.tenant_id, s.id, 'performer_correction', 'performer_correction', pc.id)
       FROM public.package_sessions s WHERE s.tenant_id = pc.tenant_id AND s.reserved_execution_id = pc.execution_id AND s.state = 'redeemed';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint

-- commission_attribute_sale: naming who is already named changed nothing but replaced the row, and with it the approval it came from. A guiding BC who had left before the bill
-- earns nothing on it (rule 66), also when somebody names them by hand.
CREATE OR REPLACE FUNCTION public.commission_attribute_sale(p_key text, p_invoice uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_attribution_actor();
  i public.invoices;
  cur public.commission_sale_attributions;
  v_id uuid;
  v_closing uuid;
  v_guiding uuid;
  v_approval uuid;
  v_zone text;
  v_named uuid[];
  v_reason text;
BEGIN
  SELECT x.id, x.state INTO v_id, cur.state FROM public.commission_sale_attributions x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('attribution_id', v_id, 'state', cur.state);
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id OR i.counter THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_not_issued' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.commission_sale_attributions x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.state = 'pending_approval') THEN -- 0265
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attribution_pending' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'closing_bc_staff_id' - 'guiding_bc_staff_id' - 'reason' <> '{}'::jsonb
     OR NOT (p ? 'closing_bc_staff_id' OR p ? 'guiding_bc_staff_id') OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: attribution' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO cur FROM public.commission_sale_attributions x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.state = 'active' FOR UPDATE;
  v_closing := coalesce((p ->> 'closing_bc_staff_id')::uuid, cur.closing_bc_staff_id);
  v_guiding := coalesce((p ->> 'guiding_bc_staff_id')::uuid, cur.guiding_bc_staff_id);
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[v_closing, v_guiding]) s(id) WHERE s.id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = i.tenant_id AND r.staff_id = s.id AND r.role = 'bc')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_bc' USING ERRCODE = '22023';
  END IF;
  v_reason := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  -- the people who get something they did not have
  v_named := array_remove(ARRAY[CASE WHEN v_closing IS DISTINCT FROM cur.closing_bc_staff_id THEN v_closing END, CASE WHEN v_guiding IS DISTINCT FROM cur.guiding_bc_staff_id THEN v_guiding END], NULL);
  IF cur.id IS NOT NULL AND cardinality(v_named) = 0 THEN -- 0304
    RETURN jsonb_build_object('attribution_id', cur.id, 'state', 'active');
  END IF;
  IF v_guiding IS DISTINCT FROM cur.guiding_bc_staff_id AND public.commission_left_at(i.tenant_id, v_guiding, i.issued_at) THEN -- 0304
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_bc' USING ERRCODE = '22023';
  END IF;
  v_zone := (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id);
  IF (cur.closing_bc_staff_id IS NULL OR cur.closing_bc_staff_id = v_closing) AND (cur.guiding_bc_staff_id IS NULL OR cur.guiding_bc_staff_id = v_guiding)
     -- 0255: filled in at once only by somebody else, on the day of the sale, before a batch that was sent in holds commission of this bill
     -- 0265: or by the seller herself on a sale without a visit, before any money
     AND (cardinality(v_named) = 0 OR (NOT a.staff_id = ANY (v_named)
            OR i.visit_id IS NULL AND i.issued_by = a.staff_id
               AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.commission_line_basis(l.tenant_id, l.id) > 0))
          AND (clock_timestamp() AT TIME ZONE v_zone)::date = (i.issued_at AT TIME ZONE v_zone)::date
          AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.commission_contributions c ON c.tenant_id = l.tenant_id AND c.invoice_line_id = l.id
                            JOIN public.commission_entitlements e ON e.tenant_id = c.tenant_id AND e.contribution_id = c.id
                           WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.commission_entitlement_sealed(e.tenant_id, e.id))) THEN
    -- naming the BC is part of the sale until money is received; after that somebody forgot, and says why
    IF length(coalesce(v_reason, 'sale')) NOT BETWEEN 3 AND 500 OR v_reason IS NULL AND cardinality(v_named) > 0
         AND EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.commission_line_basis(l.tenant_id, l.id) > 0) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: fill_reason' USING ERRCODE = '22023';
    END IF;
    IF cur.id IS NOT NULL THEN
      UPDATE public.commission_sale_attributions SET state = 'superseded', ended_at = clock_timestamp() WHERE tenant_id = cur.tenant_id AND id = cur.id;
    END IF;
    INSERT INTO public.commission_sale_attributions (tenant_id, branch_id, invoice_id, closing_bc_staff_id, guiding_bc_staff_id, state, source, reason,
                                                     attributed_by, attributed_as, command_key)
    VALUES (i.tenant_id, i.branch_id, i.id, v_closing, v_guiding, 'active', 'command', v_reason, a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
    PERFORM public.commission_attribution_reconcile(i.tenant_id, i.id, a.staff_id, a.role);
    PERFORM public.audit_append('money_correction', 'commission_attribution', v_id, 'success', 'commission_attributed');
    RETURN jsonb_build_object('attribution_id', v_id, 'state', 'active');
  END IF;
  -- a correction: a pending row the approval activates (its id is the approval subject)
  IF length(coalesce(v_reason, '')) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT a.role = ANY (SELECT unnest(t.requester_roles) FROM public.approval_types t WHERE t.key = 'attribution_correction') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: attribution_request' USING ERRCODE = '42501'; -- 0022, 0182: cashier, manager or finance asks
  END IF;
  v_id := public.uuid_generate_v7();
  v_approval := public.approval_request('attribution_correction', 'commission_sale_attribution', v_id, v_reason, i.branch_id, NULL);
  INSERT INTO public.commission_sale_attributions (id, tenant_id, branch_id, invoice_id, closing_bc_staff_id, guiding_bc_staff_id, state, source, approval_id,
                                                   reason, attributed_by, attributed_as, command_key)
  VALUES (v_id, i.tenant_id, i.branch_id, i.id, v_closing, v_guiding, 'pending_approval', 'correction', v_approval, v_reason, a.staff_id, a.role, p_key);
  RETURN jsonb_build_object('attribution_id', v_id, 'state', 'pending_approval');
EXCEPTION WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: attribution' USING ERRCODE = '22023';
END
$function$;--> statement-breakpoint

-- staff_debt_decide: two cases of one person from before 0269 share a debt: money received on the one was not seen when the rest was waived on the other, and both read as waived.
CREATE OR REPLACE FUNCTION public.staff_debt_decide(p_key text, p_id uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['owner']);
  r public.staff_commission_receivables;
  v_id uuid;
  v_in bigint;
  v_out bigint;
  v_debt bigint;
  v_on date;
  v_reason text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_ref text := NULLIF(btrim(coalesce(p ->> 'reference', '')), '');
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'collected' - 'waived' - 'method' - 'received_on' - 'reference' - 'reason' <> '{}'::jsonb
     OR coalesce(p ->> 'collected', '') !~ '^(0|[1-9][0-9]{0,12})$' OR coalesce(p ->> 'waived', '') !~ '^(0|[1-9][0-9]{0,12})$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_amounts' USING ERRCODE = '22023';
  END IF;
  SELECT e.decision_id INTO v_id FROM public.staff_debt_entries e WHERE e.tenant_id = a.tenant_id AND e.command_key = p_key LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN v_id; -- replay
  END IF;
  SELECT * INTO r FROM public.staff_commission_receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: decided' USING ERRCODE = '55000';
  END IF;
  v_in := (p ->> 'collected')::bigint;
  v_out := (p ->> 'waived')::bigint;
  IF v_in + v_out = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_amounts' USING ERRCODE = '22023';
  END IF;
  IF v_out > 0 AND v_reason IS NULL OR length(v_reason) NOT BETWEEN 3 AND 500 THEN -- 0274: a reason beside money received is as long as any other
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  IF v_in > 0 THEN
    IF coalesce(p ->> 'method', '') NOT IN ('transfer','petty_cash','salary') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_method' USING ERRCODE = '22023';
    END IF;
    IF coalesce(v_ref, '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_reference' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_on := CASE WHEN coalesce(p ->> 'received_on', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN (p ->> 'received_on')::date END;
    EXCEPTION WHEN OTHERS THEN
      v_on := NULL;
    END;
    IF v_on IS NULL OR v_on > public.tax_local_date(a.tenant_id, clock_timestamp(), NULL) OR v_on < public.staff_debt_since(r) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_date' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF public.staff_debt_waiting(a.tenant_id, r.staff_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch_waiting' USING ERRCODE = '55000';
  END IF;
  v_debt := coalesce((SELECT sum(d.amount) FROM public.commission_debt(a.tenant_id, r.staff_id) d), 0);
  IF v_in + v_out > v_debt THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: above_debt' USING ERRCODE = '55000';
  END IF;
  IF v_in + v_out < v_debt AND NOT EXISTS (SELECT 1 FROM public.staff_open_instalments(a.tenant_id, r.staff_id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: rest_open' USING ERRCODE = '55000';
  END IF;
  v_id := public.uuid_generate_v7();
  INSERT INTO public.staff_debt_entries (tenant_id, branch_id, staff_id, receivable_id, decision_id, kind, amount, method, received_on, reference, reason, decided_by, command_key)
  SELECT a.tenant_id, z.branch_id, r.staff_id, r.id, v_id, k.kind, least(z.hi, k.hi) - greatest(z.hi - z.amount, k.lo),
         CASE WHEN k.kind = 'collected' THEN p ->> 'method' END, CASE WHEN k.kind = 'collected' THEN v_on END, CASE WHEN k.kind = 'collected' THEN v_ref END, v_reason, a.staff_id, p_key
    FROM (SELECT d.branch_id, d.amount, sum(d.amount) OVER (ORDER BY d.amount DESC, d.branch_id) AS hi FROM public.commission_debt(a.tenant_id, r.staff_id) d) z
    JOIN (VALUES ('collected', 0::bigint, v_in), ('waived', v_in, v_in + v_out)) k(kind, lo, hi) ON least(z.hi, k.hi) > greatest(z.hi - z.amount, k.lo);
  IF v_in + v_out = v_debt THEN
    UPDATE public.staff_commission_receivables SET closed_as = 'decided', decided_by = a.staff_id, decided_at = clock_timestamp(),
           state = CASE WHEN EXISTS (SELECT 1 FROM public.staff_debt_entries e WHERE e.tenant_id = r.tenant_id AND e.kind = 'collected' AND e.receivable_id IN (
                              SELECT o.id FROM public.staff_commission_receivables o WHERE o.tenant_id = r.tenant_id AND o.staff_id = r.staff_id AND o.state = 'open')) -- 0304
                 THEN 'settled' ELSE 'waived' END,
           decision_reason = coalesce(v_reason, 'Diterima, bukti ' || v_ref)
     WHERE tenant_id = r.tenant_id AND staff_id = r.staff_id AND state = 'open'; -- 0274: two cases of one person from before 0269 share this debt
  END IF;
  INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.tenant_id, 'StaffDebtDecided', 'staff_commission_receivable', r.id, jsonb_build_object('decision_id', v_id));
  PERFORM public.audit_append('money_correction', 'staff_commission_receivable', r.id, 'success', 'staff_debt_decided');
  RETURN v_id;
END
$function$;--> statement-breakpoint

-- staff_open_instalments: what a person can still earn on a line of which a part was taken off is worked out on the part that is left, as the commission itself.
CREATE OR REPLACE FUNCTION public.staff_open_instalments(p_tenant uuid, p_staff uuid)
 RETURNS TABLE(invoice_id uuid, number text, branch_id uuid, unpaid bigint, may_earn bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH l AS MATERIALIZED (
    SELECT x.id, x.invoice_id, x.catalog_version_id, x.quantity, x.vat_base, round(x.vat_base::numeric * (x.line_total - x.cancelled_amount) / x.line_total)::bigint AS kept, i.number, i.branch_id, i.issued_at, i.visit_id, coalesce(i.consultation, false) AS consultation, o.v AS unpaid
      FROM public.invoice_lines x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id AND i.state = 'issued'
      LEFT JOIN (SELECT a.invoice_line_id, sum(a.amount) AS v FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND a.invoice_line_id IS NOT NULL AND NOT a.is_simulated GROUP BY 1) p ON p.invoice_line_id = x.id
     CROSS JOIN LATERAL (SELECT x.line_total - x.cancelled_amount - public.kasir_line_paid(x.tenant_id, x.id)
             - coalesce((SELECT sum(public.commission_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id)) FROM public.receivable_lines rl WHERE rl.tenant_id = x.tenant_id AND rl.invoice_line_id = x.id), 0) AS v) o
     WHERE x.tenant_id = p_tenant AND x.line_total - x.cancelled_amount > coalesce(p.v, 0) AND o.v > 0
       AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id WHERE rl.tenant_id = x.tenant_id AND rl.invoice_line_id = x.id)
       AND NOT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = x.tenant_id AND (d.id = x.dispensing_id OR d.invoice_line_id = x.id) AND d.prescription_item_id IS NOT NULL)), -- P03: earns nothing
  -- what this person did on them: sold or guided, brought the patient in, treated, examined
  y AS (
    SELECT l.id AS line, z.t, 'invoice_line' AS sk, l.id AS sid, l.catalog_version_id AS cv, l.kept AS value -- 0304: kept
      FROM l LEFT JOIN public.commission_sale_attributions sa ON sa.tenant_id = p_tenant AND sa.invoice_id = l.invoice_id AND sa.state = 'active'
     CROSS JOIN LATERAL (VALUES ('closing_bc', sa.closing_bc_staff_id), ('guiding_bc', sa.guiding_bc_staff_id), ('new_patient', CASE WHEN l.visit_id IS NOT NULL THEN public.commission_new_patient_staff(p_tenant, l.invoice_id) END)) z(t, st)
     WHERE z.st = p_staff
    UNION ALL
    SELECT l.id, 'performer', 'treatment_execution', x.execution_id, coalesce(t.catalog_version_id, l.catalog_version_id), least(round(l.vat_base::numeric * least(x.qty, l.quantity) / l.quantity), round(l.kept::numeric * x.qty / (SELECT sum(q.qty) FROM public.commission_line_executions(p_tenant, l.id) q)))::bigint
      FROM l CROSS JOIN LATERAL public.commission_line_executions(p_tenant, l.id) x JOIN public.treatment_executions e ON e.tenant_id = p_tenant AND e.id = x.execution_id
      LEFT JOIN public.plan_items t ON t.tenant_id = p_tenant AND t.id = e.plan_item_id
     WHERE public.commission_performer_of(p_tenant, x.execution_id) = p_staff
    UNION ALL
    SELECT l.id, 'performer', 'examination', ex.id, l.catalog_version_id, l.kept
      FROM l CROSS JOIN LATERAL (SELECT q.id, q.author_id FROM public.examinations q WHERE q.tenant_id = p_tenant AND q.visit_id = l.visit_id AND q.state = 'signed' ORDER BY q.signed_at, q.id LIMIT 1) ex
     WHERE l.consultation AND ex.author_id = p_staff),
  w AS (
    SELECT y.line, sum(greatest(0, CASE WHEN y.t = 'performer' THEN public.commission_performer_amount(p_tenant, v.id, y.value, 0, 0)
                                        WHEN v.kind = 'percent' THEN (y.value * v.basis_points + 5000) / 10000 ELSE round(v.fixed_amount::numeric * l.quantity * l.kept / greatest(l.vat_base, 1)) END - coalesce(public.commission_net(p_tenant, c.id), 0))) AS v
      FROM y JOIN l ON l.id = y.line JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = y.cv
      LEFT JOIN public.commission_contributions c ON c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.contribution_type = y.t AND c.source_kind = y.sk AND c.source_id = y.sid
      JOIN public.commission_rule_versions v ON v.tenant_id = p_tenant AND v.id = coalesce(c.rule_version_id, CASE WHEN y.t = ANY (public.commission_item_scopes(p_tenant, y.cv))
             THEN public.commission_rule_at(p_tenant, y.t, p_staff, public.commission_staff_role(p_tenant, p_staff, y.t), cv.item_id, cv.category, l.consultation, l.issued_at) END)
     WHERE c.id IS NULL OR NOT c.blocked
     GROUP BY y.line)
  SELECT l.invoice_id, l.number, l.branch_id, sum(l.unpaid)::bigint, sum(w.v)::bigint FROM l JOIN w ON w.line = l.id WHERE w.v > 0 GROUP BY l.invoice_id, l.number, l.branch_id
$function$;--> statement-breakpoint

-- staff_duties_end: the end of a duty is the moment it ends, not the start of a transaction that first waited for a lock (a duty given meanwhile ended before it began).
CREATE OR REPLACE FUNCTION public.staff_duties_end(p_tenant uuid, p_staff uuid, p_by uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN UPDATE public.staff_duties SET ended_at = clock_timestamp(), ended_by = p_by
               WHERE tenant_id = p_tenant AND staff_id = p_staff AND ended_at IS NULL RETURNING id LOOP
    PERFORM public.audit_append('settings_change', 'staff_duty', v_id, 'success', 'duty_removed');
  END LOOP;
END
$function$;--> statement-breakpoint

-- commission_batch_mark_paid: a second person who marks a paid batch with another method is told it is paid, instead of hearing that his method was stored. The gate of the tax
-- column is held while it is read, as commission_batch_pay does.
CREATE OR REPLACE FUNCTION public.commission_batch_mark_paid(p_batch uuid, p_method text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_method, '') NOT IN ('cash','transfer') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: method' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'paid' THEN
    IF b.paid_method IS DISTINCT FROM p_method THEN -- 0304
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_paid' USING ERRCODE = '55000';
    END IF;
    RETURN;
  END IF;
  IF b.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  PERFORM public.feature_gate_lock('commission_tax_withheld'); -- 0304
  -- 0285: while tax is recorded with a payment, nobody is paid without an answer, whichever command asks (commission_batch_pay writes the answers first)
  IF public.feature_gate_open('commission_tax_withheld') AND EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0
       AND NOT EXISTS (SELECT 1 FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_missing' USING ERRCODE = '22023';
  END IF;
  UPDATE public.payout_batches SET state = 'paid', paid_by = a.staff_id, paid_at = clock_timestamp(), paid_method = p_method
   WHERE tenant_id = b.tenant_id AND id = b.id;
  INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.tenant_id, 'CommissionPaid', 'payout_batch', b.id, jsonb_build_object('batch_id', b.id));
  PERFORM public.commission_exit_receivables(b.tenant_id);
  PERFORM public.audit_append('money_correction', 'payout_batch', b.id, 'success', 'commission_batch_paid');
END
$function$;--> statement-breakpoint

-- commission_batch_send: the end of the month is judged once, before the date is stored; at the very end of a month the date could be left out and the batch still submitted.
CREATE OR REPLACE FUNCTION public.commission_batch_send(p_batch uuid, p_pay_on date, p_seen text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  w record;
  v_approval uuid;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF b.state = 'draft' THEN
    IF b.period_end > clock_timestamp() THEN -- 0304
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: period_open' USING ERRCODE = '55000';
    END IF;
    IF p_pay_on IS NOT NULL THEN
      w := public.commission_pay_window(b.tenant_id, b.id);
      IF p_pay_on < w.first OR p_pay_on > w.last THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: pay_date' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF p_pay_on IS DISTINCT FROM b.pay_on THEN
      UPDATE public.payout_batches SET pay_on = p_pay_on WHERE tenant_id = b.tenant_id AND id = b.id;
    END IF;
  END IF;
  v_approval := public.commission_batch_submit(p_batch);
  IF public.commission_batch_seen(b.tenant_id, b.id) IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: amounts_changed' USING ERRCODE = '55000';
  END IF;
  IF p_pay_on IS NULL AND EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pay_date_missing' USING ERRCODE = '22023';
  END IF;
  RETURN v_approval;
END
$function$;--> statement-breakpoint

-- commission_batch_open: 0293 refused every month before a batch that left the draft. Only a batch still waiting for its approval can be sent back and lose its lines, so only that one blocks.
CREATE OR REPLACE FUNCTION public.commission_batch_open(p_key text, p_period text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  w record;
  v_id uuid;
BEGIN
  SELECT b.id INTO v_id FROM public.payout_batches b WHERE b.tenant_id = a.tenant_id AND (b.command_key = p_key OR b.period_key = p_period);
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_period, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  w := public.commission_period(a.tenant_id, p_period);
  IF w.period_end > clock_timestamp() + interval '40 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period_in_future' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.period_start > w.period_start AND x.state = 'pending_approval') THEN -- 0304
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: later_batch_exists' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.payout_batches (tenant_id, period_key, period_start, period_end, closing_day, created_by, command_key)
  VALUES (a.tenant_id, p_period, w.period_start, w.period_end, w.closing_day, a.staff_id, p_key) RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;--> statement-breakpoint

-- commission_rule_simulate: a consultation is judged by the consultation rules alone, as its bill is; somebody who cannot earn is not shown as paid; a manager asks only about staff
-- whose rules he may read in commission_rules_list.
CREATE OR REPLACE FUNCTION public.commission_rule_simulate(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_reader();
  v_item uuid;
  v_version uuid;
  v_price bigint;
  v_qty integer;
  v_at timestamptz;
  v_base bigint;
  v_cat text;
  v_tax text;
  v_out jsonb := '[]'::jsonb;
  t record;
  v_rule uuid;
  rv public.commission_rule_versions;
  v_asked bigint := 0;
  v_ask bigint;
  v_sales bigint := 0;
  v_amount bigint;
BEGIN
  IF a.role NOT IN ('owner','finance','manager','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not simulate commission' USING ERRCODE = '42501';
  END IF;
  BEGIN
    v_item := (p ->> 'item_id')::uuid;
    v_price := (p ->> 'price')::bigint;
    v_qty := coalesce((p ->> 'quantity')::integer, 1);
    v_at := coalesce((p ->> 'at')::timestamptz, clock_timestamp());
  EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: simulation' USING ERRCODE = '22023';
  END;
  IF v_item IS NULL OR v_price IS NULL OR v_price NOT BETWEEN 1 AND 1000000000000 OR v_qty NOT BETWEEN 1 AND 10000 OR v_price * v_qty > 1000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: simulation' USING ERRCODE = '22023';
  END IF;
  SELECT cv.id, cv.category, cv.tax_category INTO v_version, v_cat, v_tax FROM public.catalog_versions cv
   WHERE cv.tenant_id = a.tenant_id AND cv.item_id = v_item AND cv.state = 'active' ORDER BY cv.version DESC LIMIT 1;
  IF v_version IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  v_base := (public.tax_vat_split(v_price * v_qty, v_tax, coalesce(public.tax_pkp_at(a.tenant_id, v_at, NULL), false))).base;
  FOR t IN SELECT x.type, (p ->> x.k)::uuid AS staff FROM (VALUES (1, 'closing_bc', 'closing_bc_staff_id'), (2, 'guiding_bc', 'guiding_bc_staff_id'),
                                                              (3, 'new_patient', 'registrar_staff_id'), (4, 'performer', 'performer_staff_id')) x(n, type, k)
            WHERE p ? x.k ORDER BY x.n LOOP
    IF a.role = 'manager' AND t.staff IS NOT NULL AND NOT public.staff_manager_visible(t.staff) THEN -- 0304
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
    CONTINUE WHEN NOT t.type = ANY (public.commission_item_scopes(a.tenant_id, v_version));
    v_rule := public.commission_rule_at(a.tenant_id, t.type, t.staff, public.commission_staff_role(a.tenant_id, t.staff, t.type), v_item, v_cat, v_cat IS NOT DISTINCT FROM 'consultation', v_at); -- 0304
    SELECT * INTO rv FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = v_rule;
    IF t.type = 'guiding_bc' AND public.commission_left_at(a.tenant_id, t.staff, v_at) THEN -- 0304: as commission_invoice_issued
      rv := NULL; v_rule := NULL;
    END IF;
    IF rv.id IS NULL OR public.commission_staff_role(a.tenant_id, t.staff, t.type) IS NULL THEN
      v_ask := 0; v_amount := 0;
    ELSIF t.type = 'performer' THEN
      v_ask := CASE rv.kind WHEN 'fixed' THEN rv.fixed_amount ELSE (round(v_base::numeric / v_qty)::bigint * rv.basis_points + 5000) / 10000 END;
      v_amount := public.commission_performer_amount(a.tenant_id, rv.id, round(v_base::numeric / v_qty)::bigint, v_sales, v_base);
      v_asked := v_asked + v_ask * v_qty;
    ELSE
      v_ask := CASE rv.kind WHEN 'fixed' THEN rv.fixed_amount * v_qty ELSE (v_base * rv.basis_points + 5000) / 10000 END;
      v_amount := least(v_ask, v_base);
      v_sales := v_sales + v_amount;
      v_asked := v_asked + v_ask;
    END IF;
    v_out := v_out || jsonb_build_object('type', t.type, 'staff_id', t.staff, 'rule_version_id', v_rule,
      'kind', rv.kind, 'basis_points', rv.basis_points, 'fixed_amount', rv.fixed_amount, 'pays', rv.id IS NOT NULL AND public.commission_staff_role(a.tenant_id, t.staff, t.type) IS NOT NULL AND public.commission_kind_pays(t.type, rv.kind), 'amount', v_amount);
  END LOOP;
  RETURN jsonb_build_object('basis', v_base, 'quantity', v_qty, 'contributions', v_out, 'over', v_asked > v_base);
END
$function$;--> statement-breakpoint

-- commission_rules_list: one version of a rule is shown as in force. A version put in force with an earlier start than the one before leaves an older one open in its own dates; the newest
-- counts (commission_rule_at), so only that one is shown.
CREATE OR REPLACE FUNCTION public.commission_rules_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_reader();
BEGIN
  IF a.role NOT IN ('owner','finance','manager','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission rules' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'can_prepare', a.role IN ('owner','finance'), 'can_activate', a.role = 'owner',
    'rules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'contribution_type', r.contribution_type, 'role', r.role, 'category', r.category,
                 'priority', r.priority,
                 'staff', (SELECT jsonb_build_object('id', st.id, 'name', st.display_name) FROM public.staff st WHERE st.tenant_id = r.tenant_id AND st.id = r.staff_id),
                 'item', (SELECT jsonb_build_object('id', ci.id, 'code', ci.code) FROM public.catalog_items ci WHERE ci.tenant_id = r.tenant_id AND ci.id = r.catalog_item_id),
                 'versions', (SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'kind', v.kind, 'basis_points', v.basis_points, 'fixed_amount', v.fixed_amount,
                                'effective_from', v.effective_from, 'state', v.state, 'ended_at', v.ended_at,
                                'in_force', v.state IN ('active','superseded') AND v.effective_from <= clock_timestamp() AND (v.ended_at IS NULL OR v.ended_at > clock_timestamp())
                                  AND NOT EXISTS (SELECT 1 FROM public.commission_rule_versions n WHERE n.tenant_id = v.tenant_id AND n.rule_id = v.rule_id AND n.version > v.version -- 0304
                                                   AND n.state IN ('active','superseded') AND n.effective_from <= clock_timestamp() AND (n.ended_at IS NULL OR n.ended_at > clock_timestamp())),
                                'ended', v.ended_at IS NOT NULL AND v.ended_at <= clock_timestamp(),
                                'prepared_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = v.tenant_id AND st.id = v.prepared_by)) ORDER BY v.version DESC)
                                FROM public.commission_rule_versions v WHERE v.tenant_id = r.tenant_id AND v.rule_id = r.id)) ORDER BY r.contribution_type, r.priority DESC, r.created_at)
               FROM public.commission_rules r WHERE r.tenant_id = a.tenant_id
                AND (a.role <> 'manager' OR r.staff_id IS NULL OR public.staff_manager_visible(r.staff_id))), '[]'::jsonb),
    'staff', CASE WHEN a.role IN ('owner','finance') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'name', st.display_name) ORDER BY st.display_name)
               FROM public.staff st WHERE st.tenant_id = a.tenant_id AND EXISTS (SELECT 1 FROM public.staff_roles sr WHERE sr.tenant_id = st.tenant_id AND sr.staff_id = st.id AND sr.role <> 'owner')), '[]'::jsonb) ELSE '[]'::jsonb END,
    -- the catalog items in force (an item-scoped rule; the simulator): finance and the auditor do not read the catalog directly
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.item_id, 'name', x.name) ORDER BY x.name, x.item_id)
               FROM (SELECT DISTINCT ON (cv.item_id) cv.item_id, cv.name FROM public.catalog_versions cv
                      WHERE cv.tenant_id = a.tenant_id AND cv.state = 'active' ORDER BY cv.item_id, cv.version DESC) x), '[]'::jsonb));
END
$function$;--> statement-breakpoint

-- payout_batch_taxes: every foreign key between tenant tables ends in the id of the other row (05 section 3.1); this one ended in batch and person of a line. The person is
-- now tied by his id and the batch already is. That he has a line with money in that batch is checked by commission_batch_pay, the only writer, under the lock of the batch.
ALTER TABLE public.payout_batch_taxes ADD CONSTRAINT payout_batch_taxes_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payout_batch_taxes DROP CONSTRAINT payout_batch_taxes_line_fk;--> statement-breakpoint

-- commission_patient_merged: 0293 looked at the two patients of the merge; a third one, still merged into the same patient, can become the first again too.
CREATE OR REPLACE FUNCTION public.commission_patient_merged()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_line uuid;
  r record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.undone_at IS NOT DISTINCT FROM OLD.undone_at THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF TG_OP = 'UPDATE' THEN -- 0293: apart again, each bill is judged on its own patient; 0304: also of another patient still merged into the same one
    FOR r IN SELECT l.id, i.id AS invoice, i.sold_branch_id, i.issued_at, public.commission_new_patient_staff(i.tenant_id, i.id) AS staff
               FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
              WHERE i.tenant_id = NEW.tenant_id AND i.patient_id = ANY (public.patient_cluster(NEW.tenant_id, NEW.survivor_id) || NEW.merged_id) AND i.state = 'issued' AND i.visit_id IS NOT NULL
                AND i.issued_at >= public.commission_earned_from() ORDER BY l.id LOOP
      PERFORM public.commission_contribution(NEW.tenant_id, r.sold_branch_id, r.staff, 'new_patient', 'invoice_line', r.id, r.id, r.issued_at);
    END LOOP;
  END IF;
  FOR v_line IN SELECT DISTINCT c.invoice_line_id FROM public.commission_contributions c JOIN public.invoice_lines l ON l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id
                  JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                 WHERE c.tenant_id = NEW.tenant_id AND c.contribution_type = 'new_patient' AND i.issued_at >= public.commission_earned_from()
                   AND i.patient_id = ANY (public.patient_cluster(NEW.tenant_id, NEW.survivor_id) || NEW.merged_id) ORDER BY 1 LOOP
    PERFORM public.commission_line_sync(NEW.tenant_id, v_line, 'patient_merge', 'patient_merge', NEW.id);
  END LOOP;
  RETURN NULL;
END
$function$;--> statement-breakpoint

-- commission_exit_scan_tenant: a last day set beforehand passes without a command, so nothing looked at what that person still owed. Once a day, unbound, as the
-- other scans; answers how many cases it opened. The end of a membership is a moment, not a day: p_today is only there because every scan is called alike.
CREATE FUNCTION public.commission_exit_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_from timestamptz;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the exit scan runs unbound' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  v_from := clock_timestamp();
  PERFORM public.commission_exit_receivables(p_tenant);
  RETURN (SELECT count(*) FROM public.staff_commission_receivables r WHERE r.tenant_id = p_tenant AND r.state = 'open' AND r.created_at >= v_from)::integer;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_exit_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_exit_scan_tenant(uuid, date) TO clinic_app;
