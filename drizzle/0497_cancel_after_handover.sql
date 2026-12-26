-- 0497_cancel_after_handover: wmoney
-- MF-1, R3 money, REVIEW_REQUIRED. payment_cancel_blocker (0490): a product already handed over was found only by its own key on the bill line; a product billed by
-- its name (the choice of the visit, without that key) passed, and its payment could be cancelled after the patient had it. Now the rule of the refund: dispensing_billed_by.
CREATE OR REPLACE FUNCTION public.payment_cancel_blocker(p_tenant uuid, p_receipt uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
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
                   AND (l.plan_item_id = x.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(x.tenant_id, x.plan_item_id))) THEN
    RETURN 'treatment_started';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.tax_document_ref IS NOT NULL OR i.consultation AND l.vat_amount > 0 OR NOT public.commission_line_earns(l.tenant_id, l.id))) THEN
    RETURN 'needs_refund'; -- a tax invoice was made for it, or tax or commission follows a rule that only a refund takes back
  END IF;
  -- the money went on: a payout already took it (the terms of gateway_settlement_record), or the drawer does not hold it
  IF EXISTS (SELECT 1 FROM (SELECT y.branch_id, y.method, sum(y.amount) AS amount FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method IN ('edc','qris_manual','paylater') GROUP BY 1, 2) z
              WHERE z.amount > coalesce((SELECT sum(x.amount) FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.branch_id = z.branch_id AND x.method = z.method AND NOT x.is_simulated), 0)
                - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.branch_id = z.branch_id AND d.state = 'refunded' AND d.refund_method = z.method), 0)
                - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = p_tenant AND g.branch_id = z.branch_id AND g.method = z.method), 0)) THEN
    RETURN 'settled';
  ELSIF coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'cash'), 0)
          > coalesce((SELECT e.expected FROM public.cash_shift_expected(p_tenant, v_shift) e WHERE e.method = 'cash'), 0) THEN
    RETURN 'drawer_short';
  END IF;
  RETURN NULL;
END
$$;
