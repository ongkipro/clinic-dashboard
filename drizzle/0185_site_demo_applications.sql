-- HYG-AUDIT-94 (RES2-20, -28, §3.3.4; DEC-219): "Ajukan Demo" on KlinikMu's site (SITE_HOST). Expand-only: two new platform
-- tables, four new functions and one more reserved slug.
-- - site_demo_applications: one row per application (vendor-owned, no tenant). RLS on and no runtime table privilege: the public
--   endpoint writes it only through site_demo_application_submit (clinic_app, unbound), which validates and length-limits every
--   field and enforces the quota on a keyed one-way hash of the caller's address (an IPv6 address by its /64, src/lib/turnstile.ts
--   ipQuotaKey; the address itself is never stored).
-- - site_demo_application_events: every state change and note made in the vendor console (who, when, from, to, note).
-- - The vendor console reads and works the queue only through three vendor_console_* entry points for platform_owner and
--   onboarding (the roles /kebijakan-privasi names): vendor_guard (12 h) for the readers, vendor_console_writer (10-minute step-up)
--   for the writer, vendor_log on every outcome including refusals, and the authority re-check before every exit (HYG-008b).
-- /kebijakan-privasi version 2026-12-15 states what is stored here: the fields, the consent time and the policy version, the IP
-- hash, every status change recorded, and no automatic deletion (the retention period is an open owner decision, so nothing here
-- purges). lazy: no index; the table holds one row per prospect, so the quota counts and the list scan it (add (ip_hash,
-- created_at) and (state, created_at) when it grows).

CREATE TABLE public.site_demo_applications (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL,
  contact_name text NOT NULL,
  contact_role text NOT NULL,
  clinic_name text NOT NULL,
  city text NOT NULL,
  branch_band text NOT NULL,
  whatsapp text NOT NULL,
  email text,
  current_system text,
  notes text,
  consent_at timestamptz NOT NULL,
  privacy_version text NOT NULL,
  ip_hash text NOT NULL,
  state text DEFAULT 'baru' NOT NULL,
  state_changed_at timestamptz NOT NULL,
  CONSTRAINT site_demo_applications_source_check CHECK (source ~ '^[a-z][a-z0-9-]{1,39}$'),
  CONSTRAINT site_demo_applications_name_check CHECK (length(contact_name) BETWEEN 2 AND 120 AND contact_name = btrim(contact_name)),
  CONSTRAINT site_demo_applications_role_check CHECK (contact_role IN ('owner', 'manajer', 'dokter', 'lainnya')),
  CONSTRAINT site_demo_applications_clinic_check CHECK (length(clinic_name) BETWEEN 2 AND 120 AND clinic_name = btrim(clinic_name)),
  CONSTRAINT site_demo_applications_city_check CHECK (length(city) BETWEEN 2 AND 80 AND city = btrim(city)),
  CONSTRAINT site_demo_applications_branches_check CHECK (branch_band IN ('1', '2-3', '4-5', '6+')),
  CONSTRAINT site_demo_applications_whatsapp_check CHECK (whatsapp ~ '^\+628[0-9]{7,12}$'),
  -- A plain address only (the same pattern as site_demo_application_submit, so no input reaches this check): the console renders it
  -- as a mailto: link, where any other character (?, &, %, a comma) could add recipients or headers.
  CONSTRAINT site_demo_applications_email_check CHECK (email IS NULL OR (email = lower(email) AND length(email) <= 254
    AND email ~ '^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$')),
  CONSTRAINT site_demo_applications_system_check CHECK (current_system IS NULL OR length(current_system) BETWEEN 1 AND 120),
  CONSTRAINT site_demo_applications_notes_check CHECK (notes IS NULL OR length(notes) BETWEEN 1 AND 1000),
  CONSTRAINT site_demo_applications_version_check CHECK (privacy_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT site_demo_applications_ip_hash_check CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT site_demo_applications_state_check CHECK (state IN ('baru', 'dihubungi', 'demo', 'penawaran', 'ditolak', 'jadi_tenant'))
);--> statement-breakpoint
ALTER TABLE public.site_demo_applications ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.site_demo_applications FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.site_demo_applications', 'platform', 'vendor/demo', '{}',
   'site_demo_application_submit (src/app/api/v1/site/ajukan-demo), vendor_console_demo_application_set', 'none');--> statement-breakpoint

CREATE TABLE public.site_demo_application_events (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  application_id uuid NOT NULL,
  at timestamptz NOT NULL,
  staff_id uuid NOT NULL,
  from_state text NOT NULL,
  to_state text NOT NULL,
  note text,
  CONSTRAINT site_demo_application_events_states_check CHECK (
    from_state IN ('baru', 'dihubungi', 'demo', 'penawaran', 'ditolak', 'jadi_tenant')
    AND to_state IN ('baru', 'dihubungi', 'demo', 'penawaran', 'ditolak', 'jadi_tenant')),
  CONSTRAINT site_demo_application_events_note_check CHECK (note IS NULL OR length(note) BETWEEN 1 AND 1000),
  -- A row is a state change, or a note on the current state.
  CONSTRAINT site_demo_application_events_change_check CHECK (from_state <> to_state OR note IS NOT NULL)
);--> statement-breakpoint
ALTER TABLE public.site_demo_application_events ADD CONSTRAINT site_demo_application_events_application_fk
  FOREIGN KEY (application_id) REFERENCES public.site_demo_applications(id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE public.site_demo_application_events ADD CONSTRAINT site_demo_application_events_staff_fk
  FOREIGN KEY (staff_id) REFERENCES public.vendor_staff(id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE public.site_demo_application_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.site_demo_application_events FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.site_demo_application_events', 'platform', 'vendor/demo', '{}', 'vendor_console_demo_application_set', 'none');--> statement-breakpoint

-- 'ajukan-demo' joins the reserved slugs (src/lib/hosts.ts RESERVED_SEGMENTS; parity: tests/public/site.test.ts), so the booking
-- host never serves a tenant /ajukan-demo beside the site's form. As 0184: the 0184 array plus one value; a tenant site already on
-- the slug would be stranded, so stop here and rename that site by hand first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.public_sites WHERE slug = 'ajukan-demo') THEN
    RAISE EXCEPTION 'ERR_SLUG_RESERVED: public_sites already has slug ajukan-demo; rename that site before 0185 (HYG-AUDIT-94)';
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.public_site_reserved_slugs() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY[
    'aftercare','antrean','api','apotek','audit','ekspor','hari-ini','jadwal',
    'jadwal-staf','kampanye','kasir','katalog','keluhan','kepatuhan','keuangan',
    'komisi','laporan','layanan','lead','logbook','masuk','otomasi','pasien',
    'pasienku','pembelian','pemeriksaan','pendampingan','pengaturan','pengguna-akses',
    'permintaan','persetujuan','persetujuan-tindakan','pesan','piutang','privasi',
    'ringkasan','ruang','satusehat','saya','simulasi','situs','staf','stok',
    'templat','vendor','verifikasi','terkunci','aktifkan-2fa','dev','undangan','layar-antrean',
    'media','klinikmu','ajukan-demo'
  ]::text[];
$$;--> statement-breakpoint

-- The public write (clinic_app; only src/app/api/v1/site/ajukan-demo calls it). Refused (42501) while a tenant context is bound, so
-- no clinic request path can write or probe it. Every field is checked here, whatever the endpoint did: ERR_INVALID_INPUT names the
-- first bad field (22023). p_ip_hash is the endpoint's keyed hash of the caller's quota key (an IPv4 address whole, an IPv6 address
-- by its /64). The quota counts stored applications under one lock (submissions are rare, so serialising them costs
-- nothing and no burst passes a count): at most 5 per IP hash in 24 hours and 100 from everyone in an hour (ERR_RATE_LIMITED,
-- 55000). The consent time is the submission time (the box is ticked when the form is sent). Returns nothing.
CREATE FUNCTION public.site_demo_application_submit(p_source text, p_name text, p_role text, p_clinic text, p_city text,
                                                    p_branches text, p_whatsapp text, p_email text, p_system text, p_notes text,
                                                    p_consent boolean, p_privacy_version text, p_ip_hash text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_name text := btrim(coalesce(p_name, ''));
  v_clinic text := btrim(coalesce(p_clinic, ''));
  v_city text := btrim(coalesce(p_city, ''));
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_system text := nullif(btrim(coalesce(p_system, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  -- Control characters (C0 and C1, named by code point so the check does not depend on the database locale), bidi marks,
  -- overrides and isolates, the zero-width space, the line and paragraph separators, the word joiner and invisible operators,
  -- and the BOM: text that would show
  -- differently from what is stored in the console. The joiners U+200C and U+200D stay: many emoji are
  -- sequences joined by U+200D.
  c_bad CONSTANT text := '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]';
  v_field text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: site applications run unbound' USING ERRCODE = '42501';
  END IF;
  -- Free-text fields refuse c_bad (the note keeps line breaks and tabs); the others take a fixed list or pattern.
  v_field := CASE
    WHEN p_source IS NULL OR p_source !~ '^[a-z][a-z0-9-]{1,39}$' THEN 'source'
    WHEN length(v_name) NOT BETWEEN 2 AND 120 OR v_name ~ c_bad THEN 'name'
    WHEN p_role IS NULL OR p_role NOT IN ('owner', 'manajer', 'dokter', 'lainnya') THEN 'role'
    WHEN length(v_clinic) NOT BETWEEN 2 AND 120 OR v_clinic ~ c_bad THEN 'clinic'
    WHEN length(v_city) NOT BETWEEN 2 AND 80 OR v_city ~ c_bad THEN 'city'
    WHEN p_branches IS NULL OR p_branches NOT IN ('1', '2-3', '4-5', '6+') THEN 'branches'
    WHEN p_whatsapp IS NULL OR p_whatsapp !~ '^\+628[0-9]{7,12}$' THEN 'whatsapp'
    WHEN v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$') THEN 'email'
    WHEN v_system IS NOT NULL AND (length(v_system) > 120 OR v_system ~ c_bad) THEN 'system'
    WHEN v_notes IS NOT NULL AND (length(v_notes) > 1000 OR translate(v_notes, E'\n\r\t', '') ~ c_bad) THEN 'notes'
    WHEN p_consent IS NOT TRUE THEN 'consent'
    WHEN p_privacy_version IS NULL OR p_privacy_version !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN 'privacy_version'
    WHEN p_ip_hash IS NULL OR p_ip_hash !~ '^[0-9a-f]{64}$' THEN 'ip_hash'
  END;
  IF v_field IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_field USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('site_demo_applications', 0));
  IF (SELECT count(*) FROM public.site_demo_applications a WHERE a.ip_hash = p_ip_hash AND a.created_at > v_now - interval '24 hours') >= 5 THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: ip_quota' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM public.site_demo_applications a WHERE a.created_at > v_now - interval '1 hour') >= 100 THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: site_quota' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.site_demo_applications (source, created_at, contact_name, contact_role, clinic_name, city, branch_band, whatsapp, email,
                                             current_system, notes, consent_at, privacy_version, ip_hash, state, state_changed_at)
  VALUES (p_source, v_now, v_name, p_role, v_clinic, v_city, p_branches, p_whatsapp, v_email, v_system, v_notes, v_now, p_privacy_version,
          p_ip_hash, 'baru', v_now);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_demo_application_submit(text, text, text, text, text, text, text, text, text, text, boolean, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_demo_application_submit(text, text, text, text, text, text, text, text, text, text, boolean, text, text) TO clinic_app;--> statement-breakpoint

-- Konsol Vendor › Pengajuan Demo: the list, newest first, at most 200 rows, optionally of one state (an unknown state is refused and
-- logged), with the count per state. The list carries no contact detail but the name; never the IP hash.
CREATE FUNCTION public.vendor_console_demo_applications(p_token text, p_ip text, p_state text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
               'contact_name', x.contact_name, 'contact_role', x.contact_role, 'state', x.state, 'state_changed_at', x.state_changed_at)
             ORDER BY x.created_at DESC, x.id DESC)
        FROM (SELECT * FROM public.site_demo_applications a WHERE p_state IS NULL OR a.state = p_state
               ORDER BY a.created_at DESC, a.id DESC LIMIT 200) x), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_applications_read', NULL, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_demo_applications(text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_applications(text, text, text) TO clinic_vendor;--> statement-breakpoint

-- One application: every stored field but the IP hash, and its history (newest first) with the vendor staff member's name.
CREATE FUNCTION public.vendor_console_demo_application(p_token text, p_ip text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
      'state', a.state, 'state_changed_at', a.state_changed_at),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object('at', e.at, 'staff', s.display_name, 'from', e.from_state, 'to', e.to_state, 'note', e.note)
             ORDER BY e.at DESC, e.id DESC)
        FROM public.site_demo_application_events e JOIN public.vendor_staff s ON s.id = e.staff_id
       WHERE e.application_id = a.id), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_application_read', NULL, a.id, 'success', 'read', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_demo_application(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_application(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- A state change and/or a note (10-minute step-up). Any state may follow any other (no pipeline rule is decided); the same state
-- needs a note. p_expected is the state the editor showed: a change made by someone else in between is refused as stale, so a
-- decision is never taken on an old view. Each accepted change is one history row and one success line in the vendor log
-- (reason state_<new state>, or note).
CREATE FUNCTION public.vendor_console_demo_application_set(p_token text, p_ip text, p_id uuid, p_state text, p_expected text, p_note text) RETURNS jsonb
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
REVOKE ALL ON FUNCTION public.vendor_console_demo_application_set(text, text, uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_application_set(text, text, uuid, text, text, text) TO clinic_vendor;
