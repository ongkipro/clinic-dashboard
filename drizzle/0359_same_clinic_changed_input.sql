-- Outside review of 0324. Expand-only: one function, no table, no row changed. REVIEW_REQUIRED (tenancy, vendor console).
-- With another branch code the same clinic (name and Owner) was still made twice; with another framework, zone, branch or Owner name the
-- first one was given back as if the change had been taken. A line end pasted after the name made it another name.
-- vendor_console_tenant_create: 0324 body.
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
  v_same boolean;
  v_name text := lower(btrim(regexp_replace(coalesce(p_legal_name, ''), '\s+', ' ', 'g')));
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
  -- one is made. Only while it is still being prepared; a cancelled invitation does not count, an expired one does (the clinic's page
  -- offers a new one). Sent again with something changed it is refused, so that a corrected value is never dropped without a word.
  SELECT t.id, b.id, i.id, (b.code = p_branch_code AND b.name = btrim(p_branch_name) AND b.timezone = p_timezone AND t.sak_framework = p_sak AND i.display_name = btrim(p_owner_name))
    INTO v_tenant, v_branch, v_invite, v_same
    FROM public.tenant_owner_invitations i
    JOIN public.tenants_registry g ON g.id = i.tenant_id AND g.lifecycle_state = 'provisioning'
    JOIN public.tenants t ON t.id = i.tenant_id
    JOIN LATERAL (SELECT x.id, x.code, x.name, x.timezone FROM public.branches x WHERE x.tenant_id = t.id ORDER BY x.created_at, x.id LIMIT 1) b ON true
   WHERE i.email = v_email AND i.state IN ('pending','issued','accepted','expired') AND lower(btrim(regexp_replace(t.legal_name, '\s+', ' ', 'g'))) = v_name
   ORDER BY i.requested_at LIMIT 1;
  IF v_tenant IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', v_tenant, v_tenant, 'denied', 'already_created', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    IF NOT v_same THEN
      RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'clinic_already_created');
    END IF;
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
