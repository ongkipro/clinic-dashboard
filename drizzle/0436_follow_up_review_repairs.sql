-- 0436_follow_up_review_repairs: v-clinics, outside review of 0402, 0404 and 0405
-- Two people at once no longer overwrite each other's contact or follow-up; an export counts for a closure only when it was begun after the clinic began to
-- leave; a request for a status waits for the change that is being applied. Each body is unchanged but for that.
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
           'export_running', EXISTS (SELECT 1 FROM public.tenant_exports t WHERE t.tenant_id = p_tenant AND t.state IN ('queued','running')),
           'open_bills', CASE WHEN p_money THEN (SELECT count(*) FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant AND i.state = 'issued') END)
    FROM l
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_closure_request(p_token text, p_ip text, p_tenant uuid, p_reason text, p_no_export text, p_channel text, p_told_on date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  v_state text;
  v_facts jsonb;
  v_now timestamptz := clock_timestamp();
  v_taken boolean;
  v_no_export text := nullif(btrim(coalesce(p_no_export, '')), '');
  v_why text;
  v_id uuid;
BEGIN
  -- A status change that is being applied is waited for (the lock of tenant_lifecycle_apply_request), before anything here can log.
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'lifecycle_request', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_request:closure:' || p_tenant::text, 0));
  END IF;
  SELECT lifecycle_state INTO v_state FROM public.tenants_registry WHERE id = p_tenant;
  v_facts := public.vendor_exit_facts(p_tenant, v_now, false);
  v_taken := coalesce((v_facts #>> '{export,downloads}')::int, 0) > 0;
  v_why := CASE
    WHEN v_state IS NULL THEN 'not_found'
    WHEN v_state <> 'exit' THEN 'not_a_step'
    WHEN length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 500 THEN 'invalid_input'
    WHEN NOT v_taken AND v_no_export IS NULL THEN 'export_missing'
    WHEN NOT v_taken AND (length(v_no_export) NOT BETWEEN 10 AND 500 OR p_channel IS NULL OR p_channel NOT IN ('whatsapp','email','phone','letter','meeting')
         OR p_told_on IS NULL OR p_told_on > (v_now AT TIME ZONE 'Asia/Jakarta')::date OR p_told_on < ((v_facts ->> 'since')::timestamptz AT TIME ZONE 'Asia/Jakarta')::date) THEN 'invalid_input'
    WHEN EXISTS (SELECT 1 FROM public.vendor_requests r WHERE r.kind = 'closure' AND r.tenant_id = p_tenant
                    AND (r.state = 'pending' OR r.state = 'approved' AND r.consumed_at IS NULL AND public.vendor_lifecycle_block(r.id, v_now) IS NULL)) THEN 'already_pending' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'lifecycle_request', CASE WHEN v_state IS NOT NULL THEN p_tenant END, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT'
                               WHEN 'already_pending' THEN 'ERR_IDEMPOTENCY_CONFLICT' ELSE 'ERR_VERSION_CONFLICT' END);
  END IF;
  INSERT INTO public.vendor_requests (kind, tenant_id, payload, reason, requested_by, requested_as)
  VALUES ('closure', p_tenant, CASE WHEN v_taken THEN jsonb_build_object('export_on', v_facts #> '{export,completed_at}', 'files', v_facts #> '{export,files}')
                                    ELSE jsonb_build_object('no_export', v_no_export, 'told_by', p_channel, 'told_on', p_told_on) END, btrim(p_reason), w.staff_id, w.role)
  RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'lifecycle_request', p_tenant, v_id, 'success', 'closure', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_lifecycle_request(p_token text, p_ip text, p_tenant uuid, p_kind text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_kind text := CASE WHEN p_kind IN ('suspension','reactivation','exit') THEN p_kind END;
  v_roles text[] := coalesce(public.vendor_request_roles(CASE WHEN p_kind IN ('suspension','reactivation','exit') THEN p_kind END),
                             ARRAY['vendor_finance','support','platform_owner']);
  v_action text := 'lifecycle_request';
  v_state text;
  v_id uuid;
  v_res jsonb;
BEGIN
  -- A status change that is being applied is waited for (the lock of tenant_lifecycle_apply_request), before anything here can log.
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT lifecycle_state INTO v_state FROM public.tenants_registry WHERE id = p_tenant;
  IF v_kind IS NULL OR v_state IS NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, CASE WHEN v_state IS NOT NULL THEN p_tenant END, NULL, 'denied', 'not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 500 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF NOT (v_kind = 'suspension' AND v_state = 'live' OR v_kind = 'reactivation' AND v_state = 'suspended'
          OR v_kind = 'exit' AND v_state IN ('live','suspended')) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, 'denied', 'not_a_step', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'not_a_step');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_request:' || v_kind || ':' || p_tenant::text, 0));
  IF EXISTS (SELECT 1 FROM public.vendor_requests r WHERE r.kind = v_kind AND r.tenant_id = p_tenant AND r.state = 'pending') THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, 'denied', 'already_pending', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_IDEMPOTENCY_CONFLICT', 'reason', 'already_pending');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  INSERT INTO public.vendor_requests (kind, tenant_id, payload, reason, requested_by, requested_as)
  VALUES (v_kind, p_tenant, '{}'::jsonb, btrim(p_reason), w.staff_id, w.role) RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, v_id, 'success', v_kind, p_ip);
  v_res := jsonb_build_object('ok', true, 'id', v_id);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
-- p_seen: when the contact the form showed was saved, NULL when it showed none. A call without it (the build that runs while this lands) is not compared.
DROP FUNCTION public.vendor_console_clinic_contact_set(text, text, uuid, text, text, text, text);--> statement-breakpoint
CREATE FUNCTION public.vendor_console_clinic_contact_set(p_token text, p_ip text, p_tenant uuid, p_name text, p_position text, p_whatsapp text, p_email text,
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
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'clinic_contact_set', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_why := CASE
    WHEN p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN 'not_found'
    WHEN length(v_name) NOT BETWEEN 2 AND 120 OR v_name ~ '[[:cntrl:]]' OR length(v_position) NOT BETWEEN 2 AND 60 OR v_position ~ '[[:cntrl:]]' THEN 'invalid_input'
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
REVOKE ALL ON FUNCTION public.vendor_console_clinic_contact_set(text, text, uuid, text, text, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_clinic_contact_set(text, text, uuid, text, text, text, text, timestamptz) TO clinic_vendor;--> statement-breakpoint
-- p_seen_on, p_seen_by: the date and the person the form showed; without them nothing is compared, as above.
DROP FUNCTION public.vendor_console_demo_application_follow(text, text, uuid, date, uuid);--> statement-breakpoint
CREATE FUNCTION public.vendor_console_demo_application_follow(p_token text, p_ip text, p_id uuid, p_follow_up_on date, p_assigned uuid,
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
    WHEN coalesce(p_follow_up_on NOT BETWEEN v_today AND v_today + 365 AND p_follow_up_on IS DISTINCT FROM a.follow_up_on, false) THEN 'invalid_input'
    WHEN p_assigned IS NOT NULL AND p_assigned IS DISTINCT FROM a.assigned_to AND NOT EXISTS (SELECT 1 FROM public.vendor_staff s JOIN public.vendor_staff_roles r ON r.staff_id = s.id AND r.role = ANY (v_roles)
                                                WHERE s.id = p_assigned AND s.state = 'active') THEN 'invalid_input' END;
  IF v_why IS NULL AND (a.follow_up_on, a.assigned_to) IS NOT DISTINCT FROM (p_follow_up_on, p_assigned) THEN
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', true);
  END IF;
  IF v_why IS NULL AND p_seen_on IS DISTINCT FROM '-infinity' AND (p_seen_on, p_seen_by) IS DISTINCT FROM (a.follow_up_on, a.assigned_to) THEN
    v_why := 'stale_follow';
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
REVOKE ALL ON FUNCTION public.vendor_console_demo_application_follow(text, text, uuid, date, uuid, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_application_follow(text, text, uuid, date, uuid, date, uuid) TO clinic_vendor;
