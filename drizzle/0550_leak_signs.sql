-- PF-9 (rulebook 46, UX-53): three more kinds on Aktivitas Mencurigakan and, per person, what is usual for him. Owner and auditor, as before; still a list to look at, no score.
--   * visit_no_bill: a visit closed though nothing was billed, treated, or noted: no issued bill of the visit or of the patient that day, no treatment, no "Pulang Tanpa Beli", no
--     decided consultation fee and no control. By: who closed it.
--   * material_over: a treatment that used more than a quarter above its recipe (material_usage_rows, 0502: what was thrown away and the estimates of bulk goods do not count).
--     By: the performer. Amount: the value above the recipe.
--   * session_no_booking: a package session used on a day the patient had no appointment there; an appointment made at the door does not count as one. By: the performer.
--   * Biasanya: the average of 30 days over the 90 days before the 30 shown. Fewer than 30 days of work before them: nothing to compare with.
-- Expand only: two replaced functions, same signatures. Rollback: put 0356 and 0236 back. What owner and auditor read about staff: REVIEW_REQUIRED.

-- audit_unusual_rows (from 0356): three more kinds.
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
           || CASE WHEN EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = t AND e.visit_id = v.id) THEN ARRAY['examined'] ELSE '{}'::text[] END, 'visit', v.id, false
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

-- audit_unusual (from 0236): the rows go back 120 days; per person what is usual; the auditor reads the quantities of material, which name no patient.
CREATE OR REPLACE FUNCTION public.audit_unusual(p_from date, p_to date, p_branch uuid DEFAULT NULL, p_kinds text[] DEFAULT NULL, p_limit integer DEFAULT 200) RETURNS jsonb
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
    WITH r AS MATERIALIZED (SELECT * FROM public.audit_unusual_rows(a.tenant_id, least(p_from, p_to - 119), p_to, a.branch_id)),
    d AS (SELECT r.*, public.tax_local_date(a.tenant_id, r.at, r.branch_id) AS day FROM r),
    l AS (SELECT d.* FROM d WHERE NOT d.small AND d.day >= p_from),
    s AS (SELECT s.id, s.display_name, least(90, p_to - 29 - public.tax_local_date(a.tenant_id, s.created_at, NULL)) AS days FROM public.staff s WHERE s.tenant_id = a.tenant_id),
    p AS (SELECT q.side, q.staff_id, count(*) FILTER (WHERE q.now) AS n, coalesce(sum(q.amount) FILTER (WHERE q.now), 0)::bigint AS amount, count(*) FILTER (WHERE q.now AND q.amount IS NULL) AS unknown, jsonb_agg(DISTINCT q.kind) FILTER (WHERE q.now) AS kinds,
                 count(*) FILTER (WHERE NOT q.now) AS before_n, coalesce(sum(q.amount) FILTER (WHERE NOT q.now), 0) AS before_amount
            FROM (SELECT 'by' AS side, d.by_id AS staff_id, d.amount, d.kind, d.day > p_to - 30 AS now FROM d WHERE d.day > p_to - 120 AND d.by_id IS NOT NULL
                  UNION ALL SELECT 'ok', d.ok_id, d.amount, d.kind, d.day > p_to - 30 FROM d WHERE d.day > p_to - 120 AND d.ok_id IS NOT NULL) q GROUP BY q.side, q.staff_id HAVING bool_or(q.now))
    SELECT jsonb_build_object('from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'role', a.role, 'kinds', to_jsonb(v_kinds),
      'counts', coalesce((SELECT jsonb_object_agg(c.kind, c.n) FROM (SELECT l.kind, count(*) AS n FROM l GROUP BY l.kind) c), '{}'::jsonb),
      'rows', coalesce((SELECT jsonb_agg(z.j ORDER BY z.o) FROM (
        SELECT row_number() OVER (ORDER BY l.amount DESC NULLS LAST, l.at DESC, l.kind, l.id) AS o, jsonb_build_object('kind', l.kind, 'id', l.id, 'at', l.at, 'branch_id', l.branch_id, 'amount', l.amount,
                 'by', CASE WHEN l.by_id IS NOT NULL THEN jsonb_build_object('name', (SELECT s.display_name FROM s WHERE s.id = l.by_id), 'role', l.by_role) END,
                 'ok', CASE WHEN l.ok_id IS NOT NULL THEN jsonb_build_object('name', (SELECT s.display_name FROM s WHERE s.id = l.ok_id), 'role', l.ok_role) END,
                 'reason', CASE WHEN a.role = 'owner' OR l.kind IN ('manual_discount','promo','material_over') THEN l.reason END, 'marks', to_jsonb(l.marks), 'subject', l.subject, 'subject_id', l.subject_id) AS j
          FROM l WHERE v_kinds IS NULL OR l.kind = ANY (v_kinds) ORDER BY o LIMIT p_limit) z), '[]'::jsonb),
      'people_from', p_to - 29,
      'people', coalesce((SELECT jsonb_agg(jsonb_build_object('side', p.side, 'staff_id', p.staff_id, 'name', s.display_name, 'n', p.n, 'amount', p.amount, 'unknown', p.unknown, 'kinds', p.kinds,
                                             'usual_n', CASE WHEN s.days >= 30 THEN round(p.before_n * 30.0 / s.days, 1) END, 'usual_amount', CASE WHEN s.days >= 30 THEN round(p.before_amount * 30.0 / s.days)::bigint END)
                                           ORDER BY p.side, p.amount DESC, p.n DESC, s.display_name, p.staff_id) FROM p LEFT JOIN s ON s.id = p.staff_id), '[]'::jsonb)));
END
$$;
