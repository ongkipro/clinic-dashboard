-- 0420_copy_ready_branch_day: p-money
-- Outside review, sql-rest-02: a clinic in WITA or WIT could name a day that had already passed at the branch, and not the sixtieth day. 0343 body.
CREATE OR REPLACE FUNCTION public.record_copy_ready_set(p_request uuid, p_branch uuid, p_on date) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_request);
  v_today date := public.safety_today(a.tenant_id, p_branch); -- the day where the copy is collected
  v_id uuid;
BEGIN
  IF r."right" <> 'access' OR r.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  IF p_on IS NULL OR p_on < v_today OR p_on > v_today + 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: ready_on' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = p_branch AND v.patient_id = ANY (public.dsr_subject_cluster(a.tenant_id, r.patient_id))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.record_copy_ready_dates (tenant_id, request_id, branch_id, ready_on, set_by) VALUES (a.tenant_id, r.id, p_branch, p_on, a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'record_copy_ready', v_id, 'success', 'record_copy_ready_set');
  RETURN v_id;
END $function$
