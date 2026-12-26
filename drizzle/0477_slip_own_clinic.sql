-- 0477_slip_own_clinic: e_access
-- Outside review 045-vendor-01 (REVIEW-e-access.md). Body of 0409; owner and rights stay. New: the sender of a slip does not accept it.
CREATE OR REPLACE FUNCTION public.vendor_console_slip_decide(p_token text, p_ip text, p_slip uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  s record;
  v_bad text;
  v_roles text[] := ARRAY['vendor_finance'];
BEGIN
  SELECT x.id, x.tenant_id, x.state, x.amount_rupiah, h.invoice_id INTO s FROM public.vendor_withholding_slips x JOIN public.vendor_withholdings h ON h.id = x.withholding_id WHERE x.id = p_slip;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_slip_decide', s.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF s.id IS NOT NULL THEN
    PERFORM public.vendor_billing_lock(s.tenant_id);
    PERFORM 1 FROM public.vendor_invoices WHERE id = s.invoice_id FOR UPDATE;
    s.state := (SELECT x.state FROM public.vendor_withholding_slips x WHERE x.id = p_slip FOR UPDATE);
  END IF;
  v_bad := CASE WHEN s.id IS NULL THEN 'not_found' WHEN s.state <> 'submitted' THEN 'already_decided'
                -- somebody of our team who also works in this clinic (dual identity): nobody accepts the slip he sent himself
                WHEN p_approve AND EXISTS (SELECT 1 FROM public.vendor_withholding_slips x JOIN public.staff f ON f.tenant_id = x.tenant_id AND f.id = x.submitted_by
                                             JOIN public.memberships m ON m.tenant_id = f.tenant_id AND m.id = f.membership_id
                                            WHERE x.id = p_slip AND m.account_id = w.account_id) THEN 'slip_own'
                WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input'
                -- waived after the slip was sent: nothing was paid, so nothing was withheld; the slip can only be refused
                WHEN p_approve AND EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.id = s.invoice_id AND i.state = 'waived') THEN 'invoice_closed' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_slip_decide', s.tenant_id, p_slip, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' WHEN 'slip_own' THEN 'ERR_APPROVER_IS_REQUESTER' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.vendor_withholding_slips SET state = CASE WHEN p_approve THEN 'accepted' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = clock_timestamp(),
         decision_reason = nullif(btrim(p_reason), '') WHERE id = s.id;
  IF p_approve AND s.amount_rupiah > 0 THEN
    INSERT INTO public.vendor_credit_notes (tenant_id, source_invoice_id, kind, amount_rupiah, remaining_rupiah, reason, slip_id, created_by)
    VALUES (s.tenant_id, s.invoice_id, 'withholding', s.amount_rupiah, s.amount_rupiah, 'Bukti potong PPh 23 diterima', s.id, 'billing.slip');
    PERFORM public.vendor_billing_allocate(s.tenant_id, s.invoice_id);
    -- the bill was paid in full before: the credit goes to the clinic's other open bills first
    PERFORM public.vendor_billing_spread(s.tenant_id, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_slip_decide', s.tenant_id, s.id, 'success', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'accepted' ELSE 'rejected' END);
END
$$;
