-- 0399_platform_notices: v-run
-- VENDOR-PLAN item 7: one register of incidents (gangguan), planned maintenance (pemeliharaan) and announcements (pengumuman), written by
-- KlinikMu and shown as one line in the clinic app while it is open. Nothing is sent. A published text never changes: news is added as a
-- dated update, a mistake is withdrawn. For an incident with personal data the vendor records when it knew and when the clinics were told.
CREATE TABLE public.platform_notices (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  command_key text NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  audience text NOT NULL,
  parts text[] DEFAULT '{}'::text[] NOT NULL,
  starts_at timestamp with time zone NOT NULL,
  ends_at timestamp with time zone,
  state text DEFAULT 'draft' NOT NULL,
  version integer DEFAULT 1 NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  published_by uuid,
  published_at timestamp with time zone,
  closed_at timestamp with time zone,
  personal_data boolean,
  known_at timestamp with time zone,
  told_at timestamp with time zone,
  told_how text,
  told_to text,
  CONSTRAINT platform_notices_command_key UNIQUE (command_key),
  CONSTRAINT platform_notices_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' and kind in ('incident','maintenance','announcement')
    and length(btrim(title)) between 3 and 120 and length(btrim(body)) between 10 and 1000 and audience in ('all','chosen')
    and parts <@ array['app','sign_in','payment','whatsapp','satusehat','booking','report','print']::text[]
    and (ends_at is null or ends_at > starts_at) and (kind = 'incident' or ends_at is not null)
    and (state in ('draft','done','withdrawn') or kind = 'incident' and state in ('investigating','identified','monitoring')
      or kind = 'maintenance' and state in ('scheduled','running') or kind = 'announcement' and state = 'published')
    and (published_at is null) = (published_by is null) and (state <> 'draft' or published_at is null)
    and (state in ('draft','withdrawn') or published_at is not null) and (state in ('done','withdrawn')) = (closed_at is not null) and version > 0),
  CONSTRAINT platform_notices_data_check CHECK ((kind = 'incident' or personal_data is null)
    and (personal_data is true or known_at is null and told_at is null) and (personal_data is not true or known_at is not null)
    and (told_at is null) = (told_how is null) and (told_at is null) = (told_to is null) and (told_at is null or told_at >= known_at)
    and (told_how is null or told_how in ('whatsapp','telepon','email','surat')) and (told_to is null or length(btrim(told_to)) between 3 and 200))
);--> statement-breakpoint
CREATE TABLE public.platform_notice_clinics (
  notice_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  CONSTRAINT platform_notice_clinics_pkey PRIMARY KEY (notice_id, tenant_id)
);--> statement-breakpoint
-- `internal`: a line for KlinikMu only (the personal-data record); it is never shown to a clinic.
CREATE TABLE public.platform_notice_updates (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  notice_id uuid NOT NULL,
  at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  staff_id uuid NOT NULL,
  state text NOT NULL,
  body text,
  ends_at timestamp with time zone,
  internal boolean DEFAULT false NOT NULL,
  record jsonb,
  CONSTRAINT platform_notice_updates_check CHECK (state ~ '^[a-z_]{4,20}$' and (body is null or length(btrim(body)) between 3 and 1000)
    and (record is null or jsonb_typeof(record) = 'object') and internal = (record is not null))
);--> statement-breakpoint
ALTER TABLE public.platform_notices ADD CONSTRAINT platform_notices_created_by_fk FOREIGN KEY (created_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_notices ADD CONSTRAINT platform_notices_published_by_fk FOREIGN KEY (published_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_notice_clinics ADD CONSTRAINT platform_notice_clinics_notice_fk FOREIGN KEY (notice_id) REFERENCES public.platform_notices(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_notice_clinics ADD CONSTRAINT platform_notice_clinics_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants_registry(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_notice_updates ADD CONSTRAINT platform_notice_updates_notice_fk FOREIGN KEY (notice_id) REFERENCES public.platform_notices(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_notice_updates ADD CONSTRAINT platform_notice_updates_staff_fk FOREIGN KEY (staff_id) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX platform_notices_open_idx ON public.platform_notices USING btree (published_at) WHERE published_at is not null and closed_at is null;--> statement-breakpoint
CREATE INDEX platform_notice_clinics_tenant_idx ON public.platform_notice_clinics USING btree (tenant_id);--> statement-breakpoint
CREATE INDEX platform_notice_updates_notice_idx ON public.platform_notice_updates USING btree (notice_id, at);--> statement-breakpoint
ALTER TABLE public.platform_notices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.platform_notice_clinics ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.platform_notice_updates ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.platform_notices', 'platform', 'vendor', '{}', 'vendor_console_notice_save / _update / _incident (platform owner, support)', 'none'),
  ('public.platform_notice_clinics', 'platform', 'vendor', '{}', 'vendor_console_notice_save (platform owner, support)', 'none'),
  ('public.platform_notice_updates', 'platform', 'vendor', '{}', 'vendor_console_notice_update / _incident (append-only)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES
  ('public.platform_notices', 'never'), ('public.platform_notice_clinics', 'never'), ('public.platform_notice_updates', 'never');--> statement-breakpoint

CREATE FUNCTION public.platform_notice_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'platform_notice_updates' OR TG_TABLE_NAME = 'platform_notices' AND TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'platform notice history is never changed or deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'platform_notice_clinics' THEN
    IF TG_OP <> 'INSERT' AND EXISTS (SELECT 1 FROM public.platform_notices n WHERE n.id = OLD.notice_id AND n.state <> 'draft')
       OR TG_OP <> 'DELETE' AND EXISTS (SELECT 1 FROM public.platform_notices n WHERE n.id = NEW.notice_id AND n.state <> 'draft') THEN
      RAISE EXCEPTION 'the clinics of a published notice are fixed' USING ERRCODE = '42501';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF OLD.state <> 'draft' AND (NEW.kind, NEW.title, NEW.body, NEW.audience, NEW.parts, NEW.starts_at, NEW.published_by, NEW.published_at)
       IS DISTINCT FROM (OLD.kind, OLD.title, OLD.body, OLD.audience, OLD.parts, OLD.starts_at, OLD.published_by, OLD.published_at)
     OR OLD.closed_at IS NOT NULL AND (NEW.state, NEW.ends_at, NEW.closed_at) IS DISTINCT FROM (OLD.state, OLD.ends_at, OLD.closed_at)
     OR (NEW.id, NEW.command_key, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.command_key, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a published notice is fixed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_notice_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER platform_notices_guard BEFORE UPDATE OR DELETE ON public.platform_notices FOR EACH ROW EXECUTE FUNCTION public.platform_notice_guard();--> statement-breakpoint
CREATE TRIGGER platform_notice_clinics_guard BEFORE INSERT OR UPDATE OR DELETE ON public.platform_notice_clinics FOR EACH ROW EXECUTE FUNCTION public.platform_notice_guard();--> statement-breakpoint
CREATE TRIGGER platform_notice_updates_guard BEFORE UPDATE OR DELETE ON public.platform_notice_updates FOR EACH ROW EXECUTE FUNCTION public.platform_notice_guard();--> statement-breakpoint

-- One notice as the console shows it. The personal-data record only for those who work on it or audit it (`p_data`).
CREATE FUNCTION public.platform_notice_json(n public.platform_notices, p_data boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'audience', n.audience, 'parts', to_jsonb(n.parts), 'starts_at', n.starts_at,
    'ends_at', n.ends_at, 'state', n.state, 'version', n.version, 'created_at', n.created_at, 'published_at', n.published_at, 'closed_at', n.closed_at,
    'created_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = n.created_by),
    'published_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = n.published_by),
    'clinics', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.tenant_id, 'name', t.legal_name) ORDER BY t.legal_name, c.tenant_id)
                 FROM public.platform_notice_clinics c LEFT JOIN public.tenants t ON t.id = c.tenant_id WHERE c.notice_id = n.id), '[]'::jsonb))
    || CASE WHEN p_data THEN jsonb_build_object('personal_data', n.personal_data, 'known_at', n.known_at, 'told_at', n.told_at, 'told_how', n.told_how, 'told_to', n.told_to) ELSE '{}'::jsonb END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_notice_json(public.platform_notices, boolean) FROM PUBLIC;--> statement-breakpoint

-- The register: open ones first, then the newest. A draft only for the two roles that write.
CREATE FUNCTION public.vendor_console_notices(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_writes boolean;
  v_data boolean;
  v_res jsonb;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'notices_read');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_writes := EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = g.staff_id AND r.role IN ('platform_owner','support'));
  v_data := v_writes OR EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = g.staff_id AND r.role = 'vendor_auditor');
  v_res := jsonb_build_object('ok', true, 'rows', coalesce((SELECT jsonb_agg(public.platform_notice_json(n, v_data) ORDER BY n.closed_at IS NOT NULL, coalesce(n.published_at, n.created_at) DESC, n.id)
    FROM (SELECT x.* FROM public.platform_notices x WHERE v_writes OR x.published_at IS NOT NULL ORDER BY x.closed_at IS NOT NULL, coalesce(x.published_at, x.created_at) DESC, x.id LIMIT 200) n), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_notices(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_notices(text, text) TO clinic_vendor;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_notice(p_token text, p_ip text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  n public.platform_notices;
  v_all text[] := ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'];
  v_writes boolean;
  v_data boolean;
  v_res jsonb;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'notice_read');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_writes := EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = g.staff_id AND r.role IN ('platform_owner','support'));
  v_data := v_writes OR EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = g.staff_id AND r.role = 'vendor_auditor');
  SELECT * INTO n FROM public.platform_notices x WHERE x.id = p_id AND (v_writes OR x.published_at IS NOT NULL);
  IF n.id IS NULL THEN
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_all, interval '12 hours');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
  END IF;
  v_res := jsonb_build_object('ok', true, 'notice', public.platform_notice_json(n, v_data),
    'updates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'at', u.at, 'by', s.display_name, 'state', u.state, 'body', u.body, 'ends_at', u.ends_at, 'record', u.record) ORDER BY u.at DESC, u.id DESC)
      FROM public.platform_notice_updates u JOIN public.vendor_staff s ON s.id = u.staff_id WHERE u.notice_id = n.id AND (v_data OR NOT u.internal)), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_all, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_notice(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_notice(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- No control, zero-width or text-direction character in a text that a clinic reads.
CREATE FUNCTION public.platform_notice_text(p text, p_min integer, p_max integer) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(length(btrim(p)) BETWEEN p_min AND p_max AND translate(p, E'\n\r\t', '') !~ '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]', false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_notice_text(text, integer, integer) FROM PUBLIC;--> statement-breakpoint

-- A draft: made (p_id null; the same key twice is one draft) or changed (p_version = the version the form showed).
CREATE FUNCTION public.vendor_console_notice_save(p_token text, p_ip text, p_id uuid, p_key text, p_version integer, p_kind text, p_title text, p_body text,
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
      VALUES (p_key, p_kind, btrim(p_title), btrim(p_body), p_audience, v_parts, p_starts, p_ends, w.staff_id) ON CONFLICT (command_key) DO NOTHING RETURNING * INTO n;
      IF n.id IS NULL THEN
        SELECT * INTO n FROM public.platform_notices x WHERE x.command_key = p_key AND x.created_by = w.staff_id;
        IF n.id IS NULL OR (n.kind, n.title, n.body, n.audience) IS DISTINCT FROM (p_kind, btrim(p_title), btrim(p_body), p_audience) THEN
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
        UPDATE public.platform_notices SET kind = p_kind, title = btrim(p_title), body = btrim(p_body), audience = p_audience, parts = v_parts, starts_at = p_starts, ends_at = p_ends,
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
REVOKE ALL ON FUNCTION public.vendor_console_notice_save(text, text, uuid, text, integer, text, text, text, text, uuid[], text[], timestamptz, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_notice_save(text, text, uuid, text, integer, text, text, text, text, uuid[], text[], timestamptz, timestamptz) TO clinic_vendor;--> statement-breakpoint

-- Publishing, news, the end, or withdrawing. A notice to every clinic is published by a platform owner only.
CREATE FUNCTION public.vendor_console_notice_update(p_token text, p_ip text, p_id uuid, p_version integer, p_state text, p_body text, p_ends timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  n public.platform_notices;
  v_roles text[] := ARRAY['platform_owner','support'];
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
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
    WHEN n.state = 'draft' AND p_state <> 'withdrawn' AND n.audience = 'all' AND w.role <> 'platform_owner' THEN 'publish_all_owner_only'
    WHEN v_body IS NULL AND n.state <> 'draft' OR v_body IS NOT NULL AND NOT public.platform_notice_text(v_body, 3, 1000) THEN 'invalid_notice_update'
    WHEN p_ends IS NOT NULL AND (p_ends <= v_now OR p_ends <= n.starts_at OR p_state IN ('done','withdrawn'))
      OR n.state = 'draft' AND p_state <> 'withdrawn' AND coalesce(p_ends, n.ends_at) <= v_now THEN 'invalid_notice_end' END;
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
REVOKE ALL ON FUNCTION public.vendor_console_notice_update(text, text, uuid, integer, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_notice_update(text, text, uuid, integer, text, text, timestamptz) TO clinic_vendor;--> statement-breakpoint

-- Does the incident touch personal data, since when did we know, when, how and to whom was the clinic told. Records facts; it decides nothing
-- about the law. Also after the incident is over (the clock does not stop with the repair).
CREATE FUNCTION public.vendor_console_notice_incident(p_token text, p_ip text, p_id uuid, p_version integer, p_personal boolean, p_known timestamptz, p_told timestamptz,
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
    WHEN n.kind <> 'incident' OR n.state = 'draft' THEN 'notice_not_a_step'
    WHEN p_personal IS NULL OR NOT p_personal AND (p_known IS NOT NULL OR p_told IS NOT NULL OR p_how IS NOT NULL OR p_to IS NOT NULL) THEN 'invalid_input'
    WHEN p_personal AND (p_known IS NULL OR p_known > v_now) THEN 'invalid_notice_known'
    WHEN (p_told IS NULL) <> (p_how IS NULL) OR (p_told IS NULL) <> (p_to IS NULL) OR p_told < p_known OR p_told > v_now
      OR p_how NOT IN ('whatsapp','telepon','email','surat') OR p_to IS NOT NULL AND NOT public.platform_notice_text(p_to, 3, 200) THEN 'invalid_notice_told' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'notice_incident', NULL, p_id, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE WHEN v_bad = 'not_found' THEN 'ERR_NOT_FOUND' WHEN v_bad LIKE 'invalid%' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.platform_notices SET personal_data = p_personal, known_at = p_known, told_at = p_told, told_how = p_how, told_to = btrim(p_to), version = version + 1 WHERE id = n.id;
  INSERT INTO public.platform_notice_updates (notice_id, at, staff_id, state, internal, record)
  VALUES (n.id, v_now, w.staff_id, n.state, true, jsonb_build_object('personal_data', p_personal, 'known_at', p_known, 'told_at', p_told, 'told_how', p_how, 'told_to', btrim(p_to)));
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'notice_incident', NULL, n.id, 'success', CASE WHEN p_personal THEN 'personal_data_yes' ELSE 'personal_data_no' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'version', n.version + 1);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_notice_incident(text, text, uuid, integer, boolean, timestamptz, timestamptz, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_notice_incident(text, text, uuid, integer, boolean, timestamptz, timestamptz, text, text) TO clinic_vendor;--> statement-breakpoint

-- What the signed-in clinic reads now: published, open, for every clinic or for this one. An announcement and a planned maintenance end by
-- themselves at their end; an incident and a running maintenance stay until KlinikMu closes them. No name, no other clinic, no internal line.
CREATE FUNCTION public.platform_notices_open() RETURNS TABLE (id uuid, kind text, title text, body text, parts text[], state text, starts_at timestamptz, ends_at timestamptz, news text, news_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT n.id, n.kind, n.title, n.body, n.parts, n.state, n.starts_at, n.ends_at, u.body, u.at
    FROM public.platform_notices n
    LEFT JOIN LATERAL (SELECT x.body, x.at FROM public.platform_notice_updates x WHERE x.notice_id = n.id AND NOT x.internal AND x.body IS NOT NULL ORDER BY x.at DESC, x.id DESC LIMIT 1) u ON true
   WHERE public.app_tenant_id() IS NOT NULL AND n.published_at IS NOT NULL AND n.closed_at IS NULL
     AND (n.audience = 'all' OR EXISTS (SELECT 1 FROM public.platform_notice_clinics c WHERE c.notice_id = n.id AND c.tenant_id = public.app_tenant_id()))
     AND (n.kind = 'incident' OR n.state = 'running' OR n.ends_at > now())
     AND (n.kind <> 'announcement' OR n.starts_at <= now())
   ORDER BY array_position(ARRAY['incident','maintenance','announcement'], n.kind), n.published_at DESC, n.id
   LIMIT 5
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_notices_open() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.platform_notices_open() TO clinic_app;
