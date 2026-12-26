-- 0453_public_api_review_repairs: c-check-api. REVIEW_REQUIRED (access keys, vendor access, public content).
-- What the outside review of 0429, 0430 and 0431 found and a failing test proved; four bodies, owner and rights stay.
-- public_api_claim: asks flag, end and prepared address of the key itself again; a key given back at that moment is taken, not called ended; busy says
--   whether the first run is older than a minute, so only a run that died is taken over.
-- public_api_key_make: a key that writes needs every one of its addresses in our widget.
-- vendor_console_flag_set: the log keeps the number of each decision. site_media_put: a small copy never changes a photo that is live.
CREATE OR REPLACE FUNCTION public.public_api_claim(p_key uuid, p_call text, p_idem text, p_body text, p_intent text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := (SELECT k.tenant_id FROM public.public_api_keys k JOIN public.tenant_feature_flags f ON f.tenant_id = k.tenant_id AND f.flag_key = 'public_api' AND f.enabled
                     WHERE k.id = p_key AND k.withdrawn_at IS NULL AND k.expires_at > clock_timestamp() AND 'bookings:write' = ANY (k.scopes)
                       AND public.public_api_human_covers(k.tenant_id, k.origins));
  v_may boolean;
  b public.public_api_bookings;
  v_id uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public API booking' USING ERRCODE = '42501';
  END IF;
  v_may := p_call = 'request' OR EXISTS (SELECT 1 FROM public.public_api_bookings r WHERE r.key_id = p_key AND r.call = 'request' AND r.intent_hash = p_intent
                                      AND r.answer->>'state' = 'otp_sent' AND r.created_at > clock_timestamp() - interval '30 minutes');
  FOR i IN 1..3 LOOP
    IF v_may THEN
      INSERT INTO public.public_api_bookings (tenant_id, key_id, call, idem_sha256, body_hmac, intent_hash, privacy_version)
      VALUES (v_tenant, p_key, p_call, p_idem, p_body, p_intent, p_version) ON CONFLICT (key_id, call, idem_sha256) DO NOTHING RETURNING id INTO v_id;
      IF v_id IS NOT NULL THEN
        RETURN jsonb_build_object('state', 'new', 'id', v_id);
      END IF;
    END IF;
    SELECT * INTO b FROM public.public_api_bookings x WHERE x.key_id = p_key AND x.call = p_call AND x.idem_sha256 = p_idem;
    EXIT WHEN b.id IS NOT NULL OR NOT v_may; -- else the first run gave the key back between the two statements: try again
  END LOOP;
  RETURN CASE WHEN b.id IS NULL THEN jsonb_build_object('state', 'gone')
              WHEN b.body_hmac IS DISTINCT FROM p_body THEN jsonb_build_object('state', 'conflict')
              WHEN b.answer IS NULL THEN jsonb_build_object('state', 'busy', 'id', b.id, 'stale', b.created_at < clock_timestamp() - interval '60 seconds')
              ELSE jsonb_build_object('state', 'done', 'answer', b.answer) END;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.public_api_key_make(p_kind text, p_name text, p_scopes text[], p_origins text[], p_until date, p_sha text, p_hint text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_id uuid;
  v_now timestamptz;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat'], 'new_booking');
  v_now := clock_timestamp();
  IF NOT public.feature_flag_on('public_api') THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: api_off' USING ERRCODE = '42501';
  END IF;
  IF p_until IS NULL OR p_until < (v_now AT TIME ZONE 'Asia/Jakarta')::date OR p_until > ((v_now AT TIME ZONE 'Asia/Jakarta') + interval '1 year')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until' USING ERRCODE = '22023';
  END IF;
  -- every address of a key that writes, not only one of them
  IF 'bookings:write' = ANY (coalesce(p_scopes, '{}')) AND (coalesce(cardinality(p_origins), 0) = 0
       OR EXISTS (SELECT 1 FROM unnest(p_origins) o WHERE NOT public.public_api_human_covers(a.tenant_id, ARRAY[o]))) THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: human_check' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM public.public_api_keys k WHERE k.tenant_id = a.tenant_id AND k.withdrawn_at IS NULL AND k.expires_at > v_now) >= 5 THEN
    RAISE EXCEPTION 'ERR_LIMIT_REACHED: five live keys' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.public_api_keys (tenant_id, kind, name, hint, key_sha256, scopes, origins, expires_at, created_by, created_at)
  VALUES (a.tenant_id, p_kind, btrim(p_name), p_hint, p_sha, p_scopes, p_origins, (p_until + 1)::timestamp AT TIME ZONE 'Asia/Jakarta', a.staff_id, v_now)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'public_api_key', v_id, 'success', 'public_api_key_made');
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.vendor_console_flag_set(p_token text, p_ip text, p_tenant uuid, p_key text, p_on boolean, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  -- the log keeps codes only, so the feature is part of the action
  v_action text := concat_ws('_', CASE WHEN p_on THEN 'flag_on' ELSE 'flag_off' END, (SELECT left(f.key, 32) FROM public.platform_feature_flags f WHERE f.key = p_key));
  v_decision text := upper(btrim(coalesce(p_decision, '')));
  v_state text;
  v_why text;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = p_tenant;
  v_why := CASE
    WHEN v_state IS NULL OR NOT EXISTS (SELECT 1 FROM public.platform_feature_flags f WHERE f.key = p_key) THEN 'not_found'
    WHEN p_on IS NULL OR v_decision !~ '^DEC-[0-9]{3,5}$' OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN 'invalid_input'
    WHEN p_on = coalesce((SELECT tf.enabled FROM public.tenant_feature_flags tf WHERE tf.tenant_id = p_tenant AND tf.flag_key = p_key), false) THEN 'flag_moved' END;
  IF v_why IS NULL THEN
    INSERT INTO public.tenant_feature_flags AS tf (tenant_id, flag_key, enabled, decision_ref, approved_by, updated_at, reason)
    VALUES (p_tenant, p_key, p_on, v_decision, w.account_id, clock_timestamp(), btrim(p_reason))
    ON CONFLICT (tenant_id, flag_key) DO UPDATE SET enabled = excluded.enabled, decision_ref = excluded.decision_ref, approved_by = excluded.approved_by, updated_at = excluded.updated_at, reason = excluded.reason;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip,
    CASE WHEN v_why IS NULL THEN substr(v_decision, 5) END); -- the number of the decision: the row above keeps only the last one
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.site_media_put(p_kind text, p_sha256 text, p_content_type text, p_size integer, p_content bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_site public.public_sites%ROWTYPE;
  v_ref text;
  v_db boolean;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  IF p_kind IS NULL OR p_kind NOT IN ('hero','hero_small','logo') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF p_content_type IS NULL OR p_content_type NOT IN ('image/jpeg','image/png','image/webp') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: type' USING ERRCODE = '22023';
  END IF;
  IF p_size IS NULL OR p_size NOT BETWEEN 1 AND 5242880 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: size' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_sha256, '') !~ '^[0-9a-f]{64}$'
     OR (p_content IS NOT NULL AND (encode(sha256(p_content), 'hex') <> p_sha256 OR octet_length(p_content) <> p_size)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checksum' USING ERRCODE = '22023';
  END IF;
  PERFORM public.feature_gate_lock('public_site_publish');
  PERFORM pg_advisory_xact_lock_shared(public._object_lock_key(a.tenant_id, p_sha256)); -- 0183: the orphan GC waits for this upload
  SELECT * INTO v_site FROM public.public_sites s WHERE s.tenant_id = a.tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings missing' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.public_site_media (tenant_id, sha256, content_type, size_bytes, content, created_by)
  VALUES (a.tenant_id, p_sha256, p_content_type, p_size, p_content, a.staff_id)
  ON CONFLICT (tenant_id, sha256) DO NOTHING;
  -- the stored row decides where the bytes are (the same image stored before the object store was configured stays in the database)
  SELECT m.content IS NOT NULL INTO v_db FROM public.public_site_media m WHERE m.tenant_id = a.tenant_id AND m.sha256 = p_sha256;
  v_ref := '/media/public/' || v_site.slug || '/' || p_sha256 || '.'
    || CASE p_content_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' ELSE 'webp' END;
  IF p_kind = 'hero' THEN
    UPDATE public.public_sites SET hero_photo = v_ref, hero_photo_small = CASE WHEN hero_photo = v_ref THEN hero_photo_small END, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  ELSIF p_kind = 'hero_small' THEN
    UPDATE public.public_sites SET hero_photo_small = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id
       -- beside the photo patients see now it would be live at once, a picture nobody published
       AND NOT (state = 'published' AND EXISTS (SELECT 1 FROM public.public_site_versions v
                                                 WHERE v.tenant_id = a.tenant_id AND v.version = published_version AND v.snapshot->>'heroPhoto' = hero_photo));
  ELSE
    UPDATE public.public_sites SET logo = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  END IF;
  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_' || p_kind || '_set');
  RETURN jsonb_build_object('ref', v_ref,
    'objectKey', CASE WHEN v_db THEN NULL ELSE 'tenants/' || a.tenant_id::text || '/public-media/' || p_sha256 END);
END
$$;
