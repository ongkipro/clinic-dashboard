-- HYG-AUDIT-78 wave 30 (lane w30-c-objgc): the orphan-object GC named as the upgrade in 0168, src/modules/clinical/media/store.ts
-- and src/modules/public-site/media.ts. An upload registers its row, then writes the object, then commits; when the transaction rolls
-- back after the write (media_add refuses, the request dies) the object stays in the bucket with no row. The worker
-- (src/workers/object-gc.ts) lists tenants/<tenant>/{clinical-media,public-media}/ (ListObjectsV2), keeps every object younger than
-- 24 h, asks object_gc_unreferenced which of the older keys no row references, deletes those and commits.
--
-- (1) _object_lock_key(tenant, sha256): one advisory-lock key per (tenant, sha256), the same for both prefixes.
-- (2) media_object_put (0168 body) and site_media_put (0173 body) take that lock SHARED before returning the key, so it is held from
--     before the object write until the uploader's commit. Nothing else in either body changes (signatures, volatility, SECURITY
--     DEFINER, search_path and grants unchanged; CREATE OR REPLACE keeps the ACL). Uploaders never block each other.
-- (3) object_gc_unreferenced(keys): unbound worker only (all five TEN-2 GUCs empty, as export_unbound), READ COMMITTED; the caller
--     keeps the transaction open until its deletes have returned (the locks it takes must outlive the statement). For each key, which must be
--     tenants/<uuid>/(clinical-media|public-media)/<sha256> (anything else is refused, 22023; at most 1000 keys), it returns the key
--     only when (a) the tenant exists in this database (a bucket shared with another environment by mistake is never collected),
--     (b) it takes the EXCLUSIVE lock without waiting (an upload in flight holds it shared: the key is kept), and (c) after the lock no
--     row of THAT tenant names the sha256: clinical_media_blobs (every clinical_media sha256 and thumb_sha256 has its blob row:
--     media_add requires it, media_guard forbids deleting it, 0072/0164) or public_site_media (never deleted, 0173). Each check reads a
--     fresh snapshot (VOLATILE plpgsql under READ COMMITTED), so a row committed before the lock is seen; an upload that starts after
--     it waits for the worker's commit, which follows its deletes, and then writes the object again. It returns nothing but a subset
--     of the keys it was given: no tenant name, row or count.

CREATE FUNCTION public._object_lock_key(p_tenant uuid, p_sha256 text) RETURNS bigint
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT hashtextextended('object_gc:' || p_tenant::text || '/' || p_sha256, 0)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public._object_lock_key(uuid, text) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.media_object_put(p_sha256 text, p_content_type text, p_size integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.media_uploader();
BEGIN
  IF p_size IS NULL OR p_size NOT BETWEEN 1 AND 5242880 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: size' USING ERRCODE = '22023';
  END IF;
  IF p_content_type IS NULL OR p_content_type NOT IN ('image/jpeg','image/png','image/webp','application/pdf') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: type' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_sha256, '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checksum' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(public._object_lock_key(a.tenant_id, p_sha256)); -- 0183: the orphan GC waits for this upload
  INSERT INTO public.clinical_media_blobs (tenant_id, sha256, content_type, size_bytes, content)
  VALUES (a.tenant_id, p_sha256, p_content_type, p_size, NULL)
  ON CONFLICT (tenant_id, sha256) DO NOTHING;
  RETURN 'tenants/' || a.tenant_id::text || '/clinical-media/' || p_sha256;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.site_media_put(p_kind text, p_sha256 text, p_content_type text, p_size integer, p_content bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_site public.public_sites%ROWTYPE;
  v_ref text;
  v_db boolean;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  IF p_kind IS NULL OR p_kind NOT IN ('hero','logo') THEN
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
    UPDATE public.public_sites SET hero_photo = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  ELSE
    UPDATE public.public_sites SET logo = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  END IF;
  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_' || p_kind || '_set');
  RETURN jsonb_build_object('ref', v_ref,
    'objectKey', CASE WHEN v_db THEN NULL ELSE 'tenants/' || a.tenant_id::text || '/public-media/' || p_sha256 END);
END
$$;--> statement-breakpoint

CREATE FUNCTION public.object_gc_unreferenced(p_keys text[]) RETURNS SETOF text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text;
  v_tenant uuid;
  v_sha text;
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> ''
     OR coalesce(current_setting('app.staff_id', true), '') <> ''
     OR coalesce(current_setting('app.roles', true), '') <> ''
     OR coalesce(current_setting('app.allowed_branch_ids', true), '') <> ''
     OR coalesce(current_setting('app.active_branch_id', true), '') <> '' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: object gc runs unbound' USING ERRCODE = '42501';
  END IF;
  -- Each reference check must read a snapshot taken after its lock: refuse REPEATABLE READ / SERIALIZABLE. (The caller must also keep
  -- the transaction open until its deletes have returned; SQL cannot see an explicit transaction block, so that is the worker's
  -- contract, src/workers/object-gc.ts, not a check here.)
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: object gc needs a read committed transaction' USING ERRCODE = '22023';
  END IF;
  -- The answer is "no row references this key", so it is only true while the owner reads every row: if row security ever applied
  -- to the owner (FORCE ROW LEVEL SECURITY, or a non-superuser owner), every key would look unreferenced. Refuse instead.
  IF row_security_active('public.clinical_media_blobs') OR row_security_active('public.public_site_media') THEN
    RAISE EXCEPTION 'ERR_UNAVAILABLE: object gc cannot see every row (row security applies to the owner)' USING ERRCODE = '55000';
  END IF;
  IF coalesce(cardinality(p_keys), 0) > 1000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: too many keys' USING ERRCODE = '22023';
  END IF;
  FOREACH k IN ARRAY coalesce(p_keys, '{}'::text[]) LOOP
    IF k IS NULL OR k !~ '^tenants/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(clinical-media|public-media)/[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: key' USING ERRCODE = '22023';
    END IF;
    v_tenant := split_part(k, '/', 2)::uuid;
    v_sha := split_part(k, '/', 4);
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = v_tenant);
    -- Referenced keys (most of a page) are skipped before locking, so a page holds locks only for likely orphans (the shared lock
    -- table is bounded); the check is repeated under the lock, in a fresh read committed snapshot, before a key is returned.
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.clinical_media_blobs b WHERE b.tenant_id = v_tenant AND b.sha256 = v_sha)
               OR EXISTS (SELECT 1 FROM public.public_site_media m WHERE m.tenant_id = v_tenant AND m.sha256 = v_sha);
    CONTINUE WHEN NOT pg_try_advisory_xact_lock(public._object_lock_key(v_tenant, v_sha));
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.clinical_media_blobs b WHERE b.tenant_id = v_tenant AND b.sha256 = v_sha)
               OR EXISTS (SELECT 1 FROM public.public_site_media m WHERE m.tenant_id = v_tenant AND m.sha256 = v_sha);
    RETURN NEXT k;
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.object_gc_unreferenced(text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.object_gc_unreferenced(text[]) TO clinic_app;
