-- 0438_demo_sent_twice: a-join. site_demo_application_submit (body of 0185): the same application sent again within a day is kept once.
CREATE OR REPLACE FUNCTION public.site_demo_application_submit(p_source text, p_name text, p_role text, p_clinic text, p_city text,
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
  -- The same form sent again (the answer to the first one got lost on the way): it is already here, so the answer is the same and the
  -- team gets it once. Any other word is another application.
  IF EXISTS (SELECT 1 FROM public.site_demo_applications a
              WHERE a.created_at > v_now - interval '24 hours' AND a.source = p_source AND a.whatsapp = p_whatsapp AND a.contact_name = v_name
                AND a.contact_role = p_role AND a.clinic_name = v_clinic AND a.city = v_city AND a.branch_band = p_branches
                AND a.email IS NOT DISTINCT FROM v_email AND a.current_system IS NOT DISTINCT FROM v_system
                AND a.notes IS NOT DISTINCT FROM v_notes AND a.privacy_version = p_privacy_version) THEN
    RETURN;
  END IF;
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
$$;
