-- 0474_commission_paid_notice: u-close-money (A4 F11). Expand-only; R3 money, REVIEW_REQUIRED.
-- commission_batch_mark_paid (on its body of 0304): every person who is paid gets one notice that opens the slip.
-- commission_mine (on 0349): paid_with, the part of a month that was paid together with another month.
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds) VALUES
  ('commission_paid', 'Komisi Anda sudah dibayar', '{owner,admin_pusat,manager,facility_head,records_officer,fo_cashier,bc,doctor,nurse,therapist,pharmacist,finance,central_cs,marketing,purchasing,auditor}', '{payout_batch}');--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_batch_mark_paid(p_batch uuid, p_method text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_method, '') NOT IN ('cash','transfer') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: method' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'paid' THEN
    IF b.paid_method IS DISTINCT FROM p_method THEN -- 0304
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_paid' USING ERRCODE = '55000';
    END IF;
    RETURN;
  END IF;
  IF b.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  PERFORM public.feature_gate_lock('commission_tax_withheld'); -- 0304
  -- 0285: while tax is recorded with a payment, nobody is paid without an answer, whichever command asks (commission_batch_pay writes the answers first)
  IF public.feature_gate_open('commission_tax_withheld') AND EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0
       AND NOT EXISTS (SELECT 1 FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_missing' USING ERRCODE = '22023';
  END IF;
  UPDATE public.payout_batches SET state = 'paid', paid_by = a.staff_id, paid_at = clock_timestamp(), paid_method = p_method
   WHERE tenant_id = b.tenant_id AND id = b.id;
  INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.tenant_id, 'CommissionPaid', 'payout_batch', b.id, jsonb_build_object('batch_id', b.id));
  PERFORM public.commission_exit_receivables(b.tenant_id);
  -- everybody who received money hears it once; the row carries no amount, the slip does
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, subject_kind, subject_id)
  SELECT l.tenant_id, 'commission_paid', l.staff_id, 'payout_batch', b.id FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0;
  PERFORM public.audit_append('money_correction', 'payout_batch', b.id, 'success', 'commission_batch_paid');
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_mine(p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', b.id, 'pay_on', b.pay_on, 'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id), 'tax_corrected', (SELECT sum(x.amount) FROM public.payout_tax_corrections x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id), 'period', b.period_key, 'state', b.state, 'gross', l.gross, 'adjustments', l.adjustments,
                 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off, 'paid_at', b.paid_at) ORDER BY b.period_start DESC)
               FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id), '[]'::jsonb),
    -- commission of this month that went out with the batch of another month
    'paid_with', coalesce((SELECT jsonb_agg(jsonb_build_object('period', x.period_key, 'state', x.state, 'amount', x.amount) ORDER BY x.period_key)
               FROM (SELECT b.period_key, b.state, sum(i.amount) AS amount FROM public.payout_batch_items i JOIN public.payout_batches b ON b.tenant_id = i.tenant_id AND b.id = i.batch_id
                       JOIN public.commission_entitlements e ON e.tenant_id = i.tenant_id AND e.id = i.entitlement_id
                      WHERE i.tenant_id = a.tenant_id AND i.staff_id = a.staff_id AND e.accrued_at >= v_from AND e.accrued_at < v_to AND b.period_key <> p_month
                      GROUP BY b.period_key, b.state) x), '[]'::jsonb),
    'debt', coalesce((SELECT sum(d.amount) FROM public.commission_debt(a.tenant_id, a.staff_id) d), 0)
      -- 0274: and what was taken back of paid commission since the last batch
      - coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = a.staff_id AND public.commission_entitlement_paid(x.tenant_id, x.entitlement_id)
                   AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0),
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', r.amount, 'state', r.state)) FROM public.staff_commission_receivables r
                              WHERE r.tenant_id = a.tenant_id AND r.staff_id = a.staff_id), '[]'::jsonb));
END
$function$;
