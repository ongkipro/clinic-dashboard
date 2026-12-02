-- HYG-AUDIT-22 lane "materials" (review S5 F1): a request made by Siapkan Bahan (selection_prepare_materials) belongs to
-- its selection item: cancelling it would leave selection_items.material_request_id set, so the item could never be
-- prepared again and the treatment would finish without its recipe materials. It is issued, never cancelled. Body from
-- 0079 (the only definition); grants, definer, search_path, actor roles and branch lock unchanged.
CREATE OR REPLACE FUNCTION public.material_request_cancel(p_request uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist','pharmacist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
BEGIN
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.selection_items i WHERE i.tenant_id = r.tenant_id AND i.material_request_id = r.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request prepared' USING ERRCODE = '55000';
  END IF;
  UPDATE public.material_requests SET state = 'cancelled', closed_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_request_cancelled');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_request_cancel(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_request_cancel(uuid) TO clinic_app;
