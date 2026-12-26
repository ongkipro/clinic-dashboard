-- 0419_withholding_cancel_shown: p-people
-- "Tidak Jadi Memotong" named the bill only: a second press after a lost answer, or a page a colleague had left behind, took back the withholding
-- chosen meanwhile. The page now posts the one it shows. The one-argument function stays for the release that is still running.

-- vendor_withholding_view: 0331_vendor_billing_decisions.sql body, with the id
CREATE OR REPLACE FUNCTION public.vendor_withholding_view(p_invoice uuid, p_today date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN n.withholding_id IS NOT NULL THEN jsonb_build_object('id', n.withholding_id, 'rate_bp', n.rate_bp, 'amount', n.amount, 'held', n.held, 'expected_by', n.expected_by,
           'ends_on', n.ends_on, 'lapsed', n.lapsed,
           'slip', (SELECT jsonb_build_object('id', s.id, 'number', s.slip_number, 'date', s.slip_date, 'amount', s.amount_rupiah, 'state', s.state,
                           'file_name', s.file_name, 'reason', s.decision_reason)
                      FROM public.vendor_withholding_slips s WHERE s.withholding_id = n.withholding_id ORDER BY s.submitted_at DESC, s.id DESC LIMIT 1)) END
    FROM public.vendor_withholding_now(p_invoice, p_today) n
$$;--> statement-breakpoint

CREATE FUNCTION public.vendor_withholding_cancel(p_invoice uuid, p_shown uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_state text;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance withholds tax on the server fee' USING ERRCODE = '42501';
  END IF;
  PERFORM public.vendor_billing_lock(a.tenant_id);
  v_state := (SELECT h.state FROM public.vendor_withholdings h WHERE h.tenant_id = a.tenant_id AND h.invoice_id = p_invoice AND h.id = p_shown);
  IF v_state IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: no such withholding' USING ERRCODE = 'P0002'; END IF;
  IF v_state = 'cancelled' THEN RETURN; END IF; -- taken back already: the same answer, and a newer one stays
  IF v_state <> 'active' THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: withholding_changed' USING ERRCODE = '40001'; END IF;
  PERFORM public.vendor_withholding_cancel(p_invoice); -- one active withholding per bill (vendor_withholding_choose), so this is it
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_withholding_cancel(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_withholding_cancel(uuid, uuid) TO clinic_app;
