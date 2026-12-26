-- 0434_recovery_decide_locks: n-red-data
-- The approval of a recovery (0415) took the lock of each clinic only through the person's memberships and also without a request, so nothing proved that it holds
-- staff_access before the rows and before the audit lock of the request's own clinic (ARCHITECTURE.md, "Lock order"). Now the clinic of the request is always one of
-- them; without a request there is no clinic and no lock. The asking (body: 0433) takes its lock whenever there
-- is a clinic, as recovery_close does. Answers, rights and grants stay. Body of the approval: 0415. Expand only. REVIEW_REQUIRED (auth, vendor access).
CREATE OR REPLACE FUNCTION public.vendor_console_recovery_decide(p_token text, p_ip text, p_request uuid, p_approve boolean, p_token_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.platform_recovery_requests;
  v_roles text[] := ARRAY['platform_owner'];
  v_tenant uuid := (SELECT x.tenant_id FROM public.platform_recovery_requests x WHERE x.id = p_request);
  v_why text;
  v_res jsonb;
  v_t uuid;
  v_now timestamptz;
BEGIN
  IF p_request IS NOT NULL AND public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
    -- the clinic of the request and every clinic whose people are told, in one order
    FOR v_t IN SELECT x.tenant_id FROM public.platform_recovery_requests x WHERE x.id = p_request AND x.tenant_id IS NOT NULL
               UNION SELECT m.tenant_id FROM public.memberships m JOIN public.platform_recovery_requests x ON x.account_id = m.account_id WHERE x.id = p_request ORDER BY 1 LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_t::text, 0));
    END LOOP;
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'recovery_decide', v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM public.platform_recovery_expire(NULL);
  SELECT * INTO q FROM public.platform_recovery_requests WHERE id = p_request FOR UPDATE;
  v_why := CASE
    WHEN q.id IS NULL THEN 'not_found'
    WHEN q.state = 'expired' THEN 'recovery_expired'
    WHEN q.state <> 'checked' AND NOT (q.state = 'wanted' AND p_approve IS FALSE) THEN 'recovery_moved'
    WHEN q.account_id = w.account_id THEN 'recovery_self'
    WHEN p_approve IS NULL OR p_approve AND (p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$')
      OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN 'invalid_input'
    WHEN NOT p_approve THEN NULL
    WHEN q.asked_by = w.staff_id THEN 'recovery_asker'
    WHEN NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = q.asked_as
                      WHERE v.id = q.asked_by AND v.state = 'active') THEN 'requester_inactive'
    ELSE public.platform_recovery_target(q.tenant_id, q.staff_id, q.vendor_staff_id, q.account_id) END;
  v_now := clock_timestamp();
  IF v_why IS NULL AND p_approve THEN
    UPDATE public.platform_recovery_requests SET state = 'open', approved_by = w.staff_id, approved_at = v_now, token_hash = p_token_hash,
           expires_at = v_now + interval '30 minutes' WHERE id = q.id;
    PERFORM public.platform_recovery_tell(q.id, q.account_id, 'platform_recovery_issued');
  ELSIF v_why IS NULL THEN
    UPDATE public.platform_recovery_requests SET state = 'rejected', closed_at = clock_timestamp(), close_reason = btrim(p_reason) WHERE id = q.id;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'recovery_decide', q.tenant_id, q.id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END,
                            coalesce(v_why, CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END), p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true, 'vendor', q.vendor_staff_id IS NOT NULL)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE WHEN v_why = 'not_found' THEN 'ERR_NOT_FOUND' WHEN v_why = 'invalid_input' THEN 'ERR_INVALID_INPUT'
                            WHEN v_why IN ('recovery_self','recovery_asker') THEN 'ERR_FORBIDDEN' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_recovery_ask(p_token text, p_ip text, p_request uuid, p_tenant uuid, p_staff uuid, p_vendor_staff uuid,
                                                   p_reached text, p_met text, p_name_ok boolean, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.platform_recovery_requests;
  v_roles text[] := ARRAY['platform_owner','onboarding','support'];
  v_tenant uuid := CASE WHEN p_vendor_staff IS NULL THEN coalesce((SELECT x.tenant_id FROM public.platform_recovery_requests x WHERE x.id = p_request), p_tenant) END;
  v_staff uuid := p_staff;
  v_vendor uuid := p_vendor_staff;
  v_account uuid;
  v_why text;
  v_res jsonb;
  v_id uuid;
BEGIN
  IF p_vendor_staff IS NOT NULL THEN
    v_roles := ARRAY['platform_owner'];
    IF public.vendor_session_valid(p_token) THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
    END IF;
  END IF;
  -- no clinic (v_tenant is NULL for a person of the team), no lock
  IF v_tenant IS NOT NULL AND public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'recovery_ask', v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM public.platform_recovery_expire(NULL);
  IF p_request IS NOT NULL THEN
    SELECT * INTO q FROM public.platform_recovery_requests x WHERE x.id = p_request AND p_vendor_staff IS NULL FOR UPDATE;
    v_staff := q.staff_id;
    v_account := q.account_id;
  ELSIF v_vendor IS NOT NULL THEN
    SELECT v.account_id INTO v_account FROM public.vendor_staff v WHERE v.id = v_vendor;
  ELSE -- from the clinic's record only an Owner; anybody else is asked for by the Owner
    SELECT m.account_id INTO v_account FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
     WHERE s.tenant_id = v_tenant AND s.id = v_staff
       AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'owner');
  END IF;
  v_why := CASE
    WHEN v_account IS NULL THEN 'not_found'
    WHEN q.id IS NOT NULL AND q.state <> 'wanted' THEN 'recovery_moved'
    WHEN v_account = w.account_id THEN 'recovery_self'
    WHEN p_reached IS NULL OR p_reached NOT IN ('phone','whatsapp','email','in_person') OR p_met IS NULL OR p_met NOT IN ('video','in_person')
      OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 10 AND 300 THEN 'invalid_input'
    WHEN p_name_ok IS NOT TRUE THEN 'recovery_name'
    ELSE public.platform_recovery_target(v_tenant, v_staff, v_vendor, v_account) END;
  IF v_why IS NULL AND q.id IS NULL AND EXISTS (SELECT 1 FROM public.platform_recovery_requests x WHERE x.account_id = v_account AND x.state IN ('wanted','checked','open')) THEN
    v_why := 'recovery_open';
  END IF;
  -- Somebody must be left who may approve: a Pemilik Platform with an authenticator who is neither the asker nor the person.
  IF v_why IS NULL AND NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.auth_user u ON u.id = v.account_id AND u.two_factor_enabled
                                     JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = 'platform_owner'
                                    WHERE v.state = 'active' AND v.id <> w.staff_id AND v.account_id <> v_account) THEN
    v_why := 'recovery_no_approver';
  END IF;
  IF v_why IS NULL AND q.id IS NOT NULL THEN
    v_id := q.id;
    UPDATE public.platform_recovery_requests SET state = 'checked', asked_by = w.staff_id, asked_as = w.role, asked_at = clock_timestamp(), reached_by = p_reached, met_by = p_met,
           identity_note = btrim(p_note), expires_at = clock_timestamp() + interval '24 hours' WHERE id = v_id;
  ELSIF v_why IS NULL THEN
    BEGIN
      INSERT INTO public.platform_recovery_requests (account_id, tenant_id, staff_id, vendor_staff_id, state, expires_at, asked_by, asked_as, asked_at, reached_by, met_by, identity_note)
      VALUES (v_account, v_tenant, CASE WHEN v_vendor IS NULL THEN v_staff END, v_vendor, 'checked', clock_timestamp() + interval '24 hours', w.staff_id, w.role, clock_timestamp(), p_reached, p_met, btrim(p_note))
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      v_why := 'recovery_open';
    END;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'recovery_ask', v_tenant, v_id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true, 'id', v_id)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE WHEN v_why = 'not_found' THEN 'ERR_NOT_FOUND' WHEN v_why IN ('invalid_input','recovery_name') THEN 'ERR_INVALID_INPUT'
                            WHEN v_why = 'recovery_self' THEN 'ERR_FORBIDDEN' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;
