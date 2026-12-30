-- Wave 39 lane situs (G4, G5, SP-13, G7):
-- 1. site_media_remove(kind, seen): remove stored hero photo or logo with stale-read guard (row 6).
-- 2. doctor_listing_grant(..., p_keep_photo DEFAULT false): keep current granted photo bytes when re-granting text (row 7).
-- 3. _site_preparation + _site_build_facts + site_admin_view + site_commit_publish: surface before_text/before_days (row 9),
--    compatible with the previous app image omitting the key.
-- 4. doctor_listing_hours(p_staff): read published-branch work shifts for the next 28 days excluding leave (row 10).
-- Expand only: new functions + defaulted 12th parameter on doctor_listing_grant + optional snapshot key on site_commit_publish.

-- 1. Row 6 (G4): remove hero photo or logo from public_sites (media row stays for published copy and sign-in pages).
CREATE FUNCTION public.site_media_remove(p_kind text, p_seen text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_site public.public_sites%ROWTYPE;
  v_cur text;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  IF p_kind IS NULL OR p_kind NOT IN ('hero', 'logo') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  PERFORM public.feature_gate_lock('public_site_publish');
  SELECT * INTO v_site FROM public.public_sites s WHERE s.tenant_id = a.tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings missing' USING ERRCODE = 'P0002';
  END IF;
  v_cur := CASE WHEN p_kind = 'hero' THEN v_site.hero_photo ELSE v_site.logo END;
  IF v_cur IS NULL THEN
    RETURN jsonb_build_object('removed', false);
  END IF;
  IF v_cur IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_CONFLICT: picture changed' USING ERRCODE = '55000';
  END IF;
  IF p_kind = 'hero' THEN
    UPDATE public.public_sites
       SET hero_photo = NULL,
           hero_photo_small = NULL,
           updated_by = a.staff_id,
           updated_at = clock_timestamp()
     WHERE tenant_id = a.tenant_id;
  ELSE
    UPDATE public.public_sites
       SET logo = NULL,
           updated_by = a.staff_id,
           updated_at = clock_timestamp()
     WHERE tenant_id = a.tenant_id;
  END IF;
  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_' || p_kind || '_removed');
  RETURN jsonb_build_object('removed', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_media_remove(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_media_remove(text, text) TO clinic_app;--> statement-breakpoint

-- 2. Row 7 (G5): doctor_listing_grant (latest body 0138) with optional 12th parameter p_keep_photo DEFAULT false.
DROP FUNCTION public.doctor_listing_grant(uuid, text, text, text, text, text[], boolean, bytea, text, boolean, text);--> statement-breakpoint
CREATE FUNCTION public.doctor_listing_grant(
  p_staff_id uuid,
  p_public_slug text,
  p_display_name text,
  p_title text,
  p_schedule_summary text,
  p_focus_areas text[],
  p_show_photo boolean,
  p_photo_bytes bytea,
  p_photo_media_type text,
  p_show_title_and_sip boolean,
  p_acknowledgement_ref text,
  p_keep_photo boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_a record;
  v_now timestamptz;
  v_lifecycle text;
  v_site_slug text;
  v_slug text := lower(btrim(coalesce(p_public_slug, '')));
  v_name text := btrim(coalesce(p_display_name, ''));
  v_title text := NULLIF(btrim(coalesce(p_title, '')), '');
  v_schedule text := NULLIF(btrim(coalesce(p_schedule_summary, '')), '');
  v_photo_bytes bytea := NULL;
  v_photo_mime text := NULL;
  v_photo text := NULL;
  v_ack text := NULLIF(btrim(coalesce(p_acknowledgement_ref, '')), '');
  v_areas text[] := coalesce(p_focus_areas, ARRAY[]::text[]);
  v_area text;
  v_sha text;
  v_can_act boolean := false;
  v_is_self_doctor_grant boolean := false;
  v_is_doc boolean := false;
  v_id uuid := public.uuid_generate_v7();
BEGIN
  SELECT * INTO v_a FROM public.tenant_actor_lock();

  SELECT tr.lifecycle_state INTO v_lifecycle
    FROM public.tenants_registry tr
   WHERE tr.id = v_a.tenant_id;
  IF v_lifecycle IS DISTINCT FROM 'live' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: tenant_not_live' USING ERRCODE = '42501';
  END IF;

  -- Canonical lock order: tenant_actor_lock -> public_sites FOR UPDATE (serializes with site_commit_publish).
  SELECT s.slug INTO v_site_slug
    FROM public.public_sites s
   WHERE s.tenant_id = v_a.tenant_id
     FOR UPDATE;
  -- Refresh clock AFTER acquiring locks (Finding #1).
  v_now := clock_timestamp();

  IF NOT coalesce(p_show_photo, false) AND (p_photo_bytes IS NOT NULL OR NULLIF(btrim(coalesce(p_photo_media_type, '')), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: photo_ref_requires_show_photo' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_show_photo, false) AND (p_photo_bytes IS NOT NULL OR NULLIF(btrim(coalesce(p_photo_media_type, '')), '') IS NOT NULL) THEN
    IF v_site_slug IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: public_site_required_for_photo' USING ERRCODE = '22023';
    END IF;
    v_photo_mime := lower(btrim(coalesce(p_photo_media_type, '')));
    IF NOT public._doctor_photo_valid(p_photo_bytes, v_photo_mime) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid_photo_asset' USING ERRCODE = '22023';
    END IF;
    v_photo_bytes := p_photo_bytes;
    -- Server-derived consent-instance-bound portrait URL (unique per consent_id + photo bytes so withdrawal,
    -- photo replacement, or slug reuse by another doctor keeps the exact old URL permanently HTTP 404).
    v_photo := '/api/v1/public/doctor-photo/' || v_site_slug || '/' || v_slug || '?v=' ||
      left(encode(sha256(convert_to(v_id::text || ':', 'UTF8') || v_photo_bytes), 'hex'), 24);
  END IF;

  IF v_slug !~ '^[a-z0-9][a-z0-9-]{1,59}$' OR v_slug = ANY(public.public_site_reserved_slugs()) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid_public_slug' USING ERRCODE = '22023';
  END IF;
  IF length(v_name) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid_display_name' USING ERRCODE = '22023';
  END IF;

  -- Authoritative PR-65 Permenkes 1787/2010 copy lint enforced at the SQL write boundary (Finding #4).
  IF public._doctor_copy_is_prohibited(v_slug)
     OR public._doctor_copy_is_prohibited(v_name)
     OR public._doctor_copy_is_prohibited(v_title)
     OR public._doctor_copy_is_prohibited(v_schedule) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: forbidden_promotional_copy' USING ERRCODE = '22023';
  END IF;
  FOREACH v_area IN ARRAY v_areas LOOP
    IF public._doctor_copy_is_prohibited(v_area) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: forbidden_promotional_copy' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Authority strictly checked on bound acting role (v_a.role).
  IF v_a.staff_id = p_staff_id AND v_a.role = 'doctor' THEN
    v_can_act := true;
    v_is_self_doctor_grant := true;
  ELSIF v_a.role = 'owner' THEN
    v_can_act := true;
  ELSIF v_a.role = 'facility_head' AND v_a.branch_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.staff_branches sb
       WHERE sb.tenant_id = v_a.tenant_id
         AND sb.staff_id = p_staff_id
         AND sb.role = 'doctor'
         AND sb.branch_id = v_a.branch_id
    ) INTO v_can_act;
  END IF;
  IF NOT v_can_act THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: actor cannot grant doctor listing consent' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_self_doctor_grant AND (v_ack IS NULL OR length(v_ack) < 3) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: delegated consent requires acknowledgement_ref' USING ERRCODE = '22023';
  END IF;

  -- Target must be an active doctor in this tenant.
  SELECT EXISTS (
    SELECT 1 FROM public.staff s
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
      JOIN public.staff_roles sr ON sr.tenant_id = s.tenant_id AND sr.staff_id = s.id AND sr.role = 'doctor'
     WHERE s.tenant_id = v_a.tenant_id AND s.id = p_staff_id
       AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
  ) INTO v_is_doc;
  IF NOT v_is_doc THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: active doctor not found' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.doctor_listing_consents d
     WHERE d.tenant_id = v_a.tenant_id AND d.state = 'granted'
       AND d.public_slug = v_slug AND d.staff_id <> p_staff_id
  ) THEN
    RAISE EXCEPTION 'ERR_CONFLICT: doctor_slug_in_use' USING ERRCODE = '23505';
  END IF;

  -- G5: keep existing granted photo bytes when re-granting text without uploading a replacement.
  IF coalesce(p_keep_photo, false)
     AND coalesce(p_show_photo, false)
     AND p_photo_bytes IS NULL
     AND NULLIF(btrim(coalesce(p_photo_media_type, '')), '') IS NULL THEN
    SELECT d.photo_bytes, d.photo_media_type
      INTO v_photo_bytes, v_photo_mime
      FROM public.doctor_listing_consents d
     WHERE d.tenant_id = v_a.tenant_id
       AND d.staff_id = p_staff_id
       AND d.state = 'granted';
    IF NOT FOUND OR v_photo_bytes IS NULL OR v_photo_mime IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: photo_missing' USING ERRCODE = '22023';
    END IF;
    IF v_site_slug IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: public_site_required_for_photo' USING ERRCODE = '22023';
    END IF;
    v_photo := '/api/v1/public/doctor-photo/' || v_site_slug || '/' || v_slug || '?v=' ||
      left(encode(sha256(convert_to(v_id::text || ':', 'UTF8') || v_photo_bytes), 'hex'), 24);
  END IF;

  UPDATE public.doctor_listing_consents
     SET state = 'withdrawn',
         photo_ref = NULL,
         photo_bytes = NULL,
         photo_media_type = NULL,
         withdrawn_at = v_now,
         withdrawn_by = v_a.staff_id,
         withdrawn_as = v_a.role,
         withdrawal_reason = 'superseded_by_new_consent'
   WHERE tenant_id = v_a.tenant_id AND staff_id = p_staff_id AND state = 'granted';

  v_sha := public._doctor_consent_sha(
    v_slug, v_name, v_title, v_schedule, v_areas,
    coalesce(p_show_photo, false), v_photo, coalesce(p_show_title_and_sip, false)
  );

  INSERT INTO public.doctor_listing_consents (
    id, tenant_id, staff_id, state, public_slug, display_name, title, schedule_summary,
    focus_areas, show_photo, photo_ref, photo_bytes, photo_media_type, show_title_and_sip, acknowledgement_ref,
    consent_sha256, granted_at, granted_by, granted_as
  ) VALUES (
    v_id, v_a.tenant_id, p_staff_id, 'granted', v_slug, v_name, v_title, v_schedule,
    v_areas, coalesce(p_show_photo, false), v_photo, v_photo_bytes, v_photo_mime, coalesce(p_show_title_and_sip, false), v_ack,
    v_sha, v_now, v_a.staff_id, v_a.role
  );

  PERFORM public.audit_append('settings_change', 'doctor_listing_consent', v_id, 'success', 'doctor_listing_granted');
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (
    v_a.tenant_id, v_a.branch_id, 'DoctorListingConsentGranted', 'doctor_listing_consent', v_id,
    v_a.staff_id, v_a.role, jsonb_build_object('consent_id', v_id, 'staff_id', p_staff_id)
  );
  RETURN jsonb_build_object('id', v_id, 'publicSlug', v_slug, 'photoUrl', v_photo, 'state', 'granted', 'consentSha256', v_sha);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.doctor_listing_grant(uuid,text,text,text,text,text[],boolean,bytea,text,boolean,text,boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.doctor_listing_grant(uuid,text,text,text,text,text[],boolean,bytea,text,boolean,text,boolean) TO clinic_app;--> statement-breakpoint

-- 3. Row 9 (SP-13): private helper + treatment preparation on _site_build_facts, site_admin_view, site_commit_publish.
CREATE FUNCTION public._site_preparation(p_text text, p_days integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  -- Line breaks at the ends go too: the app trims them (projectTreatment), and one letter of difference refuses the whole publication.
  SELECT CASE
    WHEN t.v = '' THEN NULL
    WHEN p_days > 0 THEN 'Mulai ' || p_days::text || ' hari sebelumnya. ' || t.v
    ELSE t.v
  END FROM (SELECT btrim(coalesce(p_text, ''), E' \t\n\r' || chr(160))) t(v);
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public._site_preparation(text, integer) FROM PUBLIC;--> statement-breakpoint

-- _site_build_facts (latest body 0614): adds preparation on each treatment.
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
      'preparation', public._site_preparation(cv.before_text, cv.before_days),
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
$function$;--> statement-breakpoint

-- site_admin_view (latest body 0173): adds preparation on each service.
CREATE OR REPLACE FUNCTION public.site_admin_view() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz := clock_timestamp();
  v_site jsonb;
  v_legal_name text;
  v_counsel_id uuid;
  v_missing jsonb;
  v_branches jsonb;
  v_services jsonb;
  v_versions jsonb;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing','facility_head'], NULL);
  SELECT legal_name INTO v_legal_name FROM public.tenants WHERE id = a.tenant_id;
  v_counsel_id := public._public_site_counsel_approval(a.tenant_id);

  SELECT jsonb_build_object(
    'slug', s.slug,
    'state', s.state,
    'firstPublishedAt', s.first_published_at,
    'publishedVersion', s.published_version,
    'brandName', s.brand_name,
    'accentHex', s.accent_hex,
    'heroPhoto', s.hero_photo,
    'logo', s.logo,
    'oneLine', s.one_line,
    'showTreatments', s.show_treatments,
    'showBranches', s.show_branches,
    'showDoctors', s.show_doctors,
    'tariffListAllowed', s.tariff_list_allowed,
    'doctorTitlesAllowed', s.doctor_titles_allowed,
    'counselApprovalId', s.counsel_approval_id,
    'metaPixelId', s.meta_pixel_id,
    'gaMeasurementId', s.ga_measurement_id
  ) INTO v_site
  FROM public.public_sites s WHERE s.tenant_id = a.tenant_id;

  SELECT coalesce(jsonb_agg(m.label ORDER BY m.obligation_key), '[]'::jsonb)
    INTO v_missing
    FROM public.feature_gate_missing('public_site_publish') m;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'code', b.code,
      'slug', lower(b.code),
      'name', b.name,
      'timezone', b.timezone,
      'inPublishWindow', (b.publish_from IS NOT NULL AND b.publish_from <= v_now AND (b.publish_until IS NULL OR b.publish_until > v_now)),
      'publishFrom', b.publish_from,
      'publishUntil', b.publish_until
    ) ORDER BY b.code
  ), '[]'::jsonb) INTO v_branches
  FROM public.branches b WHERE b.tenant_id = a.tenant_id;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'itemId', ci.id,
      'code', ci.code,
      'name', cv.name,
      'category', cv.category,
      'activeVersion', cv.version,
      'onlineBookable', cv.online_bookable,
      'contraindications', cv.contraindications,
      'preparation', public._site_preparation(cv.before_text, cv.before_days),
      'durationMin', cv.treatment_min,
      'webField', CASE WHEN wf.id IS NULL THEN NULL ELSE jsonb_build_object(
        'publicSlug', wf.public_slug,
        'published', wf.published,
        'publishPrice', wf.publish_price,
        'purpose', wf.purpose,
        'performedBy', wf.performed_by,
        'downtime', wf.downtime,
        'sessions', wf.sessions,
        'intervalDays', wf.interval_days,
        'priceNote', wf.price_note,
        'heroPhoto', wf.hero_photo,
        'heroAlt', wf.hero_alt,
        'caption', wf.caption,
        'clinicalReviewedVersion', wf.clinical_reviewed_version,
        'clinicalReviewedArtifactSha', wf.clinical_reviewed_artifact_sha,
        'clinicalReviewedAt', wf.clinical_reviewed_at,
        'currentArtifactSha', public._site_web_review_artifact_sha(
          wf.public_slug, cv.name, wf.purpose, wf.performed_by,
          cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
          cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
        ),
        'clinicalReviewCurrent', (
          wf.clinical_reviewed_version = cv.version
          AND wf.clinical_reviewed_artifact_sha IS NOT NULL
          AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
            wf.public_slug, cv.name, wf.purpose, wf.performed_by,
            cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
            cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
          )
        )
      ) END
    ) ORDER BY ci.code
  ), '[]'::jsonb) INTO v_services
  FROM public.catalog_items ci
  JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
  LEFT JOIN public.public_web_fields wf ON wf.tenant_id = ci.tenant_id AND wf.item_id = ci.id
  WHERE ci.tenant_id = a.tenant_id AND ci.kind = 'service';

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'version', v.version,
      'slug', v.slug,
      'publishedAt', v.published_at,
      'tariffListAllowed', v.tariff_list_allowed
    ) ORDER BY v.version DESC
  ), '[]'::jsonb) INTO v_versions
  FROM (
    SELECT version, slug, published_at, tariff_list_allowed
      FROM public.public_site_versions
     WHERE tenant_id = a.tenant_id
     ORDER BY version DESC
     LIMIT 10
  ) v;

  RETURN jsonb_build_object(
    'site', v_site,
    'suggestedSlug', regexp_replace(lower(regexp_replace(coalesce(v_legal_name, 'klinik'), '^(pt|cv)\.?\s+', '', 'i')), '[^a-z0-9]+', '-', 'g'),
    'counselGateOpen', (v_counsel_id IS NOT NULL),
    'currentCounselApprovalId', v_counsel_id,
    'counselMissingLabels', v_missing,
    'branches', v_branches,
    'services', v_services,
    'recentVersions', v_versions
  );
END
$$;--> statement-breakpoint

-- site_commit_publish (latest body 0173): optional preparation key checked against locked before_text/before_days;
-- snapshots from the previous app image without the key stay publishable without preparation.
CREATE OR REPLACE FUNCTION public.site_commit_publish(p_snapshot jsonb, p_expected_facts_sha text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_site public.public_sites%ROWTYPE;
  v_counsel_id uuid;
  v_facts jsonb;
  v_tariff_allowed boolean;
  v_now timestamptz := clock_timestamp();
  v_next_ver integer;
  v_snap_sha text;
  v_branch jsonb;
  v_hr jsonb;
  v_t jsonb;
  v_bt jsonb;
  v_bs text;
  v_lk text;
  v_lp jsonb;
  v_wf record;
  v_expected_price bigint;
  v_allowed_branches text[];
  v_canonical_branches jsonb;
  v_canonical_treatments jsonb;
  v_canonical_legal jsonb;
  v_canonical_sections jsonb;
  v_stored_snapshot jsonb;
  v_consult_tariff jsonb := jsonb_build_object('kind', 'consultation', 'text', 'Harga dijelaskan saat konsultasi');
  v_expected_branch jsonb;
  v_expected_treatment jsonb;
  v_current_review_sha text;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], 'public_site');
  PERFORM public.feature_gate_lock('public_site_publish');
  SELECT * INTO v_site FROM public.public_sites s WHERE s.tenant_id = a.tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings missing' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.public_web_fields wf WHERE wf.tenant_id = a.tenant_id ORDER BY wf.item_id FOR SHARE;
  PERFORM 1 FROM public.catalog_versions cv WHERE cv.tenant_id = a.tenant_id AND cv.state = 'active' ORDER BY cv.item_id FOR SHARE;

  v_counsel_id := public._public_site_counsel_approval(a.tenant_id);
  IF v_counsel_id IS NULL THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: public_site_counsel unapproved or expired' USING ERRCODE = '55000';
  END IF;

  v_facts := public._site_build_facts(a.tenant_id);
  IF p_expected_facts_sha IS DISTINCT FROM (v_facts->>'factsSha256') THEN
    RAISE EXCEPTION 'ERR_CONFLICT: master facts changed between projection and publish' USING ERRCODE = '55000';
  END IF;

  -- Build authoritative canonical projections strictly from locked approved DB sources.
  v_tariff_allowed := (v_site.counsel_approval_id = v_counsel_id AND v_site.tariff_list_allowed);
  v_canonical_sections := jsonb_build_object(
    'treatments', v_site.show_treatments,
    'branches', v_site.show_branches,
    'doctors', v_site.show_doctors
  );

  SELECT coalesce(array_agg(lower(b.code) ORDER BY lower(b.code)), ARRAY[]::text[]),
         coalesce(jsonb_agg(
           jsonb_build_object(
             'slug', lower(b.code),
             'name', btrim(b.name),
             'city', btrim(coalesce(nullif(split_part(coalesce(b.address, ''), ',', 2), ''), b.name)),
             'timezone', coalesce(nullif(b.timezone, ''), 'Asia/Jakarta'),
             'address', NULLIF(btrim(coalesce(b.address, '')), ''),
             'mapUrl', CASE
               WHEN b.map_url IS NOT NULL AND length(btrim(b.map_url)) <= 450 AND btrim(b.map_url) ~ '^https://(maps\.google\.com|www\.google\.com/maps|maps\.app\.goo\.gl)/[^\s"''<>]+$'
               THEN btrim(b.map_url) ELSE NULL END,
             'whatsapp', CASE
               WHEN b.whatsapp_number IS NOT NULL AND regexp_replace(b.whatsapp_number, '[^0-9]', '', 'g') ~ '^[1-9][0-9]{7,14}$'
               THEN regexp_replace(b.whatsapp_number, '[^0-9]', '', 'g') ELSE NULL END,
             'hours', coalesce((
               SELECT jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI')) ORDER BY h.weekday, h.opens)
                 FROM public.branch_hours h
                WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id
             ), '[]'::jsonb),
             'closures', '[]'::jsonb
           ) ORDER BY lower(b.code)
         ), '[]'::jsonb)
    INTO v_allowed_branches, v_canonical_branches
    FROM public.branches b
   WHERE b.tenant_id = a.tenant_id
     AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now);

  IF coalesce(array_length(v_allowed_branches, 1), 0) = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: at least one active branch required' USING ERRCODE = '22023';
  END IF;

  v_canonical_legal := public._site_canonical_legal_pages(v_facts->'templateVars');

  -- 1. Strict fail-closed validation of caller-supplied p_snapshot (top-level + every nested object).
  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: snapshot must be object' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_snapshot) k
     WHERE k <> ALL (ARRAY['brand','slug','accent','heroPhoto','logo','oneLine','sections','branches','treatments','doctors','legalPages','builtAt'])
  ) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted top-level snapshot key' USING ERRCODE = '22023';
  END IF;
  IF position(a.tenant_id::text in p_snapshot::text) > 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: raw tenant_id forbidden in public snapshot' USING ERRCODE = '22023';
  END IF;
  IF (p_snapshot->>'slug') IS DISTINCT FROM v_site.slug
     OR (p_snapshot->>'brand') IS DISTINCT FROM btrim(v_site.brand_name)
     OR (p_snapshot->>'accent') IS DISTINCT FROM (CASE WHEN v_site.accent_hex ~* '^#[0-9a-f]{6}$' THEN v_site.accent_hex ELSE NULL END)
     OR (p_snapshot->>'oneLine') IS DISTINCT FROM NULLIF(btrim(coalesce(v_site.one_line, '')), '') THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: top-level site fields mismatch locked source' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_snapshot->'sections') <> 'object'
     OR (p_snapshot->'sections') IS DISTINCT FROM v_canonical_sections THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: sections mismatch locked source' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_snapshot->'doctors') <> 'array' OR jsonb_array_length(p_snapshot->'doctors') <> 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: doctors must be empty array until T-125' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-10 (0173): the hero photo and the logo are re-pointed at the current slug (_site_media_ref).
  IF (p_snapshot->>'heroPhoto') IS DISTINCT FROM public._site_media_ref(v_site.slug, v_site.hero_photo) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: heroPhoto mismatch or invalid ref' USING ERRCODE = '22023';
  END IF;
  IF (p_snapshot->>'logo') IS DISTINCT FROM public._site_media_ref(v_site.slug, v_site.logo) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: logo mismatch or invalid ref' USING ERRCODE = '22023';
  END IF;

  -- 2. Strict nested branch validation (reject NULL/missing slugs, unknown keys, closures, or tampered values).
  IF jsonb_typeof(p_snapshot->'branches') <> 'array' OR jsonb_array_length(p_snapshot->'branches') = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branches must be non-empty array' USING ERRCODE = '22023';
  END IF;
  FOR v_branch IN SELECT * FROM jsonb_array_elements(p_snapshot->'branches') LOOP
    IF jsonb_typeof(v_branch) <> 'object' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branch item must be object' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(v_branch) bk
       WHERE bk <> ALL (ARRAY['slug','name','city','timezone','address','mapUrl','whatsapp','hours','closures'])
    ) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted nested branch key' USING ERRCODE = '22023';
    END IF;
    IF (v_branch->>'slug') IS NULL OR btrim(v_branch->>'slug') = '' OR NOT ((v_branch->>'slug') = ANY (v_allowed_branches)) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: missing or unauthorized branch slug %', coalesce(v_branch->>'slug', '<NULL>') USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_branch->'closures') <> 'array' OR jsonb_array_length(v_branch->'closures') <> 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: stored branch closures must be empty' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_branch->'hours') <> 'array' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branch hours must be array' USING ERRCODE = '22023';
    END IF;
    FOR v_hr IN SELECT * FROM jsonb_array_elements(v_branch->'hours') LOOP
      IF jsonb_typeof(v_hr) <> 'object' OR EXISTS (
        SELECT 1 FROM jsonb_object_keys(v_hr) hk WHERE hk <> ALL (ARRAY['weekday','opens','closes'])
      ) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted branch hour key' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    SELECT cb INTO v_expected_branch
      FROM jsonb_array_elements(v_canonical_branches) cb
     WHERE cb->>'slug' = v_branch->>'slug'
     LIMIT 1;
    IF v_expected_branch IS NULL OR v_branch IS DISTINCT FROM v_expected_branch THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branch payload mismatch locked master for %', v_branch->>'slug' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF jsonb_array_length(p_snapshot->'branches') <> jsonb_array_length(v_canonical_branches) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branch set mismatch locked active branches' USING ERRCODE = '22023';
  END IF;

  -- 3. Strict nested legalPages validation (exact 3 keys, strict nested keys, exact canonical rendered body & sha256).
  IF jsonb_typeof(p_snapshot->'legalPages') <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: legalPages must be object' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_snapshot->'legalPages') lk
     WHERE lk <> ALL (ARRAY['kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan'])
  ) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted legalPages key' USING ERRCODE = '22023';
  END IF;
  FOREACH v_lk IN ARRAY ARRAY['kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan'] LOOP
    v_lp := (p_snapshot->'legalPages')->v_lk;
    IF v_lp IS NULL OR jsonb_typeof(v_lp) <> 'object' OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(v_lp) lpk WHERE lpk <> ALL (ARRAY['kind','version','templateSha256','body'])
    ) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid legalPage shape for %', v_lk USING ERRCODE = '22023';
    END IF;
    IF v_lp IS DISTINCT FROM (v_canonical_legal->v_lk) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: legalPage mismatch locked template for %', v_lk USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- 4. Build authoritative canonical treatments from locked reviewed sources & validate caller treatments fail-closed.
  IF v_site.show_treatments THEN
    SELECT coalesce(jsonb_agg(t_row.obj ORDER BY t_row.slug), '[]'::jsonb)
      INTO v_canonical_treatments
      FROM (
        SELECT
          wf.public_slug AS slug,
          jsonb_build_object(
            'slug', wf.public_slug,
            'name', btrim(cv.name),
            'category', NULLIF(btrim(coalesce(cv.category, '')), ''),
            'purpose', btrim(wf.purpose),
            'performedBy', btrim(wf.performed_by),
            'duration', CASE WHEN cv.treatment_min IS NOT NULL AND cv.treatment_min > 0
              THEN public._site_format_id_int(cv.treatment_min::bigint) || ' menit' ELSE NULL END,
            'downtime', NULLIF(btrim(coalesce(wf.downtime, '')), ''),
            'sessions', CASE WHEN wf.sessions IS NOT NULL AND wf.sessions > 0 THEN
              public._site_format_id_int(wf.sessions::bigint) || ' sesi' ||
              CASE WHEN wf.interval_days IS NOT NULL AND wf.interval_days > 0
                THEN ', jarak ' || public._site_format_id_int(wf.interval_days::bigint) || ' hari' ELSE '' END
              ELSE NULL END,
            'contraindications', NULLIF(btrim(coalesce(cv.contraindications, '')), ''),
            'heroPhoto', CASE
              WHEN wf.hero_photo IS NOT NULL AND btrim(wf.hero_photo) ~ '^/media/public/[a-z0-9-]+/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$'
              THEN btrim(wf.hero_photo) ELSE NULL END,
            'heroAlt', NULLIF(btrim(coalesce(wf.hero_alt, '')), ''),
            'caption', NULLIF(btrim(coalesce(wf.caption, '')), ''),
            'tariff', CASE
              WHEN v_tariff_allowed AND wf.publish_price AND br.first_price IS NOT NULL AND br.first_price > 0 THEN
                jsonb_build_object(
                  'kind', 'amount',
                  'amount', br.first_price,
                  'text', 'Rp' || public._site_format_id_int(br.first_price),
                  'note', NULLIF(btrim(coalesce(wf.price_note, '')), '')
                )
              ELSE v_consult_tariff
            END,
            'bookable', cv.online_bookable,
            'branchSlugs', br.slugs,
            'branchTariffs', br.tariffs
          ) || CASE
            WHEN public._site_preparation(cv.before_text, cv.before_days) IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object('preparation', public._site_preparation(cv.before_text, cv.before_days))
          END AS obj
        FROM public.public_web_fields wf
        JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
        JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
        JOIN LATERAL (
          SELECT
            jsonb_agg(sub.bslug ORDER BY sub.bslug) AS slugs,
            (array_agg(sub.eff_price ORDER BY sub.bslug) FILTER (WHERE sub.eff_price IS NOT NULL))[1] AS first_price,
            jsonb_agg(
              jsonb_build_object(
                'branchSlug', sub.bslug,
                'tariff', CASE
                  WHEN v_tariff_allowed AND wf.publish_price AND sub.eff_price IS NOT NULL AND sub.eff_price > 0 THEN
                    jsonb_build_object(
                      'kind', 'amount',
                      'amount', sub.eff_price,
                      'text', 'Rp' || public._site_format_id_int(sub.eff_price),
                      'note', NULLIF(btrim(coalesce(wf.price_note, '')), '')
                    )
                  ELSE v_consult_tariff
                END
              ) ORDER BY sub.bslug
            ) AS tariffs
          FROM (
            SELECT
              lower(b.code) AS bslug,
              coalesce((
                SELECT bp.price
                  FROM public.branch_prices bp
                 WHERE bp.tenant_id = a.tenant_id AND bp.branch_id = b.id AND bp.item_id = ci.id
                   AND bp.state = 'active' AND bp.effective_from <= v_now
                 ORDER BY bp.effective_from DESC, bp.created_at DESC
                 LIMIT 1
              ), cv.normal_price) AS eff_price
            FROM public.branch_services bs
            JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
            WHERE bs.tenant_id = a.tenant_id AND bs.item_id = ci.id
              AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
              AND (b.publish_until IS NULL OR b.publish_until > v_now)
          ) sub
        ) br ON br.slugs IS NOT NULL
        WHERE wf.tenant_id = a.tenant_id
          AND wf.published = true
          AND wf.clinical_reviewed_version = cv.version
          AND wf.clinical_reviewed_artifact_sha IS NOT NULL
          AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
            wf.public_slug, cv.name, wf.purpose, wf.performed_by,
            cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
            cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
          )
      ) t_row;
  ELSE
    v_canonical_treatments := '[]'::jsonb;
  END IF;

  IF jsonb_typeof(p_snapshot->'treatments') <> 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: treatments must be array' USING ERRCODE = '22023';
  END IF;
  -- Expand-only: a snapshot from the previous app image lacks 'preparation'; drop the key on matching entries so it still publishes without it.
  SELECT coalesce(jsonb_agg(
    CASE
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_snapshot->'treatments') st
         WHERE jsonb_typeof(st) = 'object' AND st->>'slug' = u.ct->>'slug' AND NOT (st ? 'preparation')
      ) AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_snapshot->'treatments') st
         WHERE jsonb_typeof(st) = 'object' AND st->>'slug' = u.ct->>'slug' AND (st ? 'preparation')
      ) THEN u.ct - 'preparation'
      ELSE u.ct
    END
    ORDER BY u.ord
  ), '[]'::jsonb)
    INTO v_canonical_treatments
    FROM jsonb_array_elements(v_canonical_treatments) WITH ORDINALITY AS u(ct, ord);
  IF NOT v_site.show_treatments AND jsonb_array_length(p_snapshot->'treatments') <> 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: treatments must be empty when section hidden' USING ERRCODE = '22023';
  END IF;

  FOR v_t IN SELECT * FROM jsonb_array_elements(p_snapshot->'treatments') LOOP
    IF jsonb_typeof(v_t) <> 'object' OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(v_t) tk
       WHERE tk <> ALL (ARRAY['slug','name','category','purpose','performedBy','duration','downtime','sessions','contraindications','preparation','heroPhoto','heroAlt','caption','tariff','bookable','branchSlugs','branchTariffs'])
    ) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted treatment field for %', coalesce(v_t->>'slug', '<NULL>') USING ERRCODE = '22023';
    END IF;
    IF (v_t->>'slug') IS NULL OR btrim(v_t->>'slug') = '' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: missing treatment slug' USING ERRCODE = '22023';
    END IF;

    SELECT wf.item_id, wf.public_slug, wf.publish_price, wf.purpose, wf.performed_by,
           wf.downtime, wf.sessions, wf.interval_days, wf.hero_photo, wf.hero_alt, wf.caption,
           wf.clinical_reviewed_version, wf.clinical_reviewed_artifact_sha,
           cv.version AS active_version, cv.name AS active_name, cv.treatment_min,
           cv.contraindications, cv.normal_price
      INTO v_wf
      FROM public.public_web_fields wf
      JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
      JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
     WHERE wf.tenant_id = a.tenant_id AND wf.public_slug = (v_t->>'slug') AND wf.published = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unpublished or unknown treatment %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
    v_current_review_sha := public._site_web_review_artifact_sha(
      v_wf.public_slug, v_wf.active_name, v_wf.purpose, v_wf.performed_by,
      v_wf.treatment_min, v_wf.downtime, v_wf.sessions, v_wf.interval_days,
      v_wf.contraindications, v_wf.hero_photo, v_wf.hero_alt, v_wf.caption
    );
    IF v_wf.clinical_reviewed_version IS DISTINCT FROM v_wf.active_version
       OR v_wf.clinical_reviewed_artifact_sha IS NULL
       OR v_wf.clinical_reviewed_artifact_sha IS DISTINCT FROM v_current_review_sha THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unreviewed treatment %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;

    -- Validate nested tariff object shape strictly
    IF jsonb_typeof(v_t->'tariff') <> 'object' OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(v_t->'tariff') tfk WHERE tfk <> ALL (ARRAY['kind','amount','text','note'])
    ) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid tariff object for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
    IF NOT (v_tariff_allowed AND v_wf.publish_price) AND (v_t->'tariff') IS DISTINCT FROM v_consult_tariff THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: hidden tariff leaked for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;

    -- Validate nested branchSlugs & branchTariffs fail-closed (no NULL slugs, no unknown nested keys)
    IF jsonb_typeof(v_t->'branchSlugs') <> 'array' OR jsonb_array_length(v_t->'branchSlugs') = 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid branchSlugs for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
    FOR v_bs IN SELECT jsonb_array_elements_text(v_t->'branchSlugs') LOOP
      IF v_bs IS NULL OR NOT (v_bs = ANY (v_allowed_branches)) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unauthorized treatment branchSlug %', coalesce(v_bs, '<NULL>') USING ERRCODE = '22023';
      END IF;
    END LOOP;

    IF jsonb_typeof(v_t->'branchTariffs') <> 'array' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branchTariffs must be array for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
    FOR v_bt IN SELECT * FROM jsonb_array_elements(v_t->'branchTariffs') LOOP
      IF jsonb_typeof(v_bt) <> 'object' OR EXISTS (
        SELECT 1 FROM jsonb_object_keys(v_bt) btk WHERE btk <> ALL (ARRAY['branchSlug','tariff'])
      ) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted branchTariff key for %', v_t->>'slug' USING ERRCODE = '22023';
      END IF;
      IF (v_bt->>'branchSlug') IS NULL OR NOT ((v_bt->>'branchSlug') = ANY (v_allowed_branches)) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: missing or unauthorized branchTariff branch %', coalesce(v_bt->>'branchSlug', '<NULL>') USING ERRCODE = '22023';
      END IF;
      IF jsonb_typeof(v_bt->'tariff') <> 'object' OR EXISTS (
        SELECT 1 FROM jsonb_object_keys(v_bt->'tariff') btfk WHERE btfk <> ALL (ARRAY['kind','amount','text','note'])
      ) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid nested branchTariff tariff for %', v_t->>'slug' USING ERRCODE = '22023';
      END IF;
      IF NOT (v_tariff_allowed AND v_wf.publish_price) THEN
        IF (v_bt->'tariff') IS DISTINCT FROM v_consult_tariff THEN
          RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: hidden branch tariff leaked' USING ERRCODE = '22023';
        END IF;
      ELSIF (v_bt->'tariff'->>'kind') = 'amount' THEN
        SELECT coalesce((
          SELECT bp.price
            FROM public.branch_prices bp
            JOIN public.branches b ON b.tenant_id = bp.tenant_id AND b.id = bp.branch_id
           WHERE bp.tenant_id = a.tenant_id AND lower(b.code) = (v_bt->>'branchSlug')
             AND bp.item_id = v_wf.item_id AND bp.state = 'active' AND bp.effective_from <= v_now
           ORDER BY bp.effective_from DESC, bp.created_at DESC
           LIMIT 1
        ), v_wf.normal_price) INTO v_expected_price;
        IF ((v_bt->'tariff'->>'amount')::bigint) IS DISTINCT FROM v_expected_price THEN
          RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: price mismatch for %', v_t->>'slug' USING ERRCODE = '22023';
        END IF;
      END IF;
    END LOOP;

    -- Exact equality against authoritative SQL canonical treatment projection
    SELECT ct INTO v_expected_treatment
      FROM jsonb_array_elements(v_canonical_treatments) ct
     WHERE ct->>'slug' = v_t->>'slug'
     LIMIT 1;
    IF v_expected_treatment IS NULL OR v_t IS DISTINCT FROM v_expected_treatment THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: treatment payload mismatch locked reviewed source for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF jsonb_array_length(p_snapshot->'treatments') <> jsonb_array_length(v_canonical_treatments) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: treatment set mismatch locked reviewed treatments' USING ERRCODE = '22023';
  END IF;

  -- Fail closed even if caller omitted a published live-branch treatment whose clinical review is missing or stale.
  IF v_site.show_treatments AND EXISTS (
    SELECT 1
      FROM public.public_web_fields wf
      JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
      JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
     WHERE wf.tenant_id = a.tenant_id
       AND wf.published = true
       AND EXISTS (
         SELECT 1
           FROM public.branch_services bs
           JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
          WHERE bs.tenant_id = a.tenant_id AND bs.item_id = ci.id
            AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
            AND (b.publish_until IS NULL OR b.publish_until > v_now)
       )
       AND (
         wf.clinical_reviewed_version IS DISTINCT FROM cv.version
         OR wf.clinical_reviewed_artifact_sha IS NULL
         OR wf.clinical_reviewed_artifact_sha IS DISTINCT FROM public._site_web_review_artifact_sha(
           wf.public_slug, cv.name, wf.purpose, wf.performed_by,
           cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
           cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
         )
       )
  ) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unreviewed or stale clinical review on published treatment' USING ERRCODE = '22023';
  END IF;

  -- Construct stored snapshot strictly from authoritative locked SQL facts (never raw caller JSON!).
  v_stored_snapshot := jsonb_build_object(
    'brand', btrim(v_site.brand_name),
    'slug', v_site.slug,
    'accent', CASE WHEN v_site.accent_hex ~* '^#[0-9a-f]{6}$' THEN v_site.accent_hex ELSE NULL END,
    'heroPhoto', public._site_media_ref(v_site.slug, v_site.hero_photo),
    'logo', public._site_media_ref(v_site.slug, v_site.logo),
    'oneLine', NULLIF(btrim(coalesce(v_site.one_line, '')), ''),
    'sections', v_canonical_sections,
    'branches', v_canonical_branches,
    'treatments', v_canonical_treatments,
    'doctors', '[]'::jsonb,
    'legalPages', v_canonical_legal,
    'builtAt', to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  SELECT coalesce(max(version), 0) + 1 INTO v_next_ver
    FROM public.public_site_versions
   WHERE tenant_id = a.tenant_id;

  v_snap_sha := encode(sha256(convert_to(v_stored_snapshot::text, 'UTF8')), 'hex');

  INSERT INTO public.public_site_versions (
    tenant_id, site_id, version, slug, counsel_approval_id,
    tariff_list_allowed, doctor_titles_allowed,
    snapshot, snapshot_sha256, published_by, published_as, published_at
  ) VALUES (
    a.tenant_id, v_site.id, v_next_ver, v_site.slug, v_counsel_id,
    v_tariff_allowed, (v_site.counsel_approval_id = v_counsel_id AND v_site.doctor_titles_allowed),
    v_stored_snapshot, v_snap_sha, a.staff_id, a.role, v_now
  );

  UPDATE public.public_sites
     SET state = 'published',
         first_published_at = coalesce(first_published_at, v_now),
         published_version = v_next_ver,
         counsel_approval_id = v_counsel_id,
         tariff_list_allowed = v_tariff_allowed,
         doctor_titles_allowed = (v_site.counsel_approval_id = v_counsel_id AND v_site.doctor_titles_allowed),
         updated_by = a.staff_id,
         updated_at = v_now
   WHERE tenant_id = a.tenant_id;

  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_published');
  RETURN jsonb_build_object('version', v_next_ver, 'slug', v_site.slug);
END
$$;--> statement-breakpoint

-- 4. Row 10 (G7): published-branch work shifts for one doctor over the next 28 days (excluding leave), scoped like doctor_listing_list.
CREATE FUNCTION public.doctor_listing_hours(p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_a record;
  v_now timestamptz := clock_timestamp();
  v_can_read boolean := false;
  v_only uuid; -- the one branch this reader may look at; null = every branch
  v_elsewhere boolean := false;
  v_rows jsonb;
BEGIN
  SELECT * INTO v_a FROM public.approval_actor();
  IF p_staff IS NOT NULL THEN
    IF v_a.role IN ('owner', 'admin_pusat') THEN
      SELECT EXISTS (
        SELECT 1 FROM public.staff s
         WHERE s.tenant_id = v_a.tenant_id AND s.id = p_staff
      ) INTO v_can_read;
    ELSIF v_a.role = 'doctor' AND p_staff = v_a.staff_id THEN
      v_can_read := true;
    ELSIF v_a.role = 'facility_head' AND v_a.branch_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.staff_branches sb
         WHERE sb.tenant_id = v_a.tenant_id
           AND sb.staff_id = p_staff
           AND sb.role = 'doctor'
           AND sb.branch_id = v_a.branch_id
      ) INTO v_can_read;
      -- the roster of another branch is not theirs to read (0060 gives this role no colleague's shifts at all); their own shifts are
      IF p_staff IS DISTINCT FROM v_a.staff_id THEN
        v_only := v_a.branch_id;
      END IF;
    END IF;
  END IF;
  IF NOT v_can_read THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: actor cannot read doctor listing hours' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'branch', b.name,
      'from', to_char((v_now AT TIME ZONE b.timezone)::date, 'YYYY-MM-DD'),
      'date', to_char(sh.shift_date, 'YYYY-MM-DD'),
      'starts', to_char(sh.starts, 'HH24:MI'),
      'ends', to_char(sh.ends, 'HH24:MI')
    ) ORDER BY b.name, sh.shift_date, sh.starts
  ), '[]'::jsonb)
    INTO v_rows
    FROM public.staff_shifts sh
    JOIN public.branches b ON b.tenant_id = sh.tenant_id AND b.id = sh.branch_id
   WHERE sh.tenant_id = v_a.tenant_id
     AND sh.staff_id = p_staff
     AND sh.kind = 'work'
     AND (v_only IS NULL OR sh.branch_id = v_only)
     AND b.publish_from IS NOT NULL
     AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now)
     AND sh.shift_date BETWEEN (v_now AT TIME ZONE b.timezone)::date
                           AND ((v_now AT TIME ZONE b.timezone)::date + 27)
     AND NOT public.staff_leave_on(v_a.tenant_id, p_staff, b.id, sh.shift_date);

  -- Only that the rows are not the whole; no branch, no hours, and leave is not looked at, so the answer cannot give one away.
  IF v_only IS NOT NULL THEN
    v_elsewhere := EXISTS (
      SELECT 1 FROM public.staff_shifts sh
        JOIN public.branches b ON b.tenant_id = sh.tenant_id AND b.id = sh.branch_id
       WHERE sh.tenant_id = v_a.tenant_id AND sh.staff_id = p_staff AND sh.kind = 'work' AND sh.branch_id <> v_only
         AND b.publish_from IS NOT NULL AND b.publish_from <= v_now AND (b.publish_until IS NULL OR b.publish_until > v_now)
         AND sh.shift_date BETWEEN (v_now AT TIME ZONE b.timezone)::date AND ((v_now AT TIME ZONE b.timezone)::date + 27)
    );
  END IF;

  -- `branches`: the names on the public site, to read them in a text that somebody wrote.
  RETURN jsonb_build_object('rows', v_rows, 'elsewhere', v_elsewhere, 'branches', coalesce((
    SELECT jsonb_agg(b.name ORDER BY b.name) FROM public.branches b
     WHERE b.tenant_id = v_a.tenant_id AND b.publish_from IS NOT NULL AND b.publish_from <= v_now AND (b.publish_until IS NULL OR b.publish_until > v_now)
  ), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.doctor_listing_hours(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.doctor_listing_hours(uuid) TO clinic_app;--> statement-breakpoint
