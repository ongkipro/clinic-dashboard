-- 0614_agreement_text_and_cleared_demo: rvendor
-- AU-growth-vendor-16: KlinikMu's own agreement on data processing gets a place to be written (Dokumen Klinik) and a clinic can take it from its own list. A clinic sees it only
-- while the evidence vendor_processor_agreement_template is approved for exactly this text (same SHA-256); a changed text is held back until that text is approved.
ALTER TABLE public.vendor_legal_templates DROP CONSTRAINT vendor_legal_templates_kind_check;
--> statement-breakpoint
ALTER TABLE public.vendor_legal_templates ADD CONSTRAINT vendor_legal_templates_kind_check CHECK (kind IN ('kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan','perjanjian-pengolahan-data'));
--> statement-breakpoint
CREATE FUNCTION public.vendor_agreement_offered()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT t.id FROM public.vendor_legal_templates t
    JOIN public.vendor_evidence_items v ON v.obligation_key = 'vendor_processor_agreement_template' AND v.file_sha256 = t.body_sha256
   WHERE t.kind = 'perjanjian-pengolahan-data' AND t.is_active AND public.vendor_evidence_open('vendor_processor_agreement_template')
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_agreement_offered() FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.processor_agreement_text()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.tenant_id IS NULL OR coalesce(a.role, '') <> ALL (ARRAY['owner','admin_pusat','auditor','facility_head','finance']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: not a reader of the compliance register' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT jsonb_build_object('version', t.version, 'body', t.body,
                 'vendor', (SELECT nullif(btrim(p.legal_name), '') FROM public.vendor_profile p WHERE p.id = 1 AND NOT ('legal_name' = ANY (p.placeholder_fields))))
            FROM public.vendor_legal_templates t WHERE t.id = public.vendor_agreement_offered());
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.processor_agreement_text() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.processor_agreement_text() TO clinic_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_template_save(p_token text, p_ip text, p_kind text, p_body text, p_activate boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  v_next_ver integer;
  v_sha text;
  v_id uuid;
  v_now timestamptz;
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'vendor_template_save', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan','perjanjian-pengolahan-data') THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_template_save', NULL, NULL, 'denied', 'invalid_kind', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_kind');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF NOT public._vendor_validate_template_body(p_body) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_template_save', NULL, NULL, 'denied', 'invalid_body', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_body');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_legal_template:' || p_kind, 0));
  v_now := clock_timestamp();
  SELECT coalesce(max(version), 0) + 1 INTO v_next_ver
    FROM public.vendor_legal_templates
   WHERE kind = p_kind;
  v_sha := encode(sha256(convert_to(p_body, 'UTF8')), 'hex');
  IF coalesce(p_activate, false) THEN
    UPDATE public.vendor_legal_templates
       SET is_active = false
     WHERE kind = p_kind AND is_active = true;
  END IF;
  INSERT INTO public.vendor_legal_templates (kind, version, body, body_sha256, is_active, updated_by, updated_at)
  VALUES (p_kind, v_next_ver, p_body, v_sha, coalesce(p_activate, false), w.account_id::text, v_now)
  RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_template_save', NULL, v_id, 'success', replace(p_kind, '-', '_'), p_ip);
  v_res := jsonb_build_object('ok', true, 'id', v_id, 'kind', p_kind, 'version', v_next_ver, 'sha256', v_sha, 'isActive', coalesce(p_activate, false));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_templates_list(p_token text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'templates_read', NULL, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_res := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', t.id,
      'kind', t.kind,
      'version', t.version,
      'sha256', t.body_sha256,
      'isActive', t.is_active,
      'updatedAt', t.updated_at,
      'body', t.body,
      'offered', t.id IS NOT DISTINCT FROM public.vendor_agreement_offered()
    ) ORDER BY t.kind, t.version DESC)
    FROM public.vendor_legal_templates t
  ), '[]'::jsonb));
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'templates_read', NULL, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$;
--> statement-breakpoint
-- The clinic sites use the three site texts only.
CREATE OR REPLACE FUNCTION public._site_build_facts(p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_site public.public_sites%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_counsel_id uuid := public._public_site_counsel_approval(p_tenant);
  v_tariff_allowed boolean := false;
  v_branches jsonb;
  v_treatments jsonb;
  v_templates jsonb;
  v_primary_addr text;
  v_primary_wa text;
  v_core jsonb;
  v_sha text;
  v_vendor jsonb;
BEGIN
  SELECT * INTO v_tenant FROM public.tenants WHERE id = p_tenant;
  SELECT * INTO v_site FROM public.public_sites WHERE tenant_id = p_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings not configured' USING ERRCODE = 'P0002';
  END IF;

  -- Optional permissions are active ONLY when bound to the currently valid counsel approval!
  v_tariff_allowed := (v_counsel_id IS NOT NULL AND v_site.counsel_approval_id = v_counsel_id AND v_site.tariff_list_allowed);

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', lower(b.code),
      'name', b.name,
      'city', coalesce(nullif(split_part(coalesce(b.address, ''), ',', 2), ''), b.name),
      'timezone', b.timezone,
      'address', b.address,
      'mapUrl', b.map_url,
      'whatsapp', b.whatsapp_number,
      'publishFrom', CASE WHEN b.publish_from IS NOT NULL THEN to_char(b.publish_from AT TIME ZONE b.timezone, 'YYYY-MM-DD') ELSE NULL END,
      'publishUntil', CASE WHEN b.publish_until IS NOT NULL THEN to_char(b.publish_until AT TIME ZONE b.timezone, 'YYYY-MM-DD') ELSE NULL END,
      'hours', coalesce((
        SELECT jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI')) ORDER BY h.weekday, h.opens)
          FROM public.branch_hours h
         WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id
      ), '[]'::jsonb)
    ) ORDER BY lower(b.code)
  ), '[]'::jsonb)
  INTO v_branches
  FROM public.branches b
  WHERE b.tenant_id = p_tenant
    AND b.publish_from IS NOT NULL
    AND b.publish_from <= v_now
    AND (b.publish_until IS NULL OR b.publish_until > v_now);

  -- G-32: the clinic contact comes from the first branch published now (not an unpublished or closed one).
  SELECT nullif(btrim(b.address), ''), nullif(btrim(b.whatsapp_number), '')
    INTO v_primary_addr, v_primary_wa
    FROM public.branches b
   WHERE b.tenant_id = p_tenant
     AND b.publish_from IS NOT NULL
     AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now)
   ORDER BY b.created_at ASC, b.id ASC
   LIMIT 1;

  v_vendor := public.vendor_identity();

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', wf.public_slug,
      'name', cv.name,
      'category', cv.category,
      'purpose', wf.purpose,
      'performedBy', wf.performed_by,
      'durationMin', cv.treatment_min,
      'downtime', wf.downtime,
      'sessions', wf.sessions,
      'intervalDays', wf.interval_days,
      'contraindications', cv.contraindications,
      'priceNote', wf.price_note,
      'heroPhoto', wf.hero_photo,
      'heroAlt', wf.hero_alt,
      'caption', wf.caption,
      'clinicalReview', jsonb_build_object(
        'state', CASE
          WHEN wf.clinical_reviewed_version = cv.version
           AND wf.clinical_reviewed_artifact_sha IS NOT NULL
           AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
             wf.public_slug, cv.name, wf.purpose, wf.performed_by,
             cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
             cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
           )
          THEN 'approved' ELSE 'pending' END,
        'reviewedVersion', wf.clinical_reviewed_version,
        'currentVersion', cv.version,
        'reviewedArtifactHash', wf.clinical_reviewed_artifact_sha
      ),
      'publishPrice', wf.publish_price,
      'onlineBookable', cv.online_bookable,
      'published', wf.published,
      'branchSlugs', coalesce((
        SELECT jsonb_agg(lower(b.code) ORDER BY lower(b.code))
          FROM public.branch_services bs
          JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
         WHERE bs.tenant_id = p_tenant AND bs.item_id = ci.id
           AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
           AND (b.publish_until IS NULL OR b.publish_until > v_now)
      ), '[]'::jsonb),
      'branchPrices', coalesce((
        SELECT jsonb_object_agg(
          lower(b.code),
          coalesce((
            SELECT bp.price
              FROM public.branch_prices bp
             WHERE bp.tenant_id = p_tenant AND bp.branch_id = b.id AND bp.item_id = ci.id
               AND bp.state = 'active' AND bp.effective_from <= v_now
             ORDER BY bp.effective_from DESC, bp.created_at DESC
             LIMIT 1
          ), cv.normal_price)
        )
          FROM public.branch_services bs
          JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
         WHERE bs.tenant_id = p_tenant AND bs.item_id = ci.id
           AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
           AND (b.publish_until IS NULL OR b.publish_until > v_now)
      ), '{}'::jsonb)
    ) ORDER BY wf.public_slug
  ), '[]'::jsonb)
  INTO v_treatments
  FROM public.public_web_fields wf
  JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
  JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
  WHERE wf.tenant_id = p_tenant AND wf.published = true;

  SELECT coalesce(jsonb_object_agg(t.kind, jsonb_build_object('version', t.version, 'body', t.body)), '{}'::jsonb)
    INTO v_templates
    FROM public.vendor_legal_templates t
   WHERE t.is_active = true AND t.kind IN ('kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan');

  v_core := jsonb_build_object(
    'counselApproved', (v_counsel_id IS NOT NULL),
    'counselApprovalId', v_counsel_id,
    'tariffListAllowed', v_tariff_allowed,
    'brand', v_site.brand_name,
    'slug', v_site.slug,
    'accent', v_site.accent_hex,
    'heroPhoto', public._site_media_ref(v_site.slug, v_site.hero_photo),
    'logo', public._site_media_ref(v_site.slug, v_site.logo),
    'oneLine', v_site.one_line,
    'sections', jsonb_build_object(
      'treatments', v_site.show_treatments,
      'branches', v_site.show_branches,
      'doctors', v_site.show_doctors
    ),
    'branches', v_branches,
    'treatments', v_treatments,
    'legalTemplates', v_templates,
    'templateVars', jsonb_build_object(
      'klinik.nama', v_site.brand_name,
      -- G-32 / PR-55: real tenant and vendor-profile values; a missing or placeholder value is printed visibly marked,
      -- never as a plausible fake. The clinic has no email field: that place shows the WhatsApp number (0228, ACCESS-30).
      'klinik.alamat', coalesce(v_primary_addr, 'Alamat klinik (belum diisi)'),
      'klinik.kontak', coalesce(v_primary_wa, 'Kontak klinik (belum diisi)'),
      'klinik.email', coalesce('WhatsApp ' || v_primary_wa, 'Kontak klinik (belum diisi)'),
      -- 0334: only a clinic whose own clearing rule is in force promises a period; else the page says "until you ask us" (0333)
      'klinik.masa_kontak', coalesce((SELECT m.n || ' bulan sejak kontak terakhir, atau lebih cepat bila Anda memintanya'
        FROM (SELECT public.contact_clearing_months(p_tenant, (v_now AT TIME ZONE 'Asia/Jakarta')::date) AS n) m WHERE m.n IS NOT NULL), ''),
      'vendor.nama', CASE
        WHEN nullif(btrim(coalesce(v_vendor ->> 'legal_name', '')), '') IS NULL THEN 'Nama pemroses data (belum diisi)'
        ELSE (v_vendor ->> 'legal_name') || CASE WHEN v_vendor -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END
      END
    )
  );
  v_sha := encode(sha256(convert_to(v_core::text, 'UTF8')), 'hex');

  RETURN v_core || jsonb_build_object(
    'factsSha256', v_sha,
    'nowIso', to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END
$function$;
--> statement-breakpoint
-- AU-growth-vendor-30: a cleared application holds nothing to work with. It leaves the list and the counts; only one whose person must still be told stays.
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
    'counts', (SELECT jsonb_object_agg(s.state, (SELECT count(*) FROM public.site_demo_applications a WHERE a.state = s.state AND a.cleared_at IS NULL))
                 FROM unnest(v_states) s(state)),
    'cleared', (SELECT count(*) FROM public.site_demo_applications a WHERE a.cleared_at IS NOT NULL),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', x.id, 'created_at', x.created_at, 'clinic_name', x.clinic_name, 'city', x.city, 'branch_band', x.branch_band,
               'contact_name', x.contact_name, 'contact_role', x.contact_role, 'state', x.state, 'state_changed_at', x.state_changed_at, 'cleared_at', x.cleared_at, 'told_at', CASE WHEN x.clearing_told_at >= x.state_changed_at THEN x.clearing_told_at END, 'tell_after', x.cleared_at IS NOT NULL AND x.whatsapp <> '+6280000000000',
               'follow_up_on', x.follow_up_on, 'assigned_to', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = x.assigned_to), 'tenant_id', x.tenant_id)
             ORDER BY x.created_at DESC, x.id DESC)
        FROM (SELECT * FROM public.site_demo_applications a WHERE (p_state IS NULL OR a.state = p_state) AND (a.cleared_at IS NULL OR a.whatsapp <> '+6280000000000')
               ORDER BY a.created_at DESC, a.id DESC LIMIT 200) x), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_applications_read', NULL, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$;
