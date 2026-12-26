-- 0611_outside_review_a: rreview
-- The findings of the outside review batch-1225-a that held, each with a test that failed on the bodies before (REVIEW-batch-1225-a.md):
--   * public_api_human_covers (on 0431): a key covers its human check only when EVERY address of it is entered; before, one was enough for public_api_claim and
--     public_api_open, so a key with two addresses kept writing after the check of one was taken away.
--   * supplier_accounts, stock_making_switches, stock_formulas: the read policy asks stock_member_now like every table beside them (it said AND true).
--   * voucher_bill_refusal (on 0529): paylater after a voucher is refused like a voucher after paylater. provider_method (on 0529): a cancelled payment names no provider.
--   * payment_cancel_blocker (on 0600): a paylater or voucher refund that was paid is not open any more, the same terms as gateway_settlement_record.
--   * invoice_line_take_off (on 0501): the item a code hangs on stays also when the item with the code is a receivable, because the code cannot come off then.
--   * patient_search_invoice (on 0555): the amount in the row of the patient follows the rule of the bill itself (own branch).
--   * invoice_visit, patient_kept_visit (on 0547): the day of a bill and of a visit is the day of its branch, not of Jakarta.
-- Same signatures and grants. Expand only. Rollback: restore the bodies and the three policies. Money, access: REVIEW_REQUIRED.
CREATE OR REPLACE FUNCTION public.public_api_human_covers(p_tenant uuid, p_origins text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  -- every address, and at least one
  SELECT coalesce(cardinality(p_origins), 0) > 0 AND NOT EXISTS (
    SELECT 1 FROM unnest(p_origins) o WHERE NOT EXISTS (
      SELECT 1 FROM public.public_api_access a, unnest(a.human_hosts) n
       WHERE a.tenant_id = p_tenant AND right('.' || regexp_replace(o, '^https://([^:]+).*$', '\1'), length(n) + 1) = '.' || n))
$$;--> statement-breakpoint
ALTER POLICY supplier_accounts_read ON public.supplier_accounts
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','finance','purchasing','auditor']) AND public.stock_member_now(tenant_id));--> statement-breakpoint
ALTER POLICY stock_making_switches_read ON public.stock_making_switches
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','manager','pharmacist']) AND public.stock_member_now(tenant_id));--> statement-breakpoint
ALTER POLICY stock_formulas_read ON public.stock_formulas
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','manager','pharmacist']) AND public.stock_member_now(tenant_id));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.voucher_bill_refusal(p_tenant uuid, p_invoice uuid, p_tenders jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- NULL = fine. A voucher pays the item of its offer and no other one; without an offer on the bill it pays like any other way.
  WITH t AS (SELECT upper(x #>> '{details,provider}') AS platform, sum((x ->> 'amount')::bigint) AS amount FROM jsonb_array_elements(p_tenders) x WHERE x ->> 'method' = 'voucher' GROUP BY 1)
  SELECT CASE
    -- the way back of one item is one provider, whichever came first
    WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_tenders) x WHERE x ->> 'method' = 'paylater')
     AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.invoice_id = p_invoice AND y.method = 'voucher' AND y.reverses_payment_id IS NULL AND NOT public.payment_is_cancelled(y.tenant_id, y.id)) THEN 'voucher_with_paylater'
    WHEN NOT EXISTS (SELECT 1 FROM t) THEN NULL
    WHEN EXISTS (SELECT 1 FROM t WHERE NOT EXISTS (SELECT 1 FROM public.voucher_platforms v WHERE v.tenant_id = p_tenant AND upper(v.name) = t.platform AND v.active)) THEN 'voucher_platform'
    WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_tenders) x WHERE x ->> 'method' = 'paylater')
      OR EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.invoice_id = p_invoice AND y.method = 'paylater' AND y.reverses_payment_id IS NULL AND NOT public.payment_is_cancelled(y.tenant_id, y.id)) THEN 'voucher_with_paylater'
    WHEN EXISTS (SELECT 1 FROM t JOIN LATERAL (SELECT sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))) AS room
                   FROM public.voucher_lines(p_tenant, p_invoice, t.platform) k JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = k.id) o ON o.room IS NOT NULL WHERE t.amount > o.room) THEN 'voucher_amount' END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.provider_method(p_tenant uuid, p_line uuid, p_patient uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- by which provider money goes back (refunds.by_paylater): the platform of a voucher, or a paylater. One item never has both (voucher_bill_refusal).
  -- lazy: Saldo that holds the money of both says paylater; split it per entry when a clinic meets that
  SELECT CASE WHEN p_line IS NOT NULL THEN CASE WHEN (SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.method = 'voucher') > 0 THEN 'voucher' ELSE 'paylater' END
              WHEN EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'paylater' AND NOT y.is_simulated AND y.reverses_payment_id IS NULL AND NOT public.payment_is_cancelled(y.tenant_id, y.id)
                             AND y.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))) THEN 'paylater' ELSE 'voucher' END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_cancel_blocker(p_tenant uuid, p_receipt uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  r public.receipts;
  i public.invoices;
  v_shift uuid;
BEGIN
  SELECT * INTO r FROM public.receipts x WHERE x.tenant_id = p_tenant AND x.id = p_receipt;
  IF r.invoice_id IS NULL THEN
    RETURN CASE WHEN EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.receipt_id = r.id) THEN 'is_deposit'
                WHEN EXISTS (SELECT 1 FROM public.balance_top_ups d WHERE d.tenant_id = p_tenant AND d.receipt_id = r.id) THEN 'is_top_up' ELSE 'is_receivable' END;
  ELSIF r.is_simulated OR EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.charge_id IS NOT NULL) THEN
    RETURN 'online';
  ELSIF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.reverses_payment_id IS NOT NULL) THEN
    RETURN 'cancelled';
  ELSIF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'balance') THEN
    RETURN 'from_balance'; -- its money came from Saldo: the refund puts it back there
  END IF;
  SELECT y.shift_id INTO v_shift FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id ORDER BY y.seq LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.id = v_shift AND s.state = 'open') THEN
    RETURN 'shift_not_open';
  ELSIF EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.receipt_id = r.id AND c.state = 'pending') THEN
    RETURN 'correction_pending';
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = r.invoice_id;
  IF i.state <> 'issued' THEN
    RETURN 'invoice_not_issued';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.refunds f ON f.tenant_id = al.tenant_id AND f.invoice_line_id = al.invoice_line_id AND f.state <> 'failed'
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id)
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.moved_to_balance > 0 OR l.vat_reversed_amount > 0)) THEN
    RETURN 'refunded';
  END IF;
  -- something was given for this money
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.packages pk ON pk.tenant_id = al.tenant_id AND pk.invoice_line_id = al.invoice_line_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id
                AND (pk.state <> 'active' OR EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'available')))
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (s.reserved_execution_id IS NOT NULL OR s.state = 'redeemed')) THEN
    RETURN 'session_used';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  JOIN public.dispensings d ON d.tenant_id = l.tenant_id AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND d.state = 'handed' AND public.dispensing_billed_by(d, l)
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id) THEN
    RETURN 'goods_handed';
  ELSIF i.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  JOIN public.treatment_executions x ON x.tenant_id = l.tenant_id AND x.visit_id = i.visit_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND NOT i.consultation AND l.substitution_id IS NULL AND NOT public.package_execution_covered(x.tenant_id, x.id)
                   AND (l.plan_item_id = coalesce(x.unit_item_id, x.plan_item_id) OR l.plan_item_id IS NULL AND x.unit_item_id IS NULL AND l.item_id = coalesce(x.unit_service_id, public.package_plan_service(x.tenant_id, x.plan_item_id)))) THEN
    RETURN 'treatment_started';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.tax_document_ref IS NOT NULL OR i.consultation AND l.vat_amount > 0 OR NOT public.commission_line_earns(l.tenant_id, l.id))) THEN
    RETURN 'needs_refund'; -- a tax invoice was made for it, or tax or commission follows a rule that only a refund takes back
  END IF;
  -- the money went on: a payout already took it (the terms of gateway_settlement_record), or the drawer does not hold it
  IF EXISTS (SELECT 1 FROM (SELECT y.branch_id, y.method, sum(y.amount) AS amount FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method IN ('edc','qris_manual','paylater','voucher') GROUP BY 1, 2) z
              WHERE z.amount > coalesce((SELECT sum(x.amount) FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.branch_id = z.branch_id AND x.method = z.method AND NOT x.is_simulated), 0)
                - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.branch_id = z.branch_id AND d.state = 'refunded' AND d.refund_method = z.method), 0)
                -- what went back by the provider: the entry is below zero
                + coalesce((SELECT sum(b.amount) FROM public.refunds f JOIN public.balance_entries b ON b.tenant_id = f.tenant_id AND b.id = f.cash_entry_id
                             WHERE f.tenant_id = p_tenant AND f.branch_id = z.branch_id AND f.state = 'paid' AND f.paid_method = z.method AND z.method IN ('paylater','voucher')), 0)
                - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = p_tenant AND g.branch_id = z.branch_id AND g.method = z.method), 0)) THEN
    RETURN 'settled';
  ELSIF coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'cash'), 0)
          > coalesce((SELECT e.expected FROM public.cash_shift_expected(p_tenant, v_shift) e WHERE e.method = 'cash'), 0) THEN
    RETURN 'drawer_short';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_line_take_off(p_key text, p_line uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  t public.invoice_line_take_offs;
  r public.refunds;
  s record;
  v_block text;
  v_qty integer;
  v_cause text := p ->> 'cause';
  v_dest text := coalesce(p ->> 'destination', 'balance');
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_left numeric;
  v_group numeric;
  v_rem bigint;
  v_value bigint;
  v_unpaid bigint;
  v_cancel bigint;
  v_excess bigint;
  v_cover bigint := 0;
  v_rest bigint := 0;
  v_receipt jsonb;
  v_payout jsonb;
  v_id uuid := public.uuid_generate_v7();
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'quantity' - 'cause' - 'reason' - 'destination' - 'patient_agreed' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'quantity') IS DISTINCT FROM 'number' OR (p ->> 'quantity') !~ '^[1-9]\d{0,3}$' OR coalesce(v_cause, '') NOT IN ('clinic','doctor','patient')
     OR v_dest NOT IN ('balance','cash') OR length(v_reason) NOT BETWEEN 3 AND 500 OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean'
     OR p ? 'account' AND v_dest <> 'cash' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: take_off' USING ERRCODE = '22023';
  END IF;
  v_qty := (p ->> 'quantity')::integer;
  SELECT * INTO t FROM public.invoice_line_take_offs x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF t.id IS NOT NULL THEN
    IF t.invoice_line_id <> p_line OR t.quantity <> v_qty OR t.cause <> v_cause THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a take-off with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('take_off_id', t.id, 'cancelled', t.cancelled_amount, 'moved', t.moved_amount, 'covered', t.covered_amount, 'refund_id', t.refund_id, 'payout_id', t.payout_id);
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
  PERFORM 1 FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.invoice_id = i.id ORDER BY x.id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  v_block := public.line_take_off_blocker(l, i);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  v_left := public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false);
  v_group := (SELECT x.units_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x);
  IF v_qty > least(v_left, v_group) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: quantity_left' USING ERRCODE = '55000';
  END IF;
  -- The value of these units; the units that stay keep their value rounded down, so the line counts them whole.
  v_rem := l.line_total - l.cancelled_amount - l.moved_to_balance;
  v_value := CASE WHEN v_qty = v_left THEN v_rem ELSE greatest(0, v_rem - floor(l.line_total::numeric * (v_left - v_qty) / l.quantity)) END;
  v_unpaid := l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id);
  v_cancel := least(v_value, v_unpaid);
  v_excess := v_value - v_cancel;
  IF v_cancel <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_paid' USING ERRCODE = '55000';
  END IF;
  UPDATE public.invoice_lines SET cancelled_amount = cancelled_amount + v_cancel WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  PERFORM public.line_dispensings_drop(l, i, v_group - (SELECT x.units_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x), 'take_off:' || v_id::text, a.staff_id, a.role);
  IF v_excess > 0 THEN
    r.id := public.uuid_generate_v7(); r.tenant_id := a.tenant_id; r.branch_id := i.branch_id; r.patient_id := public.patient_canonical(i.tenant_id, i.patient_id);
    r.invoice_id := i.id; r.invoice_line_id := l.id; r.amount := v_excess; r.destination := 'balance'; r.delivered := false; r.vat_reversed := 0; r.reason := v_reason;
    r.requested_by := a.staff_id; r.requested_as := a.role; r.requested_at := clock_timestamp(); r.command_key := 'take_off:' || v_id::text; r.cause := v_cause; r.kind := 'undelivered';
    r.patient_agreed := (p ->> 'patient_agreed')::boolean;
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
    r.state := 'paid'; r.vat_reversed := s.o_vat; r.balance_entry_id := s.o_credit; r.paid_by := a.staff_id; r.paid_as := a.role; r.paid_at := clock_timestamp();
    INSERT INTO public.refunds SELECT (r).*;
    v_rest := v_excess - coalesce(s.o_deducted, 0);
    v_cover := least(v_rest, public.kasir_payable(i.tenant_id, i.id));
    IF v_cover > 0 THEN
      v_receipt := public.kasir_record_payment(i, 'take_off_pay:' || v_id::text, jsonb_build_array(jsonb_build_object('method', 'balance', 'amount', v_cover)), NULL, a.staff_id, a.role, clock_timestamp());
    END IF;
    v_rest := v_rest - v_cover;
    IF v_rest > 0 AND public.line_paylater_left(l.tenant_id, l.id) > 0 THEN -- q-market-4: it may pay the rest of this bill, never become balance or cash
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_take_off' USING ERRCODE = '55000';
    END IF;
  ELSIF l.line_total - l.cancelled_amount <= 0 THEN
    PERFORM public.promo_release(l.tenant_id, l.id, 'reserved', 'refunded_full');
  END IF;
  PERFORM public.promo_usage_sync(l.tenant_id, l.id);
  IF v_rest > 0 AND v_dest = 'balance' AND v_cause <> 'patient' AND (p ->> 'patient_agreed')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_agreed' USING ERRCODE = '22023';
  END IF;
  IF v_rest > 0 AND v_dest = 'cash' THEN
    v_payout := public.balance_payout_do(a.tenant_id, a.staff_id, a.role, i.branch_id, i.patient_id, 'take_off_out:' || v_id::text, v_rest, v_cause, v_reason, p -> 'account');
  END IF;
  INSERT INTO public.invoice_line_take_offs (id, tenant_id, branch_id, invoice_id, invoice_line_id, quantity, cancelled_amount, moved_amount, covered_amount, refund_id, payout_id, receipt_id,
                                             cause, reason, command_key, taken_by, taken_as)
  VALUES (v_id, a.tenant_id, i.branch_id, i.id, l.id, v_qty, v_cancel, v_excess, v_cover, CASE WHEN v_excess > 0 THEN r.id END, (v_payout ->> 'refund_id')::uuid, (v_receipt ->> 'receipt_id')::uuid,
          v_cause, v_reason, p_key, a.staff_id, a.role);
  -- a price that hangs on this item was paid already or is a receivable, so its code can no longer come off: the patient keeps both or gives both back
  IF v_cause = 'patient' AND EXISTS (SELECT 1 FROM public.promo_lost(i.tenant_id, i.id) x JOIN public.invoice_lines pl ON pl.tenant_id = i.tenant_id AND pl.id = x.line_id
        WHERE pl.receivable_amount > 0 OR (SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id) > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_needs_line' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('money_correction', 'invoice_line', l.id, 'success', 'invoice_line_taken_off');
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  RETURN jsonb_build_object('take_off_id', v_id, 'cancelled', v_cancel, 'moved', v_excess, 'covered', v_cover, 'refund_id', CASE WHEN v_excess > 0 THEN r.id END, 'payout_id', v_payout ->> 'refund_id');
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_search_invoice(p_number text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_now timestamptz;
  q text := upper(btrim(coalesce(p_number, '')));
  f record; -- the bill or the receipt of that number
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','facility_head','records_officer','fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','finance']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search patients' USING ERRCODE = '42501';
  END IF;
  IF length(q) NOT BETWEEN 5 AND 40 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: search' USING ERRCODE = '22023';
  END IF;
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
  SELECT * INTO f FROM (
    SELECT 'invoice' AS kind, i.id, i.branch_id, i.number, i.patient_id, (public.kasir_invoice_row(i, false) ->> 'total')::bigint AS total FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.number = q
    UNION ALL
    SELECT 'receipt', r.id, r.branch_id, r.number,
           coalesce((SELECT i.patient_id FROM public.invoices i WHERE i.tenant_id = r.tenant_id AND i.id = r.invoice_id),
                    (SELECT u.patient_id FROM public.balance_top_ups u WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id),
                    (SELECT u.patient_id FROM public.booking_deposits u WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id),
                    (SELECT rc.patient_id FROM public.receivable_collections u JOIN public.receivables rc ON rc.tenant_id = u.tenant_id AND rc.id = u.receivable_id
                      WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id LIMIT 1)), r.total
      FROM public.receipts r WHERE r.tenant_id = a.tenant_id AND r.number = q) x
   WHERE public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, x.branch_id) LIMIT 1;
  RETURN jsonb_strip_nulls(jsonb_build_object('ok', true,
    -- who may open it: kasir_reader's own rule. A counter sale has no patient, so the number stands on its own.
    'bill', CASE WHEN f.id IS NOT NULL AND (a.role IN ('owner','finance') OR a.role IN ('manager','fo_cashier') AND f.branch_id = a.branch_id)
                 THEN jsonb_build_object('kind', f.kind, 'id', f.id, 'number', f.number, 'total', f.total) END,
    'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_year', extract(year from p.birth_date)::int,
             'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary),
             'registered_branch', rb.name, 'invoice', f.number,
             'invoice_total', CASE WHEN a.role IN ('owner','finance') OR a.role IN ('manager','fo_cashier') AND f.branch_id = a.branch_id THEN f.total END))
      FROM public.patients p JOIN public.branches rb ON rb.tenant_id = p.tenant_id AND rb.id = p.registered_branch_id
     WHERE p.tenant_id = a.tenant_id AND p.id = public.patient_canonical(a.tenant_id, f.patient_id)), '[]'::jsonb)));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_visit(i invoices)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(i.visit_id, (
    SELECT v.id FROM (SELECT b.timezone AS tz FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id) z CROSS JOIN public.visits v
     WHERE v.tenant_id = i.tenant_id AND v.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)))
       AND v.checked_in_at >= date_trunc('day', i.issued_at AT TIME ZONE z.tz) AT TIME ZONE z.tz
       AND (v.checked_in_at < (date_trunc('day', i.issued_at AT TIME ZONE z.tz) + interval '1 day') AT TIME ZONE z.tz
            OR EXISTS (SELECT 1 FROM public.packages p JOIN public.invoice_lines l ON l.tenant_id = p.tenant_id AND l.id = p.invoice_line_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id))
     ORDER BY v.checked_in_at, v.id LIMIT 1))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_kept_visit(p_tenant uuid, p_patient uuid, p_done boolean)
 RETURNS TABLE(branch_id uuid, visit_id uuid, paid_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- a package may be paid long before the first visit: the later of the two is when it became a paid visit
  SELECT i.branch_id, v.id, greatest(x.at, v.checked_in_at) FROM public.invoices i JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = public.invoice_visit(i)
    CROSS JOIN LATERAL (
      SELECT coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated), 0)
           + coalesce((SELECT sum(d.amount) FROM public.booking_deposits d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.applied_line_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND d.state = 'applied'), 0)
           - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = i.tenant_id AND r.invoice_id = i.id AND r.state = 'paid'), 0) AS kept,
             coalesce((SELECT max(y.received_at) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated AND y.reverses_payment_id IS NULL), i.issued_at) AS at) x
   WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))) AND i.state = 'issued' AND x.kept > 0
     AND (NOT p_done OR v.closed_at IS NOT NULL OR public.tax_local_date(v.tenant_id, v.checked_in_at, v.branch_id) < public.safety_today(v.tenant_id, v.branch_id))
   ORDER BY 3, i.id LIMIT 1
$function$;
