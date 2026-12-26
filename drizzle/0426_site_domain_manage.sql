-- 0426_site_domain_manage: h-manage
-- Own domains of clinics (DOM-4 to DOM-7, DOM-10, DEC-232, spec/08-DOMAIN-ROUTING.md) on site_hostnames (0425). REVIEW_REQUIRED (tenancy, vendor access).
-- The clinic asks (add, check now, main address, remove), the worker looks and only site_domain_observe changes a state from what was seen, two people
-- of KlinikMu record what was done by hand at Cloudflare. No provider is called from here; ids and codes only in both audit logs.
ALTER TABLE public.site_hostnames
  ADD COLUMN asked_at timestamptz,
  ADD COLUMN provider_checked_at timestamptz,
  ADD COLUMN provider_error text,
  ADD COLUMN warned_at timestamptz,
  ADD COLUMN hand_scope text,
  ADD COLUMN hand_by uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  ADD COLUMN hand_at timestamptz,
  ADD COLUMN hand_ok_by uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  ADD COLUMN hand_ok_at timestamptz,
  ADD COLUMN cleaned_at timestamptz,
  ADD COLUMN stop_note text;--> statement-breakpoint
ALTER TABLE public.site_hostnames ADD CONSTRAINT site_hostnames_hand_check CHECK (
  num_nulls(hand_scope, hand_by, hand_at) IN (0, 3) AND num_nulls(hand_ok_by, hand_ok_at) IN (0, 2) AND (hand_scope IS NULL OR hand_scope IN ('all','turnstile'))
  AND (hand_ok_by IS NULL OR hand_by IS NOT NULL AND hand_ok_by <> hand_by));--> statement-breakpoint
ALTER TABLE public.site_hostnames ADD CONSTRAINT site_hostnames_note_check CHECK (
  (stop_note IS NULL OR length(btrim(stop_note)) BETWEEN 3 AND 300) AND (provider_error IS NULL OR provider_error ~ '^[a-z0-9_]{1,60}$'));--> statement-breakpoint
CREATE INDEX site_hostnames_own_idx ON public.site_hostnames (domain) WHERE kind = 'own';--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('site_domain_active', 'Domain klinik sudah aktif', '{owner,admin_pusat}', '{site_domain}', false),
  ('site_domain_broken', 'Domain klinik tidak bisa dibuka, situs kembali ke alamat KlinikMu', '{owner,admin_pusat}', '{site_domain}', false),
  ('site_domain_failed', 'Pemasangan domain klinik perlu diperbaiki', '{owner,admin_pusat}', '{site_domain}', false),
  ('site_domain_ended', 'Domain klinik dilepas dari situs', '{owner,admin_pusat}', '{site_domain}', false);--> statement-breakpoint

-- ── Helpers, run by the entry points only ──────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.site_domain_tell(p_tenant uuid, p_id uuid, p_type text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
  SELECT p_tenant, p_type, r, NULL, NULL, 'site_domain', p_id, NULL FROM unnest(ARRAY['owner','admin_pusat']) r
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_tell(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
-- A removed name still has something at Cloudflare that a call or a person must take away. Not while the same domain is in use again.
CREATE FUNCTION public.site_domain_leftover(h public.site_hostnames) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT h.kind = 'own' AND h.state = 'removed' AND (h.provider_id IS NOT NULL AND h.provider_deleted_at IS NULL
      OR h.turnstile_ok_at IS NOT NULL AND h.cleaned_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.site_hostnames o WHERE o.kind = 'own' AND o.domain = h.domain AND o.state <> 'removed' AND o.proof_seen_at IS NOT NULL))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_leftover(public.site_hostnames) FROM PUBLIC;--> statement-breakpoint
-- The Turnstile widget with room: 10 names each, the first keeps two for KlinikMu; a domain counts once, its www and booking are covered.
CREATE FUNCTION public.site_domain_slot(p_domain text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH used AS (SELECT DISTINCT h.domain, h.turnstile_slot AS slot FROM public.site_hostnames h
                 WHERE h.kind = 'own' AND h.turnstile_slot IS NOT NULL AND (h.state <> 'removed' OR public.site_domain_leftover(h)))
  SELECT coalesce((SELECT u.slot FROM used u WHERE u.domain = p_domain ORDER BY u.slot LIMIT 1),
    (SELECT s FROM generate_series(1, 20) s WHERE (SELECT count(*) FROM used u WHERE u.slot = s) < CASE WHEN s = 1 THEN 8 ELSE 10 END ORDER BY s LIMIT 1))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_slot(text) FROM PUBLIC;--> statement-breakpoint
-- The end of a name. Its main address goes first, so the subdomain serves in the same moment.
CREATE FUNCTION public.site_domain_end(p_id uuid, p_reason text, p_staff uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.site_hostnames SET state = 'removed', reason = p_reason, is_main = false, wanted_main = false, removed_by = p_staff, removed_at = clock_timestamp(),
         state_since = clock_timestamp(), deadline_at = NULL, next_check_at = CASE WHEN provider_id IS NOT NULL AND provider_id <> 'hand' THEN clock_timestamp() END
   WHERE id = p_id AND kind = 'own' AND state <> 'removed'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_end(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── Clinic ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.site_domain_view() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  RETURN jsonb_build_object(
    'slug', (SELECT s.slug FROM public.public_sites s WHERE s.tenant_id = a.tenant_id),
    'published_once', EXISTS (SELECT 1 FROM public.public_sites s WHERE s.tenant_id = a.tenant_id AND s.first_published_at IS NOT NULL),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'domain', h.domain, 'state', h.state, 'reason', h.reason, 'main', h.is_main,
               'wanted', h.wanted_main, 'proof', h.proof, 'proven', h.proof_seen_at IS NOT NULL, 'was_active', h.activated_at IS NOT NULL, 'since', h.state_since,
               'deadline', h.deadline_at, 'created_at', h.created_at, 'asked_at', h.asked_at, 'removed_at', h.removed_at) ORDER BY h.state = 'removed', h.created_at, length(h.name), h.name)
      FROM (SELECT x.*, row_number() OVER (PARTITION BY x.state = 'removed' ORDER BY x.removed_at DESC) AS n FROM public.site_hostnames x
             WHERE x.tenant_id = a.tenant_id AND x.kind = 'own') h WHERE h.state <> 'removed' OR h.n <= 5), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_view() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_domain_view() TO clinic_app;--> statement-breakpoint

-- Is this subdomain free? 'taken' never says by whom; a draft of another clinic holds its name too.
CREATE FUNCTION public.site_slug_check(p_slug text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  RETURN CASE
    WHEN p_slug IS NULL OR p_slug !~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$' OR p_slug LIKE 'xn--%' THEN 'invalid'
    WHEN p_slug = ANY (public.public_site_reserved_slugs()) THEN 'reserved'
    WHEN EXISTS (SELECT 1 FROM public.public_sites s WHERE s.slug = p_slug AND s.tenant_id <> a.tenant_id)
      OR EXISTS (SELECT 1 FROM public.site_hostnames h WHERE h.kind = 'sub' AND h.name = p_slug AND h.tenant_id <> a.tenant_id) THEN 'taken'
    ELSE 'free' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_slug_check(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_slug_check(text) TO clinic_app;--> statement-breakpoint
-- The choice before the first publication; afterwards public_sites_guard refuses (DEC-128).
CREATE FUNCTION public.site_slug_set(p_slug text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_why text;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  v_why := public.site_slug_check(p_slug);
  IF v_why <> 'free' THEN
    RAISE EXCEPTION '%: subdomain', CASE v_why WHEN 'taken' THEN 'ERR_SLUG_TAKEN' WHEN 'reserved' THEN 'ERR_SLUG_RESERVED' ELSE 'ERR_SLUG_INVALID' END USING ERRCODE = '22023';
  END IF;
  UPDATE public.public_sites SET slug = p_slug, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no site yet' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_address_set');
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_SLUG_TAKEN: subdomain' USING ERRCODE = '23505';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_slug_set(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_slug_set(text) TO clinic_app;--> statement-breakpoint

-- p_names: one name, or the bare domain and its www. One proof per domain and claim, so one TXT record is enough for both.
CREATE FUNCTION public.site_domain_add(p_domain text, p_shape text, p_main boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_names text[] := CASE p_shape WHEN 'www' THEN ARRAY['www.' || p_domain] WHEN 'booking' THEN ARRAY['booking.' || p_domain] WHEN 'bare' THEN ARRAY[p_domain, 'www.' || p_domain] END;
  v_name text;
  v_proof text;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_now timestamptz;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat'], NULL);
  v_now := clock_timestamp();
  IF v_names IS NULL OR p_main IS NULL OR NOT public.site_own_name_ok(p_domain) OR EXISTS (SELECT 1 FROM unnest(v_names) n WHERE NOT public.site_own_name_ok(n)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: domain' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.public_sites s WHERE s.tenant_id = a.tenant_id AND s.first_published_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_DOMAIN_SITE: the site was never published' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.site_hostnames h WHERE h.tenant_id = a.tenant_id AND h.kind = 'own' AND h.state <> 'removed' AND h.name = ANY (v_names)) THEN
    RAISE EXCEPTION 'ERR_DOMAIN_EXISTS: already added' USING ERRCODE = '55000';
  END IF;
  -- Two domains with two names each: a clinic can change its domain without a gap.
  IF (SELECT count(DISTINCT h.domain) FROM public.site_hostnames h WHERE h.tenant_id = a.tenant_id AND h.kind = 'own' AND h.state <> 'removed' AND h.domain <> p_domain) >= 2
     OR (SELECT count(*) FROM public.site_hostnames h WHERE h.tenant_id = a.tenant_id AND h.kind = 'own' AND h.state <> 'removed' AND h.domain = p_domain) + cardinality(v_names) > 2 THEN
    RAISE EXCEPTION 'ERR_DOMAIN_LIMIT: two domains with two names each' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.site_hostnames h WHERE h.kind = 'own' AND h.name = ANY (v_names) AND h.state <> 'removed' AND h.proof_seen_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_DOMAIN_TAKEN: held by its proof' USING ERRCODE = '55000';
  END IF;
  v_proof := coalesce((SELECT h.proof FROM public.site_hostnames h WHERE h.tenant_id = a.tenant_id AND h.kind = 'own' AND h.domain = p_domain AND h.state <> 'removed' LIMIT 1),
                      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
  IF p_main THEN
    UPDATE public.site_hostnames SET wanted_main = false WHERE tenant_id = a.tenant_id AND kind = 'own' AND wanted_main AND NOT is_main;
  END IF;
  FOREACH v_name IN ARRAY v_names LOOP
    INSERT INTO public.site_hostnames (tenant_id, kind, name, domain, state, reason, wanted_main, proof, state_since, deadline_at, next_check_at, created_by, created_at)
    VALUES (a.tenant_id, 'own', v_name, p_domain, 'waiting', 'txt_missing', p_main AND v_name = v_names[1], v_proof, v_now, v_now + interval '14 days', v_now, a.staff_id, v_now)
    RETURNING id INTO v_id;
    v_ids := v_ids || v_id;
    PERFORM public.audit_append('settings_change', 'site_domain', v_id, 'success', 'site_domain_added');
  END LOOP;
  RETURN jsonb_build_object('ids', to_jsonb(v_ids));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_add(text, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_domain_add(text, text, boolean) TO clinic_app;--> statement-breakpoint

-- "Periksa Sekarang": every name of the domain is looked at in the next round. A setup that failed starts again with its proof.
CREATE FUNCTION public.site_domain_check_now(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  h public.site_hostnames;
  v_now timestamptz;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat'], NULL);
  SELECT * INTO h FROM public.site_hostnames x WHERE x.tenant_id = a.tenant_id AND x.id = p_id AND x.kind = 'own' AND x.state <> 'removed';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: domain' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  IF EXISTS (SELECT 1 FROM public.site_hostnames x WHERE x.tenant_id = a.tenant_id AND x.domain = h.domain AND x.asked_at > v_now - interval '1 minute') THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: once a minute' USING ERRCODE = '55000';
  END IF;
  UPDATE public.site_hostnames x SET asked_at = v_now, next_check_at = v_now,
         state = CASE WHEN x.state = 'failed' AND x.activated_at IS NULL THEN 'checking' ELSE x.state END,
         state_since = CASE WHEN x.state = 'failed' AND x.activated_at IS NULL THEN v_now ELSE x.state_since END,
         deadline_at = CASE WHEN x.state = 'failed' AND x.activated_at IS NULL THEN v_now + interval '7 days' ELSE x.deadline_at END,
         provider_checked_at = NULL, provider_error = NULL
   WHERE x.tenant_id = a.tenant_id AND x.domain = h.domain AND x.kind = 'own' AND x.state <> 'removed';
  PERFORM public.audit_append('settings_change', 'site_domain', p_id, 'success', 'site_domain_check_asked');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_check_now(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_domain_check_now(uuid) TO clinic_app;--> statement-breakpoint

-- p_id NULL: back to the subdomain. A name that is not active yet becomes the main address by itself once it is (DOM-5).
CREATE FUNCTION public.site_domain_set_main(p_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  h public.site_hostnames;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat'], NULL);
  IF p_id IS NOT NULL THEN
    SELECT * INTO h FROM public.site_hostnames x WHERE x.tenant_id = a.tenant_id AND x.id = p_id AND x.kind = 'own' AND x.state <> 'removed';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: domain' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  UPDATE public.site_hostnames SET wanted_main = false, is_main = CASE WHEN h.id IS NULL OR h.state = 'active' THEN false ELSE is_main END
   WHERE tenant_id = a.tenant_id AND kind = 'own' AND id IS DISTINCT FROM p_id AND (is_main OR wanted_main);
  UPDATE public.site_hostnames SET wanted_main = true, is_main = (state = 'active') WHERE tenant_id = a.tenant_id AND id = p_id;
  PERFORM public.audit_append('settings_change', 'site_domain', coalesce(p_id, a.tenant_id), 'success', CASE WHEN p_id IS NULL THEN 'site_domain_main_sub' ELSE 'site_domain_main_set' END);
  RETURN CASE WHEN h.id IS NULL THEN 'sub' WHEN h.state = 'active' THEN 'now' ELSE 'later' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_set_main(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_domain_set_main(uuid) TO clinic_app;--> statement-breakpoint

-- "Lepas Domain": every name of that domain.
CREATE FUNCTION public.site_domain_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_domain text;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat'], NULL);
  SELECT x.domain INTO v_domain FROM public.site_hostnames x WHERE x.tenant_id = a.tenant_id AND x.id = p_id AND x.kind = 'own' AND x.state <> 'removed';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: domain' USING ERRCODE = 'P0002';
  END IF;
  FOR v_id IN SELECT x.id FROM public.site_hostnames x WHERE x.tenant_id = a.tenant_id AND x.domain = v_domain AND x.kind = 'own' AND x.state <> 'removed' ORDER BY x.id LOOP
    PERFORM public.site_domain_end(v_id, NULL, a.staff_id);
    PERFORM public.notification_settle(a.tenant_id, v_id, '{site_domain_broken,site_domain_failed}', true);
    PERFORM public.audit_append('settings_change', 'site_domain', v_id, 'success', 'site_domain_removed');
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_remove(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_domain_remove(uuid) TO clinic_app;--> statement-breakpoint

-- ── Worker, outside a clinic ───────────────────────────────────────────────────────────────────────────────────────────────────────
-- Names whose time has come, given to one worker: the next look moves on at once, so a worker that dies is followed by the next round.
CREATE FUNCTION public.site_domain_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_res jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: worker only' USING ERRCODE = '42501';
  END IF;
  WITH due AS (
    SELECT x.id FROM public.site_hostnames x WHERE x.next_check_at <= clock_timestamp() AND x.kind = 'own'
     ORDER BY x.next_check_at LIMIT least(greatest(p_limit, 1), 100) FOR UPDATE SKIP LOCKED
  ), taken AS (
    UPDATE public.site_hostnames x SET next_check_at = clock_timestamp() + interval '5 minutes' FROM due WHERE x.id = due.id
    RETURNING x.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'domain', t.domain, 'state', t.state, 'proof', t.proof, 'provider_id', t.provider_id,
           'provider_due', t.state = 'checking' OR t.provider_checked_at IS NULL OR t.provider_checked_at < clock_timestamp() - interval '1 day') ORDER BY t.id), '[]'::jsonb) INTO v_res FROM taken t;
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_due(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_domain_due(integer) TO clinic_app;--> statement-breakpoint

-- What was seen: {proof, target: yes|no|error; provider: {id, status, ssl, reason}; provider_error; probe: true|false (left out when our own control
-- address failed, so one outage of ours changes no clinic); deleted: true}. The only place where an observation moves a state.
CREATE FUNCTION public.site_domain_observe(p_id uuid, p_facts jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  h public.site_hostnames;
  v_tenant uuid;
  v_now timestamptz;
  v_reason text;
  v_ready boolean;
  v_probe boolean := (p_facts ->> 'probe')::boolean;
  v_slot integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: worker only' USING ERRCODE = '42501';
  END IF;
  SELECT x.tenant_id INTO v_tenant FROM public.site_hostnames x WHERE x.id = p_id AND x.kind = 'own';
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  SELECT * INTO h FROM public.site_hostnames x WHERE x.id = p_id FOR UPDATE;
  v_now := clock_timestamp();

  IF p_facts ? 'provider' AND jsonb_typeof(p_facts -> 'provider') = 'object' THEN
    h.provider_id := p_facts -> 'provider' ->> 'id';
    h.provider_status := p_facts -> 'provider' ->> 'status';
    h.provider_ssl_status := p_facts -> 'provider' ->> 'ssl';
    h.provider_checked_at := v_now;
    h.provider_error := NULL;
  ELSIF p_facts ? 'provider_error' THEN
    h.provider_error := left(p_facts ->> 'provider_error', 60);
  END IF;
  UPDATE public.site_hostnames SET provider_id = h.provider_id, provider_status = h.provider_status, provider_ssl_status = h.provider_ssl_status,
         provider_checked_at = h.provider_checked_at, provider_error = h.provider_error WHERE id = h.id;

  IF h.state = 'removed' THEN
    UPDATE public.site_hostnames SET provider_deleted_at = CASE WHEN (p_facts ->> 'deleted')::boolean THEN v_now ELSE provider_deleted_at END,
           next_check_at = CASE WHEN (p_facts ->> 'deleted')::boolean OR provider_id IS NULL OR provider_deleted_at IS NOT NULL THEN NULL ELSE v_now + interval '1 hour' END WHERE id = h.id;
    RETURN 'removed';
  END IF;

  IF h.state = 'waiting' THEN
    IF p_facts ->> 'proof' = 'yes' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('site_domain_slot', 0));
      v_slot := public.site_domain_slot(h.domain);
      BEGIN
        UPDATE public.site_hostnames SET proof_seen_at = v_now, turnstile_slot = v_slot, state = 'checking', reason = NULL, state_since = v_now,
               deadline_at = v_now + interval '7 days', next_check_at = v_now,
               -- a sibling name of the same domain is already on the widget
               turnstile_ok_at = (SELECT min(o.turnstile_ok_at) FROM public.site_hostnames o WHERE o.tenant_id = h.tenant_id AND o.domain = h.domain AND o.state <> 'removed') WHERE id = h.id;
        RETURN 'checking';
      EXCEPTION WHEN unique_violation THEN
        v_reason := 'name_taken';
      END;
    END IF;
    IF h.deadline_at <= v_now THEN
      PERFORM public.site_domain_end(h.id, 'timeout', NULL);
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_ended');
      RETURN 'removed';
    END IF;
    UPDATE public.site_hostnames SET reason = coalesce(v_reason, CASE WHEN p_facts ->> 'proof' = 'error' THEN 'dns_error' ELSE 'txt_missing' END),
           next_check_at = v_now + CASE WHEN h.state_since > v_now - interval '2 hours' THEN interval '5 minutes' ELSE interval '1 hour' END WHERE id = h.id;
    RETURN 'waiting';
  END IF;

  IF h.state = 'checking' THEN
    v_reason := CASE
      WHEN h.provider_status = 'blocked' THEN 'blocked'
      WHEN p_facts ->> 'target' = 'error' THEN 'dns_error'
      WHEN p_facts ->> 'target' = 'no' THEN 'cname_wrong'
      WHEN p_facts -> 'provider' ->> 'reason' IN ('caa','dns_error','cname_wrong') THEN p_facts -> 'provider' ->> 'reason'
      -- nobody created it yet (steps by hand), or Cloudflare refused our setting: KlinikMu must act
      WHEN h.provider_id IS NULL OR h.provider_error LIKE 'refused%' THEN 'turnstile'
      WHEN h.provider_status IS DISTINCT FROM 'active' OR h.provider_ssl_status IS DISTINCT FROM 'active' THEN 'certificate'
      WHEN h.turnstile_ok_at IS NULL THEN 'turnstile'
      WHEN v_probe IS NOT TRUE THEN 'probe_failed' END;
    v_ready := v_reason IS NULL AND p_facts ->> 'target' = 'yes' AND v_probe IS TRUE;
    IF v_ready THEN
      IF h.wanted_main THEN
        UPDATE public.site_hostnames SET is_main = false WHERE tenant_id = h.tenant_id AND is_main AND id <> h.id;
      END IF;
      UPDATE public.site_hostnames SET state = 'active', reason = NULL, state_since = v_now, activated_at = v_now, probe_ok_at = v_now, probe_good = 1, probe_bad = 0,
             deadline_at = NULL, next_check_at = v_now + interval '5 minutes', is_main = h.wanted_main WHERE id = h.id;
      PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_failed}', true);
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_active');
      RETURN 'active';
    END IF;
    -- Waiting for KlinikMu never uses up the clinic's time.
    IF v_reason = 'blocked' OR h.deadline_at <= v_now AND v_reason <> 'turnstile' THEN
      UPDATE public.site_hostnames SET state = 'failed', reason = CASE WHEN v_reason IN ('blocked','cname_wrong','caa','dns_error') THEN v_reason ELSE 'timeout' END, state_since = v_now,
             deadline_at = v_now + interval '7 days', next_check_at = v_now + interval '1 hour' WHERE id = h.id;
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_failed');
      RETURN 'failed';
    END IF;
    UPDATE public.site_hostnames SET reason = coalesce(v_reason, 'probe_failed'),
           next_check_at = v_now + CASE WHEN h.state_since > v_now - interval '2 hours' THEN interval '5 minutes' ELSE interval '30 minutes' END WHERE id = h.id;
    RETURN 'checking';
  END IF;

  IF h.state = 'active' THEN
    IF v_probe IS FALSE AND h.probe_bad >= 2 THEN -- three in a row
      UPDATE public.site_hostnames SET state = 'failed', state_since = v_now, is_main = false, probe_bad = h.probe_bad + 1, probe_good = 0, warned_at = NULL,
             reason = CASE WHEN h.provider_status = 'blocked' THEN 'blocked' WHEN p_facts ->> 'target' = 'no' THEN 'cname_wrong' WHEN p_facts ->> 'target' = 'error' THEN 'dns_error' ELSE 'probe_failed' END,
             deadline_at = v_now + interval '7 days', next_check_at = v_now + interval '5 minutes', provider_checked_at = NULL WHERE id = h.id;
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_broken');
      RETURN 'failed';
    END IF;
    UPDATE public.site_hostnames SET probe_ok_at = CASE WHEN v_probe THEN v_now ELSE probe_ok_at END,
           probe_good = CASE WHEN v_probe THEN least(h.probe_good + 1, 1000) WHEN v_probe IS FALSE THEN 0 ELSE h.probe_good END,
           probe_bad = CASE WHEN v_probe THEN 0 WHEN v_probe IS FALSE THEN h.probe_bad + 1 ELSE h.probe_bad END, next_check_at = v_now + interval '5 minutes' WHERE id = h.id;
    RETURN 'active';
  END IF;

  -- failed
  IF h.activated_at IS NOT NULL AND v_probe IS TRUE AND h.probe_good >= 5 THEN -- six in a row
    IF h.wanted_main THEN
      UPDATE public.site_hostnames SET is_main = false WHERE tenant_id = h.tenant_id AND is_main AND id <> h.id;
    END IF;
    UPDATE public.site_hostnames SET state = 'active', reason = NULL, state_since = v_now, probe_ok_at = v_now, probe_good = h.probe_good + 1, probe_bad = 0, deadline_at = NULL,
           warned_at = NULL, next_check_at = v_now + interval '5 minutes', is_main = h.wanted_main WHERE id = h.id;
    PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_broken}', true);
    PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_active');
    RETURN 'active';
  END IF;
  IF h.deadline_at <= v_now AND v_probe IS NOT TRUE THEN
    PERFORM public.site_domain_end(h.id, 'timeout', NULL);
    PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_broken,site_domain_failed}', true);
    PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_ended');
    RETURN 'removed';
  END IF;
  IF h.warned_at IS NULL AND h.deadline_at <= v_now + interval '1 day' THEN
    PERFORM public.site_domain_tell(h.tenant_id, h.id, CASE WHEN h.activated_at IS NULL THEN 'site_domain_failed' ELSE 'site_domain_broken' END);
    h.warned_at := v_now;
  END IF;
  UPDATE public.site_hostnames SET warned_at = h.warned_at, probe_ok_at = CASE WHEN v_probe THEN v_now ELSE probe_ok_at END,
         probe_good = CASE WHEN v_probe THEN h.probe_good + 1 WHEN v_probe IS FALSE THEN 0 ELSE h.probe_good END,
         next_check_at = v_now + CASE WHEN h.activated_at IS NULL THEN interval '1 hour' ELSE interval '5 minutes' END WHERE id = h.id;
  RETURN 'failed';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_observe(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_domain_observe(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- A clinic that left (TEN-12): its own domains end, the subdomain keeps its row.
CREATE FUNCTION public.site_domain_on_closed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.site_domain_end(x.id, 'clinic_closed', NULL) FROM public.site_hostnames x WHERE x.tenant_id = NEW.id AND x.kind = 'own' AND x.state <> 'removed';
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_on_closed() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER tenants_registry_site_domains AFTER UPDATE OF lifecycle_state ON public.tenants_registry FOR EACH ROW
  WHEN (OLD.lifecycle_state IS DISTINCT FROM NEW.lifecycle_state AND NEW.lifecycle_state = 'closed') EXECUTE FUNCTION public.site_domain_on_closed();--> statement-breakpoint

-- ── Console ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- What KlinikMu must do with a name: record (do it at Cloudflare and write it down), confirm (another person), look (it is broken or refused), clean
-- (take it away at Cloudflare), or nothing.
CREATE FUNCTION public.site_domain_step(h public.site_hostnames) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN h.state = 'removed' THEN CASE WHEN public.site_domain_leftover(h) AND (h.provider_id IS NULL OR h.provider_id = 'hand' OR h.provider_deleted_at IS NOT NULL OR h.provider_error LIKE 'refused%') THEN 'clean' END
    WHEN h.state = 'checking' AND h.hand_by IS NOT NULL AND h.hand_ok_by IS NULL THEN 'confirm'
    WHEN h.state = 'checking' AND (h.turnstile_ok_at IS NULL OR h.provider_id IS NULL) THEN 'record'
    WHEN h.state = 'checking' AND h.provider_error LIKE 'refused%' OR h.state = 'failed' AND (h.reason = 'blocked' OR h.activated_at IS NOT NULL) OR h.reason = 'name_taken' THEN 'look' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_domain_step(public.site_hostnames) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_domain_list(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','onboarding','support'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_guard(p_token, p_ip, 'console_domain_list');
  IF w.refusal IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = w.staff_id AND r.role = ANY (v_roles)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', coalesce(w.refusal, 'role_not_held'));
  END IF;
  v_res := jsonb_build_object('ok', true,
    'slots', (SELECT count(DISTINCT h.domain) FROM public.site_hostnames h WHERE h.kind = 'own' AND h.turnstile_slot IS NOT NULL AND (h.state <> 'removed' OR public.site_domain_leftover(h))),
    'names', (SELECT count(*) FROM public.site_hostnames h WHERE h.kind = 'own' AND h.provider_id IS NOT NULL AND h.provider_deleted_at IS NULL),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'tenant_id', h.tenant_id, 'clinic', t.legal_name, 'name', h.name, 'domain', h.domain, 'state', h.state, 'reason', h.reason,
               'main', h.is_main, 'was_active', h.activated_at IS NOT NULL, 'since', h.state_since, 'deadline', h.deadline_at, 'created_at', h.created_at, 'next_check', h.next_check_at,
               'probe_ok_at', h.probe_ok_at, 'provider', h.provider_status, 'ssl', h.provider_ssl_status, 'provider_error', h.provider_error, 'slot', h.turnstile_slot, 'turnstile_ok', h.turnstile_ok_at IS NOT NULL,
               'hand_scope', h.hand_scope, 'hand_by', a.display_name, 'hand_at', h.hand_at, 'hand_ok_by', b.display_name, 'hand_ok_at', h.hand_ok_at, 'mine', h.hand_by = w.staff_id,
               'step', public.site_domain_step(h), 'stop_note', h.stop_note)
             ORDER BY public.site_domain_step(h) IS NULL, h.state = 'removed', h.state_since, h.id)
      FROM public.site_hostnames h JOIN public.tenants t ON t.id = h.tenant_id
      LEFT JOIN public.vendor_staff a ON a.id = h.hand_by LEFT JOIN public.vendor_staff b ON b.id = h.hand_ok_by
     WHERE h.kind = 'own' AND (h.state <> 'removed' OR public.site_domain_leftover(h) OR h.removed_at > clock_timestamp() - interval '30 days')), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_domain_list(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_domain_list(text, text) TO clinic_vendor;--> statement-breakpoint

-- record: this person did it at Cloudflare; p_scope 'all' = custom hostname, certificate and Turnstile, 'turnstile' = only the widget (Cloudflare is called by
-- the worker). confirm: another person looked there and agrees; only then it counts. undo: it was not right. retry: look again now. clean: taken away at
-- Cloudflare after the end. stop: ends the domain, with a reason.
CREATE FUNCTION public.vendor_console_domain_step(p_token text, p_ip text, p_id uuid, p_step text, p_scope text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  h public.site_hostnames;
  v_roles text[] := CASE WHEN p_step = 'stop' THEN ARRAY['platform_owner','support'] ELSE ARRAY['platform_owner','onboarding','support'] END;
  v_action text := 'domain_' || CASE WHEN p_step IN ('record','confirm','undo','retry','clean','stop') THEN p_step ELSE 'retry' END;
  v_tenant uuid := (SELECT x.tenant_id FROM public.site_hostnames x WHERE x.id = p_id AND x.kind = 'own');
  v_why text;
  v_now timestamptz;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND v_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO h FROM public.site_hostnames x WHERE x.id = p_id AND x.kind = 'own' FOR UPDATE;
  v_now := clock_timestamp();
  v_why := CASE
    WHEN h.id IS NULL THEN 'not_found'
    WHEN p_step IS NULL OR p_step NOT IN ('record','confirm','undo','retry','clean','stop') OR p_step = 'record' AND (p_scope IS NULL OR p_scope NOT IN ('all','turnstile'))
      OR p_step = 'stop' AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN 'invalid_input'
    WHEN p_step = 'record' AND (h.state <> 'checking' OR h.hand_by IS NOT NULL AND h.hand_ok_by IS NULL OR h.turnstile_ok_at IS NOT NULL AND h.provider_id IS NOT NULL) THEN 'domain_moved'
    WHEN p_step IN ('confirm','undo') AND (h.state <> 'checking' OR h.hand_by IS NULL OR h.hand_ok_by IS NOT NULL) THEN 'domain_moved'
    WHEN p_step = 'confirm' AND h.hand_by = w.staff_id THEN 'domain_same_person'
    WHEN p_step = 'retry' AND h.state = 'removed' AND NOT public.site_domain_leftover(h) THEN 'domain_moved'
    WHEN p_step = 'clean' AND public.site_domain_step(h) IS DISTINCT FROM 'clean' THEN 'domain_moved'
    WHEN p_step = 'stop' AND h.state = 'removed' THEN 'domain_moved' END;
  IF v_why IS NULL THEN
    CASE p_step
      WHEN 'record' THEN
        UPDATE public.site_hostnames SET hand_scope = p_scope, hand_by = w.staff_id, hand_at = v_now, hand_ok_by = NULL, hand_ok_at = NULL WHERE id = h.id;
      WHEN 'undo' THEN
        UPDATE public.site_hostnames SET hand_scope = NULL, hand_by = NULL, hand_at = NULL WHERE id = h.id;
      WHEN 'confirm' THEN
        UPDATE public.site_hostnames SET hand_ok_by = w.staff_id, hand_ok_at = v_now, next_check_at = v_now,
               provider_id = CASE WHEN h.hand_scope = 'all' THEN coalesce(h.provider_id, 'hand') ELSE h.provider_id END,
               provider_status = CASE WHEN h.hand_scope = 'all' THEN 'active' ELSE h.provider_status END,
               provider_ssl_status = CASE WHEN h.hand_scope = 'all' THEN 'active' ELSE h.provider_ssl_status END,
               provider_checked_at = CASE WHEN h.hand_scope = 'all' THEN v_now ELSE h.provider_checked_at END,
               provider_error = CASE WHEN h.hand_scope = 'all' THEN NULL ELSE h.provider_error END WHERE id = h.id;
        -- the widget knows the domain, so its other name needs no second step there
        UPDATE public.site_hostnames SET turnstile_ok_at = v_now, next_check_at = CASE WHEN state = 'checking' THEN v_now ELSE next_check_at END
         WHERE kind = 'own' AND tenant_id = h.tenant_id AND domain = h.domain AND state <> 'removed' AND proof_seen_at IS NOT NULL AND turnstile_ok_at IS NULL;
      WHEN 'retry' THEN
        UPDATE public.site_hostnames SET next_check_at = v_now, provider_checked_at = NULL, provider_error = NULL,
               state = CASE WHEN h.state = 'failed' AND h.activated_at IS NULL THEN 'checking' ELSE h.state END,
               state_since = CASE WHEN h.state = 'failed' AND h.activated_at IS NULL THEN v_now ELSE h.state_since END,
               deadline_at = CASE WHEN h.state = 'failed' AND h.activated_at IS NULL THEN v_now + interval '7 days' ELSE h.deadline_at END WHERE id = h.id;
      WHEN 'clean' THEN
        UPDATE public.site_hostnames SET cleaned_at = v_now, provider_deleted_at = CASE WHEN provider_id IS NOT NULL THEN coalesce(provider_deleted_at, v_now) END, next_check_at = NULL WHERE id = h.id;
      WHEN 'stop' THEN
        UPDATE public.site_hostnames SET stop_note = btrim(p_reason) WHERE id = h.id;
        PERFORM public.site_domain_end(h.id, 'stopped', NULL);
        PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_broken,site_domain_failed}', true);
        PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_ended');
    END CASE;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, h.tenant_id, h.id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT'
                            WHEN 'domain_same_person' THEN 'ERR_FORBIDDEN' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_domain_step(text, text, uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_domain_step(text, text, uuid, text, text, text) TO clinic_vendor;
