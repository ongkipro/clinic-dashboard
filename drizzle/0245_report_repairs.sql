-- 0245_report_repairs: b-report-3
-- Repairs found by the review of 0235 and 0236. Replaces three functions, each from its last body; no table, no grant and no command changes.

-- ── 1. Aktivitas mencurigakan (last body 0236): a cash difference that a recount hid, a refused difference shown as approved, and the visit a row belongs to. ──
CREATE OR REPLACE FUNCTION public.audit_unusual_rows(t uuid, p_from date, p_to date, p_branch uuid)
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
           r.released_by, r.released_as, r.authorized_by, NULL, NULL, '{}', 'visit', r.visit_id, false
      FROM w, public.addition_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', d.id, d.decided_at, d.branch_id, d.amount, d.decided_by, d.decided_as, NULL, NULL, ap.state_reason,
           ARRAY[CASE WHEN ap.cancel_cause = 'doctor' THEN 'doctor' ELSE 'clinic' END], NULL, NULL, false
      FROM w, public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
     WHERE d.tenant_id = t AND d.decision_code IN ('clinic_cancel','clinic_refund') AND d.decided_at >= w.lo AND d.decided_at < w.hi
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
    SELECT 'unbilled_visit', v.id, v.checked_in_at, v.branch_id, NULL, v.checked_in_by, NULL, NULL, NULL, NULL, '{}', 'visit', v.id, false
      FROM w, public.visits v
     WHERE v.tenant_id = t AND v.closed_at IS NULL AND v.checked_in_at >= w.lo AND v.checked_in_at < w.hi AND public.tax_local_date(t, v.checked_in_at, v.branch_id) < public.tax_local_date(t, clock_timestamp(), v.branch_id)
       AND (public.treatment_unbilled_counted(v) OR public.addition_unbilled_counted(t, v.id) OR public.product_unbilled(t, v.id, true)))
  SELECT x.kind, x.id, x.at, x.branch_id, x.amount, x.by_id, x.by_role, x.ok_id, x.ok_role, x.reason, x.marks, x.subject, x.subject_id, x.small
    FROM x WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND public.tax_local_date(t, x.at, x.branch_id) BETWEEN p_from AND p_to
$$;--> statement-breakpoint

-- ── 2. Piutang (last body 0094): the age of a debt follows its bill, as K4; billed_on says that day, created_at stays the day it became a debt. ──
CREATE OR REPLACE FUNCTION public.piutang_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_mask boolean := a.role = 'auditor';
BEGIN
  RETURN jsonb_build_object(
    'role', a.role,
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'branch_id', r.branch_id, 'patient', public.kasir_patient_json(r.tenant_id, r.patient_id, v_mask), 'visit_id', r.visit_id,
        'amount', r.amount, 'collected', r.collected_amount, 'written_off', r.written_off_amount, 'open', r.amount - r.collected_amount - r.written_off_amount,
        'state', r.state, 'write_off_pending', r.write_off_approval_id IS NOT NULL, 'created_at', r.created_at,
        'billed_on', g.billed_on, 'age_days', g.age,
        'bucket', CASE WHEN g.age <= 30 THEN '0-30' WHEN g.age <= 60 THEN '31-60' WHEN g.age <= 90 THEN '61-90' ELSE '>90' END,
        'collector', (SELECT st.display_name FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                        JOIN public.addition_releases ar ON ar.tenant_id = il.tenant_id AND ar.plan_item_id = il.plan_item_id
                        JOIN public.staff st ON st.tenant_id = ar.tenant_id AND st.id = ar.collector_staff_id
                       WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id LIMIT 1),
        'created_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = r.tenant_id AND st.id = r.created_by),
        -- Asal tagihan: the converted lines (read here: a branch reader may not read invoice lines or catalog versions directly).
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'amount', rl.amount) ORDER BY rl.id)
                             FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                             JOIN public.catalog_versions cv ON cv.tenant_id = il.tenant_id AND cv.id = il.catalog_version_id
                            WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id), '[]'::jsonb))
      ORDER BY r.state = 'open' DESC, r.created_at)
      FROM public.receivables r JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
      -- 0245: the age counts from the oldest bill the debt holds, the rule K4 has since 0235 (rulebook 102); an opening balance from its own date
      CROSS JOIN LATERAL (SELECT least((r.created_at AT TIME ZONE b.timezone)::date,
             CASE WHEN r.is_opening THEN (SELECT min(f.effective_date) FROM public.import_opening_facts f WHERE f.tenant_id = r.tenant_id AND f.entity_id = r.id)
                  ELSE (SELECT min((i.issued_at AT TIME ZONE b.timezone)::date) FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                          JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) END) AS billed_on) y
      CROSS JOIN LATERAL (SELECT y.billed_on, (clock_timestamp() AT TIME ZONE b.timezone)::date - y.billed_on AS age) g
     WHERE r.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)), '[]'::jsonb),
    'refunds', coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'requested_at' DESC) FROM (
        SELECT jsonb_build_object('id', f.id, 'kind', 'line', 'patient', public.kasir_patient_json(f.tenant_id, f.patient_id, v_mask),
          'invoice_id', f.invoice_id, 'amount', f.amount, 'destination', f.destination, 'state', f.state, 'delivered', f.delivered,
          'reason', CASE WHEN v_mask THEN NULL ELSE f.reason END, 'approval_id', f.approval_id, 'requested_at', f.requested_at, 'paid_at', f.paid_at) AS x
          FROM public.refunds f WHERE f.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)
        UNION ALL
        SELECT jsonb_build_object('id', d.id, 'kind', 'deposit', 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask),
          'invoice_id', NULL, 'amount', d.amount, 'destination', 'cash', 'state', 'paid', 'delivered', false, 'reason', NULL, 'approval_id', NULL,
          'requested_at', d.decided_at, 'paid_at', d.decided_at)
          FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.state = 'refunded' AND (a.branch_id IS NULL OR d.branch_id = a.branch_id)) s), '[]'::jsonb),
    'convertible', coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
        'amount', (SELECT sum(l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))
                     FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                    WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                      AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 AND public.refund_line_delivered(l, i))))
      FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.closed_at IS NULL AND (a.branch_id IS NULL OR v.branch_id = a.branch_id)
        AND EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                     WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                       AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 AND public.refund_line_delivered(l, i))), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ── 3. dashboard_kpi (last body 0235): one condition in K4, the rest is unchanged. ──
CREATE OR REPLACE FUNCTION public.dashboard_kpi(p_kpi text, p_from date, p_to date, p_branch uuid DEFAULT NULL, p_detail boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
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
  -- a cancellation by its writer's dated fact. The only writer of a closed visit line's cancelled_amount (0121 interrupted_to_balance,
  -- addition branch) posts balance_entries 'from_interrupted_treatment' with source = the execution of the line's plan item on this visit;
  -- its created_at dates the cancellation (package_close_do cancels a package line or a substitution difference line, neither a visit line).
  -- A cancelled_amount no dated fact explains is never valued: K4 is then incomplete (no total, no aging; extra.undated_cancellations).
  IF p_kpi = 'k4' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH lc AS (
      SELECT l.id AS line_id, l.cancelled_amount,
             (SELECT min(b.created_at) FROM public.treatment_executions e
                JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
               WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.plan_item_id = l.plan_item_id) AS cancelled_at
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = t AND l.cancelled_amount > 0 AND l.plan_item_id IS NOT NULL AND i.visit_id IS NOT NULL),
    -- 0187: `at <= p_to` in a branch is `at` before the end of p_to there; each subtraction is summed once per line / receivable
    bt AS (SELECT b.id, b.timezone AS tz, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS till FROM public.branches b WHERE b.tenant_id = t),
    rv AS (SELECT r.id, r.branch_id, r.created_at, r.amount, b.tz,
                  CASE WHEN p_to >= public.kpi_definition_since('k4') THEN
                    CASE WHEN r.is_opening THEN (SELECT min(f.effective_date) FROM public.import_opening_facts f WHERE f.tenant_id = r.tenant_id AND f.entity_id = r.id)
                         ELSE (SELECT min((i.issued_at AT TIME ZONE b.tz)::date) FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                                 JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) END END AS billed
             FROM public.receivables r JOIN bt b ON b.id = r.branch_id WHERE r.tenant_id = t AND r.created_at < b.till AND r.state <> 'opening_reversed'), -- 0245: a debt of an import that was undone was never owed, as in the receivables ledger
    co AS (SELECT c.receivable_id AS id, sum(c.amount) AS s FROM public.receivable_collections c JOIN bt b ON b.id = c.branch_id
            WHERE c.tenant_id = t AND c.received_at < b.till GROUP BY 1),
    wo AS (SELECT w.receivable_id AS id, sum(w.amount) AS s FROM public.write_offs w JOIN bt b ON b.id = w.branch_id
            WHERE w.tenant_id = t AND w.created_at < b.till GROUP BY 1),
    pd AS (SELECT pa.invoice_line_id AS id, sum(pa.amount) AS s FROM public.payment_allocations pa JOIN bt b ON b.id = pa.branch_id
            WHERE pa.tenant_id = t AND pa.invoice_line_id IS NOT NULL AND NOT pa.is_simulated AND pa.created_at < b.till GROUP BY 1),
    dp AS (SELECT d.applied_line_id AS id, sum(d.amount) AS s FROM public.booking_deposits d JOIN bt b ON b.id = d.branch_id
            WHERE d.tenant_id = t AND d.applied_line_id IS NOT NULL AND d.state = 'applied' AND d.decided_at < b.till GROUP BY 1),
    rc AS (SELECT rl.invoice_line_id AS id, sum(rl.amount) AS s FROM public.receivable_lines rl JOIN rv ON rv.id = rl.receivable_id WHERE rl.tenant_id = t GROUP BY 1),
    x AS (
      SELECT rv.branch_id, least(rv.billed, (rv.created_at AT TIME ZONE rv.tz)::date) AS day, 'receivable'::text AS sk, rv.id AS sid,
             rv.amount - coalesce(co.s, 0) - coalesce(wo.s, 0) AS owed
        FROM rv LEFT JOIN co ON co.id = rv.id LEFT JOIN wo ON wo.id = rv.id
      UNION ALL
      SELECT l.branch_id, (i.issued_at AT TIME ZONE lb.tz)::date, CASE WHEN l.cancelled_amount > 0 AND lc.cancelled_at IS NULL THEN 'undated' ELSE 'invoice_line' END, l.id,
             l.line_total - CASE WHEN lc.cancelled_at < lb.till THEN l.cancelled_amount ELSE 0 END - coalesce(pd.s, 0) - coalesce(dp.s, 0) - coalesce(rc.s, 0)
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id
        JOIN bt vb ON vb.id = v.branch_id AND v.closed_at < vb.till
        JOIN bt lb ON lb.id = l.branch_id
        LEFT JOIN lc ON lc.line_id = l.id LEFT JOIN pd ON pd.id = l.id LEFT JOIN dp ON dp.id = l.id LEFT JOIN rc ON rc.id = l.id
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
      FROM pg_temp.dash_f f JOIN public.packages pk ON pk.tenant_id = t AND pk.id = f.grp2::uuid
     WHERE f.dim = 'package_liability' AND f.grp1 = 'package' AND pk.state = 'active'
       AND public.tax_local_date(t, pk.validity_end, pk.sold_branch_id) > p_to AND public.tax_local_date(t, pk.validity_end, pk.sold_branch_id) <= p_to + 30;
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
     WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi AND c.contribution_type = 'performer'
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, x.adjusted_at, x.branch_id), 'performer_commission', -x.amount, true, 'commission_adjustment', x.id, NULL, NULL
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi AND c.contribution_type = 'performer';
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
                  WHERE y.tenant_id = t AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi AND (y.checked_in_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to) x),
         r AS (SELECT p.cp, p.cp AS pid FROM p WHERE public.patient_canonical(t, p.cp) = p.cp
               UNION ALL
               SELECT p.cp, m.merged_id FROM p JOIN public.patient_merges m ON m.tenant_id = t AND m.survivor_id = p.cp AND m.undone_at IS NULL),
         v AS (SELECT x.id, x.branch_id, x.checked_in_at, x.closed_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day, r.cp
                 FROM r JOIN public.visits x ON x.tenant_id = t AND x.patient_id = r.pid JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id),
         o AS (SELECT v.*, row_number() OVER (PARTITION BY v.cp ORDER BY v.checked_in_at, v.id) AS n FROM v),
         s AS (SELECT o.cp, min(o.day) AS day FROM o WHERE o.n > 1 AND o.closed_at IS NOT NULL GROUP BY o.cp)
    SELECT o.branch_id, o.day, CASE WHEN o.n = 1 THEN 'new' ELSE 'returning' END, 1, false, 'visit', o.id, NULL, NULL FROM o WHERE p_kpi = 'k10' AND o.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT o.branch_id, o.day, d.dim, 1, false, 'visit', o.id, NULL, NULL
      FROM o LEFT JOIN s ON s.cp = o.cp CROSS JOIN LATERAL (
        SELECT 'new' UNION ALL
        SELECT 'second_visit' WHERE s.day - o.day <= coalesce((public.setting_value_at('SET-22', NULL, o.checked_in_at) ->> 'kunjungan_kedua')::integer, 60)) d(dim)
     WHERE p_kpi = 'k11' AND o.n = 1 AND o.day BETWEEN p_from AND p_to;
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
        SELECT 'late_cancel' WHERE ap.state = 'cancelled' AND ap.cancel_cause IS NULL UNION ALL
        SELECT CASE ap.cancel_cause WHEN 'doctor' THEN 'doctor_decision' ELSE 'clinic_cause' END WHERE ap.cancel_cause IS NOT NULL) d(dim)
     WHERE ap.tenant_id = t AND ap.starts_at >= v_lo AND ap.starts_at < v_hi AND ap.state NOT IN ('rescheduled','held')
       AND NOT (ap.state = 'cancelled' AND ap.cancel_cause IS NULL AND ap.state_changed_at <= ap.starts_at - interval '24 hours');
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
      SELECT ad.branch_id, (ad.adjusted_at AT TIME ZONE b.timezone)::date, 'adjusted', ad.amount, 'commission_adjustment', ad.id, ad.staff_id, c.contribution_type, pb.state
        FROM public.commission_adjustments ad JOIN public.commission_entitlements e ON e.tenant_id = ad.tenant_id AND e.id = ad.entitlement_id
        JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = ad.tenant_id AND bi.adjustment_id = ad.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE ad.tenant_id = t AND ad.amount <> 0 AND ad.adjusted_at < v_hi
      UNION ALL
      SELECT NULL::uuid, public.tax_local_date(t, pb.paid_at, NULL), 'paid_net', -l.net_payable, 'payout_batch', pb.id, l.staff_id, NULL, NULL
        FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
       WHERE pb.tenant_id = t AND pb.state = 'paid' AND l.net_payable > 0)
    SELECT x.branch_id, x.day, x.dim, x.amount, true, x.sk, x.sid, x.staff_id::text, x.ct, to_jsonb(x.state) FROM x WHERE p_detail AND x.day <= p_to
    UNION ALL
    SELECT x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, sum(x.amount)::bigint, true, NULL, NULL, x.staff_id::text, x.ct, to_jsonb(x.state)
      FROM x WHERE NOT p_detail AND x.day <= p_to GROUP BY x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, x.staff_id, x.ct, x.state;
  END IF;

  -- K18 Risiko stok: now (dated p_to) — items whose fit quantity is below the branch minimum; fit batches expiring within the branch's
  -- SET-27 warning days; and, in the period, count lines with a variance on applied counts (by close local date)
  IF p_kpi = 'k18' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, p_to, 'below_min', 1, false, 'stock_item', l.item_id, NULL, NULL
      FROM public.stock_levels l
     WHERE l.tenant_id = t AND l.min_qty IS NOT NULL
       AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                      WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
    UNION ALL
    SELECT b.branch_id, p_to, 'expiring', 1, false, 'stock_batch', b.id, NULL, NULL
      FROM public.stock_batches b
     WHERE b.tenant_id = t AND b.quantity > 0 AND public.stock_unfit_reason(b, v_now) IS NULL
       AND b.expiry <= public.stock_local_date(t, b.branch_id, v_now)
                       + public.stock_expiry_days(t, b.branch_id, v_now)
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, c.closed_at, c.branch_id), 'variance', 1, false, 'stock_count_line', x.id, NULL, CASE WHEN x.counted_qty < x.system_qty THEN 'short' ELSE 'surplus' END
      FROM public.stock_count_lines x JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
     WHERE x.tenant_id = t AND c.state = 'applied' AND c.closed_at >= v_lo AND c.closed_at < v_hi AND x.counted_qty IS NOT NULL AND x.counted_qty <> x.system_qty;
  END IF;

  -- the period (K4, K5 and K17 rows are a stock at p_to; K18's current rows are dated p_to) and the branch view
  IF p_kpi = 'k17' THEN  -- earned in the period: gross + adjustments with their date inside it (target_scorecard's commission_net)
    v_extra := jsonb_build_object('earned_net', (SELECT coalesce(sum(f.amount), 0)::bigint FROM pg_temp.dash_f f WHERE f.day BETWEEN p_from AND p_to
                                                   AND f.dim IN ('accrued','adjusted') AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)),
      -- informational: gross rupiah of the entitlements / adjustments up to p_to by their batch's state NOW (not history; not owed)
      'current_workflow', (SELECT jsonb_build_object('as_of', v_now,
          'accrued', coalesce(sum(f.amount) FILTER (WHERE f.refs IS NULL OR f.refs #>> '{}' = 'draft'), 0)::bigint,
          'pending_approval', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'pending_approval'), 0)::bigint,
          'approved', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'approved'), 0)::bigint,
          'paid', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'paid'), 0)::bigint)
        FROM pg_temp.dash_f f
       WHERE f.dim IN ('accrued','adjusted') AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)));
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
$$;
