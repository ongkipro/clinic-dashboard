
-- AU-growth-vendor-11: a photo for the page of one treatment, uploaded where its text is written.
--   1. site_media_put: kind 'treatment' stores the picture and changes nothing of the main page. One picture of at most 1120 px (the browser makes it), no second copy.
--   2. site_save_web_field: a photo, its words, its caption and the days between sessions can be taken away again; the photo must be one of this clinic.
--   3. site_media_own_get: the Penanggung Jawab Klinik sees the picture she approves (she approves text and picture as one).
--   4. A site that is not published yet may still change its address, which is part of a picture's address: the photos of the treatments follow. Their approval ends with it.
-- Expand only. Risk: access (a role reads one kind of file more).

CREATE OR REPLACE FUNCTION public.site_media_put(p_kind text, p_sha256 text, p_content_type text, p_size integer, p_content bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_site public.public_sites%ROWTYPE;
  v_ref text;
  v_db boolean;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  IF p_kind IS NULL OR p_kind NOT IN ('hero','hero_small','logo','treatment') THEN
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
    UPDATE public.public_sites SET hero_photo_small = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id
       -- beside the photo patients see now it would be live at once, a picture nobody published
       AND NOT (state = 'published' AND EXISTS (SELECT 1 FROM public.public_site_versions v
                                                 WHERE v.tenant_id = a.tenant_id AND v.version = published_version AND v.snapshot->>'heroPhoto' = hero_photo));
  ELSIF p_kind = 'logo' THEN
    UPDATE public.public_sites SET logo = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  END IF; -- 'treatment': site_save_web_field of the same transaction names the picture on its treatment
  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_' || p_kind || '_set');
  RETURN jsonb_build_object('ref', v_ref,
    'objectKey', CASE WHEN v_db THEN NULL ELSE 'tenants/' || a.tenant_id::text || '/public-media/' || p_sha256 END);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.site_media_own_get(p_file text)
RETURNS TABLE (content_type text, size_bytes integer, content bytea, object_key text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing','facility_head'], NULL);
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

  -- a picture of this clinic only: the address alone would also name one of another site
  IF btrim(coalesce(p_hero_photo, '')) <> '' AND NOT EXISTS (SELECT 1 FROM public.public_site_media m WHERE m.tenant_id = a.tenant_id
       AND m.sha256 = split_part(regexp_replace(btrim(p_hero_photo), '^.*/', ''), '.', 1))
     AND NOT EXISTS (SELECT 1 FROM public.public_web_fields f WHERE f.tenant_id = a.tenant_id AND f.item_id = p_item_id AND f.hero_photo = btrim(p_hero_photo)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: hero_photo' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.public_web_fields (
    tenant_id, item_id, public_slug, published, publish_price,
    purpose, performed_by, downtime, sessions, interval_days,
    price_note, hero_photo, hero_alt, caption,
    updated_by, updated_at
  ) VALUES (
    a.tenant_id, p_item_id, v_slug, coalesce(p_published, false), coalesce(p_publish_price, false),
    btrim(p_purpose), btrim(p_performed_by), NULLIF(btrim(coalesce(p_downtime, '')), ''),
    p_sessions, NULLIF(p_interval_days, 0), NULLIF(btrim(coalesce(p_price_note, '')), ''),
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
    -- An absent value keeps the stored one (F2-16); an empty text, and 0 days, take it away (0594).
    interval_days = CASE WHEN p_interval_days = 0 THEN NULL ELSE coalesce(EXCLUDED.interval_days, public.public_web_fields.interval_days) END,
    price_note = EXCLUDED.price_note,
    hero_photo = CASE WHEN btrim(p_hero_photo) = '' THEN NULL ELSE coalesce(EXCLUDED.hero_photo, public.public_web_fields.hero_photo) END,
    hero_alt = CASE WHEN btrim(p_hero_alt) = '' THEN NULL ELSE coalesce(EXCLUDED.hero_alt, public.public_web_fields.hero_alt) END,
    caption = CASE WHEN btrim(p_caption) = '' THEN NULL ELSE coalesce(EXCLUDED.caption, public.public_web_fields.caption) END,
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
CREATE FUNCTION public.public_sites_slug_photos() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.public_web_fields SET hero_photo = public._site_media_ref(NEW.slug, hero_photo) WHERE tenant_id = NEW.tenant_id AND hero_photo IS NOT NULL;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_sites_slug_photos() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER public_sites_slug_photos AFTER UPDATE OF slug ON public.public_sites FOR EACH ROW WHEN (NEW.slug IS DISTINCT FROM OLD.slug) EXECUTE FUNCTION public.public_sites_slug_photos();--> statement-breakpoint
ALTER TABLE public.public_sites ENABLE ALWAYS TRIGGER public_sites_slug_photos;
