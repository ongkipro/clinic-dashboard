-- 0488_public_booking_price_doctor: wgrowt (VW-10, PR-67)
-- The booking page gives the published price per branch (only under the site's own public price rule) and which published doctors do a treatment, per branch.
-- Expand only: public_booking_catalog (0277) with three more keys per treatment; everything else as it was.
CREATE OR REPLACE FUNCTION public.public_booking_catalog(p_slug text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_t record;
  v_branches jsonb;
  v_treatments jsonb;
  v_doctors jsonb;
  v_tariff boolean;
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
      'dpCutoffHours', ds.cutoff_hours,
      'dpTerms', CASE WHEN ds.enabled THEN public.deposit_terms_text('{jumlah}', ds.cutoff_hours, public.deposit_may_forfeit(v_t.tenant_id), public.deposit_contact(b)) END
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

  -- the public price rule of the site (0173): the legal check of the version online, and the clinic's switch, which works at once when it is turned off
  SELECT coalesce(v.tariff_list_allowed AND s.tariff_list_allowed AND s.counsel_approval_id = v.counsel_approval_id, false) INTO v_tariff
    FROM public.public_sites s JOIN public.public_site_versions v ON v.tenant_id = s.tenant_id AND v.version = s.published_version
   WHERE s.tenant_id = v_t.tenant_id;
  v_doctors := public.public_doctors_by_slug(v_t.slug);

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
            'dpRequired', cv.booking_dp_enabled AND public.deposit_covered(cv.tenant_id, cv.booking_dp_amount),
            'dpAmount', CASE WHEN cv.booking_dp_enabled AND public.deposit_covered(cv.tenant_id, cv.booking_dp_amount) THEN cv.booking_dp_amount ELSE NULL END,
            'dpNewOnly', cv.booking_dp_new_only,
            'branchSlugs', br.slugs,
            'prices', CASE WHEN v_tariff AND wf.publish_price THEN coalesce(br.prices, '[]'::jsonb) ELSE '[]'::jsonb END,
            'priceNote', CASE WHEN v_tariff AND wf.publish_price AND br.prices IS NOT NULL THEN NULLIF(btrim(coalesce(wf.price_note, '')), '') END,
            -- the published doctors who do this treatment, with the branches where they do (booking_eligible, the rule of the free times)
            'doctors', coalesce((SELECT jsonb_agg(jsonb_build_object('slug', x.slug, 'branchSlugs', x.slugs) ORDER BY x.slug)
                FROM (SELECT d.public_slug AS slug, jsonb_agg(lower(b.code) ORDER BY lower(b.code)) AS slugs
                        FROM jsonb_array_elements(v_doctors) e
                        JOIN public.doctor_listing_consents d ON d.tenant_id = v_t.tenant_id AND d.public_slug = e ->> 'slug' AND d.state = 'granted'
                        JOIN public.branch_services bs ON bs.tenant_id = d.tenant_id AND bs.item_id = ci.id
                        JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id AND e -> 'branchSlugs' ? lower(b.code)
                       WHERE public.booking_eligible(d.tenant_id, b.id, cv.id, cv.category, d.staff_id)
                       GROUP BY d.public_slug) x), '[]'::jsonb)
          ) AS obj
        FROM public.public_web_fields wf
        JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
        JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
        JOIN LATERAL (
          SELECT jsonb_agg(lower(b.code) ORDER BY lower(b.code)) AS slugs,
                 jsonb_agg(jsonb_build_object('branchSlug', lower(b.code), 'amount', p.price) ORDER BY lower(b.code)) FILTER (WHERE p.price > 0) AS prices
            FROM public.branch_services bs
            JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
            CROSS JOIN LATERAL (SELECT coalesce((SELECT bp.price FROM public.branch_prices bp
                   WHERE bp.tenant_id = bs.tenant_id AND bp.branch_id = b.id AND bp.item_id = ci.id AND bp.state = 'active' AND bp.effective_from <= v_now
                   ORDER BY bp.effective_from DESC, bp.created_at DESC LIMIT 1), cv.normal_price) AS price) p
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
    FROM jsonb_array_elements(v_doctors) AS elem;

  RETURN jsonb_build_object(
    'state', 'open',
    'slug', v_t.slug,
    'brand', v_t.brand_name,
    'branches', v_branches,
    'treatments', v_treatments,
    'doctors', v_doctors
  );
END
$$;
