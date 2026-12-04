-- HYG-AUDIT-53 wave 14 (lane w14-s3; owner 2026-12-04 "Kedepan aja S3 disiapkan"; DEC-153, ARCH-9): the S3-compatible object
-- store for clinical media and tenant export files, selected by configuration (src/lib/object-store). With no OBJECT_STORE_*
-- variables nothing here is used and the database stores behave exactly as before.
--
-- (1) clinical_media_blobs.content becomes nullable: NULL = the bytes live in the object store at
--     tenants/<tenant>/clinical-media/<sha256> (encrypted client-side before upload). clinical_media_blobs_check (0164 body) keeps
--     its type and size bounds for every row and its sha/size-of-content checks for a row with content; it adds the sha256 format,
--     which a content row already satisfied by construction. media_add (0164 body, unchanged) still requires the blob row of the
--     tenant with the same type and size, so the metadata cannot name an object that was not registered. media_blob_get (both
--     overloads, unchanged) raise not-found for an object-store row: the database store never serves one.
-- (2) media_object_put(sha256, content_type, size): media_blob_put's checks without the bytes (same uploader actor lock, role and
--     capability; size, type and sha format). The application sniffs the type and computes the sha256 from the bytes (media.ts)
--     and the reader re-checks the sha256 after decrypting; the database cannot see bytes it does not hold.
-- (3) media_blob_locate(token_hash, thumb): exactly media_blob_get(text, boolean)'s token rules, returning the content (a database
--     row) or null and the object key (an object-store row). The database authorises; the application then fetches.
-- (4) export_put_object(export, gen, path, kind, sha256, size): export_put_file's fences (unbound worker, running generation, live
--     lease, tenant lifecycle, 20 MiB ceiling) for a file whose bytes live in the object store at
--     tenants/<tenant>/exports/<export>/g<gen>/<path>; returns the tenant id so the worker can name the key. Release reads the row
--     (bytes null) and the application fetches the object; export_release_load and the manifest checks are unchanged.
ALTER TABLE public.clinical_media_blobs ALTER COLUMN content DROP NOT NULL;--> statement-breakpoint
ALTER TABLE public.clinical_media_blobs DROP CONSTRAINT clinical_media_blobs_check, ADD CONSTRAINT clinical_media_blobs_check CHECK ("clinical_media_blobs"."content_type" in ('image/jpeg','image/png','image/webp','application/pdf')
      and "clinical_media_blobs"."sha256" ~ '^[0-9a-f]{64}$' and "clinical_media_blobs"."size_bytes" between 1 and 5242880
      and ("clinical_media_blobs"."content" is null or ("clinical_media_blobs"."sha256" = encode(sha256("clinical_media_blobs"."content"), 'hex')
      and "clinical_media_blobs"."size_bytes" = octet_length("clinical_media_blobs"."content")))) NOT VALID;--> statement-breakpoint
ALTER TABLE public.clinical_media_blobs VALIDATE CONSTRAINT clinical_media_blobs_check;--> statement-breakpoint

-- ── ObjectMediaStore.put: registers an uploaded object (content-addressed per tenant; the same object twice is one row) ──
CREATE FUNCTION public.media_object_put(p_sha256 text, p_content_type text, p_size integer) RETURNS text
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
  INSERT INTO public.clinical_media_blobs (tenant_id, sha256, content_type, size_bytes, content)
  VALUES (a.tenant_id, p_sha256, p_content_type, p_size, NULL)
  ON CONFLICT (tenant_id, sha256) DO NOTHING;
  RETURN 'tenants/' || a.tenant_id::text || '/clinical-media/' || p_sha256;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_object_put(text, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.media_object_put(text, text, integer) TO clinic_app;--> statement-breakpoint

-- ── ObjectMediaStore.get: where the bytes of a redeemed token are (media_blob_get(text, boolean)'s rules) ──
CREATE FUNCTION public.media_blob_locate(p_token_hash text, p_thumb boolean) RETURNS TABLE (content bytea, object_key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN QUERY
  SELECT bl.content, 'tenants/' || bl.tenant_id::text || '/clinical-media/' || bl.sha256
    FROM public.media_tokens t
    JOIN public.clinical_media m ON m.tenant_id = t.tenant_id AND m.id = t.media_id
    JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id
     AND bl.sha256 = CASE WHEN coalesce(p_thumb, false) THEN coalesce(m.thumb_sha256, m.sha256) ELSE m.sha256 END
   WHERE t.token_hash = coalesce(p_token_hash, '') AND t.tenant_id = public.app_tenant_id()
     AND t.staff_id = public.app_staff_id() AND t.acting_role = public.app_acting_role()
     AND t.used_count >= 1 AND clock_timestamp() <= t.expires_at
     AND m.removed_at IS NULL AND public.media_readable(m.tenant_id, m.branch_id, m.kind);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_blob_locate(text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.media_blob_locate(text, boolean) TO clinic_app;--> statement-breakpoint

-- (4a) Where an export file's bytes are: export_put_object sets in_object_store; a purged database-store row (bytes nulled by
--      export_expire) stays false, so the bucket purge below never treats it as an object.
ALTER TABLE public.tenant_export_files ADD COLUMN in_object_store boolean NOT NULL DEFAULT false;--> statement-breakpoint

-- ── ObjectExportStore.put: a fenced file row whose bytes live in the object store (export_put_file's fences) ──
CREATE FUNCTION public.export_put_object(
  p_export uuid,
  p_gen integer,
  p_path text,
  p_kind text,
  p_sha256 text,
  p_size bigint
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x public.tenant_exports;
  v_state text;
BEGIN
  PERFORM public.export_unbound();
  IF p_size IS NULL OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file_bytes_required' USING ERRCODE = '22023';
  END IF;
  IF p_size < 0 OR p_size > 20971520 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: export_file_too_large' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO x FROM public.tenant_exports e WHERE e.id = p_export FOR UPDATE;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = x.tenant_id;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.tenant_export_files (tenant_id, export_id, generation, path, kind, sha256, size, bytes, in_object_store)
  VALUES (x.tenant_id, x.id, p_gen, p_path, p_kind, p_sha256, p_size, NULL, true)
  ON CONFLICT (tenant_id, export_id, generation, path) DO NOTHING;
  RETURN x.tenant_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_put_object(uuid, integer, text, text, text, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_put_object(uuid, integer, text, text, text, bigint) TO clinic_app;--> statement-breakpoint

-- (5) Deleting expired export objects from the bucket (integrator rounds 2–3). tenant_export_files gains object_deleted_at and
--     object_delete_failed_at: the export expiry job (src/workers/export.ts runExportExpireBatch, after export_expire) asks
--     export_object_purge_due for object-store file rows (in_object_store) of purged exports (expired ready, purged failed: every
--     generation, so abandoned generations too) whose object is not yet deleted, deletes each object under its tenant's key (an S3
--     DELETE of a missing key succeeds: idempotent; a crash before the mark only repeats the delete) and reports each outcome with
--     export_object_purged: success stamps object_deleted_at; a failure stamps object_delete_failed_at, which orders that row after
--     every never-failed row (and older failures before newer ones), so one key that keeps failing cannot starve the rest; it is
--     retried on a later run. tenant_export_files_guard (0135, unchanged) admits both updates: identity columns unchanged and bytes
--     null. Unbound worker only (export_unbound), like export_expire.
ALTER TABLE public.tenant_export_files ADD COLUMN object_deleted_at timestamptz, ADD COLUMN object_delete_failed_at timestamptz;--> statement-breakpoint
CREATE INDEX tenant_export_files_object_due ON public.tenant_export_files (tenant_id, export_id) WHERE in_object_store AND object_deleted_at IS NULL;--> statement-breakpoint

CREATE FUNCTION public.export_object_purge_due(p_limit integer DEFAULT 200)
RETURNS TABLE (tenant_id uuid, export_id uuid, generation integer, path text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.export_unbound();
  RETURN QUERY
    SELECT f.tenant_id, f.export_id, f.generation, f.path
      FROM public.tenant_export_files f
      JOIN public.tenant_exports e ON e.tenant_id = f.tenant_id AND e.id = f.export_id
     WHERE e.purged_at IS NOT NULL AND f.in_object_store AND f.bytes IS NULL AND f.object_deleted_at IS NULL
     ORDER BY f.object_delete_failed_at ASC NULLS FIRST, e.purged_at ASC, f.id ASC
     LIMIT greatest(1, least(coalesce(p_limit, 200), 1000));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_object_purge_due(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_object_purge_due(integer) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.export_object_purged(p_tenant uuid, p_export uuid, p_gen integer, p_path text, p_deleted boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.export_unbound();
  UPDATE public.tenant_export_files f
     SET object_deleted_at = CASE WHEN coalesce(p_deleted, false) THEN clock_timestamp() END,
         object_delete_failed_at = CASE WHEN coalesce(p_deleted, false) THEN f.object_delete_failed_at ELSE clock_timestamp() END
    FROM public.tenant_exports e
   WHERE e.tenant_id = f.tenant_id AND e.id = f.export_id AND e.purged_at IS NOT NULL
     AND f.tenant_id = p_tenant AND f.export_id = p_export AND f.generation = p_gen AND f.path = p_path
     AND f.in_object_store AND f.bytes IS NULL AND f.object_deleted_at IS NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_object_purged(uuid, uuid, integer, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_object_purged(uuid, uuid, integer, text, boolean) TO clinic_app;
