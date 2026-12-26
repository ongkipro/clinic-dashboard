-- 0620_outside_review_c_money: rreviewtwo
-- Outside review of 25 December, batch c, money (REVIEW-batch-1225-b.md): functions replaced on their live bodies, same arguments and rights. Nothing stored changes.
-- provider_method (on 0611): a paylater of a patient names the way back of Saldo only when its money came into Saldo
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
                             AND y.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
                             AND public.payment_fed_balance(y.tenant_id, y.id)) -- one that paid something she kept says nothing about Saldo
                THEN 'paylater' ELSE 'voucher' END
$function$;

-- invoice_line_take_off (on 0611): an item that a promo price needs stays when nothing is left to pay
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
  -- nothing left to pay (a free item, or a DP that covers it): no payment follows that would ask for the code to come off (promo_payment_check)
  IF v_cause = 'patient' AND EXISTS (SELECT 1 FROM public.promo_lost(i.tenant_id, i.id) x JOIN public.invoice_lines pl ON pl.tenant_id = i.tenant_id AND pl.id = x.line_id
        WHERE pl.receivable_amount > 0 OR public.kasir_outstanding(i.tenant_id, i.id) = 0 OR (SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id) > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_needs_line' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('money_correction', 'invoice_line', l.id, 'success', 'invoice_line_taken_off');
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  RETURN jsonb_build_object('take_off_id', v_id, 'cancelled', v_cancel, 'moved', v_excess, 'covered', v_cover, 'refund_id', CASE WHEN v_excess > 0 THEN r.id END, 'payout_id', v_payout ->> 'refund_id');
END
$function$;
