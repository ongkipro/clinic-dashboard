-- P18 review (R3, money; RULEBOOK nos. 34, 36, 37): repairs after 0220 and 0222.
-- (1) target_closing_value: a session corrected after its package closed changed the closing value of the month of that close. The close keeps
--     its number; the correction takes the session off on the day it was decided.
-- (2) unopened material that a stock count of the room found after the treatment is already in the stock: the correction leaves it alone.
-- (3) package_lost_days refuses a date that does not exist and a span over the maximum of SET-8 with its reason, not with a raw error.
-- (4) notices: each step of a correction to the person whose turn it is, and the manager 14 days before a package with unused sessions ends.
-- (5) package_session_reversal_get: no price for the treatment room, no free text (it may name a patient) for the auditor.
-- (6) package_expiring takes its 200 rows after the packages without unused sessions are left out.
-- No table changes; every replaced function keeps its owner, grants and search_path.
-- target_closing_value: from 0187
CREATE OR REPLACE FUNCTION public.target_closing_value(p_tenant uuid, p_staff uuid, p_from timestamptz, p_to timestamptz, p_branch uuid DEFAULT NULL) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH hit AS MATERIALIZED ( -- 0187: the lines with a flow in the window; every other line's net is 0
    SELECT a.invoice_line_id AS id FROM public.payment_allocations a
     WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to AND a.invoice_line_id IS NOT NULL
    UNION SELECT d.applied_line_id FROM public.booking_deposits d
     WHERE d.tenant_id = p_tenant AND d.state = 'applied' AND d.decided_at >= p_from AND d.decided_at < p_to
    UNION SELECT rl.invoice_line_id FROM public.payment_allocations a JOIN public.receivable_lines rl ON rl.tenant_id = a.tenant_id AND rl.receivable_id = a.receivable_id
     WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to
    UNION SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.paid_at >= p_from AND r.paid_at < p_to
    UNION SELECT l.id FROM public.balance_entries b JOIN public.treatment_executions e ON e.tenant_id = b.tenant_id AND e.id = b.source_id
      JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = e.visit_id JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
     WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.created_at >= p_from AND b.created_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.package_substitutions ps JOIN public.packages pk ON pk.tenant_id = ps.tenant_id AND pk.id = ps.package_id
     WHERE ps.tenant_id = p_tenant AND ps.state = 'approved' AND ps.decided_at >= p_from AND ps.decided_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.closed_at >= p_from AND pk.closed_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.package_session_reversals r JOIN public.packages pk ON pk.tenant_id = r.tenant_id AND pk.id = r.package_id -- 0225
     WHERE r.tenant_id = p_tenant AND r.balance_entry_id IS NOT NULL AND r.decided_at >= p_from AND r.decided_at < p_to AND pk.invoice_line_id IS NOT NULL
  ), lines AS (
    SELECT l.* FROM hit JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = hit.id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE i.tenant_id = p_tenant AND i.state = 'issued' AND NOT i.counter AND NOT i.consultation
       AND (p_branch IS NULL OR i.sold_branch_id = p_branch)
       -- 0187: judged once per catalog version; and a staff member without an attributed sale reads no line
       AND l.catalog_version_id IN (SELECT cv.id FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND 'closing_bc' = ANY (public.commission_item_scopes(cv.tenant_id, cv.id)))
       AND EXISTS (SELECT 1 FROM public.commission_sale_attributions sa WHERE sa.tenant_id = p_tenant AND sa.state = 'active' AND sa.closing_bc_staff_id = p_staff)
       AND EXISTS (SELECT 1 FROM public.commission_sale_attributions sa WHERE sa.tenant_id = i.tenant_id AND sa.invoice_id = i.id AND sa.state = 'active'
                     AND sa.closing_bc_staff_id = p_staff)
       AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
                        WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id)
  ), flows AS (
    -- inflows: allocations (not simulated), applied deposits, the receivable share collected in the window
    SELECT (SELECT coalesce(sum(a.amount - a.vat_portion), 0) FROM public.payment_allocations a
             WHERE a.tenant_id = l.tenant_id AND a.invoice_line_id = l.id AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to)
         + (SELECT coalesce(sum(d.amount - d.vat_amount), 0) FROM public.booking_deposits d
             WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied' AND d.decided_at >= p_from AND d.decided_at < p_to)
         + coalesce((SELECT sum(public.target_net(public.target_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id, p_to)
                                                 - public.target_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id, p_from), l))
                       FROM public.receivable_lines rl WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id), 0)
         -- reductions: paid refunds; interrupted moves of an execution matched to this line; cheaper substitutions; package closes
         - (SELECT coalesce(sum(r.amount - r.vat_reversed), 0) FROM public.refunds r
             WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.paid_at >= p_from AND r.paid_at < p_to)
         - coalesce((SELECT sum(public.target_net(b.amount, l)) FROM public.balance_entries b
                       JOIN public.treatment_executions e ON e.tenant_id = b.tenant_id AND e.id = b.source_id
                       JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                      WHERE b.tenant_id = l.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution'
                        AND b.created_at >= p_from AND b.created_at < p_to AND e.visit_id = i.visit_id AND l.substitution_id IS NULL
                        AND (l.plan_item_id = e.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id)
                                                                AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id))), 0)
         - coalesce((SELECT sum(public.target_net(-ps.difference, l)) FROM public.package_substitutions ps JOIN public.packages pk ON pk.tenant_id = ps.tenant_id AND pk.id = ps.package_id
                      WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND ps.state = 'approved' AND ps.difference < 0
                        AND ps.decided_at >= p_from AND ps.decided_at < p_to), 0)
         - coalesce((SELECT sum(public.target_net(greatest(0, public.package_paid(pk)
                                   - (SELECT coalesce(sum(s.allocated_value), 0) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id
                                        AND (s.state = 'redeemed' OR s.state = 'reversed' AND s.reversed_at >= pk.closed_at))), l)) -- 0225: as it was at the close
                       FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND pk.state IN ('expired','cancelled')
                        AND pk.closed_at >= p_from AND pk.closed_at < p_to), 0)
         -- 0225: a session of a closed package corrected in the window: its value went to the balance
         - coalesce((SELECT sum(public.target_net(r.amount, l)) FROM public.package_session_reversals r JOIN public.packages pk ON pk.tenant_id = r.tenant_id AND pk.id = r.package_id
                      WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND r.balance_entry_id IS NOT NULL AND r.decided_at >= p_from AND r.decided_at < p_to), 0) AS net
      FROM lines l
  )
  SELECT greatest(0, coalesce(sum(net), 0))::bigint FROM flows
$$;--> statement-breakpoint
-- A count of the room after the treatment has this batch: what was still unopened is in the counted number already.
CREATE FUNCTION public.package_material_recounted(p_tenant uuid, p_execution uuid, p_batch uuid, p_depot uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.treatment_executions e
                   JOIN public.stock_count_lines l ON l.tenant_id = e.tenant_id AND l.batch_id = p_batch AND l.depot_id = p_depot AND l.counted_at > e.finished_at
                   JOIN public.stock_counts c ON c.tenant_id = l.tenant_id AND c.id = l.count_id AND c.state NOT IN ('rejected','cancelled')
                  WHERE e.tenant_id = p_tenant AND e.id = p_execution)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_material_recounted(uuid, uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- package_session_reversal_decide: from 0222
CREATE OR REPLACE FUNCTION public.package_session_reversal_decide(p_reversal uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner']);
  r public.package_session_reversals;
  pk public.packages;
  s public.package_sessions;
  v_now timestamptz := clock_timestamp();
  v_block text;
  v_entry uuid;
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  c record;
  m record;
BEGIN
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = a.tenant_id AND x.id = p_reversal;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: reversal not found' USING ERRCODE = 'P0002';
  END IF;
  -- the lock order of the package commands: package, its sessions, then the rest
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = r.package_id FOR UPDATE;
  PERFORM 1 FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id ORDER BY x.seq FOR UPDATE;
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = a.tenant_id AND x.id = p_reversal FOR UPDATE;
  IF a.staff_id IN (r.requested_by, r.answered_by) THEN
    RAISE EXCEPTION 'ERR_APPROVER_IS_REQUESTER: another person decides' USING ERRCODE = 'P0422';
  END IF;
  IF r.state <> 'confirmed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN r.state = 'requested' THEN 'reversal_unanswered' ELSE 'reversal_decided' END USING ERRCODE = '55000';
  END IF;
  IF p_approve IS NULL OR length(coalesce(v_reason, '')) > 500 OR (NOT p_approve OR v_reason IS NOT NULL) AND length(coalesce(v_reason, '')) < 3 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = r.tenant_id AND x.id = r.session_id;
  IF NOT p_approve THEN
    UPDATE public.package_session_reversals SET state = 'rejected', decision_reason = v_reason, decided_by = a.staff_id, decided_as = a.role, decided_at = v_now
     WHERE tenant_id = r.tenant_id AND id = r.id;
    PERFORM public.audit_append('money_correction', 'package_session', s.id, 'success', 'session_reversal_rejected');
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'SessionReversalRejected', 'package_session_reversal', r.id, a.staff_id, a.role, jsonb_build_object('reversal_id', r.id, 'session_id', s.id));
    RETURN jsonb_build_object('state', 'rejected');
  END IF;
  v_block := public.package_session_reversal_block(s);
  IF v_block = 'not_counted' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_counted' USING ERRCODE = '55000';
  ELSIF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: %', v_block USING ERRCODE = 'P0422';
  END IF;
  -- the value back: a new session while the package is open, money on the balance once it is closed
  IF pk.state <> 'active' AND s.allocated_value > 0 THEN
    v_entry := public.balance_post(pk.tenant_id, pk.patient_id, pk.sold_branch_id, 'from_session_reversal', s.allocated_value,
                                   jsonb_build_object('source_kind', 'package_session', 'source_id', s.id), 'session_reversal:' || r.id::text, a.staff_id, a.role);
  END IF;
  UPDATE public.package_session_reversals SET state = 'approved', decision_reason = v_reason, decided_by = a.staff_id, decided_as = a.role, decided_at = v_now,
         amount = s.allocated_value, balance_entry_id = v_entry
   WHERE tenant_id = r.tenant_id AND id = r.id;
  UPDATE public.package_sessions SET state = 'reversed', reversed_at = v_now, version = version + 1 WHERE tenant_id = s.tenant_id AND id = s.id;
  IF pk.state = 'active' THEN
    INSERT INTO public.package_sessions (tenant_id, package_id, seq, service_item_id, allocated_value, tax_category, tax_basis, vat_base, vat_amount, replaces_session_id)
    SELECT s.tenant_id, s.package_id, max(x.seq) + 1, s.service_item_id, s.allocated_value, s.tax_category, s.tax_basis, s.vat_base, s.vat_amount, s.id
      FROM public.package_sessions x WHERE x.tenant_id = s.tenant_id AND x.package_id = s.package_id;
  END IF;
  -- the commission of that treatment (already paid out: it is taken from the next payout, BILL-15), and what the seller earned on money that
  -- went back to the balance of a closed package
  FOR c IN SELECT cc.id FROM public.commission_contributions cc WHERE cc.tenant_id = r.tenant_id AND cc.source_kind = 'treatment_execution' AND cc.source_id = r.execution_id ORDER BY cc.id LOOP
    PERFORM public.commission_reverse_contribution(r.tenant_id, c.id, 'session_reversal', 'package_session_reversal', r.id);
  END LOOP;
  IF v_entry IS NOT NULL AND pk.invoice_line_id IS NOT NULL THEN
    PERFORM public.commission_line_moved(pk.tenant_id, pk.invoice_line_id,
      greatest(0, public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id)
                  - (SELECT coalesce(sum(x.allocated_value), 0) FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.state = 'redeemed')
                  - pk.vat_reversed_amount)::bigint, 'session_reversal', 'package_session_reversal', r.id);
  END IF;
  -- only what the room said is still unopened goes back to the room's stock; the rest stays used
  FOR m IN SELECT x.batch_id, x.depot_id, sum((u ->> 'quantity')::numeric) AS quantity FROM jsonb_array_elements(r.unopened) u
             JOIN public.package_session_materials(r.tenant_id, r.execution_id) x ON x.line_id::text = u ->> 'line_id'
            WHERE NOT public.package_material_recounted(r.tenant_id, r.execution_id, x.batch_id, x.depot_id) -- 0225: a count found it already
            GROUP BY x.batch_id, x.depot_id ORDER BY x.batch_id LOOP
    PERFORM public.stock_move_depot(r.tenant_id, m.batch_id, m.depot_id, 'adjust', m.quantity, 'Bahan belum dibuka, sesi dikoreksi', 'package_session_reversal', r.id, a.staff_id, a.role, NULL);
  END LOOP;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, r.branch_id, 'SessionReversed', 'package_session', s.id, a.staff_id, a.role,
          jsonb_build_object('reversal_id', r.id, 'session_id', s.id, 'package_id', pk.id, 'patient_id', pk.patient_id));
  PERFORM public.audit_append('money_correction', 'package_session', s.id, 'success', 'session_reversed');
  RETURN jsonb_build_object('state', 'approved', 'amount', s.allocated_value, 'to', CASE WHEN v_entry IS NULL THEN 'package' ELSE 'balance' END);
END
$$;--> statement-breakpoint
-- package_session_reversal_get: from 0222
CREATE OR REPLACE FUNCTION public.package_session_reversal_get(p_session uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner','manager','fo_cashier','finance','auditor','doctor','nurse','therapist','facility_head']);
  s public.package_sessions;
  pk public.packages;
  r public.package_session_reversals;
  e public.treatment_executions;
  v_block text;
  v_open boolean;
  v_answers boolean;
  v_room boolean := a.role IN ('doctor','nurse','therapist','facility_head'); -- 0225: the room sees no price
  v_text boolean := a.role <> 'auditor'; -- 0225: the reasons may name a patient, whom the auditor sees masked
BEGIN
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = p_session;
  v_answers := s.reserved_execution_id IS NOT NULL AND public.package_session_reversal_answers(a.tenant_id, s.reserved_execution_id, a.staff_id, a.role, a.branch_id);
  IF s.id IS NULL OR a.role IN ('doctor','nurse','therapist','facility_head') AND NOT v_answers THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: session not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = s.package_id;
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.id = s.reserved_execution_id;
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = a.tenant_id AND x.session_id = s.id ORDER BY x.requested_at DESC, x.id DESC LIMIT 1;
  v_block := public.package_session_reversal_block(s);
  v_open := coalesce(r.state IN ('requested','confirmed','approved'), false);
  RETURN jsonb_build_object('session_id', s.id, 'seq', s.seq, 'state', s.state, 'value', CASE WHEN NOT v_room THEN s.allocated_value END, 'redeemed_at', s.redeemed_at, 'visit_id', s.reserved_visit_id,
    'service', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = s.tenant_id AND cv.item_id = s.service_item_id AND cv.state = 'active' LIMIT 1),
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.redeemed_branch_id),
    'package', jsonb_build_object('id', pk.id, 'state', pk.state, 'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id)),
    'owner_patient_id', pk.patient_id, 'patient', public.kasir_patient_json(s.tenant_id, coalesce(s.beneficiary_patient_id, pk.patient_id), a.role = 'auditor'),
    'performer', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = e.tenant_id AND x.id = e.performer_staff_id),
    'blocked', v_block, 'can_request', a.role IN ('fo_cashier','manager') AND s.redeemed_branch_id = a.branch_id AND v_block IS NULL AND NOT v_open,
    'can_answer', coalesce(r.state = 'requested' AND v_answers AND r.requested_by <> a.staff_id, false),
    'can_decide', coalesce(r.state = 'confirmed' AND a.role = 'owner' AND a.staff_id NOT IN (r.requested_by, r.answered_by), false),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', m.line_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'quantity', trunc(m.quantity),
                             'unopened', coalesce((SELECT (u ->> 'quantity')::numeric FROM jsonb_array_elements(coalesce(r.unopened, '[]'::jsonb)) u WHERE u ->> 'line_id' = m.line_id::text), 0),
                             'recounted', public.package_material_recounted(s.tenant_id, s.reserved_execution_id, m.batch_id, m.depot_id))
                             ORDER BY lb.name, b.batch_no, m.line_id)
                             FROM public.package_session_materials(s.tenant_id, s.reserved_execution_id) m
                             JOIN public.stock_items i ON i.tenant_id = s.tenant_id AND i.id = m.item_id
                             JOIN public.stock_batches b ON b.tenant_id = s.tenant_id AND b.id = m.batch_id
                             CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
                            WHERE m.quantity >= 1), '[]'::jsonb),
    'request', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'state', r.state, 'reason', CASE WHEN v_text THEN r.request_reason END, 'at', r.requested_at,
        'by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.requested_by), 'by_role', r.requested_as,
        'answer', CASE WHEN v_text THEN r.answer_reason END, 'answered_at', r.answered_at, 'answered_as', r.answered_as,
        'answered_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.answered_by),
        'decision', CASE WHEN v_text THEN r.decision_reason END, 'decided_at', r.decided_at,
        'decided_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.decided_by),
        'amount', CASE WHEN NOT v_room THEN r.amount END, 'to', CASE WHEN r.state = 'approved' THEN CASE WHEN r.balance_entry_id IS NULL THEN 'package' ELSE 'balance' END END) END);
END
$$;--> statement-breakpoint
-- package_lost_days: from 0220
CREATE OR REPLACE FUNCTION public.package_lost_days(pk public.packages, p jsonb, p_until date) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_from date;
  v_until date;
BEGIN
  IF coalesce(p ->> 'from', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(p ->> 'until', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lost_days' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_from := (p ->> 'from')::date;
    v_until := (p ->> 'until')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN -- 0225: 30 February
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lost_days' USING ERRCODE = '22023';
  END;
  IF v_until < v_from OR v_until - v_from + 1 > 1095 OR v_until > p_until OR v_from < public.tax_local_date(pk.tenant_id, pk.created_at, pk.sold_branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lost_days' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.package_extensions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.lost_from <= v_until AND x.lost_until >= v_from) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: days_already_counted' USING ERRCODE = '55000';
  END IF;
  RETURN v_until - v_from + 1;
END
$$;--> statement-breakpoint
-- package_expiring: from 0220
CREATE OR REPLACE FUNCTION public.package_expiring() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner','manager']);
BEGIN
  RETURN jsonb_build_object('days', 14, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'patient', public.kasir_patient_json(a.tenant_id, x.patient_id, false), 'name', x.name, 'branch', x.branch, 'last_day', x.last_day,
                                        'left', x.left_n, 'extended', x.extended) ORDER BY x.last_day, x.id)
      FROM (SELECT pk.id, pk.patient_id, cv.name, b.name AS branch, public.package_last_day(pk) AS last_day,
                   (SELECT count(*) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) AS left_n,
                   EXISTS (SELECT 1 FROM public.package_extensions e WHERE e.tenant_id = pk.tenant_id AND e.package_id = pk.id AND e.kind = 'patient') AS extended
              FROM public.packages pk JOIN public.branches b ON b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
              JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
             WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND (a.role = 'owner' OR pk.sold_branch_id = a.branch_id)
               AND pk.validity_end < clock_timestamp() + interval '16 days'
               AND public.package_last_day(pk) BETWEEN (clock_timestamp() AT TIME ZONE b.timezone)::date AND (clock_timestamp() AT TIME ZONE b.timezone)::date + 14
               AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) -- 0225
             ORDER BY pk.validity_end LIMIT 200) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- ── notices ──
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('session_reversal_asked', 'Sesi paket mungkin salah pasien, mohon dijawab', '{doctor,nurse,therapist,facility_head}', '{package_session}', false),
  ('session_reversal_confirmed', 'Koreksi sesi paket menunggu keputusan owner', '{owner}', '{package_session}', false),
  ('session_reversal_done', 'Permintaan koreksi sesi paket sudah selesai', '{fo_cashier,manager}', '{package_session}', false),
  ('session_reversal_record', 'Sesi paket dikoreksi, rekam medisnya perlu adendum', '{doctor,facility_head}', '{package_session}', false),
  ('package_ending', 'Paket pasien hampir berakhir, masih ada sisa sesi', '{manager}', '{package}', false);--> statement-breakpoint
-- Asked: the performer who still works there (else the facility head). Confirmed: the owner. Finished: the one who asked, and after an approval
-- the doctor who writes the addendum (the performer, else the responsible doctor, else the facility head). In the transaction of the step.
CREATE FUNCTION public.package_session_reversal_tell() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  v_staff uuid;
BEGIN
  IF NEW.state = 'confirmed' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, 'session_reversal_confirmed', 'owner', NEW.branch_id, 'package_session', NEW.session_id, NEW.answered_by);
    RETURN NULL;
  END IF;
  IF NEW.state IN ('denied','rejected','approved') THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, 'session_reversal_done', NEW.requested_by, NEW.branch_id, 'package_session', NEW.session_id, coalesce(NEW.decided_by, NEW.answered_by));
  END IF;
  IF NEW.state IN ('requested','approved') THEN
    SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.execution_id;
    SELECT p.id INTO v_staff FROM (VALUES (e.performer_staff_id, 1), (e.supervisor_staff_id, 2)) p(id, n)
     WHERE p.id IS DISTINCT FROM NEW.requested_by
       AND EXISTS (SELECT 1 FROM public.staff_roles r JOIN public.staff_branches b ON b.tenant_id = r.tenant_id AND b.staff_role_id = r.id AND b.branch_id = NEW.branch_id
                    WHERE r.tenant_id = NEW.tenant_id AND r.staff_id = p.id AND (r.role = 'doctor' OR NEW.state = 'requested' AND p.n = 1 AND r.role IN ('nurse','therapist')))
     ORDER BY p.n LIMIT 1;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, CASE WHEN NEW.state = 'requested' THEN 'session_reversal_asked' ELSE 'session_reversal_record' END,
            CASE WHEN v_staff IS NULL THEN 'facility_head' END, v_staff, NEW.branch_id, 'package_session', NEW.session_id, coalesce(NEW.decided_by, NEW.requested_by));
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversal_tell() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER package_session_reversal_tell AFTER INSERT OR UPDATE OF state ON public.package_session_reversals FOR EACH ROW EXECUTE FUNCTION public.package_session_reversal_tell();--> statement-breakpoint
ALTER TABLE public.package_session_reversals ENABLE ALWAYS TRIGGER package_session_reversal_tell;--> statement-breakpoint
-- package_expiry_scan_tenant: from 0220
CREATE OR REPLACE FUNCTION public.package_expiry_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  c record;
  pk public.packages;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the expiry scan runs unbound' USING ERRCODE = '42501';
  END IF;
  FOR c IN SELECT x.tenant_id, x.id FROM public.packages x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.sold_branch_id
            WHERE x.tenant_id = p_tenant AND x.state = 'active'
              AND x.validity_end <= coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp())
              AND public.package_ends_at(x) <= coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp()) -- the last day is over
            ORDER BY x.tenant_id, x.validity_end, x.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || c.tenant_id::text, 0));
    SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = c.tenant_id AND x.id = c.id FOR UPDATE;
    CONTINUE WHEN pk.state <> 'active'
      OR EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.treatment_executions e ON e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id
                  WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND e.state IN ('started','paused'))
      -- a session reserved on a visit that opened in time keeps the package until that visit closes
      OR EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.visits v ON v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id
                  WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved' AND v.closed_at IS NULL AND v.checked_in_at < public.package_ends_at(pk));
    PERFORM public.package_close_do(pk, 'expired', 'validity_end', pk.created_by, pk.created_as, clock_timestamp());
    PERFORM public.package_audit_service(pk.tenant_id, 'money_correction', 'package', pk.id, 'success', 'package_expired');
    v_n := v_n + 1;
  END LOOP;
  -- 0225: the manager of the selling branch hears once that a package with unused sessions ends within 14 days (again after an extension)
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT w.tenant_id, 'package_ending', 'manager', w.sold_branch_id, 'package', w.id
    FROM public.packages w JOIN public.branches b ON b.tenant_id = w.tenant_id AND b.id = w.sold_branch_id
    JOIN public.tenants_registry t ON t.id = w.tenant_id AND t.lifecycle_state IN ('onboarding','live','suspended')
   WHERE w.tenant_id = p_tenant AND w.state = 'active' AND w.validity_end < coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp()) + interval '16 days'
     AND public.package_last_day(w) BETWEEN coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) AND coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) + 14
     AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = w.tenant_id AND s.package_id = w.id AND s.state IN ('available','reserved'))
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = w.tenant_id AND n.type = 'package_ending' AND n.subject_id = w.id
                        AND n.created_at > coalesce((SELECT max(x.created_at) FROM public.package_extensions x WHERE x.tenant_id = w.tenant_id AND x.package_id = w.id AND x.kind <> 'restore'), '-infinity'));
  RETURN v_n;
END
$$;
