-- 0549_outside_review_money_5: emoney
-- What the reading of 0534 proved (REVIEW-e-money.md of the working notes, packets r5 and r6). Bodies start from 0534; shapes and grants stay.
-- A refused or a free treatment keeps its unit of the bill: the changed one beside it does not take it and leaves its own session (treatment_unit_services).
CREATE OR REPLACE FUNCTION public.treatment_unit_services(p_tenant uuid, p_visit uuid) RETURNS TABLE(selection_item_id uuid, service uuid)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
#variable_conflict use_column
DECLARE
  b public.invoices;
BEGIN
  SELECT i.* INTO b FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id)
   ORDER BY i.issued_at, i.id LIMIT 1;
  IF b.id IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH i AS MATERIALIZED ( -- n: the changed ones, counted
    SELECT x.*, CASE WHEN x.billed <> x.chosen THEN row_number() OVER (PARTITION BY x.billed <> x.chosen ORDER BY x.id) END::integer AS n
      FROM (SELECT si.id, ceil(si.quantity) AS units, cv.item_id AS chosen,
                   CASE WHEN t.removed_by_request_id IS NULL THEN cv.item_id ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END AS billed,
                   -- no session of the billed service can pay it: changed again since, or done here without one
                   t.removed_by_request_id IS NOT NULL AND (public.plan_item_service_now(p_tenant, t.id) <> public.plan_item_service_at(p_tenant, t.id, b.issued_at)
                     OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND si.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items))) AS no_session
              FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
              LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
             WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' -- refused or free ones too: the bill can hold their unit, which is no other's
               -- given on a package session: it needs no unit of the bill
               AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND public.package_execution_covered(p_tenant, e.id)
                                  AND si.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items))) x),
  s AS MATERIALIZED ( -- what the bill holds of each service, and the free sessions that make up for a unit
    SELECT q.service, (SELECT coalesce(sum(l.quantity), 0) FROM public.invoice_lines l
                        WHERE l.tenant_id = p_tenant AND l.invoice_id = b.id AND l.item_id = q.service AND l.plan_item_id IS NULL AND l.substitution_id IS NULL) AS units,
           (SELECT count(*) FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.service_item_id = q.service
               AND x.state = 'reserved' AND x.reserved_execution_id IS NULL) AS sessions
      FROM (SELECT i.billed AS service FROM i UNION SELECT i.chosen FROM i) q),
  -- one row per reading and treatment; back: read as the service that was chosen
  -- lazy: 8 changed treatments are read both ways (256 readings), more of them keep the service of the bill's moment
  r AS MATERIALIZED (
    SELECT m.mask, i.id, i.units, i.n, i.no_session, x.back, CASE WHEN x.back THEN i.chosen ELSE i.billed END AS service
      FROM generate_series(0, (1 << least(8, (SELECT count(i.n) FROM i))::integer) - 1) m(mask) CROSS JOIN i
      CROSS JOIN LATERAL (SELECT coalesce(i.n <= 8 AND (m.mask >> (i.n - 1)) & 1 = 1, false) AS back) x),
  d AS (SELECT r.mask, r.service, sum(r.units) AS units, count(*) FILTER (WHERE r.n IS NOT NULL AND NOT r.back) AS moved, count(*) FILTER (WHERE r.back) AS back,
               count(*) FILTER (WHERE r.n IS NOT NULL AND NOT r.back AND r.no_session) AS stuck FROM r GROUP BY 1, 2),
  best AS (
    SELECT d.mask FROM d JOIN s ON s.service = d.service GROUP BY d.mask
     ORDER BY sum(greatest(0, d.units - s.units - s.sessions)), -- the fewest treatments without a unit or a session
              sum(greatest(0, d.units - s.units)), -- then the units of the bill before the sessions
              sum(CASE WHEN d.units > s.units + s.sessions THEN d.moved ELSE 0 END), -- short either way: the service that was chosen
              sum(d.back), sum(d.stuck), d.mask DESC LIMIT 1)
  SELECT si.id, CASE WHEN t.removed_by_request_id IS NULL OR EXISTS (SELECT 1 FROM r JOIN best ON best.mask = r.mask WHERE r.id = si.id AND r.back) THEN cv.item_id
                     ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END
    FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
    LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
   WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service';
END
$function$;--> statement-breakpoint
-- Money that goes back for an item paid from the balance fixes how that balance was paid in, as a payout does.
CREATE OR REPLACE FUNCTION public.payment_correction_blocker(p_tenant uuid, p_payment uuid, p_to text, p_details jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  y public.payments_now;
  v_at timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO y FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.id = p_payment;
  IF y.reverses_payment_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.payment_cancellations x WHERE x.tenant_id = p_tenant AND x.receipt_id = y.receipt_id AND x.state IN ('pending','approved')) THEN
    RETURN 'cancelled'; -- 0490
  ELSIF y.charge_id IS NOT NULL OR y.is_simulated THEN
    RETURN 'online';
  ELSIF y.method NOT IN ('cash','edc','transfer','qris_manual') THEN
    RETURN 'method_fixed';
  ELSIF NOT EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = y.tenant_id AND s.id = y.shift_id AND s.state = 'open') THEN
    RETURN 'shift_not_open';
  END IF;
  -- money of this payment went back, or is asked back, by the way it was recorded
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.refunds r ON r.tenant_id = al.tenant_id AND r.invoice_line_id = al.invoice_line_id AND r.state <> 'failed'
              WHERE al.tenant_id = y.tenant_id AND al.payment_id = y.id)
     OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = y.tenant_id AND d.receipt_id = y.receipt_id
                  AND (d.state = 'refunded' OR EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.invoice_line_id = d.applied_line_id AND r.state <> 'failed')))
     -- it came to the balance (a top-up, a DP, a package that ended) and is asked back from there
     OR EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = y.tenant_id AND r.state <> 'failed' AND r.requested_at >= y.received_at
                   -- in money, or for an item that was paid from it (its DP too)
                   AND (r.kind = 'balance' OR r.destination = 'cash' AND (SELECT x.balance FROM public.line_paid_parts(r.tenant_id, r.invoice_line_id, '{}'::jsonb) x) > 0)
                   AND r.patient_id = ANY (public.patient_cluster(y.tenant_id, public.patient_canonical(y.tenant_id, y.patient_id)))) AND public.payment_fed_balance(y.tenant_id, y.id) THEN
    RETURN 'refunded';
  END IF;
  -- a payout already took it (the terms of gateway_settlement_record)
  IF y.method IN ('edc','qris_manual') AND y.amount >
       coalesce((SELECT sum(x.amount) FROM public.payments_now x WHERE x.tenant_id = y.tenant_id AND x.branch_id = y.branch_id AND x.method = y.method AND NOT x.is_simulated), 0)
     - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = y.tenant_id AND d.branch_id = y.branch_id AND d.state = 'refunded' AND d.refund_method = y.method), 0)
     - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = y.tenant_id AND g.branch_id = y.branch_id AND g.method = y.method), 0) THEN
    RETURN 'settled';
  END IF;
  IF y.method = 'cash' AND y.amount > (SELECT e.expected FROM public.cash_shift_expected(y.tenant_id, y.shift_id) e WHERE e.method = 'cash') THEN
    RETURN 'drawer_short';
  END IF;
  IF p_to IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_to NOT IN ('cash','edc','transfer','qris_manual') OR p_to = y.method THEN
    RETURN 'method';
  ELSIF NOT public.kasir_method_enabled(p_to, v_at) THEN
    RETURN 'method_disabled';
  ELSIF p_details IS NOT NULL AND (p_to = 'cash' OR jsonb_typeof(p_details) <> 'object' OR p_details - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
          OR EXISTS (SELECT 1 FROM jsonb_each(p_details) d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RETURN 'details';
  ELSIF public.tender_refusal(p_to, p_details) IS NOT NULL THEN
    RETURN public.tender_refusal(p_to, p_details);
  END IF;
  IF p_to = 'qris_manual' THEN
    IF coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$' OR p_details - 'reference' <> '{}'::jsonb THEN
      RETURN 'qris_reference';
    ELSIF EXISTS (SELECT 1 FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.id <> y.id AND x.method = 'qris_manual' AND upper(x.details ->> 'reference') = upper(p_details ->> 'reference') AND NOT public.payment_is_cancelled(x.tenant_id, x.id))
       OR EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.payment_id <> y.id AND c.method_to = 'qris_manual' AND c.state IN ('pending','approved')
                     AND upper(c.details ->> 'reference') = upper(p_details ->> 'reference')) THEN
      RETURN 'qris_reference_used';
    END IF;
  END IF;
  -- a promo code given for one way of paying (0327) does not survive another way
  IF EXISTS (SELECT 1 FROM public.promo_usages u JOIN public.promo_code_versions v ON v.tenant_id = u.tenant_id AND v.id = u.version_id AND v.pay_method IS NOT NULL
              WHERE u.tenant_id = p_tenant AND u.invoice_id = coalesce(y.invoice_id, (SELECT o.invoice_id FROM public.receipts o WHERE o.tenant_id = p_tenant AND o.id = public.receipt_elsewhere(p_tenant, y.receipt_id))) AND u.state <> 'released'
                AND public.promo_pays_with(y.method, y.details, v.pay_method, v.pay_bank) AND NOT public.promo_pays_with(p_to, p_details, v.pay_method, v.pay_bank)) THEN
    RETURN 'promo_method';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
-- Fixed words between two signs belong to no field and stay.
CREATE OR REPLACE FUNCTION public.receipt_drop_field(p_body text, p_field text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- the line that holds only this field goes, words included; next to another field (0407) these go, from the inside out:
  SELECT coalesce(string_agg(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(x.line,
           '(' || f.t || ')(' || f.s || f.t || ')+', '\1', 'g'), -- written twice: "PPN {{y}} · {{y}}"
           '^\s*\([^(){}]*' || f.t || '[^(){}]*\)' || f.s, ''), -- alone between brackets, first on its line: "(PPN {{y}}) · Total {{x}}"
           f.s || '\([^(){}]*' || f.t || '[^(){}]*\)', '', 'g'), -- and behind another: "Total {{x}} (termasuk PPN {{y}})"
           '(\()[^(){}]*' || f.t || f.s, '\1', 'g'), -- first between brackets: "(PPN {{y}}, NPWP {{z}})"
           '^[^{}·|]*' || f.t || f.s, ''), -- first on its line, the sign after it too: "PPN {{y}} · Total {{x}}"
           '(\s*[·|])?(\([^(){}]*\)|[^(){}·|])*' || f.t, '', 'g'), E'\n' ORDER BY x.n), '') -- the words before it, back to the sign (· or |), field or bracket beside it: "Total {{x}} · PPN {{y}}"
    FROM regexp_split_to_table(p_body, E'\n') WITH ORDINALITY x(line, n), (SELECT '\{\{' || replace(p_field, '.', '\.') || '\}\}(?:\s*\([^(){}]*\))?' AS t, '\s*[·|,;/–-]?\s*' AS s) f -- a bracket of its own, "PPN {{y}} (11%)", is part of it
   WHERE position('{{' || p_field || '}}' IN x.line) = 0 OR position('{{' IN replace(x.line, '{{' || p_field || '}}', '')) > 0
$function$;--> statement-breakpoint
-- The refund form: the card or QRIS payment of the DP too, a cancelled one not.
CREATE OR REPLACE FUNCTION public.refund_line_options(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL);
  i public.invoices;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('invoice_id', i.id, 'number', i.number, 'state', i.state,
    'patient', public.kasir_patient_json(i.tenant_id, i.patient_id, a.role = 'auditor'),
    -- a clinical complaint with a finding: its day only, never what it says
    'complaints', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'at', c.created_at) ORDER BY c.created_at DESC) FROM public.complaint_tasks c
                             WHERE c.tenant_id = i.tenant_id AND i.patient_id IS NOT NULL AND public.complaint_found(c) AND a.role <> 'auditor'
                               AND c.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)))), '[]'::jsonb),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', ci.name, 'line_total', l.line_total,
        'kind', (SELECT it.kind FROM public.catalog_items it WHERE it.tenant_id = l.tenant_id AND it.id = l.item_id), 'quantity', l.quantity, 'unit_price', l.unit_price,
        'substitution', l.substitution_id IS NOT NULL,
        'room', greatest(0, public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id)),
        'delivered', public.refund_line_delivered(l, i),
        -- P05: how it was paid, what was given away on it, the consultation fee that comes back when the patient changes her mind, and what may be taken off
        'paid', public.kasir_line_paid(l.tenant_id, l.id), 'cancelled', l.cancelled_amount, 'moved', l.moved_to_balance,
        'given', public.line_given_away(l.tenant_id, l.id, NULL),
        'methods', (SELECT coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) FROM (SELECT z.method, sum(z.amount) AS amount FROM (
             SELECT y.method, al.amount FROM public.payment_allocations al JOIN public.payments_now y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND al.receivable_id IS NULL AND NOT al.is_simulated
             UNION ALL SELECT public.deposit_method_now(d.tenant_id, d.receipt_id, d.method), d.amount FROM public.booking_deposits d WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied') z GROUP BY z.method) m),
        'paylater', public.line_paylater_left(l.tenant_id, l.id),
        'last_paid_at', (SELECT max(z.at) FROM ( -- the day the machine or the bank can still undo; the DP counts, a cancelled payment does not
             SELECT al.created_at AS at FROM public.payment_allocations al JOIN public.payments_now y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id AND y.method IN ('edc','qris','qris_manual')
              WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND NOT al.is_simulated AND y.reverses_payment_id IS NULL AND NOT public.payment_is_cancelled(y.tenant_id, y.id)
             UNION ALL SELECT d.received_at FROM public.booking_deposits d WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied'
                          AND public.deposit_method_now(d.tenant_id, d.receipt_id, d.method) IN ('edc','qris','qris_manual')) z),
        'fee', coalesce((public.consultation_recharge_due(l.tenant_id, l.id, greatest(0, public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id)))).fee_amount, 0),
        'units_left', (SELECT least(x.units_left, public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x),
        'take_off', public.line_take_off_blocker(l, i),
        'blocked', CASE WHEN i.state <> 'issued' THEN 'invoice_not_issued' WHEN i.patient_id IS NULL THEN 'invoice_without_patient'
                        WHEN i.consultation THEN 'consultation_line'
                        WHEN EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN 'package_line'
                        WHEN l.receivable_amount > 0 THEN 'line_on_receivable'
                        WHEN l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN 'line_unpaid'
                        WHEN public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) <= 0 THEN 'nothing_to_refund' END)
      ORDER BY l.created_at, l.id)
      FROM public.invoice_lines l JOIN public.catalog_versions ci ON ci.tenant_id = l.tenant_id AND ci.id = l.catalog_version_id
     WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb));
END
$function$;
