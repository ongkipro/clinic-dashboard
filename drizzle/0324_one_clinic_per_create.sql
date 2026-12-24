-- 0324_one_clinic_per_create: d-start (check). REVIEW_REQUIRED (tenancy, vendor console). Expand-only: one function, no table, no row changed.
-- "Buat Tenant" pressed twice, or pressed again after a lost answer, made two clinics with the same contract and two Owner invitations.
-- vendor_console_tenant_create: 0049 body.
CREATE OR REPLACE FUNCTION public.vendor_console_tenant_create(p_token text, p_ip text, p_legal_name text, p_sak text, p_branch_code text, p_branch_name text, p_timezone text, p_owner_name text, p_owner_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v_tenant uuid;
  v_branch uuid;
  v_invite uuid;
  v_email text := lower(btrim(coalesce(p_owner_email, '')));
  v_name text := lower(regexp_replace(btrim(coalesce(p_legal_name, '')), '\s+', ' ', 'g'));
BEGIN
  -- One clinic per contract: two requests with the same name and Owner wait for each other. Before the audit lock of vendor_log.
  IF public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant_create:' || v_name || ':' || v_email, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, ARRAY['onboarding','platform_owner'], 'tenant_create', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF length(btrim(coalesce(p_legal_name, ''))) NOT BETWEEN 3 AND 160
     OR p_sak IS NULL OR p_sak NOT IN ('emkm','ep')
     OR p_branch_code IS NULL OR p_branch_code !~ '^[A-Z0-9]{2,8}$'
     OR length(btrim(coalesce(p_branch_name, ''))) NOT BETWEEN 2 AND 120
     OR p_timezone IS NULL OR p_timezone NOT IN ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura')
     OR length(btrim(coalesce(p_owner_name, ''))) NOT BETWEEN 2 AND 120
     OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', NULL, NULL, 'denied', 'invalid_input', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT');
  END IF;
  -- The answer of the first request was lost, or the button was pressed twice: the clinic is there, so it is given back and no second
  -- one is made. Only while it is still being prepared; a cancelled or expired invitation does not count.
  SELECT t.id, b.id, i.id INTO v_tenant, v_branch, v_invite
    FROM public.tenant_owner_invitations i
    JOIN public.tenants_registry g ON g.id = i.tenant_id AND g.lifecycle_state = 'provisioning'
    JOIN public.tenants t ON t.id = i.tenant_id
    JOIN public.branches b ON b.tenant_id = t.id AND b.code = p_branch_code
   WHERE i.email = v_email AND i.state IN ('pending','issued','accepted') AND lower(regexp_replace(btrim(t.legal_name), '\s+', ' ', 'g')) = v_name
   ORDER BY i.requested_at LIMIT 1;
  IF v_tenant IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', v_tenant, v_tenant, 'denied', 'already_created', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', true, 'tenant_id', v_tenant, 'branch_id', v_branch, 'invitation_id', v_invite, 'existing', true);
  END IF;
  INSERT INTO public.tenants_registry (lifecycle_state) VALUES ('provisioning') RETURNING id INTO v_tenant;
  INSERT INTO public.tenants (id, legal_name, sak_framework) VALUES (v_tenant, btrim(p_legal_name), p_sak);
  INSERT INTO public.branches (tenant_id, code, name, timezone) VALUES (v_tenant, p_branch_code, btrim(p_branch_name), p_timezone)
    RETURNING id INTO v_branch;
  INSERT INTO public.tenant_owner_invitations (tenant_id, email, display_name, requested_by)
  VALUES (v_tenant, v_email, btrim(p_owner_name), w.staff_id) RETURNING id INTO v_invite;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', v_tenant, v_tenant, 'success', NULL, p_ip);
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', v_tenant, v_invite, 'success', NULL, p_ip);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'tenant_id', v_tenant, 'branch_id', v_branch, 'invitation_id', v_invite);
END
$function$;
