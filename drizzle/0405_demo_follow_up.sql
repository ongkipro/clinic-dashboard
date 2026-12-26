-- demo_follow_up: v-clinics (VENDOR-PLAN 8, 9)
-- Pengajuan Demo gets a next date, a person who holds it, entry by hand for a clinic that asked by phone or WhatsApp, and its clinic once it joined.
-- The support session list also says how many records were read (a count, never which ones). Expand only.
ALTER TABLE public.site_demo_applications ADD COLUMN follow_up_on date;--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD COLUMN assigned_to uuid;--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD COLUMN tenant_id uuid;--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD COLUMN consent_channel text;--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD COLUMN command_key text;--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD CONSTRAINT site_demo_applications_assigned_fk FOREIGN KEY (assigned_to) REFERENCES public.vendor_staff(id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD CONSTRAINT site_demo_applications_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants_registry(id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD CONSTRAINT site_demo_applications_tenant_key UNIQUE (tenant_id);--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD CONSTRAINT site_demo_applications_command_key UNIQUE (command_key);--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD CONSTRAINT site_demo_applications_by_hand_check CHECK ((source = 'konsol') = (consent_channel IS NOT NULL) AND (source = 'konsol') = (command_key IS NOT NULL)
  AND (consent_channel IS NULL OR consent_channel IN ('whatsapp','phone','email','meeting')) AND (command_key IS NULL OR command_key ~ '^[A-Za-z0-9_.:-]{8,128}$')
  AND (tenant_id IS NULL OR state = 'jadi_tenant'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_applications(p_token text, p_ip text, p_state text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_states text[] := ARRAY['baru', 'dihubungi', 'demo', 'penawaran', 'ditolak', 'jadi_tenant'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'demo_applications_read', NULL, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  IF p_state IS NOT NULL AND NOT (p_state = ANY (v_states)) THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_applications_read', NULL, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_res := jsonb_build_object(
    'ok', true,
    'counts', (SELECT jsonb_object_agg(s.state, (SELECT count(*) FROM public.site_demo_applications a WHERE a.state = s.state))
                 FROM unnest(v_states) s(state)),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', x.id, 'created_at', x.created_at, 'clinic_name', x.clinic_name, 'city', x.city, 'branch_band', x.branch_band,
               'contact_name', x.contact_name, 'contact_role', x.contact_role, 'state', x.state, 'state_changed_at', x.state_changed_at, 'cleared_at', x.cleared_at, 'told_at', CASE WHEN x.clearing_told_at >= x.state_changed_at THEN x.clearing_told_at END, 'tell_after', x.cleared_at IS NOT NULL AND x.whatsapp <> '+6280000000000',
               'follow_up_on', x.follow_up_on, 'assigned_to', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = x.assigned_to), 'tenant_id', x.tenant_id)
             ORDER BY x.created_at DESC, x.id DESC)
        FROM (SELECT * FROM public.site_demo_applications a WHERE p_state IS NULL OR a.state = p_state
               ORDER BY a.created_at DESC, a.id DESC LIMIT 200) x), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_applications_read', NULL, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application(p_token text, p_ip text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'demo_application_read', NULL, p_id, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id;
  IF a.id IS NULL THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_application_read', NULL, p_id, 'denied', 'not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_res := jsonb_build_object(
    'ok', true,
    'application', jsonb_build_object(
      'id', a.id, 'source', a.source, 'created_at', a.created_at, 'contact_name', a.contact_name, 'contact_role', a.contact_role,
      'clinic_name', a.clinic_name, 'city', a.city, 'branch_band', a.branch_band, 'whatsapp', a.whatsapp, 'email', a.email,
      'current_system', a.current_system, 'notes', a.notes, 'consent_at', a.consent_at, 'privacy_version', a.privacy_version,
      'state', a.state, 'state_changed_at', a.state_changed_at, 'cleared_at', a.cleared_at, 'told_at', CASE WHEN a.clearing_told_at >= a.state_changed_at THEN a.clearing_told_at END, 'tell_after', a.cleared_at IS NOT NULL AND a.whatsapp <> '+6280000000000', 'told_channel', a.clearing_told_channel,
      'follow_up_on', a.follow_up_on, 'assigned_id', a.assigned_to, 'assigned_to', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = a.assigned_to),
      'tenant_id', a.tenant_id, 'consent_channel', a.consent_channel),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object('at', e.at, 'staff', s.display_name, 'from', e.from_state, 'to', e.to_state, 'note', e.note)
             ORDER BY e.at DESC, e.id DESC)
        FROM public.site_demo_application_events e JOIN public.vendor_staff s ON s.id = e.staff_id
       WHERE e.application_id = a.id), '[]'::jsonb),
    'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name) FROM public.vendor_staff s
                        WHERE s.state = 'active' AND EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = s.id AND r.role = ANY (v_roles))), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_application_read', NULL, a.id, 'success', 'read', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.demo_application_empty(p_id uuid) RETURNS void LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- What clearing an application empties, on request and by time (0228).
BEGIN
  UPDATE public.site_demo_applications SET contact_name = 'Data dihapus', contact_role = 'lainnya', clinic_name = 'Data dihapus', city = 'Data dihapus', whatsapp = '+6280000000000',
      email = NULL, current_system = NULL, notes = NULL, ip_hash = repeat('0', 64), follow_up_on = NULL, assigned_to = NULL, cleared_at = clock_timestamp() WHERE id = p_id;
  UPDATE public.site_demo_application_events SET note = 'Data dihapus' WHERE application_id = p_id AND note IS NOT NULL;
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application_set(p_token text, p_ip text, p_id uuid, p_state text, p_expected text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_states text[] := ARRAY['baru', 'dihubungi', 'demo', 'penawaran', 'ditolak', 'jadi_tenant'];
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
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
CREATE OR REPLACE FUNCTION public.vendor_console_support_list(p_token text, p_ip text, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_resp jsonb;
  g record;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_support_list');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_resp := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'tenant_id', s.tenant_id, 'operator', v.display_name, 'purpose', s.purpose,
                                        'scope', to_jsonb(s.scope), 'state', CASE WHEN s.state = 'active' AND NOT public.support_session_live(s) THEN 'expired' ELSE s.state END,
                                        'requested_at', s.requested_at, 'ends_at', s.ends_at, 'extended', s.extended_at IS NOT NULL, 'end_reason', s.end_reason,
                                        'activated_at', s.activated_at, 'ended_at', s.ended_at,
                                        'records_read', (SELECT count(*) FROM public.support_session_reads x WHERE x.session_id = s.id),
                                        'mine', s.opened_by = g.staff_id, 'tenant_name', (SELECT t.legal_name FROM public.tenants t WHERE t.id = s.tenant_id))
                     ORDER BY s.requested_at DESC)
      FROM public.support_sessions s JOIN public.vendor_staff v ON v.id = s.opened_by
     WHERE p_tenant IS NULL OR s.tenant_id = p_tenant), '[]'::jsonb),
    -- The object kinds a session may name (support_object_kinds, never the `never` class): the Ajukan Sesi form's choices.
    'kinds', coalesce((SELECT jsonb_agg(jsonb_build_object('table', k.table_name, 'class', k.support_class) ORDER BY k.support_class, k.table_name)
                         FROM public.support_object_kinds k WHERE k.support_class <> 'never'), '[]'::jsonb));
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_resp;
END
$function$;--> statement-breakpoint
-- Entry by hand. The person who enters it says how and when the clinic agreed to be contacted; the application is theirs to follow until someone else takes it.
CREATE FUNCTION public.vendor_console_demo_application_add(p_token text, p_ip text, p_key text, p_clinic text, p_city text, p_branches text, p_name text, p_role text, p_whatsapp text,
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
      OR p_branches IS NULL OR p_branches NOT IN ('1', '2-3', '4-5', '6+') OR p_whatsapp IS NULL OR p_whatsapp !~ '^\+628[0-9]{7,12}$'
      OR coalesce(length(v_email) > 254 OR v_email !~ '^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$', false) OR coalesce(length(v_system) > 120 OR v_system ~ c_bad, false)
      OR coalesce(length(v_notes) > 1000 OR translate(v_notes, E'\n\r\t', '') ~ c_bad, false)
      OR p_channel IS NULL OR p_channel NOT IN ('whatsapp','phone','email','meeting') OR p_agreed_on IS NULL OR p_agreed_on > v_today OR p_agreed_on < v_today - 90
      OR coalesce(p_follow_up_on NOT BETWEEN v_today AND v_today + 365, false) OR p_privacy_version IS NULL OR p_privacy_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN 'invalid_input' END;
  IF v_why IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('site_demo_applications', 0));
    SELECT * INTO a FROM public.site_demo_applications x WHERE x.command_key = p_key;
    IF a.id IS NOT NULL AND a.whatsapp = p_whatsapp AND a.clinic_name = v_clinic THEN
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
REVOKE ALL ON FUNCTION public.vendor_console_demo_application_add(text, text, text, text, text, text, text, text, text, text, text, text, text, date, date, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_application_add(text, text, text, text, text, text, text, text, text, text, text, text, text, date, date, text) TO clinic_vendor;--> statement-breakpoint
-- When to come back to it, and who does.
CREATE FUNCTION public.vendor_console_demo_application_follow(p_token text, p_ip text, p_id uuid, p_follow_up_on date, p_assigned uuid) RETURNS jsonb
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
    WHEN coalesce(p_follow_up_on NOT BETWEEN v_today AND v_today + 365 AND p_follow_up_on IS DISTINCT FROM a.follow_up_on, false) THEN 'invalid_input'
    WHEN p_assigned IS NOT NULL AND p_assigned IS DISTINCT FROM a.assigned_to AND NOT EXISTS (SELECT 1 FROM public.vendor_staff s JOIN public.vendor_staff_roles r ON r.staff_id = s.id AND r.role = ANY (v_roles)
                                                WHERE s.id = p_assigned AND s.state = 'active') THEN 'invalid_input' END;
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
REVOKE ALL ON FUNCTION public.vendor_console_demo_application_follow(text, text, uuid, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_application_follow(text, text, uuid, date, uuid) TO clinic_vendor;--> statement-breakpoint
-- The application became this clinic: one clinic for one application. The contact goes along when the clinic has none yet.
CREATE FUNCTION public.vendor_console_demo_application_join(p_token text, p_ip text, p_id uuid, p_tenant uuid) RETURNS jsonb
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
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id FOR UPDATE;
  v_why := CASE WHEN a.id IS NULL OR p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant) THEN 'not_found'
    WHEN a.tenant_id = p_tenant THEN NULL WHEN a.tenant_id IS NOT NULL THEN 'became_tenant' WHEN a.cleared_at IS NOT NULL THEN 'already_cleared'
    WHEN EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state <> 'provisioning')
      OR EXISTS (SELECT 1 FROM public.site_demo_applications x WHERE x.tenant_id = p_tenant) THEN 'clinic_has_application' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_join', p_tenant, a.id, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_why);
  END IF;
  IF a.tenant_id IS NULL THEN
    IF a.state <> 'jadi_tenant' THEN
      INSERT INTO public.site_demo_application_events (application_id, at, staff_id, from_state, to_state) VALUES (a.id, v_now, w.staff_id, a.state, 'jadi_tenant');
    END IF;
    UPDATE public.site_demo_applications SET tenant_id = p_tenant, state_changed_at = CASE WHEN state = 'jadi_tenant' THEN state_changed_at ELSE v_now END, state = 'jadi_tenant', follow_up_on = NULL WHERE id = a.id;
    INSERT INTO public.vendor_clinic_contacts (tenant_id, name, position, whatsapp, email, updated_by)
    VALUES (p_tenant, a.contact_name, CASE a.contact_role WHEN 'owner' THEN 'Owner' WHEN 'manajer' THEN 'Manajer' WHEN 'dokter' THEN 'Dokter' ELSE 'Kontak klinik' END, a.whatsapp, a.email, w.staff_id)
    ON CONFLICT (tenant_id) DO NOTHING;
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_join', p_tenant, a.id, 'success', NULL, p_ip);
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_demo_application_join(text, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_application_join(text, text, uuid, uuid) TO clinic_vendor;
