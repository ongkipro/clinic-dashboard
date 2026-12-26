-- 0574_desk_day: r-desk (AU-front-1, 8, 9, 13), PR-7, PR-71, PR-76, PR-95. Expand only: one nullable column, three new functions, five bodies replaced with the same
-- signature; no right of an existing function changes. Rollback: the bodies named at each function; the column and the new functions can stay.

-- ── 1. Pasien pulang sebelum dilayani (AU-front-13): the patient came, no step was started, and she went home. A closed visit with its reason. ──
ALTER TABLE public.visits ADD COLUMN left_reason text;--> statement-breakpoint
ALTER TABLE public.visits ADD CONSTRAINT visits_left_reason_check CHECK (left_reason IS NULL OR left_reason IN ('long_wait','changed_mind','other'));--> statement-breakpoint

-- Roles, branch, locks and every refusal of visit_close, which closes it. Refused once anything was started: then it is an ordinary closing.
CREATE FUNCTION public.visit_leave(p_visit uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  v public.visits;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('long_wait','changed_mind','other') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: left_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[v.intake, v.doctor, v.selection, v.consent, v.payment, v.preparation, v.treatment, v.dispensing]) s(state) WHERE s.state NOT IN ('not_started','not_needed'))
     OR public.visit_served_at(v.tenant_id, v.id) IS NOT NULL OR public.visit_has_care(v.tenant_id, v.id)
     OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_started' USING ERRCODE = '55000';
  END IF;
  UPDATE public.visits SET left_reason = p_reason WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.visit_close(p_visit);
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'visit_left_unserved');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_leave(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_leave(uuid, text) TO clinic_app;--> statement-breakpoint

-- Laporan Operasional: how many went home before anything was done, per branch and reason, by the day they came. Readers of report_clinic_cancellations (0236).
CREATE FUNCTION public.report_left_unserved(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', x.branch_id, 'reason', x.left_reason, 'n', x.n) ORDER BY x.branch, x.n DESC, x.left_reason)
    FROM (SELECT v.branch_id, b.name AS branch, v.left_reason, count(*) AS n
            FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
           WHERE v.tenant_id = a.tenant_id AND v.left_reason IS NOT NULL AND v.closed_at IS NOT NULL AND (a.branch_id IS NULL OR v.branch_id = a.branch_id)
             AND v.checked_in_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC' AND v.checked_in_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
             AND (v.checked_in_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to
           GROUP BY v.branch_id, b.name, v.left_reason) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_left_unserved(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_left_unserved(date, date, uuid) TO clinic_app;--> statement-breakpoint

-- visits_today (on 0067): one field more, left_reason.
CREATE OR REPLACE FUNCTION public.visits_today(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Hari Ini' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'now', clock_timestamp(), 'timezone', b.timezone, 'today', today,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'checked_in_at', v.checked_in_at, 'appointment_id', v.appointment_id, 'starts_at', ap.starts_at,
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
               'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing, 'blocker', v.blocker, 'closed_at', v.closed_at, 'left_reason', v.left_reason)
             ORDER BY coalesce(ap.starts_at, v.checked_in_at), v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id) -- T-042
        LEFT JOIN public.appointments ap ON ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = p_branch
         AND (v.closed_at IS NULL OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb),
    'arrivals', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', ap.id, 'state', ap.state, 'starts_at', ap.starts_at, 'check_in_from', ap.starts_at - interval '2 hours',
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'service_name', cv.name)
             ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap
        JOIN public.patients pt ON pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id) -- T-042
        JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state IN ('booked','confirmed')
         AND (ap.starts_at AT TIME ZONE b.timezone)::date = today), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- audit_unusual_rows (on 0550): a visit closed without a bill says when the desk recorded that she went home first. It stays in the list: the desk itself wrote it.
CREATE OR REPLACE FUNCTION public.audit_unusual_rows(t uuid, p_from date, p_to date, p_branch uuid)
 RETURNS TABLE(kind text, id uuid, at timestamp with time zone, branch_id uuid, amount bigint, by_id uuid, by_role text, ok_id uuid, ok_role text, reason text, marks text[], subject text, subject_id uuid, small boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
AS $function$
  WITH w AS (SELECT (p_from - 1)::timestamp AT TIME ZONE 'UTC' AS lo, (p_to + 2)::timestamp AT TIME ZONE 'UTC' AS hi),
  x AS (
    SELECT 'manual_discount' AS kind, l.id, i.issued_at AS at, l.branch_id, l.discount AS amount, coalesce(ap.requested_by, i.issued_by) AS by_id, coalesce(ap.requested_as, i.issued_as) AS by_role,
           ap.decided_by AS ok_id, ap.decided_as AS ok_role, coalesce(ap.request_reason, ap.decision_reason,
             (SELECT public.discount_reason_text(t, dr.reason, dr.note, dr.original_line_id, dr.waives_fee) FROM public.line_discount_reasons dr WHERE dr.tenant_id = t AND dr.invoice_line_id = l.id)) AS reason,
           CASE WHEN l.discount = l.unit_price * l.quantity THEN ARRAY['free'] WHEN l.discount * 2 >= l.unit_price * l.quantity THEN ARRAY['half'] ELSE '{}' END AS marks, 'invoice' AS subject, i.id AS subject_id, false AS small
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND l.discount_kind = 'manual' AND l.discount > 0
    UNION ALL
    -- the lower price of a printed list (0284): nobody approved it, so the owner sees what was charged less
    SELECT 'listed_price', x.id, i.issued_at, x.branch_id, (x.system_price - x.listed_price) * l.quantity, x.created_by, x.created_as, NULL, NULL, x.note, '{}', 'invoice', i.id, false
      FROM w, public.line_listed_prices x JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.id = x.invoice_line_id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE x.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi
    UNION ALL
    -- billed at Rp0 without a discount: worth its catalog price. One made free by a discount or a promo code is listed as that, with the mark 'free'
    SELECT 'free_treatment', l.id, i.issued_at, l.branch_id, (cv.normal_price * l.quantity)::bigint, i.issued_by, i.issued_as, NULL, NULL, NULL, '{}', 'invoice', i.id, false
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND ci.kind = 'service' AND l.line_total = 0 AND l.discount_kind IS NULL AND l.substitution_id IS NULL
    UNION ALL
    -- started without a bill for a complaint or an incident (P06); it needed no approval
    SELECT 'free_treatment', f.id, e.started_at, f.branch_id, f.value, f.marked_by, f.marked_as, NULL, NULL, NULL, ARRAY['care'], 'visit', f.visit_id, false
      FROM w, public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
     WHERE f.tenant_id = t AND f.withdrawn_at IS NULL AND e.started_at >= w.lo AND e.started_at < w.hi
    UNION ALL
    SELECT 'void', i.id, i.voided_at, i.branch_id, (SELECT coalesce(sum(l.line_total), 0)::bigint FROM public.invoice_lines l WHERE l.tenant_id = t AND l.invoice_id = i.id),
           ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.request_reason, '{}', 'invoice', i.id, false
      FROM w, public.invoices i LEFT JOIN public.approvals ap ON ap.tenant_id = i.tenant_id AND ap.id = i.void_approval_id
     WHERE i.tenant_id = t AND i.state = 'void' AND i.voided_at >= w.lo AND i.voided_at < w.hi
    UNION ALL
    SELECT 'refund', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason,
           CASE WHEN r.delivered THEN ARRAY['delivered'] ELSE '{}'::text[] END
           -- another method than the bill was paid with; money that came from the patient's balance names none
           || CASE WHEN r.cause IS NULL AND r.paid_method IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa JOIN public.payments_now y ON y.tenant_id = pa.tenant_id AND y.id = pa.payment_id WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated AND y.method = r.paid_method)
                    AND EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated) THEN ARRAY['other_method'] ELSE '{}'::text[] END, 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind IS DISTINCT FROM 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason, '{}', 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind = 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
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
           r.released_by, r.released_as, r.authorized_by, NULL, NULL, '{}', 'visit', r.visit_id, false
      FROM w, public.addition_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    -- medicine out of the pharmacy before its bill was paid (0232). The reason can be clinical, so only its kind is told
    SELECT 'medicine_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT sum(l.line_total)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.dispensing_id = r.dispensing_id),
                    (SELECT (ceil(d.quantity) * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = si.catalog_item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                                           ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price))::bigint
                       FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                       JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.item_id = si.catalog_item_id AND cv.state = 'active' WHERE d.tenant_id = t AND d.id = r.dispensing_id)),
           r.released_by, r.released_as, NULL, NULL, NULL, ARRAY[CASE r.kind WHEN 'safety' THEN 'safety' ELSE 'complaint' END], NULL, NULL, false
      FROM w, public.dispensing_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    -- money an owner decided about their own work, because nobody else was left (N3, 51)
    SELECT 'own_decision', d.id, coalesce(d.closed_at, d.decided_at), d.branch_id, CASE WHEN d.lost_uncosted = 0 THEN d.lost_value END, d.decided_by, d.decided_as, ap.decided_by, ap.decided_as, d.reason, ARRAY['transfer'], 'transfer', d.transfer_id, false
      FROM w, public.depot_transfer_decisions d JOIN public.depot_transfers tr ON tr.tenant_id = d.tenant_id AND tr.id = d.transfer_id LEFT JOIN public.approvals ap ON ap.tenant_id = d.tenant_id AND ap.id = d.approval_id
     WHERE d.tenant_id = t AND d.kind = 'decide' AND d.lost > 0 AND d.state = 'posted' AND coalesce(ap.decided_by, d.decided_by) IN (tr.created_by, tr.closed_by)
       AND coalesce(d.closed_at, d.decided_at) >= w.lo AND coalesce(d.closed_at, d.decided_at) < w.hi
    UNION ALL
    SELECT 'own_decision', s.id, ap.decided_at, s.branch_id, s.amount, ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.decision_reason, ARRAY['merge'], NULL, NULL, false
      FROM w, public.patient_merge_shortages s JOIN public.approvals ap ON ap.tenant_id = s.tenant_id AND ap.id = s.approval_id
     WHERE s.tenant_id = t AND ap.state IN ('approved','rejected') AND ap.requested_by = ap.decided_by AND ap.decided_at >= w.lo AND ap.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', d.id, d.decided_at, d.branch_id, d.amount, coalesce(c.confirmed_by, d.decided_by), coalesce(c.confirmed_as, d.decided_as), NULL, NULL, coalesce(c.reason, d.decision_note, ap.state_reason),
           ARRAY[CASE WHEN coalesce(c.cause, ap.cancel_cause) = 'doctor' THEN 'doctor' ELSE 'clinic' END], NULL, NULL, false
      FROM w, public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.confirmed_at IS NOT NULL
     WHERE d.tenant_id = t AND d.decision_code IN ('clinic_cancel','clinic_refund','visit_stopped') AND c.cause IS DISTINCT FROM 'declined' AND d.decided_at >= w.lo AND d.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', x.id, x.decided_at, x.branch_id, x.amount, x.decided_by, x.decided_as, NULL, NULL, x.reason, ARRAY['corrected'], NULL, NULL, false
      FROM w, public.deposit_corrections x WHERE x.tenant_id = t AND x.decided_at >= w.lo AND x.decided_at < w.hi
    UNION ALL
    -- the count a shift was settled with, or its last one. A blind first count (0197) is replaced by the one after it, but the difference the reviewer decides
    -- (amount_rupiah) keeps the larger one: a recount that fits does not take the first difference off this list. small: within SET-13, only in the totals
    SELECT 'cash_difference', c.id, c.counted_at, c.branch_id, d.amount, c.counted_by, c.counted_as, CASE WHEN ap.state = 'approved' THEN ap.decided_by END, CASE WHEN ap.state = 'approved' THEN ap.decided_as END, c.reason,
           CASE WHEN c.counted_cash < c.expected_cash THEN ARRAY['short'] WHEN c.counted_cash > c.expected_cash THEN ARRAY['surplus'] ELSE '{}'::text[] END
           || CASE WHEN d.amount > abs(c.counted_cash - c.expected_cash) THEN ARRAY['recounted'] ELSE '{}'::text[] END
           || CASE WHEN ap.state = 'rejected' THEN ARRAY['rejected'] ELSE '{}'::text[] END, 'shift', c.shift_id, d.amount <= c.threshold
      FROM w, public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
      CROSS JOIN LATERAL (SELECT greatest(abs(c.counted_cash - c.expected_cash), coalesce(ap.amount_rupiah, 0)) AS amount) d
     WHERE c.tenant_id = t AND d.amount > 0 AND c.counted_at >= w.lo AND c.counted_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.cash_shift_counts n WHERE n.tenant_id = t AND n.shift_id = c.shift_id AND n.seq > c.seq)
    UNION ALL
    SELECT 'promo', u.id, u.consumed_at, u.branch_id, u.discount, i.issued_by, i.issued_as,
           -- q-market-5: who gave the voucher stands where the approver stands
           (SELECT pc.created_by FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id AND pc.patient_id IS NOT NULL), (SELECT pc.created_as FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id AND pc.patient_id IS NOT NULL),
           (SELECT CASE WHEN pc.patient_id IS NULL THEN 'Kode ' || pc.code ELSE 'Voucher pasien ' || pc.code || ': ' || public.voucher_reason_text(pc.voucher_reason, pc.voucher_note) END FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id),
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
    SELECT 'unbilled_visit', v.id, v.checked_in_at, v.branch_id, NULL, v.checked_in_by, NULL, NULL, NULL, NULL, '{}', 'visit', v.id, false
      FROM w, public.visits v
     WHERE v.tenant_id = t AND v.closed_at IS NULL AND v.checked_in_at >= w.lo AND v.checked_in_at < w.hi AND public.tax_local_date(t, v.checked_in_at, v.branch_id) < public.tax_local_date(t, clock_timestamp(), v.branch_id)
       AND (public.treatment_unbilled_counted(v) OR public.addition_unbilled_counted(t, v.id) OR public.product_unbilled(t, v.id, true))
    UNION ALL
    -- 0550: the patient came, the visit was closed, and nothing says why there is no bill
    SELECT 'visit_no_bill', v.id, v.closed_at, v.branch_id, NULL, v.closed_by, NULL, NULL, NULL, NULL,
           CASE WHEN EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = t AND i.visit_id = v.id AND i.state = 'void') THEN ARRAY['bill_void'] ELSE '{}'::text[] END
           || CASE WHEN EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = t AND e.visit_id = v.id) THEN ARRAY['examined'] ELSE '{}'::text[] END
           || CASE WHEN v.left_reason IS NOT NULL THEN ARRAY['left'] ELSE '{}'::text[] END, 'visit', v.id, false
      FROM w, public.visits v
     WHERE v.tenant_id = t AND v.closed_at >= w.lo AND v.closed_at < w.hi AND v.purpose IS DISTINCT FROM 'kontrol'
       AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = t AND i.visit_id = v.id AND i.state = 'issued')
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t AND e.visit_id = v.id)
       AND NOT EXISTS (SELECT 1 FROM public.visit_no_purchases x WHERE x.tenant_id = t AND x.visit_id = v.id AND x.withdrawn_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.consultation_fees x WHERE x.tenant_id = t AND x.visit_id = v.id)
       AND NOT EXISTS (SELECT 1 FROM public.consultation_controls x WHERE x.tenant_id = t AND x.used_visit_id = v.id)
       AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = t AND i.branch_id = v.branch_id AND i.state = 'issued' AND i.patient_id = ANY (public.patient_cluster(t, public.patient_canonical(t, v.patient_id)))
                         AND public.tax_local_date(t, i.issued_at, i.branch_id) = public.tax_local_date(t, v.closed_at, v.branch_id))
    UNION ALL
    -- 0550: one treatment and one item above the recipe
    SELECT 'material_over', md5(concat_ws(':', u.visit_id, u.plan_item_id, u.request_id, u.item_id))::uuid, u.last_at, b.id, CASE WHEN u.uncosted = 0 THEN round(u.value * (u.used - u.standard) / (u.used + u.wasted))::bigint END, e.performer_staff_id, NULL, NULL, NULL,
           lb.name || ': terpakai ' || replace(trim_scale(u.used)::text, '.', ',') || ' ' || si.unit || ', standar ' || replace(trim_scale(u.standard)::text, '.', ',') || ' ' || si.unit, '{}', 'visit', u.visit_id, false
      FROM public.branches b CROSS JOIN LATERAL public.material_usage_rows(t, b.id, p_from, p_to) u JOIN public.stock_items si ON si.tenant_id = t AND si.id = u.item_id CROSS JOIN LATERAL public.stock_item_label(t, si.catalog_item_id) lb
      CROSS JOIN LATERAL (SELECT x.performer_staff_id FROM public.treatment_executions x WHERE x.tenant_id = t AND x.visit_id = u.visit_id AND x.plan_item_id = u.plan_item_id ORDER BY x.state = 'finished' DESC, x.started_at LIMIT 1) e
     WHERE b.tenant_id = t AND (p_branch IS NULL OR b.id = p_branch) AND u.standard > 0 AND u.used > u.standard * 1.25
    UNION ALL
    -- 0550: a session of a package without an appointment of that patient that day
    SELECT 'session_no_booking', s.id, s.redeemed_at, s.redeemed_branch_id, s.allocated_value, e.performer_staff_id, NULL, NULL, NULL, NULL,
           CASE WHEN EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = t AND ap.id = v.appointment_id) THEN ARRAY['at_door'] ELSE '{}'::text[] END, 'visit', s.reserved_visit_id, false
      FROM w, public.package_sessions s JOIN public.treatment_executions e ON e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id JOIN public.visits v ON v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id
     WHERE s.tenant_id = t AND s.state = 'redeemed' AND s.redeemed_at >= w.lo AND s.redeemed_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = t AND ap.branch_id = v.branch_id AND ap.channel <> 'walk_in' AND ap.state <> 'cancelled'
                         AND ap.patient_id = ANY (public.patient_cluster(t, public.patient_canonical(t, v.patient_id))) AND public.tax_local_date(t, ap.starts_at, ap.branch_id) = public.tax_local_date(t, v.checked_in_at, v.branch_id)))
  SELECT x.kind, x.id, x.at, x.branch_id, x.amount, x.by_id, x.by_role, x.ok_id, x.ok_role, x.reason, x.marks, x.subject, x.subject_id, x.small
    FROM x WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND public.tax_local_date(t, x.at, x.branch_id) BETWEEN p_from AND p_to
$function$;--> statement-breakpoint

-- ── 2. Keperluan of a walk-in after its number (AU-front-1): a new patient gets the number at once and says what for while she waits. Only while nothing was
-- started, so that the word never changes afterwards what a finished visit is read as (visit_no_bill). ──
CREATE FUNCTION public.visit_purpose_set(p_visit uuid, p_purpose text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  v public.visits;
BEGIN
  IF p_purpose IS NOT NULL AND p_purpose NOT IN ('konsultasi','sesi_paket','kontrol','produk') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purpose' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF v.kind <> 'walk_in' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: booked_visit' USING ERRCODE = '22023';
  END IF;
  IF public.visit_served_at(v.tenant_id, v.id) IS NOT NULL OR v.payment NOT IN ('not_started','not_needed') OR v.dispensing NOT IN ('not_started','not_needed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_started' USING ERRCODE = '55000';
  END IF;
  IF v.purpose IS DISTINCT FROM p_purpose THEN
    UPDATE public.visits SET purpose = p_purpose WHERE tenant_id = v.tenant_id AND id = v.id;
    PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'visit_purpose_set');
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_purpose_set(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_purpose_set(uuid, text) TO clinic_app;--> statement-breakpoint

-- ── 3. The record number by its digits alone (AU-front-8): 134, RM-134 and 000134 are RM-000134. ──
CREATE FUNCTION public.patient_mrn_typed(q text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'RM-' || lpad(d, greatest(6, length(d)), '0') FROM (SELECT ltrim(substring(upper(btrim(q)) FROM '^(?:RM[- ]?)?([0-9]{1,12})$'), '0') AS d) x WHERE d <> ''
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_mrn_typed(text) FROM PUBLIC;--> statement-breakpoint

-- patient_search (on 0067): the same roles, count and limits.
CREATE OR REPLACE FUNCTION public.patient_search(p_query text, p_filters jsonb, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
  q text := btrim(coalesce(p_query, ''));
  raw_digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
  norm_digits text;
  v_mrn text := public.patient_mrn_typed(p_query);
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_branch uuid;
  v_last text;
  v_visiting boolean;
  v_after_name text;
  v_rows jsonb;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','facility_head','records_officer','fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','finance']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search patients' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(f) <> 'object' OR f - 'branch_id' - 'last_visit' - 'visiting_now' <> '{}'::jsonb
     OR (f ? 'last_visit' AND coalesce(f ->> 'last_visit', '') NOT IN ('30d','90d','never'))
     OR (f ? 'visiting_now' AND jsonb_typeof(f -> 'visiting_now') <> 'boolean')
     OR (f ? 'branch_id' AND coalesce(f ->> 'branch_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR length(q) > 80 OR (length(q) = 1) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: search' USING ERRCODE = '22023';
  END IF;
  v_branch := (f ->> 'branch_id')::uuid;
  v_last := f ->> 'last_visit';
  v_visiting := coalesce((f ->> 'visiting_now')::boolean, false);
  v_now := clock_timestamp();
  INSERT INTO public.patient_search_log (tenant_id, staff_id, role, branch_id, searched_at) VALUES (a.tenant_id, a.staff_id, a.role, a.branch_id, v_now);
  IF (SELECT count(*) FROM public.patient_search_log l WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id AND l.searched_at > v_now - interval '1 hour') > 200
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = a.tenant_id AND n.type = 'patient_search_abuse' AND n.subject_kind = 'staff'
                       AND n.subject_id = a.staff_id AND n.created_at > v_now - interval '1 hour') THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, created_at)
    VALUES (a.tenant_id, 'patient_search_abuse', 'facility_head', a.branch_id, 'staff', a.staff_id, v_now);
  END IF;
  IF (SELECT count(*) FROM public.patient_search_log l WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id AND l.searched_at > v_now - interval '1 minute') > 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_RATE_LIMITED');
  END IF;
  IF p_after IS NOT NULL THEN
    SELECT full_name INTO v_after_name FROM public.patients WHERE tenant_id = a.tenant_id AND id = p_after;
    IF v_after_name IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: after' USING ERRCODE = '22023';
    END IF;
  END IF;
  norm_digits := regexp_replace(raw_digits, '^0', '62');
  SELECT coalesce(jsonb_agg(r ORDER BY r ->> 'full_name', r ->> 'id'), '[]'::jsonb) INTO v_rows FROM (
    SELECT jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_year', extract(year from p.birth_date)::int,
             'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary),
             'registered_branch_id', p.registered_branch_id, 'registered_branch', rb.name,
             'open_visit_branch', (SELECT b.name FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
                                    WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND v.closed_at IS NULL AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1),
             'last_visit_at', (SELECT max(v.checked_in_at) FROM public.visits v
                                WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id))) AS r
      FROM public.patients p
      JOIN public.branches rb ON rb.tenant_id = p.tenant_id AND rb.id = p.registered_branch_id
     WHERE p.tenant_id = a.tenant_id AND NOT public.patient_is_merged(p.tenant_id, p.id) -- T-042: survivors only, matched over the cluster
       AND (q = '' OR p.full_name ILIKE '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            OR EXISTS (SELECT 1 FROM public.patients m WHERE m.tenant_id = p.tenant_id AND m.id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND m.mrn IN (upper(q), v_mrn))
            OR length(raw_digits) >= 6 AND EXISTS (SELECT 1 FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND c.kind = 'phone'
                                                       AND (substr(c.value, 2) = norm_digits OR right(substr(c.value, 2), length(raw_digits)) = raw_digits)))
       AND (v_branch IS NULL OR p.registered_branch_id = v_branch)
       AND (NOT v_visiting OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND v.closed_at IS NULL
                                        AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)))
       AND (v_last IS NULL
            OR v_last = 'never' AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id))
            OR v_last IN ('30d','90d') AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id))
                                                     AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)
                                                     AND v.checked_in_at >= v_now - CASE v_last WHEN '30d' THEN interval '30 days' ELSE interval '90 days' END))
       AND (p_after IS NULL OR (p.full_name, p.id) > (v_after_name, p_after))
     ORDER BY p.full_name, p.id LIMIT 51) s;
  RETURN jsonb_build_object('ok', true, 'rows', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (SELECT x FROM jsonb_array_elements(v_rows) x LIMIT 50) y),
                            'more', jsonb_array_length(v_rows) > 50);
END
$$;--> statement-breakpoint

-- queue_patient_search (on 0067): the same, and the last digits of a phone also when they begin with 0.
CREATE OR REPLACE FUNCTION public.queue_patient_search(p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  q text := btrim(coalesce(p_query, ''));
  -- Phone digits; a local leading 0 is the country code 62 (contact points are stored +62…).
  digits text := regexp_replace(regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g'), '^0', '62');
  raw_digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
  v_mrn text := public.patient_mrn_typed(p_query);
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search patients here' USING ERRCODE = '42501';
  END IF;
  IF length(q) < 2 OR length(q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(x ORDER BY x->>'full_name', x->>'id') FROM (
      SELECT jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_year', extract(year from p.birth_date)::int,
               'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                  FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary)) AS x
        FROM public.patients p
       WHERE p.tenant_id = a.tenant_id AND NOT public.patient_is_merged(p.tenant_id, p.id) -- T-042: survivors only, matched over the cluster
         AND (p.full_name ILIKE '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
              OR EXISTS (SELECT 1 FROM public.patients m WHERE m.tenant_id = p.tenant_id AND m.id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND m.mrn IN (upper(q), v_mrn))
              OR length(raw_digits) >= 6 AND EXISTS (SELECT 1 FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id))
                                                     AND c.kind = 'phone' AND (right(regexp_replace(c.value, '[^0-9]', '', 'g'), length(digits)) = digits OR right(c.value, length(raw_digits)) = raw_digits)))
       ORDER BY p.full_name, p.id LIMIT 20) s), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- ── 4. The TV (AU-front-9): who is being served leaves "Dipanggil"; a later call to another room stays. queue_display_feed (on 0448). ──
CREATE OR REPLACE FUNCTION public.queue_display_feed(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x public.queue_displays;
  b public.branches;
  s jsonb;
  d date;
BEGIN
  IF coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  SELECT q.* INTO x FROM public.queue_displays q JOIN public.tenants_registry tr ON tr.id = q.tenant_id
   WHERE q.token_hash = p_token_hash AND q.revoked_at IS NULL AND tr.lifecycle_state IN ('live','suspended');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = x.tenant_id AND id = x.branch_id;
  s := public.queue_settings(x.tenant_id, x.branch_id);
  d := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'branch', b.name, 'timezone', b.timezone, 'orientation', coalesce(s ->> 'orientasi', 'landscape'), 'voice', coalesce((s ->> 'suara')::boolean, false),
    'current', coalesce((SELECT jsonb_agg(jsonb_build_object('number', c.n, 'room', c.room) ORDER BY c.at DESC) FROM (
        SELECT public.queue_number(t) AS n, r.name AS room, t.called_at AS at
          FROM public.queue_tickets t JOIN public.rooms r ON r.tenant_id = t.tenant_id AND r.id = t.room_id
         WHERE t.tenant_id = x.tenant_id AND t.branch_id = x.branch_id AND t.queue_date = d AND t.state = 'called'
           AND coalesce(t.called_at > public.visit_served_at(t.tenant_id, t.visit_id), true) -- 0574: beingServed (queue.ts): a call after the start stays
         ORDER BY t.called_at DESC LIMIT 6) c), '[]'::jsonb),
    'next', coalesce((SELECT jsonb_agg(w.n ORDER BY w.seq) FROM (
        SELECT public.queue_number(t) AS n, t.seq FROM public.queue_tickets t
         WHERE t.tenant_id = x.tenant_id AND t.branch_id = x.branch_id AND t.queue_date = d AND t.state = 'waiting'
           AND public.visit_served_at(t.tenant_id, t.visit_id) IS NULL -- 0229
         ORDER BY t.seq LIMIT 6) w), '[]'::jsonb));
END
$$;
