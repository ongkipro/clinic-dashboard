-- 0299_medicine_stopped_notice: d-goods
-- A paid medicine or product the pharmacist stops was seen by nobody: the bill stayed "lunas" and the patient's money stayed at the clinic. The
-- cashiers of the branch now get a notice that opens the bill, where Ajukan Refund stands. Nothing is paid back by itself.
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('medicine_stopped', 'Barang yang sudah dibayar dibatalkan apoteker', '{fo_cashier}', '{invoice}', false);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dispense_cancel(p_dispensing uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_invoice uuid;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  -- paid already: the cashier gives the money back, so the cashiers of the branch are told (the bill, never the item)
  SELECT l.invoice_id INTO v_invoice FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE l.tenant_id = d.tenant_id AND l.id = coalesce(d.invoice_line_id, public.dispensing_exact_line(d)) AND i.state = 'issued' AND public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance > 0;
  UPDATE public.dispensings SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = a.staff_id, cancel_reason = btrim(p_reason)
   WHERE tenant_id = d.tenant_id AND id = d.id;
  IF d.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  END IF;
  IF v_invoice IS NOT NULL THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (d.tenant_id, 'medicine_stopped', 'fo_cashier', d.branch_id, 'invoice', v_invoice, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_cancelled');
END
$function$;
