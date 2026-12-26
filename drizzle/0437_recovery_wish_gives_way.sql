-- 0437_recovery_wish_gives_way: a_edges
-- Outside review of 0433/0434 (REVIEW-a-edges.md, round 2): the wish of a clinic's Owner for a person who is also in tim KlinikMu can never be checked (recovery_team),
-- yet it stopped the team's own request with recovery_open, and the Owner could send it again after each refusal. Now that request closes the wish, in the same
-- step; a refused request leaves the wish as it is. Locks, rights, answers and all other rules: body of 0434. Expand only. REVIEW_REQUIRED (auth, vendor access).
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
  IF v_why IS NULL AND q.id IS NULL AND EXISTS (SELECT 1 FROM public.platform_recovery_requests x WHERE x.account_id = v_account
     AND (x.state IN ('checked','open') OR x.state = 'wanted' AND v_vendor IS NULL)) THEN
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
      IF v_vendor IS NOT NULL THEN -- a clinic's wish for a person of the team can go no further: it gives way
        UPDATE public.platform_recovery_requests SET state = 'cancelled', closed_at = clock_timestamp(), close_reason = 'Diajukan sebagai anggota tim KlinikMu'
         WHERE account_id = v_account AND state = 'wanted';
      END IF;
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
