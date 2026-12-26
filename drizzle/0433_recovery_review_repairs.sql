-- 0433_recovery_review_repairs: a_edges
-- Repairs after the outside review of 0415 (REVIEW-a-edges.md). REVIEW_REQUIRED (auth, vendor access).
-- 1. A clinic's person who is also active in tim KlinikMu is one of the team: only a Pemilik Platform asks, and the link belongs to the vendor host. By the
--    clinic's record or a clinic's wish it is refused (recovery_team), when asked, approved and used. The clinic's Owner may still send the wish.
-- 2. A link whose asker, approver or person lost what it stood on is unknown on the page already, not only when it is used.
-- 3. A request nobody could approve is refused at once (recovery_no_approver).
-- 4. No lock is taken before the session is known.
CREATE OR REPLACE FUNCTION public.platform_recovery_target(p_tenant uuid, p_staff uuid, p_vendor_staff uuid, p_account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_vendor_staff IS NOT NULL THEN
      CASE WHEN NOT EXISTS (SELECT 1 FROM public.vendor_staff v WHERE v.id = p_vendor_staff AND v.account_id = p_account AND v.state = 'active') THEN 'person_inactive' END
    WHEN NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                      WHERE s.tenant_id = p_tenant AND s.id = p_staff AND m.account_id = p_account
                        AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())) THEN 'person_inactive'
    WHEN NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state <> 'closed') THEN 'tenant_closed'
    WHEN EXISTS (SELECT 1 FROM public.vendor_staff v WHERE v.account_id = p_account AND v.state = 'active') THEN 'recovery_team'
    WHEN NOT EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = p_tenant AND r.staff_id = p_staff AND r.role = 'owner')
     AND public.account_recovery_single_clinic(p_tenant, p_account) THEN 'owner_recovers' END
$$;--> statement-breakpoint
CREATE FUNCTION public.platform_recovery_holds(q public.platform_recovery_requests) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT q.state = 'open' AND q.expires_at > clock_timestamp()
     AND EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = q.asked_as WHERE v.id = q.asked_by AND v.state = 'active')
     AND EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = 'platform_owner' WHERE v.id = q.approved_by AND v.state = 'active')
     AND public.platform_recovery_target(q.tenant_id, q.staff_id, q.vendor_staff_id, q.account_id) IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_holds(public.platform_recovery_requests) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.platform_recovery_find(p_token_hash text, p_vendor boolean) RETURNS TABLE (account_id uuid, display_name text, clinic text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT q.account_id, coalesce(s.display_name, v.display_name), t.legal_name, u.email
    FROM public.platform_recovery_requests q
    JOIN public.auth_user u ON u.id = q.account_id
    LEFT JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.staff_id
    LEFT JOIN public.tenants t ON t.id = q.tenant_id
    LEFT JOIN public.vendor_staff v ON v.id = q.vendor_staff_id
   WHERE q.token_hash = p_token_hash AND public.platform_recovery_holds(q) AND (q.vendor_staff_id IS NOT NULL) = p_vendor
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.platform_recovery_take(p_token_hash text, p_account uuid, p_vendor boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q public.platform_recovery_requests;
  m record;
BEGIN
  IF p_account IS NULL OR NOT EXISTS (SELECT 1 FROM public.platform_recovery_requests x WHERE x.token_hash = p_token_hash AND x.account_id = p_account) THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
  FOR m IN SELECT DISTINCT x.tenant_id FROM public.memberships x WHERE x.account_id = p_account ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || m.tenant_id::text, 0));
  END LOOP;
  SELECT * INTO q FROM public.platform_recovery_requests x WHERE x.token_hash = p_token_hash FOR UPDATE;
  IF public.platform_recovery_holds(q) IS NOT TRUE OR (q.vendor_staff_id IS NOT NULL) <> p_vendor THEN
    RETURN false;
  END IF;
  UPDATE public.platform_recovery_requests SET state = 'used', closed_at = clock_timestamp() WHERE id = q.id;
  PERFORM public.vendor_log(q.vendor_staff_id, CASE WHEN q.vendor_staff_id IS NOT NULL THEN q.account_id END, NULL, 'recovery_use', q.tenant_id, q.id, 'success', NULL, NULL, NULL,
                            CASE WHEN q.vendor_staff_id IS NULL THEN 'account_recovery' END);
  -- In each clinic as the person, in a role he can act in. A member without one cannot act there; the notices below still go out.
  FOR m IN SELECT s.tenant_id, s.id AS staff_id, x.role FROM public.memberships b JOIN public.staff s ON s.tenant_id = b.tenant_id AND s.membership_id = b.id
            CROSS JOIN LATERAL (SELECT r.role FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id
                                  AND (r.role IN ('owner','admin_pusat','finance','central_cs','marketing','purchasing','auditor')
                                       OR EXISTS (SELECT 1 FROM public.staff_branches z WHERE z.tenant_id = r.tenant_id AND z.staff_role_id = r.id)) ORDER BY r.role <> 'owner', r.role LIMIT 1) x
            WHERE b.account_id = q.account_id AND b.effective_from <= clock_timestamp() AND (b.effective_to IS NULL OR b.effective_to > clock_timestamp()) ORDER BY 1 LOOP
    PERFORM public.account_recovery_audit(m.tenant_id, m.staff_id, m.role, q.id, 'platform_recovery_used');
  END LOOP;
  PERFORM public.platform_recovery_tell(q.id, q.account_id, 'platform_recovery_used');
  RETURN true;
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
  ELSIF public.vendor_session_valid(p_token) AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = v_tenant) THEN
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
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.account_recovery_help_ask(p_staff uuid, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_account uuid;
  v_actor uuid;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner asks KlinikMu for a recovery' USING ERRCODE = '42501';
  END IF;
  IF p_staff IS NULL OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 10 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid recovery request' USING ERRCODE = '22023';
  END IF;
  SELECT m.account_id INTO v_account FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id WHERE s.tenant_id = a.tenant_id AND s.id = p_staff;
  SELECT m.account_id INTO v_actor FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id;
  IF v_account = v_actor THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: nobody recovers their own account' USING ERRCODE = '42501';
  END IF;
  IF v_account IS NULL OR public.platform_recovery_target(a.tenant_id, p_staff, NULL, v_account) <> 'recovery_team' THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no such person to ask for' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.platform_recovery_expire(v_account);
  BEGIN
    INSERT INTO public.platform_recovery_requests (account_id, tenant_id, staff_id, state, expires_at, wanted_by, wanted_note)
    VALUES (v_account, a.tenant_id, p_staff, 'wanted', clock_timestamp() + interval '24 hours', a.staff_id, btrim(p_note)) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: an open recovery request exists for this account' USING ERRCODE = '55000';
  END;
  PERFORM public.audit_append('settings_change', 'account_recovery', v_id, 'success', 'platform_recovery_wanted');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.account_recovery_help_state(p_staff uuid) RETURNS TABLE (by_platform boolean, state text, expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := public.app_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.app_role_in(ARRAY['owner']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner reads a recovery request' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT coalesce(public.platform_recovery_target(v_tenant, s.id, NULL, m.account_id), 'recovery_team') = 'recovery_team', q.state, q.expires_at
      FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
      LEFT JOIN public.platform_recovery_requests q ON q.tenant_id = v_tenant AND q.staff_id = s.id AND q.state IN ('wanted','checked','open') AND q.expires_at > clock_timestamp()
     WHERE s.tenant_id = v_tenant AND s.id = p_staff;
END
$$;
