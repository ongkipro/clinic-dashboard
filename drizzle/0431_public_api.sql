-- 0431_public_api: c-api
-- Public API of a clinic for its own website (CLINIC-SITE.md 9, API-6 reopened by the owner on 25 December 2026). REVIEW_REQUIRED (tenancy, vendor access, access keys).
-- Off for every clinic until KlinikMu switches the flag public_api on (0429). Then Owner or Admin Pusat makes a key; it is shown once and only its SHA-256 is
-- kept here. Two kinds: a browser key reads what the clinic published, a server key may also send a booking through the functions of our own form
-- (0137): no function here reads or writes a patient, a price or a booking of its own.
-- public_api_access: the addresses KlinikMu entered in our Cloudflare widget, without which no key may write (the human check would refuse there anyway).
-- public_api_counts: calls per minute, by hashed bucket names; old minutes are removed on the way. public_api_bookings: one row per Idempotency-Key, hashes only.
CREATE FUNCTION public.public_api_origins_ok(p_origins text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_origins IS NOT NULL AND cardinality(p_origins) <= 5 AND array_position(p_origins, NULL) IS NULL
    AND cardinality(p_origins) = (SELECT count(DISTINCT o) FROM unnest(p_origins) o)
    AND NOT EXISTS (SELECT 1 FROM unnest(p_origins) o WHERE length(o) > 200 OR o ~ ':443$'
                     OR o !~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])(:[1-9][0-9]{1,4})?$')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_origins_ok(text[]) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.public_api_hosts_ok(p_hosts text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_hosts IS NOT NULL AND cardinality(p_hosts) BETWEEN 1 AND 5 AND array_position(p_hosts, NULL) IS NULL
    AND NOT EXISTS (SELECT 1 FROM unnest(p_hosts) n WHERE length(n) > 190 OR n !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_hosts_ok(text[]) FROM PUBLIC;--> statement-breakpoint

CREATE TABLE public.public_api_access (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE restrict,
  human_hosts text[] NOT NULL,
  human_slot integer NOT NULL,
  human_by uuid NOT NULL REFERENCES public.vendor_staff(id) ON DELETE restrict,
  human_at timestamptz NOT NULL,
  CONSTRAINT public_api_access_hosts_check CHECK (public.public_api_hosts_ok(human_hosts)),
  CONSTRAINT public_api_access_slot_check CHECK (human_slot BETWEEN 1 AND 20)
);--> statement-breakpoint

CREATE TABLE public.public_api_keys (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE restrict,
  kind text NOT NULL,
  name text NOT NULL,
  hint text NOT NULL,
  key_sha256 text NOT NULL,
  scopes text[] NOT NULL,
  origins text[] NOT NULL,
  expires_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_used_on date,
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  withdrawn_by_vendor uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  withdrawn_note text,
  CONSTRAINT public_api_keys_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT public_api_keys_sha_key UNIQUE (key_sha256),
  CONSTRAINT public_api_keys_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT public_api_keys_withdrawn_by_fk FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT public_api_keys_name_check CHECK (length(btrim(name)) BETWEEN 2 AND 60 AND name !~ '[[:cntrl:]]'),
  CONSTRAINT public_api_keys_secret_check CHECK (hint ~ '^[A-Za-z0-9_-]{8}$' AND key_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT public_api_keys_scope_check CHECK (scopes <@ ARRAY['site:read','slots:read','bookings:write'] AND cardinality(scopes) BETWEEN 1 AND 3 AND array_position(scopes, NULL) IS NULL),
  CONSTRAINT public_api_keys_origin_check CHECK (public.public_api_origins_ok(origins)),
  -- A key that anybody can read out of a web page never writes, and works only on the pages it was made for.
  CONSTRAINT public_api_keys_kind_check CHECK (kind = 'server' OR (kind = 'browser' AND NOT ('bookings:write' = ANY (scopes)) AND cardinality(origins) > 0)),
  CONSTRAINT public_api_keys_write_check CHECK (NOT ('bookings:write' = ANY (scopes)) OR cardinality(origins) > 0),
  CONSTRAINT public_api_keys_end_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '367 days'),
  CONSTRAINT public_api_keys_withdrawn_check CHECK ((withdrawn_at IS NULL) = (num_nonnulls(withdrawn_by, withdrawn_by_vendor) = 0) AND num_nonnulls(withdrawn_by, withdrawn_by_vendor) <= 1
    AND (withdrawn_note IS NULL OR withdrawn_at IS NOT NULL AND length(btrim(withdrawn_note)) BETWEEN 3 AND 300))
);--> statement-breakpoint
CREATE INDEX public_api_keys_tenant_idx ON public.public_api_keys (tenant_id, created_at);--> statement-breakpoint

CREATE TABLE public.public_api_counts (
  bucket text NOT NULL,
  minute timestamptz NOT NULL,
  n integer NOT NULL,
  CONSTRAINT public_api_counts_pkey PRIMARY KEY (bucket, minute),
  CONSTRAINT public_api_counts_bucket_check CHECK (bucket ~ '^[0-9a-f]{64}$' AND n > 0)
);--> statement-breakpoint
CREATE INDEX public_api_counts_minute_idx ON public.public_api_counts (minute);--> statement-breakpoint

CREATE TABLE public.public_api_bookings (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  tenant_id uuid NOT NULL,
  key_id uuid NOT NULL,
  call text NOT NULL,
  idem_sha256 text NOT NULL,
  body_hmac text NOT NULL,
  intent_hash text NOT NULL,
  privacy_version integer,
  answer jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT public_api_bookings_key_fk FOREIGN KEY (tenant_id, key_id) REFERENCES public.public_api_keys(tenant_id, id) ON DELETE restrict,
  CONSTRAINT public_api_bookings_once_key UNIQUE (key_id, call, idem_sha256),
  CONSTRAINT public_api_bookings_call_check CHECK (call IN ('request','code','confirm') AND (call = 'request') = (privacy_version IS NOT NULL)),
  CONSTRAINT public_api_bookings_hash_check CHECK (idem_sha256 ~ '^[0-9a-f]{64}$' AND body_hmac ~ '^[0-9a-f]{64}$' AND intent_hash ~ '^[0-9a-f]{64}$'),
  -- What a repeat is answered with. A name, a number or a code cannot be stored here.
  CONSTRAINT public_api_bookings_answer_check CHECK (answer IS NULL OR jsonb_typeof(answer) = 'object' AND length(answer::text) <= 600
    AND answer - ARRAY['state','reason','expiresAt','startsAt','endsAt','holdUntil','reference','attemptsRemaining'] = '{}'::jsonb)
);--> statement-breakpoint
CREATE INDEX public_api_bookings_intent_idx ON public.public_api_bookings (key_id, intent_hash) WHERE call = 'request';--> statement-breakpoint

ALTER TABLE public.public_api_access ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.public_api_keys ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.public_api_counts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.public_api_bookings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.public_api_access, public.public_api_keys, public.public_api_counts, public.public_api_bookings FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.public_api_access', 'platform', 'public-api', '{}', 'vendor_console_api_human (src/modules/public-api)', 'none'),
  ('public.public_api_keys', 'tenant-shared', 'public-api', '{owner,admin_pusat}', 'public_api_key_make, public_api_key_withdraw, vendor_console_api_withdraw, public_api_open (src/modules/public-api)', 'none (tenant-wide)'),
  ('public.public_api_counts', 'platform', 'public-api', '{}', 'public_api_count (src/modules/public-api)', 'none'),
  ('public.public_api_bookings', 'platform', 'public-api', '{}', 'public_api_claim, public_api_answer (src/modules/public-api)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES
  ('public.public_api_access', 'never'), ('public.public_api_keys', 'never'), ('public.public_api_counts', 'never'), ('public.public_api_bookings', 'never');--> statement-breakpoint

-- A key is never deleted and never widened: afterwards only its last use and its end may be written, the end once.
CREATE FUNCTION public.public_api_keys_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.withdrawn_at IS NOT NULL
     OR (NEW.id, NEW.tenant_id, NEW.kind, NEW.name, NEW.hint, NEW.key_sha256, NEW.scopes, NEW.origins, NEW.expires_at, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.kind, OLD.name, OLD.hint, OLD.key_sha256, OLD.scopes, OLD.origins, OLD.expires_at, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'ERR_IMMUTABLE: an access key keeps its rights; withdraw it and make another' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_keys_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER public_api_keys_guard BEFORE UPDATE OR DELETE ON public.public_api_keys FOR EACH ROW EXECUTE FUNCTION public.public_api_keys_guard();--> statement-breakpoint
ALTER TABLE public.public_api_keys ENABLE ALWAYS TRIGGER public_api_keys_guard;--> statement-breakpoint
CREATE TRIGGER public_api_keys_no_truncate BEFORE TRUNCATE ON public.public_api_keys FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.public_api_keys ENABLE ALWAYS TRIGGER public_api_keys_no_truncate;--> statement-breakpoint

-- Is the page of this origin entered in our widget? The widget covers a name and everything under it.
CREATE FUNCTION public.public_api_human_covers(p_tenant uuid, p_origins text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.public_api_access a, unnest(a.human_hosts) n, unnest(p_origins) o
                  WHERE a.tenant_id = p_tenant AND right('.' || regexp_replace(o, '^https://([^:]+).*$', '\1'), length(n) + 1) = '.' || n)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_human_covers(uuid, text[]) FROM PUBLIC;--> statement-breakpoint

-- ── The clinic ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.public_api_view() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat'], NULL);
  RETURN jsonb_build_object(
    'on', public.feature_flag_on('public_api'),
    'humanHosts', coalesce((SELECT to_jsonb(x.human_hosts) FROM public.public_api_access x WHERE x.tenant_id = a.tenant_id), '[]'::jsonb),
    'keys', coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'name', k.name, 'hint', k.hint, 'scopes', k.scopes, 'origins', k.origins,
               'expiresAt', k.expires_at, 'createdAt', k.created_at, 'createdBy', s.display_name, 'lastUsedOn', k.last_used_on, 'withdrawnAt', k.withdrawn_at,
               'byVendor', k.withdrawn_by_vendor IS NOT NULL, 'note', k.withdrawn_note,
               'state', CASE WHEN k.withdrawn_at IS NOT NULL THEN 'withdrawn' WHEN k.expires_at <= clock_timestamp() THEN 'ended' ELSE 'live' END)
             ORDER BY k.withdrawn_at IS NOT NULL, k.created_at DESC)
      FROM public.public_api_keys k JOIN public.staff s ON s.tenant_id = k.tenant_id AND s.id = k.created_by WHERE k.tenant_id = a.tenant_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_view() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_api_view() TO clinic_app;--> statement-breakpoint

-- The caller made the secret and keeps it: only its hash and first characters arrive. p_until: the last day it works, by Jakarta time.
CREATE FUNCTION public.public_api_key_make(p_kind text, p_name text, p_scopes text[], p_origins text[], p_until date, p_sha text, p_hint text) RETURNS uuid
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
  IF 'bookings:write' = ANY (coalesce(p_scopes, '{}')) AND NOT public.public_api_human_covers(a.tenant_id, p_origins) THEN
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
REVOKE ALL ON FUNCTION public.public_api_key_make(text, text, text[], text[], date, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_api_key_make(text, text, text[], text[], date, text, text) TO clinic_app;--> statement-breakpoint

-- Works also while the flag is off or the clinic is closing: taking access away is never blocked. false = it was withdrawn before.
CREATE FUNCTION public.public_api_key_withdraw(p_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat'], NULL);
  UPDATE public.public_api_keys SET withdrawn_at = clock_timestamp(), withdrawn_by = a.staff_id WHERE tenant_id = a.tenant_id AND id = p_id AND withdrawn_at IS NULL;
  IF FOUND THEN
    PERFORM public.audit_append('settings_change', 'public_api_key', p_id, 'success', 'public_api_key_withdrawn');
    RETURN true;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.public_api_keys k WHERE k.tenant_id = a.tenant_id AND k.id = p_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: key' USING ERRCODE = 'P0002';
  END IF;
  RETURN false;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_key_withdraw(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_api_key_withdraw(uuid) TO clinic_app;--> statement-breakpoint

-- ── The API, unbound: the key alone names the clinic ───────────────────────────────────────────────────────────────────────────────
-- unknown: no such key, withdrawn or ended (one answer for all three). off: the flag. Whether the site can be shown decides public_site_by_slug afterwards.
CREATE FUNCTION public.public_api_open(p_sha text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k public.public_api_keys;
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now AT TIME ZONE 'Asia/Jakarta')::date;
  v_slug text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the public API runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO k FROM public.public_api_keys x WHERE x.key_sha256 = p_sha;
  IF NOT FOUND OR k.withdrawn_at IS NOT NULL OR k.expires_at <= v_now THEN
    RETURN jsonb_build_object('state', 'unknown');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_feature_flags f WHERE f.tenant_id = k.tenant_id AND f.flag_key = 'public_api' AND f.enabled) THEN
    RETURN jsonb_build_object('state', 'off');
  END IF;
  SELECT s.slug INTO v_slug FROM public.public_sites s WHERE s.tenant_id = k.tenant_id;
  IF v_slug IS NULL THEN
    RETURN jsonb_build_object('state', 'unknown');
  END IF;
  IF k.last_used_on IS DISTINCT FROM v_today THEN
    UPDATE public.public_api_keys SET last_used_on = v_today WHERE id = k.id AND withdrawn_at IS NULL;
  END IF;
  RETURN jsonb_build_object('state', 'ok', 'id', k.id, 'kind', k.kind, 'scopes', k.scopes, 'origins', k.origins, 'slug', v_slug,
    'main', coalesce((SELECT jsonb_build_object('kind', h.kind, 'name', h.name) FROM public.site_hostnames h WHERE h.tenant_id = k.tenant_id AND h.is_main),
                     jsonb_build_object('kind', 'sub', 'name', v_slug)),
    'humanSlot', CASE WHEN public.public_api_human_covers(k.tenant_id, k.origins) THEN (SELECT a.human_slot FROM public.public_api_access a WHERE a.tenant_id = k.tenant_id) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_open(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_api_open(text) TO clinic_app;--> statement-breakpoint

-- Calls of this minute in a bucket, after adding p_add (0 = only look).
CREATE FUNCTION public.public_api_count(p_bucket text, p_add integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_minute timestamptz := date_trunc('minute', clock_timestamp());
  v_n integer;
BEGIN
  IF p_add = 0 THEN
    RETURN coalesce((SELECT c.n FROM public.public_api_counts c WHERE c.bucket = p_bucket AND c.minute = v_minute), 0);
  END IF;
  INSERT INTO public.public_api_counts AS c (bucket, minute, n) VALUES (p_bucket, v_minute, 1)
  ON CONFLICT (bucket, minute) DO UPDATE SET n = c.n + 1 RETURNING c.n INTO v_n;
  IF v_n = 1 THEN
    DELETE FROM public.public_api_counts d WHERE d.ctid = ANY (ARRAY(
      SELECT o.ctid FROM public.public_api_counts o WHERE o.minute < v_minute - interval '5 minutes' ORDER BY o.minute LIMIT 50 FOR UPDATE SKIP LOCKED));
  END IF;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_count(text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_api_count(text, integer) TO clinic_app;--> statement-breakpoint

-- One Idempotency-Key, one run. new: go on. done: the answer of the first run. busy: the first run has not answered. conflict: the same key with another
-- body. gone: a code or a confirmation for a booking request that this key did not make, or made more than 30 minutes ago.
CREATE FUNCTION public.public_api_claim(p_key uuid, p_call text, p_idem text, p_body text, p_intent text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := (SELECT k.tenant_id FROM public.public_api_keys k WHERE k.id = p_key AND k.withdrawn_at IS NULL AND 'bookings:write' = ANY (k.scopes));
  b public.public_api_bookings;
  v_id uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public API booking' USING ERRCODE = '42501';
  END IF;
  IF p_call = 'request' OR EXISTS (SELECT 1 FROM public.public_api_bookings r WHERE r.key_id = p_key AND r.call = 'request' AND r.intent_hash = p_intent
                                      AND r.answer->>'state' = 'otp_sent' AND r.created_at > clock_timestamp() - interval '30 minutes') THEN
    INSERT INTO public.public_api_bookings (tenant_id, key_id, call, idem_sha256, body_hmac, intent_hash, privacy_version)
    VALUES (v_tenant, p_key, p_call, p_idem, p_body, p_intent, p_version) ON CONFLICT (key_id, call, idem_sha256) DO NOTHING RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN
      RETURN jsonb_build_object('state', 'new', 'id', v_id);
    END IF;
  END IF;
  SELECT * INTO b FROM public.public_api_bookings x WHERE x.key_id = p_key AND x.call = p_call AND x.idem_sha256 = p_idem;
  RETURN CASE WHEN b.id IS NULL THEN jsonb_build_object('state', 'gone')
              WHEN b.body_hmac <> p_body THEN jsonb_build_object('state', 'conflict')
              WHEN b.answer IS NULL THEN jsonb_build_object('state', 'busy', 'id', b.id)
              ELSE jsonb_build_object('state', 'done', 'answer', b.answer) END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_claim(uuid, text, text, text, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_api_claim(uuid, text, text, text, text, integer) TO clinic_app;--> statement-breakpoint

-- The answer of the first run; NULL gives the Idempotency-Key back, for a refusal that left nothing behind and may be tried again.
CREATE FUNCTION public.public_api_answer(p_id uuid, p_answer jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_answer IS NULL THEN
    DELETE FROM public.public_api_bookings WHERE id = p_id AND answer IS NULL;
  ELSE
    UPDATE public.public_api_bookings SET answer = p_answer WHERE id = p_id AND answer IS NULL;
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_api_answer(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_api_answer(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- ── KlinikMu ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Every clinic with the flag, a key or an entered address. The hash of a key is not read out, here or anywhere.
CREATE FUNCTION public.vendor_console_api_list(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','onboarding','support'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_guard(p_token, p_ip, 'console_api_list');
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  -- another role is refused by the re-check below, which gives nothing of this back
  v_res := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('tenantId', t.id, 'clinic', t.legal_name, 'on', coalesce(f.enabled, false), 'decision', f.decision_ref, 'since', f.updated_at,
             'published', coalesce(s.state = 'published', false), 'humanHosts', coalesce(to_jsonb(a.human_hosts), '[]'::jsonb), 'humanSlot', a.human_slot, 'humanBy', v.display_name, 'humanAt', a.human_at,
             'keys', coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'name', k.name, 'hint', k.hint, 'scopes', k.scopes, 'origins', k.origins, 'expiresAt', k.expires_at,
                        'lastUsedOn', k.last_used_on, 'withdrawnAt', k.withdrawn_at, 'state', CASE WHEN k.withdrawn_at IS NOT NULL THEN 'withdrawn' WHEN k.expires_at <= clock_timestamp() THEN 'ended' ELSE 'live' END)
                      ORDER BY k.withdrawn_at IS NOT NULL, k.created_at DESC) FROM public.public_api_keys k WHERE k.tenant_id = t.id), '[]'::jsonb))
           ORDER BY coalesce(f.enabled, false) DESC, t.legal_name)
      FROM public.tenants t
      LEFT JOIN public.tenant_feature_flags f ON f.tenant_id = t.id AND f.flag_key = 'public_api'
      LEFT JOIN public.public_sites s ON s.tenant_id = t.id
      LEFT JOIN public.public_api_access a ON a.tenant_id = t.id
      LEFT JOIN public.vendor_staff v ON v.id = a.human_by
     WHERE f.enabled OR a.tenant_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.public_api_keys k WHERE k.tenant_id = t.id)), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_api_list(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_api_list(text, text) TO clinic_vendor;--> statement-breakpoint

-- "Pemeriksaan manusia siap": this person entered these addresses in our Cloudflare widget p_slot. No address: taken out again, and writing keys stop at once.
CREATE FUNCTION public.vendor_console_api_human(p_token text, p_ip text, p_tenant uuid, p_hosts text[], p_slot integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','onboarding','support'];
  v_off boolean := coalesce(cardinality(p_hosts), 0) = 0;
  v_action text;
  v_why text;
  v_res jsonb;
BEGIN
  v_action := CASE WHEN v_off THEN 'api_human_off' ELSE 'api_human_ready' END;
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_why := CASE WHEN NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant) THEN 'not_found'
    WHEN NOT v_off AND (NOT public.public_api_hosts_ok(p_hosts) OR p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 20) THEN 'invalid_input' END;
  IF v_why IS NULL AND v_off THEN
    DELETE FROM public.public_api_access WHERE tenant_id = p_tenant;
  ELSIF v_why IS NULL THEN
    INSERT INTO public.public_api_access AS a (tenant_id, human_hosts, human_slot, human_by, human_at) VALUES (p_tenant, p_hosts, p_slot, w.staff_id, clock_timestamp())
    ON CONFLICT (tenant_id) DO UPDATE SET human_hosts = excluded.human_hosts, human_slot = excluded.human_slot, human_by = excluded.human_by, human_at = excluded.human_at;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_INVALID_INPUT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_api_human(text, text, uuid, text[], integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_api_human(text, text, uuid, text[], integer) TO clinic_vendor;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_api_withdraw(p_token text, p_ip text, p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','support'];
  v_tenant uuid := (SELECT k.tenant_id FROM public.public_api_keys k WHERE k.id = p_id);
  v_why text;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND v_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'api_key_withdraw', v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_why := CASE WHEN v_tenant IS NULL THEN 'not_found' WHEN length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN 'invalid_input' END;
  IF v_why IS NULL THEN
    UPDATE public.public_api_keys SET withdrawn_at = clock_timestamp(), withdrawn_by_vendor = w.staff_id, withdrawn_note = btrim(p_reason) WHERE id = p_id AND withdrawn_at IS NULL;
    v_why := CASE WHEN NOT FOUND THEN 'key_withdrawn' END;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'api_key_withdraw', v_tenant, p_id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_api_withdraw(text, text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_api_withdraw(text, text, uuid, text) TO clinic_vendor;
