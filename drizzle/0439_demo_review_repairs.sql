-- 0439_demo_review_repairs: v-clinics, outside review of 0405 (and the clearing of 0264). Expand only: function bodies and one new function, no table, no row changed.
-- One application makes one clinic, also with two people at once; a cleared application takes no words; a removal on request also takes the number that waited
-- for the notice; the same note or the same key sent twice is one, with something changed it is refused.
-- Names and Owner addresses with characters nobody sees are refused.
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application_set(p_token text, p_ip text, p_id uuid, p_state text, p_expected text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_states text[] := ARRAY['baru', 'dihubungi', 'demo', 'penawaran', 'ditolak', 'jadi_tenant'];
  v_note text := nullif(btrim(coalesce(p_note, ''), E' \t\r\n'), '');
  c_bad CONSTANT text := '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'; -- as site_demo_application_submit
  v_now timestamptz := clock_timestamp();
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'demo_application_update', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_id IS NULL OR p_state IS NULL OR NOT (p_state = ANY (v_states)) OR p_expected IS NULL OR NOT (p_expected = ANY (v_states))
     OR coalesce(length(v_note) > 1000 OR translate(v_note, E'\n\r\t', '') ~ c_bad, false)
     OR (p_state = p_expected AND v_note IS NULL) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_update', NULL, p_id, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id FOR UPDATE;
  IF a.id IS NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_update', NULL, p_id, 'denied', 'not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  -- Emptied on request or by time: no word about the person is written any more.
  IF a.cleared_at IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_update', NULL, a.id, 'denied', 'already_cleared', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'already_cleared');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF a.state <> p_expected THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_update', NULL, a.id, 'denied', 'stale_state', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'stale_state');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  -- 0405: linked to its clinic, the application keeps its last state.
  IF a.tenant_id IS NOT NULL AND p_state <> a.state THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_update', NULL, a.id, 'denied', 'became_tenant', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'became_tenant');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  -- The same note by the same person again within ten minutes (a lost answer, a second press) is the one that stands.
  IF p_state = a.state AND EXISTS (SELECT 1 FROM public.site_demo_application_events e WHERE e.application_id = a.id AND e.staff_id = w.staff_id AND e.to_state = p_state
                                      AND e.note = v_note AND e.at > v_now - interval '10 minutes') THEN
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', true, 'state', p_state);
  END IF;
  INSERT INTO public.site_demo_application_events (application_id, at, staff_id, from_state, to_state, note)
  VALUES (a.id, v_now, w.staff_id, a.state, p_state, v_note);
  IF p_state <> a.state THEN
    UPDATE public.site_demo_applications SET state = p_state, state_changed_at = v_now WHERE id = a.id;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_update', NULL, a.id, 'success',
                            CASE WHEN p_state = a.state THEN 'note' ELSE 'state_' || p_state END, p_ip);
  v_res := jsonb_build_object('ok', true, 'state', p_state);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application_add(p_token text, p_ip text, p_key text, p_clinic text, p_city text, p_branches text, p_name text, p_role text, p_whatsapp text,
                                                           p_email text, p_system text, p_notes text, p_channel text, p_agreed_on date, p_follow_up_on date, p_privacy_version text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now AT TIME ZONE 'Asia/Jakarta')::date;
  v_name text := btrim(coalesce(p_name, ''));
  v_clinic text := btrim(coalesce(p_clinic, ''));
  v_city text := btrim(coalesce(p_city, ''));
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_system text := nullif(btrim(coalesce(p_system, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  c_bad CONSTANT text := '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'; -- as site_demo_application_submit
  v_why text;
  v_id uuid;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'demo_application_add', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_why := CASE
    WHEN p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(v_clinic) NOT BETWEEN 2 AND 120 OR v_clinic ~ c_bad OR length(v_city) NOT BETWEEN 2 AND 80 OR v_city ~ c_bad
      OR length(v_name) NOT BETWEEN 2 AND 120 OR v_name ~ c_bad OR p_role IS NULL OR p_role NOT IN ('owner', 'manajer', 'dokter', 'lainnya')
      OR p_branches IS NULL OR p_branches NOT IN ('1', '2-3', '4-5', '6+') OR p_whatsapp IS NULL OR p_whatsapp !~ '^\+628[0-9]{7,12}$' OR p_whatsapp = '+6280000000000'
      OR coalesce(length(v_email) > 254 OR v_email !~ '^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$', false) OR coalesce(length(v_system) > 120 OR v_system ~ c_bad, false)
      OR coalesce(length(v_notes) > 1000 OR translate(v_notes, E'\n\r\t', '') ~ c_bad, false)
      OR p_channel IS NULL OR p_channel NOT IN ('whatsapp','phone','email','meeting') OR p_agreed_on IS NULL OR p_agreed_on > v_today OR p_agreed_on < v_today - 90
      OR coalesce(p_follow_up_on NOT BETWEEN v_today AND v_today + 365, false) OR p_privacy_version IS NULL OR p_privacy_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN 'invalid_input' END;
  IF v_why IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('site_demo_applications', 0));
    SELECT * INTO a FROM public.site_demo_applications x WHERE x.command_key = p_key;
    IF a.id IS NOT NULL AND (a.whatsapp, a.clinic_name, a.city, a.branch_band, a.contact_name, a.contact_role, a.email, a.current_system, a.notes, a.consent_channel, a.follow_up_on)
         IS NOT DISTINCT FROM (p_whatsapp, v_clinic, v_city, p_branches, v_name, p_role, v_email, v_system, v_notes, p_channel, p_follow_up_on)
       AND (a.consent_at AT TIME ZONE 'Asia/Jakarta')::date = p_agreed_on THEN
      PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
      RETURN jsonb_build_object('ok', true, 'id', a.id);
    END IF;
    v_why := CASE WHEN a.id IS NOT NULL THEN 'key_reused'
      WHEN EXISTS (SELECT 1 FROM public.site_demo_applications x WHERE x.whatsapp = p_whatsapp AND x.cleared_at IS NULL AND x.state NOT IN ('ditolak','jadi_tenant')) THEN 'already_applied' END;
  END IF;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_add', NULL, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_why);
  END IF;
  INSERT INTO public.site_demo_applications (source, created_at, contact_name, contact_role, clinic_name, city, branch_band, whatsapp, email, current_system, notes, consent_at, privacy_version,
                                             ip_hash, state, state_changed_at, follow_up_on, assigned_to, consent_channel, command_key)
  VALUES ('konsol', v_now, v_name, p_role, v_clinic, v_city, p_branches, p_whatsapp, v_email, v_system, v_notes, least(v_now, p_agreed_on::timestamp AT TIME ZONE 'Asia/Jakarta'), p_privacy_version,
          repeat('0', 64), 'baru', v_now, p_follow_up_on, w.staff_id, p_channel, p_key) RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_add', NULL, v_id, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application_clear(p_token text, p_ip text, p_id uuid, p_expected text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- ACCESS-14: the applicant asked to be removed (within 3x24 hours). State, dates, branch band, source and consent stay; an application that
-- became a customer follows the contract file. The words that replace the person satisfy the table's own checks.
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_code text;
  v_why text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'demo_application_clear', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id FOR UPDATE;
  SELECT c.code, c.why INTO v_code, v_why FROM (VALUES
    (1, a.id IS NULL, 'ERR_NOT_FOUND', 'not_found'), (2, a.state IS DISTINCT FROM p_expected, 'ERR_VERSION_CONFLICT', 'stale_state'),
    (3, a.state = 'jadi_tenant', 'ERR_VERSION_CONFLICT', 'became_tenant')) c(n, hit, code, why) WHERE c.hit ORDER BY c.n LIMIT 1;
  IF v_code IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_clear', NULL, p_id, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', v_why);
  END IF;
  IF a.cleared_at IS NULL THEN
    PERFORM public.demo_application_empty(a.id);
  ELSE -- cleared by time: the number stayed to tell the person, who now asks for its removal; so does a note written after that clearing
    UPDATE public.site_demo_applications SET whatsapp = '+6280000000000' WHERE id = a.id AND whatsapp <> '+6280000000000';
    UPDATE public.site_demo_application_events SET note = 'Data dihapus' WHERE application_id = a.id AND note <> 'Data dihapus';
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_clear', NULL, a.id, 'success', 'cleared', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application_join(p_token text, p_ip text, p_id uuid, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_now timestamptz := clock_timestamp();
  v_why text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'demo_application_join', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  -- Before anything that logs: the contact of this clinic (as vendor_console_clinic_contact_set) and its status stay as they are read here.
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_clinic_contact:' || p_tenant::text, 0));
  PERFORM 1 FROM public.tenants_registry WHERE id = p_tenant FOR SHARE;
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id FOR UPDATE;
  v_why := CASE WHEN a.id IS NULL OR p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant) THEN 'not_found'
    WHEN a.tenant_id = p_tenant THEN NULL WHEN a.tenant_id IS NOT NULL THEN 'became_tenant' WHEN a.cleared_at IS NOT NULL THEN 'already_cleared'
    WHEN EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state <> 'provisioning')
      OR EXISTS (SELECT 1 FROM public.site_demo_applications x WHERE x.tenant_id = p_tenant) THEN 'clinic_has_application' END;
  IF v_why IS NULL AND a.tenant_id IS NULL THEN
    BEGIN
      UPDATE public.site_demo_applications SET tenant_id = p_tenant, state_changed_at = CASE WHEN state = 'jadi_tenant' THEN state_changed_at ELSE v_now END, state = 'jadi_tenant', follow_up_on = NULL WHERE id = a.id;
    EXCEPTION WHEN unique_violation THEN -- another application was linked to this clinic at the same moment
      v_why := 'clinic_has_application';
    END;
  END IF;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_join', p_tenant, a.id, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_why);
  END IF;
  IF a.tenant_id IS NULL THEN
    IF a.state <> 'jadi_tenant' THEN
      INSERT INTO public.site_demo_application_events (application_id, at, staff_id, from_state, to_state) VALUES (a.id, v_now, w.staff_id, a.state, 'jadi_tenant');
    END IF;
    INSERT INTO public.vendor_clinic_contacts (tenant_id, name, position, whatsapp, email, updated_by)
    VALUES (p_tenant, a.contact_name, CASE a.contact_role WHEN 'owner' THEN 'Owner' WHEN 'manajer' THEN 'Manajer' WHEN 'dokter' THEN 'Dokter' ELSE 'Kontak klinik' END, a.whatsapp, a.email, w.staff_id)
    ON CONFLICT (tenant_id) DO NOTHING;
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_join', p_tenant, a.id, 'success', NULL, p_ip);
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
-- Tambah Klinik from an application: the clinic and its link are one step, and two people with the same application wait for each other. Refused before
-- anything is made when the application is gone, cleared or already a clinic; the same request again gives the same clinic back.
CREATE FUNCTION public.vendor_console_demo_tenant_create(p_token text, p_ip text, p_demo uuid, p_legal_name text, p_sak text, p_branch_code text, p_branch_name text, p_timezone text,
                                                         p_owner_name text, p_owner_email text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['onboarding','platform_owner'];
  v_there uuid;
  v_why text;
  v_email text := lower(btrim(coalesce(p_owner_email, '')));
  v_name text := lower(btrim(regexp_replace(coalesce(p_legal_name, ''), '\s+', ' ', 'g')));
  v_made jsonb;
  v_link jsonb;
BEGIN
  -- The locks of the calls below, all before anything that logs: the name and Owner, then the clinic that is there already, then the application.
  IF public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant_create:' || v_name || ':' || v_email, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'tenant_create', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  -- As vendor_console_tenant_create finds it: the clinic of this name and Owner that is still being prepared.
  SELECT g.id INTO v_there FROM public.tenants_registry g JOIN public.tenants t ON t.id = g.id JOIN public.tenant_owner_invitations i ON i.tenant_id = g.id
   WHERE g.lifecycle_state = 'provisioning' AND i.email = v_email AND i.state IN ('pending','issued','accepted','expired')
     AND lower(btrim(regexp_replace(t.legal_name, '\s+', ' ', 'g'))) = v_name
   ORDER BY i.requested_at LIMIT 1 FOR SHARE OF g;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_clinic_contact:' || v_there::text, 0));
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_demo FOR UPDATE;
  v_why := CASE WHEN a.id IS NULL THEN 'not_found'
    WHEN a.tenant_id IS NOT NULL AND a.tenant_id IS DISTINCT FROM v_there THEN 'became_tenant'
    WHEN a.tenant_id IS NULL AND a.cleared_at IS NOT NULL THEN 'already_cleared' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', NULL, a.id, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_why);
  END IF;
  v_made := public.vendor_console_tenant_create(p_token, p_ip, p_legal_name, p_sak, p_branch_code, p_branch_name, p_timezone, p_owner_name, p_owner_email);
  IF (v_made ->> 'ok')::boolean IS NOT TRUE THEN
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_made;
  END IF;
  v_link := public.vendor_console_demo_application_join(p_token, p_ip, p_demo, (v_made ->> 'tenant_id')::uuid);
  IF (v_link ->> 'ok')::boolean IS NOT TRUE THEN
    IF v_made ? 'existing' THEN -- that clinic came of another application; nothing was made
      PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
      RETURN v_link;
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the application could not be linked (%)', v_link ->> 'reason' USING ERRCODE = '40001';
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_made;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_demo_tenant_create(text, text, uuid, text, text, text, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_tenant_create(text, text, uuid, text, text, text, text, text, text, text) TO clinic_vendor;--> statement-breakpoint
-- The name and the address a second person approves are the ones that are stored: no invisible or direction-changing characters.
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
  v_legal text := btrim(coalesce(p_legal_name, ''), E' \t\r\n');
  v_branch_name text := btrim(coalesce(p_branch_name, ''), E' \t\r\n');
  v_owner text := btrim(coalesce(p_owner_name, ''), E' \t\r\n');
  c_bad CONSTANT text := '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'; -- as site_demo_application_submit; a line end pasted after a name falls away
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
  IF length(v_legal) NOT BETWEEN 3 AND 160
     OR p_sak IS NULL OR p_sak NOT IN ('emkm','ep')
     OR p_branch_code IS NULL OR p_branch_code !~ '^[A-Z0-9]{2,8}$'
     OR length(v_branch_name) NOT BETWEEN 2 AND 120
     OR p_timezone IS NULL OR p_timezone NOT IN ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura')
     OR length(v_owner) NOT BETWEEN 2 AND 120
     OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$'
     OR v_email !~ '^[\u0021-\u007E]+$' OR v_legal ~ c_bad OR v_branch_name ~ c_bad OR v_owner ~ c_bad THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', NULL, NULL, 'denied', 'invalid_input', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT');
  END IF;
  -- The answer of the first request was lost, or the button was pressed twice: the clinic is there, so it is given back and no second
  -- one is made. Only while it is still being prepared; a cancelled invitation does not count, an expired one does (the clinic's page
  -- offers a new one). Sent again with something changed it is refused, so that a corrected value is never dropped without a word.
  SELECT t.id, b.id, i.id, (b.code = p_branch_code AND b.name = v_branch_name AND b.timezone = p_timezone AND t.sak_framework = p_sak AND i.display_name = v_owner)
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
  INSERT INTO public.tenants (id, legal_name, sak_framework) VALUES (v_tenant, v_legal, p_sak);
  INSERT INTO public.branches (tenant_id, code, name, timezone) VALUES (v_tenant, p_branch_code, v_branch_name, p_timezone)
    RETURNING id INTO v_branch;
  INSERT INTO public.tenant_owner_invitations (tenant_id, email, display_name, requested_by)
  VALUES (v_tenant, v_email, v_owner, w.staff_id) RETURNING id INTO v_invite;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', v_tenant, v_tenant, 'success', NULL, p_ip);
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', v_tenant, v_invite, 'success', NULL, p_ip);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'tenant_id', v_tenant, 'branch_id', v_branch, 'invitation_id', v_invite);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_owner_invite(p_token text, p_ip text, p_tenant uuid, p_owner_name text, p_owner_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v_invite uuid;
  v_owner text := btrim(coalesce(p_owner_name, ''), E' \t\r\n');
  c_bad CONSTANT text := '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'; -- as site_demo_application_submit
  v_email text := lower(btrim(coalesce(p_owner_email, '')));
BEGIN
  -- staff_access before anything that can log or lock the tenant row, as vendor_console_checklist_set does.
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, ARRAY['onboarding','platform_owner'], 'owner_invite_request', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM 1 FROM public.tenants_registry WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', NULL, p_tenant, 'denied', 'not_found', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  END IF;
  -- Expired issued invitations are closed first.
  UPDATE public.tenant_owner_invitations SET state = 'expired', closed_at = now()
   WHERE tenant_id = p_tenant AND state = 'issued' AND expires_at <= now();
  IF public.tenant_has_role(p_tenant, 'owner')
     OR EXISTS (SELECT 1 FROM public.tenant_owner_invitations WHERE tenant_id = p_tenant AND state IN ('pending','issued')) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', p_tenant, p_tenant, 'denied', 'owner_or_invitation_exists', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'owner_or_invitation_exists');
  END IF;
  IF length(v_owner) NOT BETWEEN 2 AND 120
     OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$'
     OR v_email !~ '^[\u0021-\u007E]+$' OR v_owner ~ c_bad THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', p_tenant, p_tenant, 'denied', 'invalid_input', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT');
  END IF;
  INSERT INTO public.tenant_owner_invitations (tenant_id, email, display_name, requested_by)
  VALUES (p_tenant, v_email, v_owner, w.staff_id) RETURNING id INTO v_invite;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', p_tenant, v_invite, 'success', NULL, p_ip);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'invitation_id', v_invite);
END
$function$;--> statement-breakpoint
-- On 0436: a name and a position without invisible characters; an older view is named before its values are judged; an export begun before the clinic
-- began to leave is not one that is being prepared.
CREATE OR REPLACE FUNCTION public.vendor_console_clinic_contact_set(p_token text, p_ip text, p_tenant uuid, p_name text, p_position text, p_whatsapp text, p_email text,
                                                         p_seen timestamptz DEFAULT '-infinity') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','onboarding','support','vendor_finance'];
  v_name text := btrim(coalesce(p_name, ''));
  v_position text := btrim(coalesce(p_position, ''));
  v_whatsapp text := nullif(btrim(coalesce(p_whatsapp, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  c public.vendor_clinic_contacts;
  v_why text;
  c_bad CONSTANT text := '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'; -- as site_demo_application_submit
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'clinic_contact_set', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_why := CASE
    WHEN p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN 'not_found'
    WHEN length(v_name) NOT BETWEEN 2 AND 120 OR v_name ~ c_bad OR length(v_position) NOT BETWEEN 2 AND 60 OR v_position ~ c_bad THEN 'invalid_input'
    WHEN v_whatsapp IS NULL AND v_email IS NULL THEN 'contact_unreachable'
    WHEN v_whatsapp IS NOT NULL AND v_whatsapp !~ '^\+628[0-9]{7,12}$' THEN 'invalid_whatsapp'
    WHEN v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$') THEN 'invalid_email' END;
  IF v_why IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_clinic_contact:' || p_tenant::text, 0));
    SELECT * INTO c FROM public.vendor_clinic_contacts x WHERE x.tenant_id = p_tenant;
    IF c.tenant_id IS NOT NULL AND (c.name, c.position, c.whatsapp, c.email) IS NOT DISTINCT FROM (v_name, v_position, v_whatsapp, v_email) THEN
      PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
      RETURN jsonb_build_object('ok', true);
    END IF;
    IF p_seen IS DISTINCT FROM '-infinity' AND p_seen IS DISTINCT FROM c.updated_at THEN
      v_why := 'stale_contact';
    END IF;
  END IF;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_contact_set', p_tenant, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'stale_contact' THEN 'ERR_VERSION_CONFLICT' ELSE 'ERR_INVALID_INPUT' END, 'reason', v_why);
  END IF;
  INSERT INTO public.vendor_clinic_contacts AS c (tenant_id, name, position, whatsapp, email, updated_by) VALUES (p_tenant, v_name, v_position, v_whatsapp, v_email, w.staff_id)
  ON CONFLICT (tenant_id) DO UPDATE SET name = excluded.name, position = excluded.position, whatsapp = excluded.whatsapp, email = excluded.email,
    updated_by = excluded.updated_by, updated_at = clock_timestamp();
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_contact_set', p_tenant, p_tenant, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application_follow(p_token text, p_ip text, p_id uuid, p_follow_up_on date, p_assigned uuid,
                                                              p_seen_on date DEFAULT '-infinity', p_seen_by uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_why text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'demo_application_follow', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id FOR UPDATE;
  v_why := CASE WHEN a.id IS NULL THEN 'not_found' WHEN a.cleared_at IS NOT NULL THEN 'already_cleared' WHEN a.state = 'jadi_tenant' THEN 'became_tenant'
    WHEN p_seen_on IS DISTINCT FROM '-infinity' AND (p_seen_on, p_seen_by) IS DISTINCT FROM (a.follow_up_on, a.assigned_to)
     AND (p_follow_up_on, p_assigned) IS DISTINCT FROM (a.follow_up_on, a.assigned_to) THEN 'stale_follow'
    WHEN coalesce(p_follow_up_on NOT BETWEEN v_today AND v_today + 365 AND p_follow_up_on IS DISTINCT FROM a.follow_up_on, false) THEN 'invalid_input'
    WHEN p_assigned IS NOT NULL AND p_assigned IS DISTINCT FROM a.assigned_to AND NOT EXISTS (SELECT 1 FROM public.vendor_staff s JOIN public.vendor_staff_roles r ON r.staff_id = s.id AND r.role = ANY (v_roles)
                                                WHERE s.id = p_assigned AND s.state = 'active') THEN 'invalid_input' END;
  IF v_why IS NULL AND (a.follow_up_on, a.assigned_to) IS NOT DISTINCT FROM (p_follow_up_on, p_assigned) THEN
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_follow', NULL, a.id, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_why);
  END IF;
  UPDATE public.site_demo_applications SET follow_up_on = p_follow_up_on, assigned_to = p_assigned WHERE id = a.id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_follow', NULL, a.id, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_exit_facts(p_tenant uuid, p_now timestamptz, p_money boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH l AS (SELECT (SELECT max(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant AND e.to_state = 'exit') AS since,
                    (SELECT max(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant AND e.to_state = 'closed') AS closed_at
               FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state IN ('exit','closed')),
       x AS (SELECT t.id, t.state, t.completed_at, t.expires_at, t.file_count, t.download_count, t.manifest_sha256 IS NOT NULL AS has_checksum FROM public.tenant_exports t, l
              WHERE t.tenant_id = p_tenant AND t.state IN ('ready','expired') AND t.completed_at IS NOT NULL AND t.started_at >= l.since
              ORDER BY t.download_count > 0 DESC, t.completed_at DESC LIMIT 1)
  SELECT jsonb_build_object('since', l.since, 'closed_at', l.closed_at, 'days', greatest(0, floor(extract(epoch FROM coalesce(l.closed_at, p_now) - l.since) / 86400))::int,
           'export', (SELECT jsonb_build_object('completed_at', x.completed_at, 'files', x.file_count, 'has_checksum', x.has_checksum, 'downloads', x.download_count,
                                                'available', x.state = 'ready' AND x.expires_at > p_now) FROM x),
           'export_running', EXISTS (SELECT 1 FROM public.tenant_exports t WHERE t.tenant_id = p_tenant AND (t.state = 'queued' OR t.state = 'running' AND t.started_at >= l.since)),
           'open_bills', CASE WHEN p_money THEN (SELECT count(*) FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant AND i.state = 'issued') END)
    FROM l
$$;
