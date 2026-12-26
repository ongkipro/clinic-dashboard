-- 0430_site_look: c-default
-- The look of the public clinic site (CLINIC-SITE.md 4.1): mood, cover, order of the home page, "Cara Buat Janji", licence numbers. No claim of the
-- clinic stands in it, so it is live at once and needs no new publication; texts, prices and pictures still go through Terbitkan. The accent moves with
-- it: public_site_by_slug answers with the stored colour, the app corrects one that cannot be read. Expand-only: the snapshot and site_commit_publish stay.
ALTER TABLE public.public_sites
  ADD COLUMN look_mood text NOT NULL DEFAULT 'tenang',
  ADD COLUMN look_cover text NOT NULL DEFAULT 'foto',
  ADD COLUMN look_order text[] NOT NULL DEFAULT ARRAY['perawatan','dokter','cabang','cara'],
  ADD COLUMN look_rev integer NOT NULL DEFAULT 1,
  ADD COLUMN show_steps boolean NOT NULL DEFAULT true,
  ADD COLUMN show_licence boolean NOT NULL DEFAULT false,
  ADD COLUMN hero_photo_small text;--> statement-breakpoint
ALTER TABLE public.public_sites
  ADD CONSTRAINT public_sites_look_check CHECK (look_mood IN ('tenang','hangat','tegas') AND look_cover IN ('foto','gambar') AND look_rev >= 1),
  ADD CONSTRAINT public_sites_look_order_check CHECK (cardinality(look_order) = 4 AND look_order @> ARRAY['perawatan','dokter','cabang','cara']),
  ADD CONSTRAINT public_sites_hero_small_check CHECK (hero_photo_small IS NULL OR hero_photo_small ~ '^/media/public/[a-z0-9-]+/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$');--> statement-breakpoint

-- What the form Tampilan shows; `rev` goes back with the save.
CREATE FUNCTION public.site_look_view() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  RETURN (SELECT jsonb_build_object('mood', s.look_mood, 'cover', s.look_cover, 'order', to_jsonb(s.look_order), 'steps', s.show_steps,
                   'licence', s.show_licence, 'accent', s.accent_hex, 'rev', s.look_rev, 'heroPhoto', s.hero_photo, 'heroSmall', s.hero_photo_small,
                   'licences', EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND btrim(coalesce(b.licence_number, '')) <> ''))
            FROM public.public_sites s WHERE s.tenant_id = a.tenant_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_look_view() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_look_view() TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.site_save_look(p_mood text, p_cover text, p_order text[], p_steps boolean, p_licence boolean, p_accent text, p_rev integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_rev integer;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  SELECT s.look_rev INTO v_rev FROM public.public_sites s WHERE s.tenant_id = a.tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings missing' USING ERRCODE = 'P0002';
  END IF;
  IF p_rev IS DISTINCT FROM v_rev THEN
    RAISE EXCEPTION 'ERR_CONFLICT: the look was changed meanwhile' USING ERRCODE = '55000';
  END IF;
  -- the table's checks refuse every value outside the lists (23514)
  UPDATE public.public_sites SET look_mood = p_mood, look_cover = p_cover, look_order = p_order, show_steps = p_steps, show_licence = p_licence,
         accent_hex = p_accent, look_rev = v_rev + 1, updated_by = a.staff_id, updated_at = clock_timestamp()
   WHERE tenant_id = a.tenant_id;
  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_look_saved');
  RETURN v_rev + 1;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_save_look(text, text, text[], boolean, boolean, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_save_look(text, text, text[], boolean, boolean, text, integer) TO clinic_app;--> statement-breakpoint

-- The staff preview (/situs/pratinjau): the facts of the next publication, read without the locks of publishing, and the clinic's own pictures before
-- they are published. Both only for the bound clinic and the roles that edit the site.
CREATE FUNCTION public.site_preview_facts() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  RETURN public._site_build_facts(a.tenant_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_preview_facts() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_preview_facts() TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.site_media_own_get(p_file text)
RETURNS TABLE (content_type text, size_bytes integer, content bytea, object_key text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  IF coalesce(p_file, '') !~ '^[0-9a-f]{64}\.(jpg|jpeg|png|webp)$' THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT m.content_type, m.size_bytes, m.content,
           CASE WHEN m.content IS NULL THEN 'tenants/' || m.tenant_id::text || '/public-media/' || m.sha256 END
      FROM public.public_site_media m
     WHERE m.tenant_id = a.tenant_id AND m.sha256 = split_part(p_file, '.', 1);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_media_own_get(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_media_own_get(text) TO clinic_app;--> statement-breakpoint

-- public_site_by_slug (latest body 0139): the look and the licence numbers beside the snapshot.
CREATE OR REPLACE FUNCTION public.public_site_by_slug(p_slug text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_row record;
  v_current_counsel uuid;
  v_live_branches jsonb;
  v_live_closures jsonb;
  v_licences jsonb;
BEGIN
  IF v_slug = '' OR v_slug = ANY (public.public_site_reserved_slugs()) THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT s.tenant_id, s.slug, s.published_version, s.meta_pixel_id, s.ga_measurement_id,
         s.pixel_config_revision, v.counsel_approval_id, v.snapshot,
         s.look_mood, s.look_cover, s.look_order, s.show_steps, s.show_licence, s.accent_hex, s.hero_photo, s.hero_photo_small
    INTO v_row
    FROM public.public_sites s
    JOIN public.tenants_registry tr ON tr.id = s.tenant_id
    JOIN public.public_site_versions v ON v.tenant_id = s.tenant_id AND v.version = s.published_version
   WHERE s.slug = v_slug
     AND s.state = 'published'
     AND tr.lifecycle_state = 'live';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- Finding #2 (T-123): re-check live counsel validity & exact approval ID match at serve time!
  v_current_counsel := public._public_site_counsel_approval(v_row.tenant_id);
  IF v_current_counsel IS NULL OR v_current_counsel IS DISTINCT FROM v_row.counsel_approval_id THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- Finding #5 (T-123): live branch publish window filter (using clock_timestamp()) + reason-free 30-day closures.
  SELECT coalesce(jsonb_agg(lower(b.code) ORDER BY lower(b.code)), '[]'::jsonb)
    INTO v_live_branches
    FROM public.branches b
   WHERE b.tenant_id = v_row.tenant_id
     AND b.publish_from IS NOT NULL
     AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now);

  IF jsonb_array_length(v_live_branches) = 0 THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'branchSlug', lower(b.code),
      'date', to_char(bc.closed_on, 'YYYY-MM-DD'),
      'opens', CASE WHEN bc.from_time IS NOT NULL THEN to_char(bc.from_time, 'HH24:MI') ELSE NULL END,
      'closes', CASE WHEN bc.until_time IS NOT NULL THEN to_char(bc.until_time, 'HH24:MI') ELSE NULL END
    ) ORDER BY lower(b.code), bc.closed_on, bc.from_time NULLS FIRST
  ), '[]'::jsonb)
    INTO v_live_closures
    FROM public.branch_closures bc
    JOIN public.branches b ON b.tenant_id = bc.tenant_id AND b.id = bc.branch_id
   WHERE bc.tenant_id = v_row.tenant_id
     AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now)
     AND bc.closed_on >= (v_now AT TIME ZONE b.timezone)::date
     AND bc.closed_on <= ((v_now AT TIME ZONE b.timezone)::date + 30);

  -- 0430: licence numbers are read live, and only while the clinic shows them.
  SELECT coalesce(jsonb_object_agg(lower(b.code), btrim(b.licence_number)), '{}'::jsonb)
    INTO v_licences
    FROM public.branches b
   WHERE v_row.show_licence AND b.tenant_id = v_row.tenant_id AND btrim(coalesce(b.licence_number, '')) <> ''
     AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now);

  RETURN jsonb_build_object(
    'state', 'published',
    'slug', v_row.slug,
    'version', v_row.published_version,
    'snapshot', v_row.snapshot,
    'liveBranchSlugs', v_live_branches,
    'liveClosures', v_live_closures,
    'metaPixelId', v_row.meta_pixel_id,
    'gaMeasurementId', v_row.ga_measurement_id,
    'pixelConfigRevision', v_row.pixel_config_revision,
    'look', jsonb_build_object('mood', v_row.look_mood, 'cover', v_row.look_cover, 'order', to_jsonb(v_row.look_order), 'steps', v_row.show_steps, 'accent', v_row.accent_hex,
      -- the small copy belongs to the stored photo: another one that is not published yet never replaces the published one
      'heroSmall', CASE WHEN v_row.snapshot->>'heroPhoto' = v_row.hero_photo THEN v_row.hero_photo_small END),
    'licences', v_licences
  );
END
$$;--> statement-breakpoint

-- public_site_media_get (latest body 0173): the small copy of the hero photo.
CREATE OR REPLACE FUNCTION public.public_site_media_get(p_slug text, p_file text)
RETURNS TABLE (content_type text, size_bytes integer, content bytea, object_key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_sha text := split_part(coalesce(p_file, ''), '.', 1);
  v_row record;
  v_ref text;
BEGIN
  IF coalesce(p_file, '') !~ '^[0-9a-f]{64}\.(jpg|jpeg|png|webp)$' OR v_slug = '' OR v_slug = ANY (public.public_site_reserved_slugs()) THEN
    RETURN;
  END IF;
  SELECT s.tenant_id, v.counsel_approval_id, v.snapshot, s.hero_photo, s.hero_photo_small INTO v_row
    FROM public.public_sites s
    JOIN public.tenants_registry tr ON tr.id = s.tenant_id
    JOIN public.public_site_versions v ON v.tenant_id = s.tenant_id AND v.version = s.published_version
   WHERE s.slug = v_slug AND s.state = 'published' AND tr.lifecycle_state = 'live';
  IF NOT FOUND OR public._public_site_counsel_approval(v_row.tenant_id) IS DISTINCT FROM v_row.counsel_approval_id THEN
    RETURN;
  END IF;
  -- Exact match on the snapshot's image fields only (site hero, logo, a treatment hero): never a substring of free text.
  v_ref := '/media/public/' || v_slug || '/' || p_file;
  IF NOT coalesce(v_row.hero_photo_small = v_ref AND v_row.snapshot->>'heroPhoto' = v_row.hero_photo, false) -- 0430: the small copy of the published photo
     AND v_row.snapshot->>'heroPhoto' IS DISTINCT FROM v_ref AND v_row.snapshot->>'logo' IS DISTINCT FROM v_ref
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_row.snapshot->'treatments') = 'array'
                                                             THEN v_row.snapshot->'treatments' ELSE '[]'::jsonb END) t
                      WHERE t->>'heroPhoto' = v_ref) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT m.content_type, m.size_bytes, m.content,
           CASE WHEN m.content IS NULL THEN 'tenants/' || m.tenant_id::text || '/public-media/' || m.sha256 END
      FROM public.public_site_media m
     WHERE m.tenant_id = v_row.tenant_id AND m.sha256 = v_sha;
END
$$;--> statement-breakpoint

-- site_media_put (latest body 0183): kind 'hero_small', a narrower copy for phones; a new hero photo drops the copy of the old one.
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
    UPDATE public.public_sites SET hero_photo_small = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  ELSE
    UPDATE public.public_sites SET logo = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  END IF;
  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_' || p_kind || '_set');
  RETURN jsonb_build_object('ref', v_ref,
    'objectKey', CASE WHEN v_db THEN NULL ELSE 'tenants/' || a.tenant_id::text || '/public-media/' || p_sha256 END);
END
$$;
