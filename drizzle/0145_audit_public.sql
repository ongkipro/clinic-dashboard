-- HYG-AUDIT-2 lane "public" (R3). Redefines four existing functions; no table, grant or policy changes.
-- Every function keeps its signature, volatility, SECURITY DEFINER (or not), search_path and existing grants
-- (CREATE OR REPLACE keeps the ACL).
-- 1. G-32: _site_build_facts fills the legal-page tokens from the vendor profile (vendor_identity(), placeholder
--    marked as receipts do, 0087) and from the first branch published now; no fake email or processor name.
-- 2. F2-16 (SQL half): site_save_settings / site_save_web_field keep stored values for fields no form sends.
-- 3. G-33: public_booking_catalog adds each published branch's SET-10 DP rule (dpBooking, dpCutoffHours), and
--    public_booking_otp_verify_and_book holds for a DP only when that rule is on (body otherwise identical to 0138).

-- 1. G-32
CREATE OR REPLACE FUNCTION public._site_build_facts(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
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
   WHERE t.is_active = true;

  v_core := jsonb_build_object(
    'counselApproved', (v_counsel_id IS NOT NULL),
    'counselApprovalId', v_counsel_id,
    'tariffListAllowed', v_tariff_allowed,
    'brand', v_site.brand_name,
    'slug', v_site.slug,
    'accent', v_site.accent_hex,
    'heroPhoto', v_site.hero_photo,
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
      -- never as a plausible fake. The clinic has no email field yet (owner decision pending), so it is always marked.
      'klinik.alamat', coalesce(v_primary_addr, 'Alamat klinik (belum diisi)'),
      'klinik.kontak', coalesce(v_primary_wa, 'Kontak klinik (belum diisi)'),
      'klinik.email', 'Email klinik (belum diisi)',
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
$$;--> statement-breakpoint

-- 2. F2-16
CREATE OR REPLACE FUNCTION public.site_save_settings(
  p_slug text,
  p_brand_name text,
  p_accent_hex text,
  p_hero_photo text,
  p_one_line text,
  p_show_treatments boolean,
  p_show_branches boolean,
  p_show_doctors boolean,
  p_tariff_list_allowed boolean,
  p_doctor_titles_allowed boolean
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_counsel_id uuid;
  v_row public.public_sites%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  PERFORM public.feature_gate_lock('public_site_publish');
  v_counsel_id := public._public_site_counsel_approval(a.tenant_id);

  IF (p_tariff_list_allowed OR p_doctor_titles_allowed) AND v_counsel_id IS NULL THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: counsel approval required for optional permissions' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.public_sites (
    tenant_id, slug, brand_name, accent_hex, hero_photo, one_line,
    show_treatments, show_branches, show_doctors,
    tariff_list_allowed, doctor_titles_allowed, counsel_approval_id,
    updated_by, updated_at
  ) VALUES (
    a.tenant_id, v_slug, btrim(p_brand_name), p_accent_hex, p_hero_photo, NULLIF(btrim(coalesce(p_one_line, '')), ''),
    coalesce(p_show_treatments, true), coalesce(p_show_branches, true), coalesce(p_show_doctors, false),
    coalesce(p_tariff_list_allowed, false), coalesce(p_doctor_titles_allowed, false),
    CASE WHEN coalesce(p_tariff_list_allowed, false) OR coalesce(p_doctor_titles_allowed, false) THEN v_counsel_id ELSE NULL END,
    a.staff_id, clock_timestamp()
  )
  ON CONFLICT (tenant_id) DO UPDATE SET
    slug = EXCLUDED.slug,
    brand_name = EXCLUDED.brand_name,
    accent_hex = EXCLUDED.accent_hex,
    -- F2-16: no form renders the hero photo; an absent value keeps the stored one.
    hero_photo = coalesce(EXCLUDED.hero_photo, public.public_sites.hero_photo),
    one_line = EXCLUDED.one_line,
    show_treatments = EXCLUDED.show_treatments,
    show_branches = EXCLUDED.show_branches,
    show_doctors = EXCLUDED.show_doctors,
    tariff_list_allowed = EXCLUDED.tariff_list_allowed,
    doctor_titles_allowed = EXCLUDED.doctor_titles_allowed,
    counsel_approval_id = CASE
      WHEN EXCLUDED.tariff_list_allowed OR EXCLUDED.doctor_titles_allowed THEN v_counsel_id
      ELSE public.public_sites.counsel_approval_id
    END,
    updated_by = a.staff_id,
    updated_at = clock_timestamp()
  RETURNING * INTO v_row;

  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_settings_saved');
  RETURN jsonb_build_object(
    'slug', v_row.slug, 'state', v_row.state, 'firstPublishedAt', v_row.first_published_at,
    'publishedVersion', v_row.published_version, 'brandName', v_row.brand_name,
    'accentHex', v_row.accent_hex, 'heroPhoto', v_row.hero_photo, 'oneLine', v_row.one_line,
    'showTreatments', v_row.show_treatments, 'showBranches', v_row.show_branches, 'showDoctors', v_row.show_doctors,
    'tariffListAllowed', v_row.tariff_list_allowed, 'doctorTitlesAllowed', v_row.doctor_titles_allowed,
    'counselApprovalId', v_row.counsel_approval_id, 'metaPixelId', v_row.meta_pixel_id, 'gaMeasurementId', v_row.ga_measurement_id
  );
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_SLUG_TAKEN: slug already taken' USING ERRCODE = '23505';
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.site_save_web_field(
  p_item_id uuid,
  p_public_slug text,
  p_published boolean,
  p_publish_price boolean,
  p_purpose text,
  p_performed_by text,
  p_downtime text,
  p_sessions integer,
  p_interval_days integer,
  p_price_note text,
  p_hero_photo text,
  p_hero_alt text,
  p_caption text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_slug text := lower(btrim(coalesce(p_public_slug, '')));
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = p_item_id AND ci.kind = 'service') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service item not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.public_web_fields (
    tenant_id, item_id, public_slug, published, publish_price,
    purpose, performed_by, downtime, sessions, interval_days,
    price_note, hero_photo, hero_alt, caption,
    updated_by, updated_at
  ) VALUES (
    a.tenant_id, p_item_id, v_slug, coalesce(p_published, false), coalesce(p_publish_price, false),
    btrim(p_purpose), btrim(p_performed_by), NULLIF(btrim(coalesce(p_downtime, '')), ''),
    p_sessions, p_interval_days, NULLIF(btrim(coalesce(p_price_note, '')), ''),
    NULLIF(btrim(coalesce(p_hero_photo, '')), ''), NULLIF(btrim(coalesce(p_hero_alt, '')), ''),
    NULLIF(btrim(coalesce(p_caption, '')), ''), a.staff_id, clock_timestamp()
  )
  ON CONFLICT (tenant_id, item_id) DO UPDATE SET
    public_slug = EXCLUDED.public_slug,
    published = EXCLUDED.published,
    publish_price = EXCLUDED.publish_price,
    purpose = EXCLUDED.purpose,
    performed_by = EXCLUDED.performed_by,
    downtime = EXCLUDED.downtime,
    sessions = EXCLUDED.sessions,
    -- F2-16: no form renders interval, hero photo, alt or caption; an absent value keeps the stored one.
    -- lazy: these four cannot be cleared to NULL through this function; the future media/interval editor adds an explicit clear.
    interval_days = coalesce(EXCLUDED.interval_days, public.public_web_fields.interval_days),
    price_note = EXCLUDED.price_note,
    hero_photo = coalesce(EXCLUDED.hero_photo, public.public_web_fields.hero_photo),
    hero_alt = coalesce(EXCLUDED.hero_alt, public.public_web_fields.hero_alt),
    caption = coalesce(EXCLUDED.caption, public.public_web_fields.caption),
    -- Any edit to reviewed content/media clears clinical review until re-approved.
    clinical_reviewed_version = NULL,
    clinical_reviewed_artifact_sha = NULL,
    clinical_reviewed_by = NULL,
    clinical_reviewed_at = NULL,
    updated_by = a.staff_id,
    updated_at = clock_timestamp();

  PERFORM public.audit_append('settings_change', 'public_web_field', p_item_id, 'success', 'public_web_field_saved');
  RETURN jsonb_build_object('itemId', p_item_id, 'publicSlug', v_slug);
END
$$;--> statement-breakpoint

-- 3. G-33
CREATE OR REPLACE FUNCTION public.public_booking_catalog(p_slug text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_t record;
  v_branches jsonb;
  v_treatments jsonb;
  v_doctors jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- G-33: each branch carries its SET-10 DP rule (DP booking on/off, change cutoff hours), read through the same
  -- deposit_setting() the deposit engine applies. setting_value_at() resolves the tenant from app.tenant_id, so it is
  -- bound for this read only and cleared again (the function stays callable unbound only).
  PERFORM set_config('app.tenant_id', v_t.tenant_id::text, true);
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', lower(b.code),
      'name', b.name,
      'timezone', b.timezone,
      'whatsapp', b.whatsapp_number,
      'dpBooking', ds.enabled,
      'dpCutoffHours', ds.cutoff_hours
    ) ORDER BY lower(b.code)
  ), '[]'::jsonb) INTO v_branches
  FROM public.branches b
  CROSS JOIN LATERAL public.deposit_setting(b.id, v_now) ds
  WHERE b.tenant_id = v_t.tenant_id
    AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
    AND (b.publish_until IS NULL OR b.publish_until > v_now);
  PERFORM set_config('app.tenant_id', '', true);

  IF jsonb_array_length(v_branches) = 0 THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  IF v_t.show_treatments THEN
    SELECT coalesce(jsonb_agg(t_row.obj ORDER BY t_row.slug), '[]'::jsonb)
      INTO v_treatments
      FROM (
        SELECT
          wf.public_slug AS slug,
          jsonb_build_object(
            'slug', wf.public_slug,
            'name', cv.name,
            'durationMin', cv.treatment_min,
            'dpRequired', cv.booking_dp_enabled,
            'dpAmount', CASE WHEN cv.booking_dp_enabled THEN cv.booking_dp_amount ELSE NULL END,
            'branchSlugs', br.slugs
          ) AS obj
        FROM public.public_web_fields wf
        JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
        JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
        JOIN LATERAL (
          SELECT jsonb_agg(lower(b.code) ORDER BY lower(b.code)) AS slugs
            FROM public.branch_services bs
            JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
           WHERE bs.tenant_id = v_t.tenant_id AND bs.item_id = ci.id
             AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
             AND (b.publish_until IS NULL OR b.publish_until > v_now)
        ) br ON br.slugs IS NOT NULL
        WHERE wf.tenant_id = v_t.tenant_id
          AND wf.published = true
          AND wf.clinical_reviewed_version = cv.version
          AND wf.clinical_reviewed_artifact_sha IS NOT NULL
          AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
            wf.public_slug, cv.name, wf.purpose, wf.performed_by,
            cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
            cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
          )
          AND cv.online_bookable = true
      ) t_row;
  ELSE
    v_treatments := '[]'::jsonb;
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', elem->>'slug',
      'name', elem->>'name',
      'branchSlugs', elem->'branchSlugs'
    )
  ), '[]'::jsonb)
    INTO v_doctors
    FROM jsonb_array_elements(public.public_doctors_by_slug(v_t.slug)) AS elem;

  RETURN jsonb_build_object(
    'state', 'open',
    'slug', v_t.slug,
    'brand', v_t.brand_name,
    'branches', v_branches,
    'treatments', v_treatments,
    'doctors', v_doctors
  );
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.public_booking_otp_verify_and_book(
  p_slug text,
  p_intent_hash text,
  p_otp_hash text,
  p_command_key text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_t record;
  v_intent public.public_booking_intents;
  v_existing_appt public.appointments;
  v_branch public.branches;
  v_ver public.catalog_versions;
  v_patient_id uuid;
  v_mrn_seq bigint;
  v_mrn text;
  v_pick record;
  v_end timestamptz;
  v_is_hold boolean;
  v_hold_until timestamptz;
  v_appt_id uuid := public.uuid_generate_v7();
  x uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- OD-1 Option B: re-assert real-patient gate inside booking commit transaction!
  PERFORM set_config('app.tenant_id', v_t.tenant_id::text, true);
  PERFORM public.real_patient_gate_assert(v_t.tenant_id);

  IF NOT public.tenant_capability('new_booking') THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- Serialize with tenant clinical/scheduling/doctor-consent writers (canonical lock order: staff_access:<tenant> BEFORE row locks).
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_t.tenant_id::text, 0));

  SELECT * INTO v_intent
    FROM public.public_booking_intents i
   WHERE i.tenant_id = v_t.tenant_id AND i.intent_hash = p_intent_hash
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- T-125 r3 Finding #1: refresh clock AFTER acquiring staff_access and intent row locks so a request
  -- that waited past OTP expiry, branch unpublish, or doctor membership expiry fails closed cleanly!
  v_now := clock_timestamp();

  IF v_intent.consumed_at IS NOT NULL THEN
    IF v_intent.command_key = p_command_key AND v_intent.appointment_id IS NOT NULL THEN
      SELECT * INTO v_existing_appt
        FROM public.appointments ap
       WHERE ap.tenant_id = v_t.tenant_id AND ap.id = v_intent.appointment_id;
      RETURN jsonb_build_object(
        'state', CASE
          WHEN v_existing_appt.state = 'held' AND (v_existing_appt.hold_until IS NULL OR v_existing_appt.hold_until > v_now) THEN 'held'
          WHEN v_existing_appt.state IN ('booked', 'confirmed', 'arrived') THEN 'confirmed'
          ELSE 'inactive'
        END,
        'replayed', true,
        'sourceTag', v_intent.source_tag,
        'startsAt', to_char(v_existing_appt.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'endsAt', to_char(v_existing_appt.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'holdUntil', CASE WHEN v_existing_appt.hold_until IS NOT NULL THEN to_char(v_existing_appt.hold_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END
      );
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intent_already_used' USING ERRCODE = '55000';
  END IF;

  IF v_intent.otp_attempts >= 5 THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_locked');
  END IF;
  IF v_intent.purged_at IS NOT NULL OR v_intent.otp_expires_at <= v_now THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_expired');
  END IF;

  IF v_intent.otp_hash IS DISTINCT FROM p_otp_hash THEN
    IF v_intent.otp_attempts + 1 >= 5 THEN
      UPDATE public.public_booking_intents
         SET otp_attempts = otp_attempts + 1,
             phone_e164 = NULL,
             patient_name = NULL,
             birth_date = NULL,
             sex = NULL,
             purged_at = v_now
       WHERE id = v_intent.id;
    ELSE
      UPDATE public.public_booking_intents
         SET otp_attempts = otp_attempts + 1
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object(
      'state', CASE WHEN v_intent.otp_attempts + 1 >= 5 THEN 'otp_locked' ELSE 'otp_mismatch' END,
      'attemptsRemaining', greatest(0, 5 - (v_intent.otp_attempts + 1))
    );
  END IF;

  SELECT * INTO v_branch
    FROM public.branches b
   WHERE b.tenant_id = v_t.tenant_id AND b.id = v_intent.branch_id
     AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT cv.* INTO v_ver
    FROM public.catalog_versions cv
    JOIN public.public_web_fields wf ON wf.tenant_id = cv.tenant_id AND wf.item_id = cv.item_id
   WHERE cv.tenant_id = v_t.tenant_id AND cv.id = v_intent.catalog_version_id
     AND cv.state = 'active' AND cv.online_bookable = true
     AND wf.published = true
     AND wf.clinical_reviewed_version = cv.version
     AND wf.clinical_reviewed_artifact_sha IS NOT NULL
     AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
       wf.public_slug, cv.name, wf.purpose, wf.performed_by,
       cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
       cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
     );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service_unavailable' USING ERRCODE = 'P0002';
  END IF;

  -- T-125: Re-verify the EXACT consent row under staff_access lock so a mid-flow withdrawal (even followed by re-grant) fails closed immediately!
  IF v_intent.doctor_staff_id IS NOT NULL THEN
    IF v_intent.doctor_consent_id IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.doctor_listing_consents d
        JOIN public.public_sites s ON s.tenant_id = d.tenant_id
        JOIN public.staff st ON st.tenant_id = d.tenant_id AND st.id = d.staff_id
        JOIN public.memberships m ON m.tenant_id = st.tenant_id AND m.id = st.membership_id
        JOIN public.staff_roles sr ON sr.tenant_id = st.tenant_id AND sr.staff_id = st.id AND sr.role = 'doctor'
        JOIN public.staff_branches sb ON sb.tenant_id = st.tenant_id AND sb.staff_id = st.id AND sb.role = 'doctor' AND sb.branch_id = v_branch.id
       WHERE d.tenant_id = v_t.tenant_id
         AND d.id = v_intent.doctor_consent_id
         AND d.staff_id = v_intent.doctor_staff_id
         AND d.state = 'granted'
         AND s.state = 'published' AND s.show_doctors = true
         AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
    ) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: doctor_unavailable' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  SELECT p.id INTO v_patient_id
    FROM public.contact_points cp
    JOIN public.patients p ON p.tenant_id = cp.tenant_id AND p.id = cp.patient_id
   WHERE cp.tenant_id = v_t.tenant_id
     AND cp.kind = 'phone'
     AND cp.value = v_intent.phone_e164
     AND lower(btrim(p.full_name)) = lower(btrim(v_intent.patient_name))
     AND p.birth_date = v_intent.birth_date
     AND NOT public.patient_is_merged(v_t.tenant_id, p.id)
   ORDER BY p.created_at ASC
   LIMIT 1;

  IF v_patient_id IS NULL THEN
    INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (v_t.tenant_id, 1)
      ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
      RETURNING last_seq INTO v_mrn_seq;
    v_mrn := 'RM-' || lpad(v_mrn_seq::text, 6, '0');

    INSERT INTO public.patients (
      tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason,
      religion, occupation, education, marital_status, registered_branch_id,
      created_by, created_as, created_at
    ) VALUES (
      v_t.tenant_id, v_mrn, v_intent.patient_name, v_intent.birth_date, v_intent.sex,
      'online_pending', 'Pendaftaran awal booking online, lengkapi identitas di Front Office',
      'lainnya', 'Booking online (belum dilengkapi)', 'lainnya', 'belum_kawin',
      v_branch.id, NULL, 'patient_online', v_now
    ) RETURNING id INTO v_patient_id;

    INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary, created_at)
    VALUES (v_t.tenant_id, v_patient_id, 'phone', v_intent.phone_e164, true, v_now);
  END IF;

  PERFORM public.booking_expire_holds(v_t.tenant_id);
  v_end := v_intent.slot_start + make_interval(mins => public.booking_minutes(v_ver));

  IF EXISTS (
    SELECT 1 FROM public.appointments ap
     WHERE ap.tenant_id = v_t.tenant_id
       AND ap.patient_id = ANY (public.patient_cluster(v_t.tenant_id, v_patient_id))
       AND public.appointment_live(ap)
       AND ap.starts_at < v_end AND v_intent.slot_start < ap.ends_at
  ) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_pick
    FROM public._public_booking_pick(v_t.tenant_id, v_branch.id, v_ver.id, v_intent.slot_start, v_end, v_intent.doctor_staff_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;

  -- G-33 (review fix): a DP hold needs the service flag AND the branch's SET-10 DP booking switch, the same rule
  -- deposit_receive applies (0133) and the booking page shows (public_booking_catalog dpBooking). Tenant context is
  -- bound above, so setting_value_at resolves this tenant.
  v_is_hold := coalesce(v_ver.booking_dp_enabled, false) AND coalesce((public.deposit_setting(v_branch.id, v_now)).enabled, false);
  IF v_is_hold THEN
    v_hold_until := v_now + make_interval(mins => (public.setting_value_at('SET-17', NULL, v_now))::text::integer);
  END IF;

  INSERT INTO public.appointments (
    id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id,
    starts_at, ends_at, state, hold_until, channel, source, created_by, created_as
  ) VALUES (
    v_appt_id, v_t.tenant_id, v_branch.id, v_patient_id, v_ver.id, v_pick.staff_id,
    v_intent.slot_start, v_end, CASE WHEN v_is_hold THEN 'held' ELSE 'booked' END,
    v_hold_until, 'online', v_intent.source_tag, NULL, 'patient_online'
  );

  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'staff', v_pick.staff_id, v_intent.slot_start, v_end);
    FOREACH x IN ARRAY v_pick.rooms LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'room', x, v_intent.slot_start, v_end);
    END LOOP;
    FOREACH x IN ARRAY v_pick.devices LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'device', x, v_intent.slot_start, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;

  PERFORM public.catalog_version_reference(v_ver.id);
  UPDATE public.public_booking_intents
     SET consumed_at = v_now,
         appointment_id = v_appt_id,
         command_key = p_command_key,
         phone_e164 = NULL,
         patient_name = NULL,
         birth_date = NULL,
         sex = NULL
   WHERE id = v_intent.id;

  IF NOT v_is_hold THEN
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (
      v_t.tenant_id, v_branch.id, 'AppointmentBooked', 'appointment', v_appt_id,
      jsonb_build_object('appointment_id', v_appt_id, 'branch_id', v_branch.id, 'patient_id', v_patient_id,
                         'catalog_version_id', v_ver.id, 'performer_staff_id', v_pick.staff_id, 'channel', 'online')
    );
  END IF;

  RETURN jsonb_build_object(
    'state', CASE WHEN v_is_hold THEN 'held' ELSE 'confirmed' END,
    'replayed', false,
    'sourceTag', v_intent.source_tag,
    'startsAt', to_char(v_intent.slot_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'endsAt', to_char(v_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'holdUntil', CASE WHEN v_hold_until IS NOT NULL THEN to_char(v_hold_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END
  );
END
$$;--> statement-breakpoint
