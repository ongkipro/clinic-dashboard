-- 0274_commission_recovery_repairs: c-com-2
-- Repairs of 0269 (P11), found by attacking it. Functions only: no table, no stored row changes. Each body is the one of 0269 plus the lines marked 0274.

-- staff_open_instalments (from 0269_commission_recovery.sql): also what a person can still earn for the patient they brought in and for treatments they did, when the bill
-- is not fully paid; a sale already begun keeps its rule. The unpaid lines are found first, so nothing is worked out for a paid bill.
CREATE OR REPLACE FUNCTION public.staff_open_instalments(p_tenant uuid, p_staff uuid) RETURNS TABLE (invoice_id uuid, number text, branch_id uuid, unpaid bigint, may_earn bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH l AS MATERIALIZED (
    SELECT x.id, x.invoice_id, x.catalog_version_id, x.quantity, x.vat_base, i.number, i.branch_id, i.issued_at, i.visit_id, coalesce(i.consultation, false) AS consultation, o.v AS unpaid
      FROM public.invoice_lines x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id AND i.state = 'issued'
      LEFT JOIN (SELECT a.invoice_line_id, sum(a.amount) AS v FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND a.invoice_line_id IS NOT NULL AND NOT a.is_simulated GROUP BY 1) p ON p.invoice_line_id = x.id
     CROSS JOIN LATERAL (SELECT x.line_total - x.cancelled_amount - public.kasir_line_paid(x.tenant_id, x.id)
             - coalesce((SELECT sum(public.commission_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id)) FROM public.receivable_lines rl WHERE rl.tenant_id = x.tenant_id AND rl.invoice_line_id = x.id), 0) AS v) o
     WHERE x.tenant_id = p_tenant AND x.line_total - x.cancelled_amount > coalesce(p.v, 0) AND o.v > 0
       AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id WHERE rl.tenant_id = x.tenant_id AND rl.invoice_line_id = x.id)
       AND NOT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = x.tenant_id AND (d.id = x.dispensing_id OR d.invoice_line_id = x.id) AND d.prescription_item_id IS NOT NULL)), -- P03: earns nothing
  -- what this person did on them: sold or guided, brought the patient in, treated, examined
  y AS (
    SELECT l.id AS line, z.t, 'invoice_line' AS sk, l.id AS sid, l.catalog_version_id AS cv, l.vat_base AS value
      FROM l LEFT JOIN public.commission_sale_attributions sa ON sa.tenant_id = p_tenant AND sa.invoice_id = l.invoice_id AND sa.state = 'active'
     CROSS JOIN LATERAL (VALUES ('closing_bc', sa.closing_bc_staff_id), ('guiding_bc', sa.guiding_bc_staff_id), ('new_patient', CASE WHEN l.visit_id IS NOT NULL THEN public.commission_new_patient_staff(p_tenant, l.invoice_id) END)) z(t, st)
     WHERE z.st = p_staff
    UNION ALL
    SELECT l.id, 'performer', 'treatment_execution', x.execution_id, coalesce(t.catalog_version_id, l.catalog_version_id), round(l.vat_base::numeric * least(x.qty, l.quantity) / l.quantity)::bigint
      FROM l CROSS JOIN LATERAL public.commission_line_executions(p_tenant, l.id) x JOIN public.treatment_executions e ON e.tenant_id = p_tenant AND e.id = x.execution_id
      LEFT JOIN public.plan_items t ON t.tenant_id = p_tenant AND t.id = e.plan_item_id
     WHERE public.commission_performer_of(p_tenant, x.execution_id) = p_staff
    UNION ALL
    SELECT l.id, 'performer', 'examination', ex.id, l.catalog_version_id, l.vat_base
      FROM l CROSS JOIN LATERAL (SELECT q.id, q.author_id FROM public.examinations q WHERE q.tenant_id = p_tenant AND q.visit_id = l.visit_id AND q.state = 'signed' ORDER BY q.signed_at, q.id LIMIT 1) ex
     WHERE l.consultation AND ex.author_id = p_staff),
  w AS (
    SELECT y.line, sum(greatest(0, CASE WHEN y.t = 'performer' THEN public.commission_performer_amount(p_tenant, v.id, y.value, 0, 0)
                                        WHEN v.kind = 'percent' THEN (y.value * v.basis_points + 5000) / 10000 ELSE round(v.fixed_amount * l.quantity) END - coalesce(public.commission_net(p_tenant, c.id), 0))) AS v
      FROM y JOIN l ON l.id = y.line JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = y.cv
      LEFT JOIN public.commission_contributions c ON c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.contribution_type = y.t AND c.source_kind = y.sk AND c.source_id = y.sid
      JOIN public.commission_rule_versions v ON v.tenant_id = p_tenant AND v.id = coalesce(c.rule_version_id, CASE WHEN y.t = ANY (public.commission_item_scopes(p_tenant, y.cv))
             THEN public.commission_rule_at(p_tenant, y.t, p_staff, public.commission_staff_role(p_tenant, p_staff, y.t), cv.item_id, cv.category, l.consultation, l.issued_at) END)
     WHERE c.id IS NULL OR NOT c.blocked
     GROUP BY y.line)
  SELECT l.invoice_id, l.number, l.branch_id, sum(l.unpaid)::bigint, sum(w.v)::bigint FROM l JOIN w ON w.line = l.id WHERE w.v > 0 GROUP BY l.invoice_id, l.number, l.branch_id
$$;--> statement-breakpoint

-- staff_debt_decide (from 0269_commission_recovery.sql)
CREATE OR REPLACE FUNCTION public.staff_debt_decide(p_key text, p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
           state = CASE WHEN EXISTS (SELECT 1 FROM public.staff_debt_entries e WHERE e.tenant_id = r.tenant_id AND e.receivable_id = r.id AND e.kind = 'collected') THEN 'settled' ELSE 'waived' END,
           decision_reason = coalesce(v_reason, 'Diterima, bukti ' || v_ref)
     WHERE tenant_id = r.tenant_id AND staff_id = r.staff_id AND state = 'open'; -- 0274: two cases of one person from before 0269 share this debt
  END IF;
  INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.tenant_id, 'StaffDebtDecided', 'staff_commission_receivable', r.id, jsonb_build_object('decision_id', v_id));
  PERFORM public.audit_append('money_correction', 'staff_commission_receivable', r.id, 'success', 'staff_debt_decided');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- commission_batches_list (from 0269_commission_recovery.sql)
CREATE OR REPLACE FUNCTION public.commission_batches_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id,
    'can_open', a.role = 'finance', 'can_pay', a.role = 'finance', 'can_approve', a.role = 'owner',
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'period', b.period_key, 'period_start', b.period_start, 'period_end', b.period_end,
                 'closing_day', b.closing_day, 'state', b.state, 'approval_id', b.approval_id, 'submitted_at', b.submitted_at, 'paid_at', b.paid_at, 'paid_method', b.paid_method,
                 'submitted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = b.tenant_id AND st.id = b.submitted_by),
                 'recipients', (SELECT count(*) FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id),
                 'net_payable', (SELECT coalesce(sum(l.net_payable), 0) FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id),
                 'open_period', b.period_end > clock_timestamp()) ORDER BY b.period_start DESC)
               FROM public.payout_batches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb),
    -- commission accrued and not yet in a batch (the coming batch)
    'unbatched', jsonb_build_object(
      'gross', coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id
                          AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = e.tenant_id AND i.entitlement_id = e.id)), 0),
      'adjustments', coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id
                          AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0)),
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = r.tenant_id AND st.id = r.staff_id),
                 'amount', r.amount, 'open', CASE WHEN r.state = 'open' THEN coalesce((SELECT sum(d.amount) FROM public.commission_debt(r.tenant_id, r.staff_id) d), 0) ELSE 0 END, 'closed_as', r.closed_as,
                 -- 0274: the owner let a rest wait for bills that can still earn; without such a bill it asks for a decision again
                 'deferred', r.state = 'open' AND EXISTS (SELECT 1 FROM public.staff_debt_entries de WHERE de.tenant_id = r.tenant_id AND de.receivable_id = r.id)
                             AND EXISTS (SELECT 1 FROM public.staff_open_instalments(r.tenant_id, r.staff_id)),
                 'state', r.state, 'decided_at', r.decided_at,
                 'decision_reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.decision_reason END) ORDER BY r.created_at DESC)
               FROM public.staff_commission_receivables r WHERE r.tenant_id = a.tenant_id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- commission_batch_get (from 0269_commission_recovery.sql)
CREATE OR REPLACE FUNCTION public.commission_batch_get(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('role', a.role,
    'batch', jsonb_build_object('id', b.id, 'period', b.period_key, 'period_start', b.period_start, 'period_end', b.period_end, 'closing_day', b.closing_day,
      'state', b.state, 'approval_id', b.approval_id, 'submitted_at', b.submitted_at, 'paid_at', b.paid_at, 'paid_method', b.paid_method,
      'submitted_by_me', b.submitted_by = a.staff_id, 'open_period', b.period_end > clock_timestamp(),
      'approval_state', (SELECT ap.state FROM public.approvals ap WHERE ap.tenant_id = b.tenant_id AND ap.id = b.approval_id)),
    'can_submit', a.role = 'finance' AND b.state = 'draft' AND b.period_end <= clock_timestamp(),
    'can_approve', a.role = 'owner' AND b.state = 'pending_approval',
    'can_pay', a.role = 'finance' AND b.state = 'approved',
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', l.staff_id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = l.tenant_id AND st.id = l.staff_id),
                 'gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out,
                 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off,
                 'types', (SELECT coalesce(jsonb_agg(DISTINCT c.contribution_type), '[]'::jsonb) FROM public.payout_batch_items i
                             LEFT JOIN public.commission_entitlements e ON e.tenant_id = i.tenant_id AND e.id = i.entitlement_id
                             LEFT JOIN public.commission_adjustments x ON x.tenant_id = i.tenant_id AND x.id = i.adjustment_id
                             LEFT JOIN public.commission_entitlements e2 ON e2.tenant_id = x.tenant_id AND e2.id = x.entitlement_id
                             JOIN public.commission_contributions c ON c.tenant_id = i.tenant_id AND c.id = coalesce(e.contribution_id, e2.contribution_id)
                            WHERE i.tenant_id = l.tenant_id AND i.batch_id = l.batch_id AND i.staff_id = l.staff_id)) ORDER BY l.net_payable DESC, l.staff_id)
               FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id), '[]'::jsonb),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', br.name, 'earned', z.e, 'lowered', z.l, 'recovered', z.r, 'paid', z.p, 'between', z.e - z.l - z.r - z.p) ORDER BY br.name)
               FROM (SELECT q.branch_id, sum(q.earned)::bigint e, sum(q.lowered)::bigint l, sum(q.recovered)::bigint r, sum(q.paid)::bigint p FROM public.payout_batch_branches q
                      WHERE q.tenant_id = b.tenant_id AND q.batch_id = b.id GROUP BY q.branch_id) z JOIN public.branches br ON br.tenant_id = b.tenant_id AND br.id = z.branch_id), '[]'::jsonb),
    'preview', CASE WHEN b.state = 'draft' THEN coalesce((
               WITH k AS MATERIALIZED (SELECT q.staff_id, e.contribution_id FROM public.commission_batch_candidates(b.tenant_id, b.id) q LEFT JOIN public.commission_adjustments x ON x.tenant_id = b.tenant_id AND x.id = q.adjustment_id
                                         JOIN public.commission_entitlements e ON e.tenant_id = b.tenant_id AND e.id = coalesce(q.entitlement_id, x.entitlement_id))
               SELECT jsonb_agg(jsonb_build_object('staff_id', z.staff_id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = b.tenant_id AND st.id = z.staff_id),
                 'gross', z.g, 'adjustments', -(z.l + z.n), 'carry_forward_in', z.c, 'net_payable', z.p, 'carry_forward_out', z.c + z.n - z.r, 'lowered', z.l, 'recovered', z.r, 'set_off', z.o,
                 'types', (SELECT coalesce(jsonb_agg(DISTINCT c.contribution_type), '[]'::jsonb) FROM k -- 0274: a draft names what was earned, as the batch does
                             JOIN public.commission_contributions c ON c.tenant_id = b.tenant_id AND c.id = k.contribution_id WHERE k.staff_id = z.staff_id)) ORDER BY z.p DESC, z.staff_id)
               FROM (SELECT q.staff_id, sum(q.earned)::bigint g, sum(q.lowered)::bigint l, sum(q.debt_new)::bigint n, sum(q.debt_in)::bigint c, sum(q.paid)::bigint p, sum(q.recovered)::bigint r, max(q.set_off) o
                       FROM public.commission_batch_split(b.tenant_id, b.id) q GROUP BY q.staff_id) z), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint

-- commission_mine (from 0269_commission_recovery.sql)
CREATE OR REPLACE FUNCTION public.commission_mine(p_month text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  v_from timestamptz;
  v_to timestamptz;
BEGIN
  IF coalesce(p_month, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  v_from := to_date(p_month || '-01', 'YYYY-MM-DD')::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_to := (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jakarta';
  RETURN jsonb_build_object('role', a.role, 'month', p_month,
    'rows', public.commission_rows_json(a.tenant_id, a.staff_id, v_from, v_to),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('period', b.period_key, 'state', b.state, 'gross', l.gross, 'adjustments', l.adjustments,
                 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off, 'paid_at', b.paid_at) ORDER BY b.period_start DESC)
               FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id), '[]'::jsonb),
    'debt', coalesce((SELECT sum(d.amount) FROM public.commission_debt(a.tenant_id, a.staff_id) d), 0)
      -- 0274: and what was taken back of paid commission since the last batch
      - coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = a.staff_id AND public.commission_entitlement_paid(x.tenant_id, x.entitlement_id)
                   AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0),
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', r.amount, 'state', r.state)) FROM public.staff_commission_receivables r
                              WHERE r.tenant_id = a.tenant_id AND r.staff_id = a.staff_id), '[]'::jsonb));
END
$$;
