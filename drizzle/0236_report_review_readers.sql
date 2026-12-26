-- 0236_report_review_readers: b-report-3
-- N11, P29 (rulebook 20, 46, 61; owner question 21). Expand only: readers, no table and no command. Each one takes its role, clinic and branch from
-- dashboard_actor (no staff_access lock, DEC-220) and carries no patient and no clinical text.

-- ── 1. Laporan Perawatan per treatment: how often it was done, what it was worth, its materials and its performers' commission, in the K7 parts. ──
-- The value and cost rows are the rows K2 and K7 count, so the columns add up to them: value = K2 without products and consultation fees, material = K7
-- material_cost, commission = K7 performer_commission. item_id null: a cost no treatment names. Products handed over are not here.
CREATE FUNCTION public.report_treatments(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
  t uuid := a.tenant_id;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  RETURN (
    WITH bt AS (SELECT b.id, b.timezone AS tz FROM public.branches b WHERE b.tenant_id = t AND (a.branch_id IS NULL OR b.id = a.branch_id)),
    f AS (
      SELECT public.package_plan_service(t, e.plan_item_id) AS item_id, 1 AS done, 0::bigint AS value, 0::bigint AS material, 0::bigint AS commission, 0 AS uncosted, 0 AS estimated
        FROM public.treatment_executions e JOIN bt ON bt.id = e.branch_id
       WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at >= v_lo AND e.finished_at < v_hi AND (e.finished_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT CASE WHEN k.source_kind = 'treatment_execution' THEN (SELECT public.package_plan_service(t, e.plan_item_id) FROM public.treatment_executions e WHERE e.tenant_id = t AND e.id = k.source_id)
                  ELSE (SELECT s.service_item_id FROM public.package_sessions s WHERE s.tenant_id = t AND s.id = k.source_id) END, 0, k.amount, 0, 0, 0, 0
        FROM public.kpi_k2_facts(t, p_from, p_to) k JOIN bt ON bt.id = k.branch_id WHERE k.dim IN ('treatment','session')
      UNION ALL
      SELECT public.package_plan_service(t, r.plan_item_id), 0, 0, v.value, 0, (v.uncosted_qty <> 0)::integer, 0
        FROM public.stock_movements m JOIN bt ON bt.id = m.branch_id
        JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
        JOIN public.material_consumptions c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
        JOIN public.material_requests r ON r.tenant_id = c.tenant_id AND r.id = c.request_id
       WHERE m.tenant_id = t AND m.kind = 'consume' AND m.source_kind = 'material_consumption' AND m.created_at >= v_lo AND m.created_at < v_hi
         AND (m.created_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT public.package_plan_service(t, r.plan_item_id), 0, 0, 0, 0, 0, 1
        FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id JOIN bt ON bt.id = c.branch_id
        JOIN public.material_requests r ON r.tenant_id = c.tenant_id AND r.id = c.request_id
       WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi AND (c.consumed_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT CASE WHEN c.source_kind = 'treatment_execution' THEN (SELECT public.package_plan_service(t, e.plan_item_id) FROM public.treatment_executions e WHERE e.tenant_id = t AND e.id = c.source_id) END,
             0, 0, 0, -y.amount, 0, 0
        FROM (SELECT e.contribution_id, e.branch_id, e.accrued_at AS at, e.amount FROM public.commission_entitlements e WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi
              UNION ALL
              SELECT e.contribution_id, x.branch_id, x.adjusted_at, x.amount FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
               WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi) y
        JOIN bt ON bt.id = y.branch_id JOIN public.commission_contributions c ON c.tenant_id = t AND c.id = y.contribution_id AND c.contribution_type = 'performer'
       WHERE (y.at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to),
    g AS (SELECT f.item_id, sum(f.done)::integer AS done, sum(f.value)::bigint AS value, sum(f.material)::bigint AS material, sum(f.commission)::bigint AS commission,
                 sum(f.uncosted)::integer AS uncosted, sum(f.estimated)::integer AS estimated FROM f GROUP BY f.item_id)
    SELECT jsonb_build_object('from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'rows', coalesce(jsonb_agg(jsonb_build_object('item_id', g.item_id,
             'name', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = t AND v.item_id = g.item_id AND v.state IN ('active','superseded') ORDER BY v.version DESC LIMIT 1),
             'done', g.done, 'value', g.value, 'material', g.material, 'commission', g.commission, 'uncosted', g.uncosted, 'estimated', g.estimated)
             ORDER BY g.item_id IS NULL, g.value DESC, g.done DESC, g.item_id), '[]'::jsonb))
      FROM g WHERE g.done <> 0 OR g.value <> 0 OR g.material <> 0 OR g.commission <> 0 OR g.uncosted <> 0);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_treatments(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_treatments(date, date, uuid) TO clinic_app;--> statement-breakpoint

-- ── 2. Laporan Staf: how each performer's treatments ended (rulebook 61). Counts only; the written reason stays in the treatment. ──
CREATE FUNCTION public.report_treatment_stops(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', x.staff_id, 'name', x.name, 'finished', x.n, 'patient_stop', x.p, 'other_stop', x.o) ORDER BY x.p DESC, x.n DESC, x.name, x.staff_id)
    FROM (SELECT e.performer_staff_id AS staff_id, s.display_name AS name, count(*) AS n, count(*) FILTER (WHERE e.outcome = 'patient_stop') AS p,
                 count(*) FILTER (WHERE e.outcome IN ('medical_stop','clinic_stop')) AS o
            FROM public.treatment_executions e JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
            JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.performer_staff_id
           WHERE e.tenant_id = a.tenant_id AND e.state = 'finished' AND (a.branch_id IS NULL OR e.branch_id = a.branch_id)
             AND e.finished_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC' AND e.finished_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
             AND (e.finished_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to
           GROUP BY e.performer_staff_id, s.display_name) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_treatment_stops(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_treatment_stops(date, date, uuid) TO clinic_app;--> statement-breakpoint

-- ── 3. Laporan Operasional: appointments the clinic cancelled, per branch, cause and who declared it (rulebook 20). Same appointments as the K12 dims. ──
CREATE FUNCTION public.report_clinic_cancellations(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', x.branch_id, 'cause', x.cancel_cause, 'staff_id', x.state_changed_by, 'name', x.name, 'n', x.n)
                                    ORDER BY x.branch, x.n DESC, x.cancel_cause, x.name, x.state_changed_by)
    FROM (SELECT ap.branch_id, b.name AS branch, ap.cancel_cause, ap.state_changed_by, s.display_name AS name, count(*) AS n
            FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
            LEFT JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.state_changed_by
           WHERE ap.tenant_id = a.tenant_id AND ap.cancel_cause IS NOT NULL AND (a.branch_id IS NULL OR ap.branch_id = a.branch_id)
             AND ap.starts_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC' AND ap.starts_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
             AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to
           GROUP BY ap.branch_id, b.name, ap.cancel_cause, ap.state_changed_by, s.display_name) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_clinic_cancellations(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_clinic_cancellations(date, date, uuid) TO clinic_app;--> statement-breakpoint

-- ── 4. Atribusi: the names behind the assignee ids of dashboard_kpi k13, for the same leads and nobody else. ──
CREATE FUNCTION public.report_lead_assignees(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN coalesce((SELECT jsonb_object_agg(s.id, s.display_name) FROM public.staff s
    WHERE s.tenant_id = a.tenant_id AND EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = s.tenant_id AND l.assignee_staff_id = s.id AND (a.branch_id IS NULL OR l.branch_id = a.branch_id)
      AND l.created_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC' AND l.created_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
      AND public.tax_local_date(l.tenant_id, l.created_at, l.branch_id) BETWEEN p_from AND p_to)), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_lead_assignees(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_lead_assignees(date, date, uuid) TO clinic_app;--> statement-breakpoint

-- ── 5. Aktivitas mencurigakan (rulebook 46): one row per money action the owner or auditor should look at. Read only: no score, no block. ──
-- amount: whole rupiah, always positive; null = no value known. by: who asked or did it; ok: who approved. reason: free text that may name a patient, so
-- it is given to the owner only, except the reason of a manual discount. subject: the record its page opens.
CREATE FUNCTION public.audit_unusual_rows(t uuid, p_from date, p_to date, p_branch uuid)
RETURNS TABLE (kind text, id uuid, at timestamptz, branch_id uuid, amount bigint, by_id uuid, by_role text, ok_id uuid, ok_role text, reason text, marks text[], subject text, subject_id uuid, small boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH w AS (SELECT (p_from - 1)::timestamp AT TIME ZONE 'UTC' AS lo, (p_to + 2)::timestamp AT TIME ZONE 'UTC' AS hi),
  x AS (
    SELECT 'manual_discount' AS kind, l.id, i.issued_at AS at, l.branch_id, l.discount AS amount, coalesce(ap.requested_by, i.issued_by) AS by_id, coalesce(ap.requested_as, i.issued_as) AS by_role,
           ap.decided_by AS ok_id, ap.decided_as AS ok_role, coalesce(ap.request_reason, ap.decision_reason) AS reason,
           CASE WHEN l.discount = l.unit_price * l.quantity THEN ARRAY['free'] WHEN l.discount * 2 >= l.unit_price * l.quantity THEN ARRAY['half'] ELSE '{}' END AS marks, 'invoice' AS subject, i.id AS subject_id, false AS small
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND l.discount_kind = 'manual' AND l.discount > 0
    UNION ALL
    -- billed at Rp0 without a discount: worth its catalog price. One made free by a discount or a promo code is listed as that, with the mark 'free'
    SELECT 'free_treatment', l.id, i.issued_at, l.branch_id, (cv.normal_price * l.quantity)::bigint, i.issued_by, i.issued_as, NULL, NULL, NULL, '{}', 'invoice', i.id, false
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND ci.kind = 'service' AND l.line_total = 0 AND l.discount_kind IS NULL AND l.substitution_id IS NULL
    UNION ALL
    SELECT 'void', i.id, i.voided_at, i.branch_id, (SELECT coalesce(sum(l.line_total), 0)::bigint FROM public.invoice_lines l WHERE l.tenant_id = t AND l.invoice_id = i.id),
           ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.request_reason, '{}', 'invoice', i.id, false
      FROM w, public.invoices i LEFT JOIN public.approvals ap ON ap.tenant_id = i.tenant_id AND ap.id = i.void_approval_id
     WHERE i.tenant_id = t AND i.state = 'void' AND i.voided_at >= w.lo AND i.voided_at < w.hi
    UNION ALL
    SELECT 'refund', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason,
           CASE WHEN r.delivered THEN ARRAY['delivered'] ELSE '{}'::text[] END
           -- another method than the bill was paid with; money that came from the patient's balance names none
           || CASE WHEN r.paid_method IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated AND pa.method = r.paid_method)
                    AND EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated) THEN ARRAY['other_method'] ELSE '{}'::text[] END, 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', b.id, b.created_at, b.branch_id, -b.amount, b.created_by, b.created_as, NULL, NULL, b.reason, '{}', NULL, NULL, false
      FROM w, public.balance_entries b
     WHERE b.tenant_id = t AND b.kind = 'cash_refund' AND b.created_at >= w.lo AND b.created_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = t AND r.cash_entry_id = b.id)
    UNION ALL
    SELECT 'write_off', o.id, o.created_at, o.branch_id, o.amount, o.requested_by, NULL, o.approved_by, NULL, o.reason, '{}', 'receivable', o.receivable_id, false
      FROM w, public.write_offs o WHERE o.tenant_id = t AND o.created_at >= w.lo AND o.created_at < w.hi
    UNION ALL
    SELECT 'stock_variance', m.id, m.created_at, m.branch_id, CASE WHEN v.uncosted_qty = 0 THEN abs(v.value) END, c.started_by, c.started_as, ap.decided_by, ap.decided_as, c.reason,
           ARRAY[CASE WHEN m.quantity < 0 THEN 'short' ELSE 'surplus' END], 'stock_count', c.id, false
      FROM w, public.stock_movements m JOIN public.stock_counts c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
      JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
     WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= w.lo AND m.created_at < w.hi
    UNION ALL
    SELECT 'released_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT l.line_total FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.plan_item_id = r.plan_item_id ORDER BY l.created_at, l.id LIMIT 1),
                    (SELECT p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = cv.item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                               ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price)
                       FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id WHERE p.tenant_id = t AND p.id = r.plan_item_id)),
           r.released_by, r.released_as, r.authorized_by, NULL, NULL, '{}', NULL, NULL, false
      FROM w, public.addition_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', d.id, d.decided_at, d.branch_id, d.amount, d.decided_by, d.decided_as, NULL, NULL, ap.state_reason,
           ARRAY[CASE WHEN ap.cancel_cause = 'doctor' THEN 'doctor' ELSE 'clinic' END], NULL, NULL, false
      FROM w, public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
     WHERE d.tenant_id = t AND d.decision_code IN ('clinic_cancel','clinic_refund') AND d.decided_at >= w.lo AND d.decided_at < w.hi
    UNION ALL
    -- the count a shift was settled with; a blind first count (0197) is replaced by the one after it. small: within SET-13, only in the totals
    SELECT 'cash_difference', c.id, c.counted_at, c.branch_id, abs(c.counted_cash - c.expected_cash), c.counted_by, c.counted_as, ap.decided_by, ap.decided_as, c.reason,
           ARRAY[CASE WHEN c.counted_cash < c.expected_cash THEN 'short' ELSE 'surplus' END], 'shift', c.shift_id, abs(c.counted_cash - c.expected_cash) <= c.threshold
      FROM w, public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
     WHERE c.tenant_id = t AND c.counted_cash <> c.expected_cash AND c.counted_at >= w.lo AND c.counted_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.cash_shift_counts n WHERE n.tenant_id = t AND n.shift_id = c.shift_id AND n.seq > c.seq)
    UNION ALL
    SELECT 'promo', u.id, u.consumed_at, u.branch_id, u.discount, i.issued_by, i.issued_as, NULL, NULL, (SELECT 'Kode ' || pc.code FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id),
           CASE WHEN EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = t AND l.id = u.invoice_line_id AND l.line_total = 0) THEN ARRAY['free'] ELSE '{}' END, 'invoice', i.id, false
      FROM w, public.promo_usages u JOIN public.invoices i ON i.tenant_id = u.tenant_id AND i.id = u.invoice_id
     WHERE u.tenant_id = t AND u.state = 'consumed' AND u.consumed_at >= w.lo AND u.consumed_at < w.hi
    UNION ALL
    SELECT 'sample', s.id, s.recorded_at, s.branch_id, (SELECT CASE WHEN bool_and(v.uncosted_qty = 0) THEN abs(sum(v.value))::bigint END FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                                                          WHERE m.tenant_id = t AND m.source_kind = 'stock_sample' AND m.source_id = s.id),
           s.recorded_by, s.recorded_as, NULL, NULL, s.note, '{}', NULL, NULL, false
      FROM w, public.stock_samples s WHERE s.tenant_id = t AND s.recorded_at >= w.lo AND s.recorded_at < w.hi
    UNION ALL
    -- visit_close refuses a visit with unbilled work, so what is left unbilled is still open the day after
    SELECT 'unbilled_visit', v.id, v.checked_in_at, v.branch_id, NULL, v.checked_in_by, NULL, NULL, NULL, NULL, '{}', NULL, NULL, false
      FROM w, public.visits v
     WHERE v.tenant_id = t AND v.closed_at IS NULL AND v.checked_in_at >= w.lo AND v.checked_in_at < w.hi AND public.tax_local_date(t, v.checked_in_at, v.branch_id) < public.tax_local_date(t, clock_timestamp(), v.branch_id)
       AND (public.treatment_unbilled_counted(v) OR public.addition_unbilled_counted(t, v.id) OR public.product_unbilled(t, v.id, true)))
  SELECT x.kind, x.id, x.at, x.branch_id, x.amount, x.by_id, x.by_role, x.ok_id, x.ok_role, x.reason, x.marks, x.subject, x.subject_id, x.small
    FROM x WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND public.tax_local_date(t, x.at, x.branch_id) BETWEEN p_from AND p_to
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_unusual_rows(uuid, date, date, uuid) FROM PUBLIC;--> statement-breakpoint

-- The list, largest first (p_kinds: the owner's filter; the auditor always gets every kind), how many there are per kind, and the 30 days up to p_to per
-- person: everything a person asked for and everything a person approved, the small cash differences included.
CREATE FUNCTION public.audit_unusual(p_from date, p_to date, p_branch uuid DEFAULT NULL, p_kinds text[] DEFAULT NULL, p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','auditor'], p_branch);
  v_kinds text[] := CASE WHEN a.role = 'owner' THEN p_kinds END;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: limit' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH r AS MATERIALIZED (SELECT * FROM public.audit_unusual_rows(a.tenant_id, least(p_from, p_to - 29), p_to, a.branch_id)),
    d AS (SELECT r.*, public.tax_local_date(a.tenant_id, r.at, r.branch_id) AS day FROM r),
    l AS (SELECT d.* FROM d WHERE NOT d.small AND d.day >= p_from),
    s AS (SELECT s.id, s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id),
    p AS (SELECT q.side, q.staff_id, count(*) AS n, coalesce(sum(q.amount), 0)::bigint AS amount, count(*) FILTER (WHERE q.amount IS NULL) AS unknown, jsonb_agg(DISTINCT q.kind) AS kinds
            FROM (SELECT 'by' AS side, d.by_id AS staff_id, d.amount, d.kind FROM d WHERE d.day > p_to - 30 AND d.by_id IS NOT NULL
                  UNION ALL SELECT 'ok', d.ok_id, d.amount, d.kind FROM d WHERE d.day > p_to - 30 AND d.ok_id IS NOT NULL) q GROUP BY q.side, q.staff_id)
    SELECT jsonb_build_object('from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'role', a.role, 'kinds', to_jsonb(v_kinds),
      'counts', coalesce((SELECT jsonb_object_agg(c.kind, c.n) FROM (SELECT l.kind, count(*) AS n FROM l GROUP BY l.kind) c), '{}'::jsonb),
      'rows', coalesce((SELECT jsonb_agg(z.j ORDER BY z.o) FROM (
        SELECT row_number() OVER (ORDER BY l.amount DESC NULLS LAST, l.at DESC, l.kind, l.id) AS o, jsonb_build_object('kind', l.kind, 'id', l.id, 'at', l.at, 'branch_id', l.branch_id, 'amount', l.amount,
                 'by', CASE WHEN l.by_id IS NOT NULL THEN jsonb_build_object('name', (SELECT s.display_name FROM s WHERE s.id = l.by_id), 'role', l.by_role) END,
                 'ok', CASE WHEN l.ok_id IS NOT NULL THEN jsonb_build_object('name', (SELECT s.display_name FROM s WHERE s.id = l.ok_id), 'role', l.ok_role) END,
                 'reason', CASE WHEN a.role = 'owner' OR l.kind IN ('manual_discount','promo') THEN l.reason END, 'marks', to_jsonb(l.marks), 'subject', l.subject, 'subject_id', l.subject_id) AS j
          FROM l WHERE v_kinds IS NULL OR l.kind = ANY (v_kinds) ORDER BY o LIMIT p_limit) z), '[]'::jsonb),
      'people_from', p_to - 29,
      'people', coalesce((SELECT jsonb_agg(jsonb_build_object('side', p.side, 'staff_id', p.staff_id, 'name', s.display_name, 'n', p.n, 'amount', p.amount, 'unknown', p.unknown, 'kinds', p.kinds)
                                           ORDER BY p.side, p.amount DESC, p.n DESC, s.display_name, p.staff_id) FROM p LEFT JOIN s ON s.id = p.staff_id), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_unusual(date, date, uuid, text[], integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.audit_unusual(date, date, uuid, text[], integer) TO clinic_app;
