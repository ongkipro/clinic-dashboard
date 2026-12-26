-- 0533_staff_left_day_over: eaccesscheck
-- Second look at the outside review 001-access-01 #9 (REVIEW-e-access-check.md). Body of 0300; owner and rights stay. New: the daily look settles the notice
-- "Pekerjaan staf yang berhenti perlu dialihkan" of somebody whose planned last day has passed when nothing is left at that branch. Before, work handed over
-- in time left the notice in the bell for ever. Expand only. REVIEW_REQUIRED (R3, access).
CREATE OR REPLACE FUNCTION public.credential_alert_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  c record;
  v_today date;
  v_left integer;
  v_threshold integer;
  v_alert uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'credential_alert_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR c IN
    SELECT k.* FROM public.staff_credentials k
      JOIN public.tenants_registry r ON r.id = k.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
     WHERE k.tenant_id = p_tenant AND k.expires_on IS NOT NULL AND k.state IN ('pending','verified')
       -- Not superseded, by the same rule as credential_valid (review r1 P1-1): a pending renewal does not
       -- silence the expiry alerts of the credential still in force; an ended or verified-and-started one does.
       AND NOT EXISTS (SELECT 1 FROM public.staff_credentials x WHERE x.tenant_id = k.tenant_id AND x.replaces = k.id
                        AND (x.state IN ('suspended','revoked') OR x.state = 'verified' AND x.valid_from <= coalesce(p_today, (clock_timestamp() AT TIME ZONE public.credential_timezone(k.tenant_id, k.staff_id, k.branch_id))::date)))
       AND public.credential_holder_ok(k.tenant_id, k.staff_id, k.branch_id)
     ORDER BY k.tenant_id, k.id
  LOOP
    v_today := coalesce(p_today, (clock_timestamp() AT TIME ZONE public.credential_timezone(c.tenant_id, c.staff_id, c.branch_id))::date);
    v_left := c.expires_on - v_today;
    CONTINUE WHEN v_left < 0 OR v_left > 60;
    v_threshold := CASE WHEN v_left <= 7 THEN 7 WHEN v_left <= 30 THEN 30 ELSE 60 END;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.credential_alerts ca WHERE ca.tenant_id = c.tenant_id AND ca.credential_id = c.id AND ca.threshold <= v_threshold);
    v_alert := NULL;
    INSERT INTO public.credential_alerts (tenant_id, credential_id, threshold, alerted_on) VALUES (c.tenant_id, c.id, v_threshold, v_today)
      ON CONFLICT (tenant_id, credential_id, threshold) DO NOTHING RETURNING id INTO v_alert;
    CONTINUE WHEN v_alert IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id)
    VALUES (c.tenant_id, 'credential_expiry', c.staff_id, c.branch_id, 'staff_credential', c.id);
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT c.tenant_id, 'credential_expiry', 'facility_head', b.id, 'staff_credential', c.id
      FROM public.credential_branches(c.tenant_id, c.staff_id, c.branch_id) b(id);
    v_sent := v_sent + 1;
  END LOOP;
  -- A planned last working day has passed with nothing left in their name: no row changes any more, so staff_left_settled (0321) never runs again.
  UPDATE public.notifications n SET settled_at = clock_timestamp()
   WHERE n.tenant_id = p_tenant AND n.type = 'staff_left' AND n.acknowledged_at IS NULL AND n.settled_at IS NULL
     AND EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE s.tenant_id = n.tenant_id AND s.id = n.subject_id AND m.effective_to <= clock_timestamp())
     AND NOT EXISTS (SELECT 1 FROM public.staff_work_items(n.tenant_id, n.subject_id, NULL, NULL) w WHERE w.branch_id IS NOT DISTINCT FROM n.branch_id);
  RETURN v_sent;
END
$$;
