-- 0435_vendor_notice_review_repairs: v-run
-- Repairs of 0399 and 0400 after the outside review of 25 December (REVIEW-v-run.md). Functions only, same signatures; tests/vendor/platform-operation.test.ts.

-- A text of line ends only is no text; every text is stored without them at its ends, as it is counted here.
CREATE OR REPLACE FUNCTION public.platform_notice_text(p text, p_min integer, p_max integer) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(length(btrim(p, E' \n\r\t')) BETWEEN p_min AND p_max AND translate(p, E'\n\r\t', '') !~ '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]', false)
$$;--> statement-breakpoint

-- The same key again with other clinics, parts or times was answered as saved, and the new choice was lost.
CREATE OR REPLACE FUNCTION public.vendor_console_notice_save(p_token text, p_ip text, p_id uuid, p_key text, p_version integer, p_kind text, p_title text, p_body text,
  p_audience text, p_clinics uuid[], p_parts text[], p_starts timestamptz, p_ends timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  n public.platform_notices;
  v_roles text[] := ARRAY['platform_owner','support'];
  v_clinics uuid[] := ARRAY(SELECT DISTINCT x FROM unnest(p_clinics) x WHERE x IS NOT NULL);
  v_parts text[] := ARRAY(SELECT DISTINCT x FROM unnest(p_parts) x WHERE x IS NOT NULL ORDER BY x);
  v_bad text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'notice_save', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_bad := CASE WHEN p_id IS NULL AND coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_kind, '') NOT IN ('incident','maintenance','announcement')
      OR coalesce(p_audience, '') NOT IN ('all','chosen') OR NOT v_parts <@ ARRAY['app','sign_in','payment','whatsapp','satusehat','booking','report','print'] THEN 'invalid_input'
    WHEN NOT public.platform_notice_text(p_title, 3, 120) OR p_title ~ E'[\n\r\t]' THEN 'invalid_notice_title'
    WHEN NOT public.platform_notice_text(p_body, 10, 1000) THEN 'invalid_notice_body'
    WHEN p_audience = 'chosen' AND (cardinality(v_clinics) NOT BETWEEN 1 AND 200
      OR EXISTS (SELECT 1 FROM unnest(v_clinics) x WHERE NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = x AND r.lifecycle_state <> 'closed'))) THEN 'invalid_notice_clinics'
    WHEN p_starts IS NULL OR p_kind = 'incident' AND p_starts > clock_timestamp() + interval '5 minutes' THEN 'invalid_notice_start'
    WHEN p_ends <= p_starts OR p_ends IS NULL AND p_kind <> 'incident' THEN 'invalid_notice_end' END;
  IF v_bad IS NULL THEN
    IF p_id IS NULL THEN
      -- the same key at the same time: the second waits and finds the first
      INSERT INTO public.platform_notices (command_key, kind, title, body, audience, parts, starts_at, ends_at, created_by)
      VALUES (p_key, p_kind, btrim(p_title, E' \n\r\t'), btrim(p_body, E' \n\r\t'), p_audience, v_parts, p_starts, p_ends, w.staff_id) ON CONFLICT (command_key) DO NOTHING RETURNING * INTO n;
      IF n.id IS NULL THEN
        SELECT * INTO n FROM public.platform_notices x WHERE x.command_key = p_key AND x.created_by = w.staff_id;
        IF n.id IS NULL OR (n.kind, n.title, n.body, n.audience, n.parts, n.starts_at, n.ends_at) IS DISTINCT FROM (p_kind, btrim(p_title, E' \n\r\t'), btrim(p_body, E' \n\r\t'), p_audience, v_parts, p_starts, p_ends)
           OR p_audience = 'chosen' AND ARRAY(SELECT c.tenant_id FROM public.platform_notice_clinics c WHERE c.notice_id = n.id ORDER BY 1) IS DISTINCT FROM ARRAY(SELECT x FROM unnest(v_clinics) x ORDER BY 1) THEN
          v_bad := 'key_reused';
        ELSE
          PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
          RETURN jsonb_build_object('ok', true, 'id', n.id, 'version', n.version, 'replayed', true);
        END IF;
      END IF;
    ELSE
      SELECT * INTO n FROM public.platform_notices x WHERE x.id = p_id FOR UPDATE;
      v_bad := CASE WHEN n.id IS NULL THEN 'not_found' WHEN n.state <> 'draft' THEN 'notice_published' WHEN n.version IS DISTINCT FROM p_version THEN 'stale_notice' END;
      IF v_bad IS NULL THEN
        UPDATE public.platform_notices SET kind = p_kind, title = btrim(p_title, E' \n\r\t'), body = btrim(p_body, E' \n\r\t'), audience = p_audience, parts = v_parts, starts_at = p_starts, ends_at = p_ends,
               version = version + 1 WHERE id = n.id RETURNING * INTO n;
      END IF;
    END IF;
  END IF;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'notice_save', NULL, p_id, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE WHEN v_bad = 'not_found' THEN 'ERR_NOT_FOUND' WHEN v_bad IN ('stale_notice','notice_published','key_reused') THEN 'ERR_VERSION_CONFLICT' ELSE 'ERR_INVALID_INPUT' END, 'reason', v_bad);
  END IF;
  DELETE FROM public.platform_notice_clinics c WHERE c.notice_id = n.id;
  IF p_audience = 'chosen' THEN
    INSERT INTO public.platform_notice_clinics (notice_id, tenant_id) SELECT n.id, x FROM unnest(v_clinics) x;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'notice_save', NULL, n.id, 'success', 'notice_' || n.kind, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', n.id, 'version', n.version);
END
$$;--> statement-breakpoint

-- News on an announcement or planned work that ended was saved and read by nobody: it needs a new end. Planned work runs from its start on.
CREATE OR REPLACE FUNCTION public.vendor_console_notice_update(p_token text, p_ip text, p_id uuid, p_version integer, p_state text, p_body text, p_ends timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  n public.platform_notices;
  v_roles text[] := ARRAY['platform_owner','support'];
  v_body text := nullif(btrim(coalesce(p_body, ''), E' \n\r\t'), '');
  v_now timestamptz;
  v_bad text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'notice_update', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO n FROM public.platform_notices x WHERE x.id = p_id FOR UPDATE;
  v_now := clock_timestamp();
  v_bad := CASE WHEN n.id IS NULL THEN 'not_found'
    WHEN n.version IS DISTINCT FROM p_version THEN 'stale_notice'
    WHEN n.closed_at IS NOT NULL THEN 'notice_closed'
    WHEN NOT coalesce(CASE
        WHEN n.state = 'draft' THEN p_state = 'withdrawn' OR n.kind = 'incident' AND p_state IN ('investigating','identified','monitoring')
          OR n.kind = 'maintenance' AND (p_state = 'scheduled' OR p_state = 'running' AND n.starts_at <= v_now) OR n.kind = 'announcement' AND p_state = 'published'
        WHEN p_state IN ('done','withdrawn') THEN true
        WHEN n.kind = 'incident' THEN p_state IN ('investigating','identified','monitoring')
        WHEN n.kind = 'maintenance' THEN p_state = 'running' OR p_state = 'scheduled' AND n.state = 'scheduled'
        ELSE p_state = 'published' END, false) THEN 'notice_not_a_step'
    WHEN n.state = 'scheduled' AND p_state = 'running' AND n.starts_at > v_now THEN 'notice_not_started'
    WHEN n.state = 'draft' AND p_state <> 'withdrawn' AND n.audience = 'all' AND w.role <> 'platform_owner' THEN 'publish_all_owner_only'
    WHEN v_body IS NULL AND n.state <> 'draft' OR v_body IS NOT NULL AND NOT public.platform_notice_text(v_body, 3, 1000) THEN 'invalid_notice_update'
    WHEN p_ends IS NOT NULL AND (p_ends <= v_now OR p_ends <= n.starts_at OR p_state IN ('done','withdrawn'))
      OR (n.state = 'draft' AND p_state <> 'withdrawn' OR p_state IN ('published','scheduled')) AND coalesce(p_ends, n.ends_at) <= v_now THEN 'invalid_notice_end' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'notice_update', NULL, p_id, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE WHEN v_bad = 'not_found' THEN 'ERR_NOT_FOUND' WHEN v_bad = 'publish_all_owner_only' THEN 'ERR_FORBIDDEN'
      WHEN v_bad LIKE 'invalid%' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  INSERT INTO public.platform_notice_updates (notice_id, at, staff_id, state, body, ends_at) VALUES (n.id, v_now, w.staff_id, p_state, v_body, p_ends);
  UPDATE public.platform_notices SET state = p_state, version = version + 1, ends_at = coalesce(p_ends, ends_at),
         published_at = CASE WHEN n.state = 'draft' AND p_state <> 'withdrawn' THEN v_now ELSE published_at END,
         published_by = CASE WHEN n.state = 'draft' AND p_state <> 'withdrawn' THEN w.staff_id ELSE published_by END,
         closed_at = CASE WHEN p_state IN ('done','withdrawn') THEN v_now END
   WHERE id = n.id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'notice_update', NULL, n.id, 'success', 'notice_' || p_state, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', p_state, 'version', n.version + 1);
END
$$;--> statement-breakpoint

-- The personal-data record belongs to a published gangguan; a draft that was thrown away is not one (an auditor could not read the record there).
CREATE OR REPLACE FUNCTION public.vendor_console_notice_incident(p_token text, p_ip text, p_id uuid, p_version integer, p_personal boolean, p_known timestamptz, p_told timestamptz,
  p_how text, p_to text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  n public.platform_notices;
  v_roles text[] := ARRAY['platform_owner','support'];
  v_now timestamptz;
  v_bad text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'notice_incident', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO n FROM public.platform_notices x WHERE x.id = p_id FOR UPDATE;
  v_now := clock_timestamp();
  v_bad := CASE WHEN n.id IS NULL THEN 'not_found'
    WHEN n.version IS DISTINCT FROM p_version THEN 'stale_notice'
    WHEN n.kind <> 'incident' OR n.published_at IS NULL THEN 'notice_not_a_step'
    WHEN p_personal IS NULL OR NOT p_personal AND (p_known IS NOT NULL OR p_told IS NOT NULL OR p_how IS NOT NULL OR p_to IS NOT NULL) THEN 'invalid_input'
    WHEN p_personal AND (p_known IS NULL OR p_known > v_now) THEN 'invalid_notice_known'
    WHEN (p_told IS NULL) <> (p_how IS NULL) OR (p_told IS NULL) <> (p_to IS NULL) OR p_told < p_known OR p_told > v_now
      OR p_how NOT IN ('whatsapp','telepon','email','surat') OR p_to IS NOT NULL AND NOT public.platform_notice_text(p_to, 3, 200) THEN 'invalid_notice_told' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'notice_incident', NULL, p_id, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE WHEN v_bad = 'not_found' THEN 'ERR_NOT_FOUND' WHEN v_bad LIKE 'invalid%' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.platform_notices SET personal_data = p_personal, known_at = p_known, told_at = p_told, told_how = p_how, told_to = btrim(p_to, E' \n\r\t'), version = version + 1 WHERE id = n.id;
  INSERT INTO public.platform_notice_updates (notice_id, at, staff_id, state, internal, record)
  VALUES (n.id, v_now, w.staff_id, n.state, true, jsonb_build_object('personal_data', p_personal, 'known_at', p_known, 'told_at', p_told, 'told_how', p_how, 'told_to', btrim(p_to, E' \n\r\t')));
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'notice_incident', NULL, n.id, 'success', CASE WHEN p_personal THEN 'personal_data_yes' ELSE 'personal_data_no' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'version', n.version + 1);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.vendor_console_access_review(p_token text, p_ip text, p_staff uuid, p_expected text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  s public.vendor_staff;
  v_roles text[] := ARRAY['platform_owner'];
  v_has text[];
  v_bad text;
BEGIN
  -- The lock of every change of the team (0049, 0166), first: two presses at once are one confirmation, and no role changes while it is written.
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'access_review', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO s FROM public.vendor_staff x WHERE x.id = p_staff FOR SHARE;
  v_has := ARRAY(SELECT r.role FROM public.vendor_staff_roles r WHERE r.staff_id = s.id ORDER BY r.role);
  v_bad := CASE WHEN s.id IS NULL THEN 'not_found' WHEN s.id = w.staff_id THEN 'self_change' WHEN s.state <> 'active' THEN 'vendor_staff_inactive'
    WHEN v_has IS DISTINCT FROM ARRAY(SELECT x FROM unnest(p_expected) x ORDER BY x) OR cardinality(v_has) = 0 THEN 'stale_roles' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'access_review', NULL, p_staff, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'self_change' THEN 'ERR_FORBIDDEN' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  -- a second press within a minute is the same confirmation
  IF NOT EXISTS (SELECT 1 FROM public.vendor_access_reviews r WHERE r.staff_id = s.id AND r.reviewed_by = w.staff_id AND r.roles = v_has AND r.reviewed_at > clock_timestamp() - interval '1 minute') THEN
    INSERT INTO public.vendor_access_reviews (staff_id, roles, reviewed_by) VALUES (s.id, v_has, w.staff_id);
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'access_review', NULL, s.id, 'success', 'confirmed', p_ip);
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;
