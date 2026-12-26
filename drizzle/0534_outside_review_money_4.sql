-- 0534_outside_review_money_4: emoney
-- What the outside review of the money parts proved (REVIEW-e-money.md of the working notes; packets 020, 022, 025, 026 and the third reading of 0498).
-- Every function starts from its newest body; the shapes and the grants stay, selection_item_settled is new. Expand-only.
-- What each chosen treatment of a visit is billed as: the service it had when the bill of the choice was issued, or the one that was chosen when the bill holds that one
-- instead. With several changed treatments every way to read them is compared, so the order of their ids decides only a draw. It reads what the bill was issued with, so a
-- later refund changes nothing. No rows without such a bill.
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
                   CASE WHEN t.removed_by_request_id IS NULL THEN cv.item_id ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END AS billed
              FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
              LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
             WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND NOT public.selection_item_dropped(si)
               AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = si.plan_item_id AND f.withdrawn_at IS NULL)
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
    SELECT m.mask, i.id, i.units, i.n, x.back, CASE WHEN x.back THEN i.chosen ELSE i.billed END AS service
      FROM generate_series(0, (1 << least(8, (SELECT count(i.n) FROM i))::integer) - 1) m(mask) CROSS JOIN i
      CROSS JOIN LATERAL (SELECT coalesce(i.n <= 8 AND (m.mask >> (i.n - 1)) & 1 = 1, false) AS back) x),
  d AS (SELECT r.mask, r.service, sum(r.units) AS units, count(*) FILTER (WHERE r.n IS NOT NULL AND NOT r.back) AS moved, count(*) FILTER (WHERE r.back) AS back FROM r GROUP BY 1, 2),
  best AS (
    SELECT d.mask FROM d JOIN s ON s.service = d.service GROUP BY d.mask
     ORDER BY sum(greatest(0, d.units - s.units - s.sessions)), -- the fewest treatments without a unit or a session
              sum(greatest(0, d.units - s.units)), -- then the units of the bill before the sessions
              sum(CASE WHEN d.units > s.units + s.sessions THEN d.moved ELSE 0 END), -- short either way: the service that was chosen
              sum(d.back), d.mask DESC LIMIT 1)
  SELECT si.id, CASE WHEN t.removed_by_request_id IS NULL OR EXISTS (SELECT 1 FROM r JOIN best ON best.mask = r.mask WHERE r.id = si.id AND r.back) THEN cv.item_id
                     ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END
    FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
    LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
   WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service';
END
$function$;--> statement-breakpoint
-- The service whose unit of a bill one treatment uses.
CREATE OR REPLACE FUNCTION public.treatment_unit_service(p_tenant uuid, p_visit uuid, p_item uuid, p_now uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  k record;
  si public.selection_items;
  v_service uuid;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(p_tenant, p_item);
  IF cardinality(k.services) = 1 THEN
    RETURN k.services[1]; -- never changed to another service
  END IF;
  SELECT s.* INTO si FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.plan_item_id = ANY (k.items) ORDER BY (s.plan_item_id = p_item) DESC, s.id DESC LIMIT 1;
  IF si.id IS NOT NULL THEN
    v_service := (SELECT u.service FROM public.treatment_unit_services(p_tenant, si.visit_id) u WHERE u.selection_item_id = si.id);
  END IF;
  IF v_service IS NULL THEN -- not chosen, or on a visit without a bill: the newest of its services that the first bill of this visit holds, or that of a visit it was planned on
    v_service := (SELECT cv.item_id FROM public.invoices i
                    JOIN public.plan_items t ON t.tenant_id = i.tenant_id AND t.id = ANY (k.items) AND t.created_at <= i.issued_at
                    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                   WHERE i.tenant_id = p_tenant AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id)
                     AND (i.visit_id = p_visit OR i.visit_id IN (SELECT e.visit_id FROM public.plan_items x JOIN public.examinations e ON e.tenant_id = x.tenant_id AND e.id = x.examination_id
                                                                  WHERE x.tenant_id = p_tenant AND x.id = ANY (k.items)))
                     AND NOT EXISTS (SELECT 1 FROM public.invoices o WHERE o.tenant_id = i.tenant_id AND o.visit_id = i.visit_id AND o.state = 'issued'
                                        AND (o.issued_at, o.id) < (i.issued_at, i.id) AND public.invoice_is_choice(o.tenant_id, o.id))
                     AND EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.item_id = cv.item_id AND l.plan_item_id IS NULL AND l.substitution_id IS NULL)
                   ORDER BY (i.visit_id = p_visit) DESC, i.issued_at, i.id, t.created_at DESC, t.id DESC LIMIT 1);
  END IF;
  -- the same answer for the start of a treatment and for the count of what was used (p_now made them differ)
  RETURN coalesce(v_service, public.treatment_billed_service(p_tenant, p_item));
END
$function$;--> statement-breakpoint
-- Whether money of a payment came to the balance: a top-up, a DP moved there, an item asked back to it, a package that ended.
-- lazy: that it came, not that it is still there (spent since, or an item paid in two ways of which this one went back in money); keep the payment per entry when two branches take paylater
CREATE OR REPLACE FUNCTION public.payment_fed_balance(p_tenant uuid, p_payment uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  -- a cancelled payment (0490) and the one that takes it back brought nothing
  SELECT NOT public.payment_is_cancelled(p_tenant, p_payment) AND NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.id = p_payment AND y.reverses_payment_id IS NOT NULL)
     AND (EXISTS (SELECT 1 FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.payment_id = p_payment AND al.top_up_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.payments y JOIN public.booking_deposits d ON d.tenant_id = y.tenant_id AND d.receipt_id = y.receipt_id AND d.state = 'moved_to_balance'
                  WHERE y.tenant_id = p_tenant AND y.id = p_payment)
      OR EXISTS (SELECT 1 FROM (SELECT al.invoice_line_id AS id FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.payment_id = p_payment AND al.invoice_line_id IS NOT NULL
                                UNION SELECT d.applied_line_id FROM public.payments y JOIN public.booking_deposits d ON d.tenant_id = y.tenant_id AND d.receipt_id = y.receipt_id AND d.applied_line_id IS NOT NULL
                                       WHERE y.tenant_id = p_tenant AND y.id = p_payment) x
                  JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = x.id
                 WHERE l.moved_to_balance > (SELECT coalesce(sum(r.amount), 0) FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.destination = 'cash')
                    -- a package together with the one it was brought back as (balance_paylater_left): what the restore took off again is not on the balance
                    OR (SELECT coalesce(sum(b.amount), 0) FROM public.packages pk JOIN public.packages p ON p.tenant_id = pk.tenant_id AND coalesce(pk.restored_from_id, pk.id) IN (p.id, p.restored_from_id)
                          JOIN public.balance_entries b ON b.tenant_id = p.tenant_id AND b.source_kind IN ('package','package_session','package_substitution')
                               AND b.source_id IN (SELECT p.id UNION ALL SELECT s.id FROM public.package_sessions s WHERE s.tenant_id = p.tenant_id AND s.package_id = p.id
                                                   UNION ALL SELECT u.id FROM public.package_substitutions u WHERE u.tenant_id = p.tenant_id AND u.package_id = p.id)
                         WHERE pk.tenant_id = l.tenant_id AND (pk.invoice_line_id = l.id OR pk.id = (SELECT u.package_id FROM public.package_substitutions u WHERE u.tenant_id = l.tenant_id AND u.id = l.substitution_id))) > 0))
$function$;--> statement-breakpoint
-- How a payment was made is not corrected any more once its money is asked back, from the balance too: the same question as balance_correction_pending, the other way round.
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
     OR EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = y.tenant_id AND r.kind = 'balance' AND r.state <> 'failed' AND r.requested_at >= y.received_at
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
-- A refund of an item whose DP came from the balance waits for the correction behind that balance as well.
CREATE OR REPLACE FUNCTION public.refund_request(p_key text, p_line uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  r public.refunds;
  v_dest text;
  v_amount bigint;
  v_room bigint;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_delivered boolean;
  v_qty integer;
  v_handed numeric;
  s record;
  v_fee public.consultation_fees;
  c public.refunds;
  v_cause text;
  v_kind text;
  v_complaint uuid;
  v_agreed boolean;
  v_units numeric;
  v_ask boolean;
  g record;
  v_abs uuid[] := '{}'; -- waiting money refunds the consultation fee takes whole once this refund to balance is paid
  v_abs_sum bigint := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'destination' - 'reason' - 'returned_quantity' - 'cause' - 'complaint_id' - 'patient_agreed' - 'goods_left' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR coalesce(p ->> 'destination', 'balance') NOT IN ('balance','cash') OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'returned_quantity' AND (jsonb_typeof(p -> 'returned_quantity') IS DISTINCT FROM 'number' OR (p ->> 'returned_quantity') !~ '^[1-9]\d{0,4}$')
     OR coalesce(p ->> 'cause', 'patient') NOT IN ('clinic','doctor','patient') OR p ? 'complaint_id' AND coalesce(p ->> 'complaint_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean' OR p ? 'goods_left' AND (jsonb_typeof(p -> 'goods_left') <> 'boolean' OR NOT p ? 'returned_quantity') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  IF p_key LIKE 'take\_off%' THEN -- the keys of Batalkan Item, which refunds_paylater trusts
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  v_dest := coalesce(p ->> 'destination', 'balance');
  v_amount := (p ->> 'amount')::bigint;
  v_qty := (p ->> 'returned_quantity')::integer;
  v_cause := coalesce(p ->> 'cause', 'patient'); -- P05 (rulebook 24): not said, then it is the patient's own choice, the strictest reading
  v_agreed := (p ->> 'patient_agreed')::boolean;
  -- Replay: the same key returns its refund.
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.invoice_line_id IS DISTINCT FROM p_line OR r.amount <> v_amount OR r.destination <> v_dest OR coalesce(r.cause, v_cause) <> v_cause THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id;
  IF l.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF i.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_without_patient' USING ERRCODE = '55000';
  END IF;
  IF i.consultation THEN -- T-079 (r1 P1-3): a consultation fee is never refunded
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_line' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_line' USING ERRCODE = '55000';
  END IF;
  -- Before line_unpaid: a converted remainder is never paid on the line, so that check would always answer first.
  IF l.receivable_amount > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_on_receivable' USING ERRCODE = '55000';
  END IF;
  IF l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_unpaid' USING ERRCODE = '55000';
  END IF;
  -- how this item was paid is being corrected: the decision comes first, a refund would block it for good (payment_correction_blocker)
  IF EXISTS (SELECT 1 FROM public.payment_method_corrections mc WHERE mc.tenant_id = l.tenant_id AND mc.state = 'pending'
                AND (EXISTS (SELECT 1 FROM public.payment_allocations al WHERE al.tenant_id = mc.tenant_id AND al.payment_id = mc.payment_id AND al.invoice_line_id = l.id)
                     OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = mc.tenant_id AND d.receipt_id = mc.receipt_id AND d.applied_line_id = l.id)))
     -- or how the balance it was paid with came in, when money goes out for it
     OR v_dest = 'cash' AND v_cause <> 'patient' AND (SELECT x.balance FROM public.line_paid_parts(l.tenant_id, l.id, '{}'::jsonb) x) > 0 -- its DP too
        AND public.balance_correction_pending(l.tenant_id, i.patient_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_pending' USING ERRCODE = '55000';
  END IF;
  -- P05 (rulebook 28): what the clinic did not deliver goes to balance only when the patient said yes to that
  IF v_dest = 'balance' AND v_cause <> 'patient' AND v_agreed IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_agreed' USING ERRCODE = '22023';
  END IF;
  IF p ? 'complaint_id' THEN -- P05 (rulebook 30 C): a clinical complaint of this patient with a finding
    SELECT t.id INTO v_complaint FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.id = (p ->> 'complaint_id')::uuid AND public.complaint_found(t)
       AND t.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)));
    IF v_complaint IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  -- T-079 (r1 P2-3): a pending cash refund on this line that, with this balance refund, would complete the full refund and
  -- be absorbed whole by the re-charge gives its room to this one. It is failed when this one is paid (below, or at its approval), never by a request.
  IF v_dest = 'balance' AND v_cause = 'patient' THEN
    v_abs := public.refund_absorbed(l.tenant_id, l.id, v_amount);
    v_abs_sum := coalesce((SELECT sum(x.amount) FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.id = ANY (v_abs)), 0);
  END IF;
  v_room := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + v_abs_sum;
  IF v_amount > v_room THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF v_dest = 'cash' AND public.line_paylater_left(l.tenant_id, l.id) = 0 AND (SELECT x.money FROM public.refund_legs(l.tenant_id, i.patient_id, l.id, v_amount, v_cause) x) <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
  END IF;
  v_fee := NULL;
  IF v_dest = 'cash' AND v_cause = 'patient' THEN -- T-079 (plan §7.5): a cash refund the re-charge would absorb whole is a refund to balance
    v_fee := public.consultation_recharge_due(l.tenant_id, l.id, v_amount);
    IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= v_amount THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_dest = 'cash' AND a.role = 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an owner refunds to balance; a cash refund is requested by staff' USING ERRCODE = '42501';
  END IF;
  -- 0188: per unit. Goods that come back were delivered; other money comes out of the undelivered units first, and only what they cannot hold is
  -- a refund of something delivered (it reverses revenue).
  -- A refund that still waits already holds the undelivered units it was asked for.
  v_delivered := v_qty IS NOT NULL OR v_amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                   - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id))
                         AND y.state IN ('requested','approved') AND NOT y.delivered AND y.id <> ALL (v_abs))
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  IF v_qty IS NOT NULL THEN
    -- not more than was handed over and not returned yet, nor than this line sold (unlinked lines of one product share their hand-overs)
    v_handed := least((SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
                        WHERE d.tenant_id = l.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l))
                      - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id
                          AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id)) AND y.state IN ('requested','approved','paid')),
                      l.quantity - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = l.id
                                     AND y.state IN ('requested','approved','paid')));
    IF v_qty > v_handed THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: returned_quantity' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- P05 (rulebook 30): A = whole units that were not delivered, or goods that came back; B = part of a price, or work already done; C = harm, with its complaint
  v_units := CASE WHEN v_qty IS NOT NULL THEN v_qty ELSE round(v_amount::numeric * l.quantity / l.line_total) END;
  v_kind := CASE WHEN v_complaint IS NOT NULL THEN 'harm'
                 WHEN v_qty IS NOT NULL THEN CASE WHEN v_amount <= ceil(l.line_total::numeric * v_qty / l.quantity) THEN 'returned' ELSE 'goodwill' END
                 WHEN NOT v_delivered AND (v_amount = v_room AND public.refund_reserved(l.tenant_id, l.id) = v_abs_sum -- the rest of the line, with no other part waiting
                                              OR v_units >= 1 AND v_amount BETWEEN floor(l.line_total::numeric * v_units / l.quantity) AND ceil(l.line_total::numeric * v_units / l.quantity))
                 THEN 'undelivered' ELSE 'goodwill' END;
  v_ask := v_dest = 'cash' OR v_kind = 'harm' AND a.role <> 'owner'
           OR v_kind = 'goodwill' AND NOT coalesce((SELECT public.discount_within_limit(a.role, v.price, v.given + v_amount, clock_timestamp()) FROM public.line_left_value(l.tenant_id, l.id, v_abs[1]) v), false);
  -- 0357: goodwill was measured against more units than stay after this one
  IF NOT v_ask AND a.role <> 'owner' AND v_kind IN ('undelivered','returned') THEN
    v_ask := public.goodwill_outgrown(l.tenant_id, l.id, v_amount, v_units, v_abs, clock_timestamp());
  END IF;
  IF NOT v_ask THEN
    PERFORM public.refund_absorb(l.tenant_id, v_abs);
  ELSIF v_amount > v_room - v_abs_sum THEN -- it only waits: the other refund keeps its room
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF p ? 'account' AND v_dest <> 'cash' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
  END IF;
  IF v_ask THEN
    v_approval := public.approval_request('refund_exception', 'refund', v_id, btrim(p ->> 'reason'), i.branch_id, v_amount);
  END IF;
  r := NULL;
  r.id := v_id; r.tenant_id := a.tenant_id; r.branch_id := i.branch_id; r.patient_id := public.patient_canonical(i.tenant_id, i.patient_id);
  r.invoice_id := i.id; r.invoice_line_id := l.id; r.amount := v_amount; r.destination := v_dest; r.state := 'requested'; r.delivered := v_delivered; r.vat_reversed := 0;
  r.returned_quantity := v_qty; r.reason := btrim(p ->> 'reason'); r.approval_id := v_approval; r.requested_by := a.staff_id; r.requested_as := a.role;
  r.requested_at := clock_timestamp(); r.command_key := p_key; r.cause := v_cause; r.kind := v_kind; r.complaint_id := v_complaint; r.patient_agreed := v_agreed;
  r.goods_left := CASE WHEN v_qty IS NOT NULL THEN coalesce((p ->> 'goods_left')::boolean, true) END;
  IF v_ask THEN
    SELECT 0::bigint AS o_vat, NULL::uuid AS o_credit, NULL::uuid AS o_cash, 0::bigint AS o_deducted INTO s;
  ELSE
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
    r.state := 'paid'; r.vat_reversed := s.o_vat; r.balance_entry_id := s.o_credit; r.paid_by := a.staff_id; r.paid_as := a.role; r.paid_at := clock_timestamp();
  END IF;
  INSERT INTO public.refunds SELECT (r).*;
  PERFORM public.refund_account_record(a.tenant_id, i.branch_id, v_id, p -> 'account', a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', CASE WHEN NOT v_ask THEN 'refund_to_balance' WHEN v_dest = 'cash' THEN 'refund_cash_requested' ELSE 'refund_requested' END);
  RETURN jsonb_build_object('refund_id', v_id, 'state', r.state, 'approval_id', v_approval, 'kind', v_kind, 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
-- A tax or discount field that is left out of the receipt takes its own words, brackets and sign along, and nothing of the field beside it.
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
           '^[^{}]*' || f.t || f.s, ''), -- first on its line, the sign after it too: "PPN {{y}} · Total {{x}}"
           '(\([^(){}]*\)|[^(){}])*' || f.t, '', 'g'), E'\n' ORDER BY x.n), '') -- the words before it, back to the field or bracket beside it: "Total {{x}} · PPN {{y}}"
    FROM regexp_split_to_table(p_body, E'\n') WITH ORDINALITY x(line, n), (SELECT '\{\{' || replace(p_field, '.', '\.') || '\}\}(?:\s*\([^(){}]*\))?' AS t, '\s*[·|,;/–-]?\s*' AS s) f -- a bracket of its own, "PPN {{y}} (11%)", is part of it
   WHERE position('{{' || p_field || '}}' IN x.line) = 0 OR position('{{' IN replace(x.line, '{{' || p_field || '}}', '')) > 0
$function$;--> statement-breakpoint
-- The refund form asks when the card or QRIS payment was made; the rest paid in cash later says nothing about that.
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
        'last_paid_at', (SELECT max(al.created_at) FROM public.payment_allocations al JOIN public.payments_now y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id AND y.method IN ('edc','qris','qris_manual')
                          WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND NOT al.is_simulated), -- the day the machine or the bank can still undo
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
$function$;--> statement-breakpoint
-- Nothing of a chosen item waits for the bill of the choice: the patient does not take it, or its product went on another bill (its hand-over).
CREATE FUNCTION public.selection_item_settled(si public.selection_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.selection_item_dropped(si)
      OR si.kind = 'product' AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = si.tenant_id AND d.selection_item_id = si.id AND d.queued_at >= public.product_gate_from() AND d.state <> 'cancelled')
         AND NOT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = si.tenant_id AND d.selection_item_id = si.id AND d.state <> 'cancelled' AND public.product_units_open(d) > 0)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.selection_item_settled(public.selection_items) FROM PUBLIC;--> statement-breakpoint
-- The choice needs no bill (any more).
CREATE OR REPLACE FUNCTION public.visit_choice_dropped(p_tenant uuid, p_visit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND public.selection_item_settled(si))
     AND NOT EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND NOT public.selection_item_settled(si)
                        AND NOT EXISTS (SELECT 1 FROM public.visit_session_cover(p_tenant, p_visit) c WHERE c.selection_item_id = si.id))
$$;--> statement-breakpoint
-- A planned value that another planned one follows can be stopped before its day; a draft never starts in the past.
CREATE OR REPLACE FUNCTION public.commission_rule_decide(p_version uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_rule_actor(ARRAY['owner']);
  v public.commission_rule_versions;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO v FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_version FOR UPDATE;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: rule version not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_action = 'end' THEN -- 0318: an activated value stops now; one that has not started never starts. What was earned before keeps its value.
    IF v.state <> 'active' AND NOT (v.state = 'superseded' AND v.ended_at > greatest(v_now, v.effective_from)) THEN -- 0322: also the value that runs, or will run, until a planned one
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_active' USING ERRCODE = '55000';
    END IF;
    -- 0322: and with it any older value of the rule that would come back into force
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(v_now, effective_from)
     WHERE tenant_id = v.tenant_id AND rule_id = v.rule_id AND (id = v.id OR v.effective_from <= v_now AND effective_from <= v.effective_from AND state = 'superseded' AND ended_at > greatest(v_now, effective_from));
    PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_end');
    RETURN;
  END IF;
  IF v.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'cancel' THEN
    UPDATE public.commission_rule_versions SET state = 'cancelled', ended_at = clock_timestamp() WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSIF p_action = 'activate' THEN
    IF NOT public.commission_kind_pays((SELECT r.contribution_type FROM public.commission_rules r WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id), v.kind) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: kind_not_paid' USING ERRCODE = '22023';
    END IF;
    -- a draft that waited past its start begins on the day it is put in force: the sales of the days before keep the value they had
    v.effective_from := greatest(v.effective_from, (v_now AT TIME ZONE 'Asia/Jakarta')::date::timestamp AT TIME ZONE 'Asia/Jakarta');
    -- 0318: two rules for the same sale and the same priority would leave the choice to their version numbers, which nobody sees
    IF EXISTS (SELECT 1 FROM public.commission_rules r JOIN public.commission_rules o ON o.tenant_id = r.tenant_id AND o.id <> r.id
                 AND (o.contribution_type, o.role, o.staff_id, o.catalog_item_id, o.category, o.priority)
                     IS NOT DISTINCT FROM (r.contribution_type, r.role, r.staff_id, r.catalog_item_id, r.category, r.priority)
                 JOIN public.commission_rule_versions ov ON ov.tenant_id = o.tenant_id AND ov.rule_id = o.id
                  AND (ov.state = 'active' OR ov.state = 'superseded' AND ov.ended_at > greatest(v_now, v.effective_from, ov.effective_from)) -- 0322: or still runs
                WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: same_scope' USING ERRCODE = '55000';
    END IF;
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(v.effective_from, effective_from)
     WHERE tenant_id = v.tenant_id AND rule_id = v.rule_id
       AND (state = 'active' OR state = 'superseded' AND ended_at > greatest(v.effective_from, effective_from)); -- 0322: nothing older runs past the new start
    UPDATE public.commission_rule_versions SET state = 'active', effective_from = v.effective_from, activated_by = a.staff_id, activated_at = clock_timestamp()
     WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: action' USING ERRCODE = '22023';
  END IF;
  PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_' || p_action);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_versions_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'commission rule versions are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'a rule version is prepared as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.rule_id, NEW.version, NEW.kind, NEW.basis_points, NEW.fixed_amount, NEW.prepared_by,
      NEW.prepared_as, NEW.prepared_at, NEW.command_key)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.rule_id, OLD.version, OLD.kind, OLD.basis_points, OLD.fixed_amount,
      OLD.prepared_by, OLD.prepared_as, OLD.prepared_at, OLD.command_key)
     -- the start moves forward only when a draft is put in force after it (commission_rule_decide)
     OR NEW.effective_from <> OLD.effective_from AND NOT (OLD.state = 'draft' AND NEW.state = 'active' AND NEW.effective_from > OLD.effective_from)
     OR NOT (OLD.state = 'draft' AND NEW.state IN ('active','cancelled') OR OLD.state = 'active' AND NEW.state = 'superseded'
             -- 0322: an end that was set ahead can be brought forward, nothing else
             OR OLD.state = 'superseded' AND NEW.state = 'superseded' AND NEW.ended_at < OLD.ended_at AND NEW.ended_at >= OLD.effective_from
                AND (NEW.activated_by, NEW.activated_at) IS NOT DISTINCT FROM (OLD.activated_by, OLD.activated_at)) THEN
    RAISE EXCEPTION 'a rule version keeps its value; draft → active|cancelled, active → superseded' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
-- A second click that leaves out the gross of somebody who is not an employee is the same payment only when the commission itself was that gross.
CREATE OR REPLACE FUNCTION public.commission_batch_pay(p_batch uuid, p_method text, p_taxes jsonb, p_bases jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  v_taxes jsonb := coalesce(p_taxes, '{}'::jsonb);
  v_bases jsonb := coalesce(p_bases, '{}'::jsonb);
  v_month text;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(v_taxes) <> 'object' OR jsonb_typeof(v_bases) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'approved' THEN
    PERFORM public.feature_gate_lock('commission_tax_withheld');
    IF public.feature_gate_open('commission_tax_withheld') THEN
      IF EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0 AND NOT v_taxes ? l.staff_id::text) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_missing' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_taxes) t LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id::text = t.key AND l.net_payable > 0
                  WHERE l.id IS NULL OR coalesce(t.value, '') !~ '^(0|[1-9][0-9]{0,12})$') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_taxes) t JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id::text = t.key WHERE t.value::bigint > l.net_payable) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_above_pay' USING ERRCODE = '22023'; -- 0349: said by its own name, never cut
      END IF;
      -- 0349: the gross of somebody who is not an employee, never less than the commission; for anybody else there is none
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_bases) t LEFT JOIN public.payout_tax_people(b.tenant_id, b.id) p ON p.staff_id::text = t.key AND p.net > 0
                  WHERE CASE WHEN p.staff_id IS NULL OR p.employment IS DISTINCT FROM 'independent' OR coalesce(t.value, '') !~ '^(0|[1-9][0-9]{0,11})$' THEN true ELSE t.value::bigint < p.earned END) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_base' USING ERRCODE = '22023';
      END IF;
      v_month := public.payout_tax_month(b.tenant_id, b.id);
      INSERT INTO public.payout_batch_taxes (tenant_id, batch_id, staff_id, withheld, entered_by, employment, tax_month, tax_base, proposed, rule_version)
      SELECT b.tenant_id, b.id, p.staff_id, coalesce((v_taxes ->> p.staff_id::text)::bigint, 0), a.staff_id, p.employment, v_month, z.base,
             CASE WHEN z.base IS NOT NULL THEN public.income_tax_on(p.gross_before + z.base, (v_month || '-01')::date) - public.income_tax_on(p.gross_before, (v_month || '-01')::date) END,
             CASE WHEN z.base IS NOT NULL THEN (SELECT y.rule_version FROM public.income_tax_rates y WHERE y.effective_from <= (v_month || '-01')::date ORDER BY y.effective_from DESC, y.rule_version DESC LIMIT 1) END
        FROM public.payout_tax_people(b.tenant_id, b.id) p CROSS JOIN LATERAL (SELECT CASE WHEN p.employment = 'independent' THEN coalesce((v_bases ->> p.staff_id::text)::bigint, p.earned) END AS base) z
       WHERE v_taxes ? p.staff_id::text OR p.net <= 0 AND p.earned > 0; -- 0407: whose commission went to an old debt has no money to hold tax from, but a gross; the tax follows as a correction
    ELSIF v_taxes <> '{}'::jsonb OR v_bases <> '{}'::jsonb THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tax_off' USING ERRCODE = '55000';
    END IF;
  ELSIF b.state = 'paid' THEN -- 0322: a second click is answered only for the tax that was recorded
    IF (SELECT coalesce(jsonb_object_agg(t.key, t.value), '{}'::jsonb) FROM jsonb_each_text(v_taxes) t)
         <> (SELECT coalesce(jsonb_object_agg(x.staff_id::text, x.withheld::text), '{}'::jsonb) FROM public.payout_batch_taxes x JOIN public.payout_batch_lines l ON l.tenant_id = x.tenant_id AND l.batch_id = x.batch_id AND l.staff_id = x.staff_id AND l.net_payable > 0
              WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id)
       -- 0407: and for the gross that was recorded
       OR EXISTS (SELECT 1 FROM jsonb_each_text(v_bases) t LEFT JOIN public.payout_batch_taxes x ON x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.staff_id::text = t.key WHERE x.tax_base::text IS DISTINCT FROM t.value)
       -- named or left out: left out it is the commission itself, as at the payment
       OR EXISTS (SELECT 1 FROM public.payout_batch_taxes x JOIN public.payout_tax_people(b.tenant_id, b.id) p ON p.staff_id = x.staff_id AND p.net > 0
                   WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.tax_base IS NOT NULL AND NOT v_bases ? x.staff_id::text AND x.tax_base <> p.earned) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_paid' USING ERRCODE = '55000';
    END IF;
  ELSIF v_taxes <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  PERFORM public.commission_batch_mark_paid(p_batch, p_method);
END
$function$;--> statement-breakpoint
-- One payout can give the VAT of several bills back: each return has a number of its own, the first the one it had.
CREATE OR REPLACE FUNCTION public.coretax_return_rows(p_tenant uuid, p_period text) RETURNS TABLE(number text, ref text, day date, vat_base bigint, vat_amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH u AS (SELECT public.coretax_billed_until(p_tenant) AS until),
  f AS MATERIALIZED (SELECT x.*, to_char(x.day, 'YYYY-MM') AS month FROM public.coretax_vat_facts(p_tenant) x WHERE to_char(x.day, 'YYYY-MM') <= p_period),
  g AS (
    SELECT f.doc, f.doc_id, f.ref, f.month, max(f.day) AS day, sum(f.amount) AS all_, sum(f.amount) FILTER (WHERE NOT f.first AND f.term <> 'line_void') AS down FROM f GROUP BY 1, 2, 3, 4),
  -- 0407: with the returns of the document before it, so that the bases of several returns are together exactly the base of the line
  h AS (
    SELECT g.doc, g.doc_id, g.ref, g.month, g.day, d.number, d.period, d.base, d.vat AS doc_vat, d.own, v.vat, sum(greatest(v.vat, 0)) OVER (PARTITION BY g.doc, g.doc_id ORDER BY g.month, g.day, g.ref) AS upto
      FROM g CROSS JOIN u CROSS JOIN LATERAL public.coretax_doc_of(p_tenant, g.doc, g.doc_id) d
      CROSS JOIN LATERAL (SELECT -CASE WHEN g.ref IS NULL AND d.period <= u.until THEN g.down ELSE g.all_ END AS vat) v
     WHERE EXISTS (SELECT 1 FROM g x WHERE x.doc = g.doc AND x.doc_id = g.doc_id AND x.month = p_period AND (x.all_ < 0 OR x.down < 0)))
  SELECT h.number, 'RTR-' || CASE WHEN h.ref IS NULL THEN replace(p_period, '-', '') || '-' || left(replace(h.doc_id::text, '-', ''), 20) ELSE h.ref::text || CASE WHEN row_number() OVER w > 1 THEN '-' || row_number() OVER w ELSE '' END END, h.day,
         (CASE WHEN h.doc_vat > 0 THEN div(h.base::numeric * h.upto, h.doc_vat) - div(h.base::numeric * (h.upto - h.vat), h.doc_vat) ELSE div(h.vat * 100 + 5, 11) END)::bigint, h.vat::bigint
    FROM h CROSS JOIN u WHERE h.month = p_period AND h.vat > 0 AND NOT h.own AND NOT (h.doc = 'deposit' AND h.period <= u.until)
  -- one payout can give the VAT of several bills back; a deposit last, because it leaves the list once its month is billed and the other numbers have to stay
  WINDOW w AS (PARTITION BY h.ref ORDER BY h.doc = 'deposit', h.doc_id)
$$;
