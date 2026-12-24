-- 0381_device_warranty_scan_lock: x-b-management
-- The warranty reminder of 0367 took its cards before the lock of the clinic and device_card_save the other way round, so the two could wait for each other.
-- Now it takes the clinic first. Newest body: 0367. Owner, grants and answers stay. Expand only.
CREATE OR REPLACE FUNCTION public.device_warranty_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_sent integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'device_warranty_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  -- the clinic first, then its cards: the order of device_card_save
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  WITH due AS (
    UPDATE public.device_cards c SET warranty_told = c.warranty_until
      FROM public.branch_devices d, public.tenants_registry r
     WHERE c.tenant_id = p_tenant AND d.tenant_id = c.tenant_id AND d.id = c.device_id AND d.is_active AND r.id = c.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
       AND c.warranty_told IS DISTINCT FROM c.warranty_until
       AND c.warranty_until BETWEEN coalesce(p_today, public.safety_today(c.tenant_id, c.branch_id)) AND coalesce(p_today, public.safety_today(c.tenant_id, c.branch_id)) + 30
    RETURNING c.branch_id, c.device_id
  )
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT p_tenant, 'device_warranty_ending', 'manager', due.branch_id, 'branch_device', due.device_id FROM due;
  GET DIAGNOSTICS v_sent = ROW_COUNT;
  RETURN v_sent;
END
$$;
