-- HYG-AUDIT-43 wave 9 (clinical photos, lane w9-foto; DEC-153, owner 2026-12-04): WebP photos and browser-made thumbnails.
--
-- (1) WebP: the browser re-encodes every photo (EXIF dropped) as WebP, or JPEG where the canvas cannot encode WebP (Safari).
--     clinical_media_kind_check and clinical_media_blobs_check admit image/webp (each dropped and re-added in one statement, otherwise
--     unchanged from 0072); media_sniff (0072; also read by the expenses guard, whose own check still admits only PDF/PNG/JPEG, so a
--     WebP receipt stays refused) learns RIFF....WEBPVP8. The application sniffer parses the dimensions (media/image.ts).
-- (2) Thumbnails: clinical_media gains thumb_sha256 / thumb_width / thumb_height (all null or all set; photos only; sides 1–512). The
--     thumbnail is its own content-addressed blob (media_blob_put, unchanged). media_add (0072 body; no later migration replaced it)
--     accepts the three keys and requires the thumbnail blob to exist for the tenant as an image of ≤ 256 KiB, as it does for the main
--     sha. media_list (0072 body) returns the thumbnail size. media_token_redeem (0072 body) returns the thumbnail's sha and stored type;
--     media_blob_get(text, boolean) (new overload) serves the thumbnail, or the full image for a row without one, under exactly the
--     token rules of media_blob_get(text). The redeem itself is unchanged in its checks and audit (media_view / media_download).
--     media_add also refuses a photo without the patient's active clinical_photo consent (ERR_FORBIDDEN no_photo_consent; documents and
--     every read stay ungated, 13 PRIV-1). The blob CHECK is re-added NOT VALID and then validated.
--     media_remove is unchanged: a removed row serves neither blob (both readers require removed_at IS NULL).

ALTER TABLE public.clinical_media DROP CONSTRAINT clinical_media_kind_check, ADD CONSTRAINT clinical_media_kind_check CHECK ("clinical_media"."kind" in ('photo','document') and "clinical_media"."content_type" in ('image/jpeg','image/png','image/webp','application/pdf')
      and ("clinical_media"."kind" <> 'photo' or "clinical_media"."content_type" in ('image/jpeg','image/png','image/webp'))
      and (("clinical_media"."kind" = 'photo') = ("clinical_media"."angle" is not null and "clinical_media"."width" is not null and "clinical_media"."height" is not null))
      and ("clinical_media"."angle" is null or "clinical_media"."angle" in ('depan','serong_45','samping','atas','bawah','dekat'))
      and (("clinical_media"."width" is null and "clinical_media"."height" is null) or ("clinical_media"."width" between 1 and 20000 and "clinical_media"."height" between 1 and 20000)));--> statement-breakpoint
-- NOT VALID, then VALIDATE (the hash pass itself needs only SHARE UPDATE EXCLUSIVE). Note: the migrator applies all pending migrations in
-- one transaction, so the ACCESS EXCLUSIVE taken by the ALTER is held to commit anyway; the split pays off only if run as separate statements.
ALTER TABLE public.clinical_media_blobs DROP CONSTRAINT clinical_media_blobs_check, ADD CONSTRAINT clinical_media_blobs_check CHECK ("clinical_media_blobs"."content_type" in ('image/jpeg','image/png','image/webp','application/pdf') and "clinical_media_blobs"."sha256" = encode(sha256("clinical_media_blobs"."content"), 'hex')
      and "clinical_media_blobs"."size_bytes" = octet_length("clinical_media_blobs"."content") and "clinical_media_blobs"."size_bytes" between 1 and 5242880) NOT VALID;--> statement-breakpoint
ALTER TABLE public.clinical_media_blobs VALIDATE CONSTRAINT clinical_media_blobs_check;--> statement-breakpoint
ALTER TABLE public.clinical_media ADD COLUMN "thumb_sha256" text, ADD COLUMN "thumb_width" integer, ADD COLUMN "thumb_height" integer,
  ADD CONSTRAINT clinical_media_thumb_check CHECK (num_nonnulls("clinical_media"."thumb_sha256", "clinical_media"."thumb_width", "clinical_media"."thumb_height") in (0, 3)
      and ("clinical_media"."thumb_sha256" is null or ("clinical_media"."kind" = 'photo' and "clinical_media"."thumb_sha256" ~ '^[0-9a-f]{64}$'
        and "clinical_media"."thumb_width" between 1 and 512 and "clinical_media"."thumb_height" between 1 and 512)));--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.media_sniff(p bytea) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN substring(p FROM 1 FOR 5) = '\x255044462d'::bytea THEN 'application/pdf'
    WHEN substring(p FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea AND substring(p FROM 13 FOR 4) = '\x49484452'::bytea THEN 'image/png'
    WHEN substring(p FROM 1 FOR 3) = '\xffd8ff'::bytea THEN 'image/jpeg'
    WHEN substring(p FROM 1 FOR 4) = '\x52494646'::bytea AND substring(p FROM 9 FOR 4) = '\x57454250'::bytea AND substring(p FROM 13 FOR 3) = '\x565038'::bytea THEN 'image/webp'
  END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.media_add(p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.media_uploader();
  v public.visits;
  v_exam uuid;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'kind' - 'angle' - 'width' - 'height' - 'sha256' - 'content_type' - 'size_bytes' - 'file_name' - 'taken_at' - 'examination_id'
          - 'thumb_sha256' - 'thumb_width' - 'thumb_height' <> '{}'::jsonb
     OR coalesce(p ->> 'kind', '') NOT IN ('photo','document')
     OR (p ->> 'kind' = 'photo') <> (p ? 'angle' AND p ? 'width' AND p ? 'height')
     OR p ? 'width' AND (jsonb_typeof(p -> 'width') <> 'number' OR (p ->> 'width') !~ '^[0-9]{1,5}$')
     OR p ? 'height' AND (jsonb_typeof(p -> 'height') <> 'number' OR (p ->> 'height') !~ '^[0-9]{1,5}$')
     OR jsonb_typeof(p -> 'size_bytes') IS DISTINCT FROM 'number' OR (p ->> 'size_bytes') !~ '^[0-9]{1,7}$'
     OR coalesce(p ->> 'sha256', '') !~ '^[0-9a-f]{64}$'
     OR p ? 'examination_id' AND coalesce(p ->> 'examination_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p ? 'taken_at' AND coalesce(p ->> 'taken_at', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
     -- 0164: the thumbnail keys come together, on a photo only
     OR (p ? 'thumb_sha256' OR p ? 'thumb_width' OR p ? 'thumb_height')
        AND NOT (p ->> 'kind' = 'photo' AND p ? 'thumb_sha256' AND p ? 'thumb_width' AND p ? 'thumb_height')
     OR p ? 'thumb_sha256' AND coalesce(p ->> 'thumb_sha256', '') !~ '^[0-9a-f]{64}$'
     OR p ? 'thumb_width' AND (jsonb_typeof(p -> 'thumb_width') <> 'number' OR (p ->> 'thumb_width') !~ '^[0-9]{1,3}$')
     OR p ? 'thumb_height' AND (jsonb_typeof(p -> 'thumb_height') <> 'number' OR (p ->> 'thumb_height') !~ '^[0-9]{1,3}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: media' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'bc' AND p ->> 'kind' <> 'photo' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a BC adds photos only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  -- 0164 (owner decision via the integrator, PR-4): a photo needs the patient's active clinical_photo consent; documents and reads do not.
  IF p ->> 'kind' = 'photo' AND NOT public.consent_active(v.patient_id, 'clinical_photo') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: no_photo_consent' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clinical_media_blobs b WHERE b.tenant_id = a.tenant_id AND b.sha256 = p ->> 'sha256'
                   AND b.content_type = p ->> 'content_type' AND b.size_bytes = (p ->> 'size_bytes')::integer) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: object_missing' USING ERRCODE = '22023';
  END IF;
  -- 0164: the thumbnail is a stored image blob of this tenant (≤ 256 KiB), as the main object is
  IF p ? 'thumb_sha256' AND NOT EXISTS (SELECT 1 FROM public.clinical_media_blobs b WHERE b.tenant_id = a.tenant_id AND b.sha256 = p ->> 'thumb_sha256'
                   AND b.content_type IN ('image/jpeg','image/png','image/webp') AND b.size_bytes <= 262144) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: thumb' USING ERRCODE = '22023';
  END IF;
  v_exam := (p ->> 'examination_id')::uuid;
  IF v_exam IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.id = v_exam AND e.visit_id = v.id AND e.state = 'draft') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: examination_not_draft' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.clinical_media (tenant_id, branch_id, patient_id, visit_id, examination_id, kind, angle, content_type, size_bytes, width, height,
                                       sha256, object_key, file_name, taken_at, uploaded_by, uploaded_as, thumb_sha256, thumb_width, thumb_height)
    VALUES (v.tenant_id, v.branch_id, public.patient_canonical(v.tenant_id, v.patient_id), v.id, v_exam, p ->> 'kind', p ->> 'angle', p ->> 'content_type',
            (p ->> 'size_bytes')::integer, (p ->> 'width')::integer, (p ->> 'height')::integer, p ->> 'sha256',
            'tenants/' || v.tenant_id::text || '/clinical-media/' || (p ->> 'sha256'), btrim(coalesce(p ->> 'file_name', '')),
            coalesce((p ->> 'taken_at')::timestamptz, clock_timestamp()), a.staff_id, a.role,
            p ->> 'thumb_sha256', (p ->> 'thumb_width')::integer, (p ->> 'thumb_height')::integer)
    RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: media' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'clinical_media', v_id, 'success', 'media_uploaded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ClinicalMediaAdded', 'clinical_media', v_id,
          jsonb_strip_nulls(jsonb_build_object('media_id', v_id, 'visit_id', v.id, 'branch_id', v.branch_id, 'kind', p ->> 'kind', 'angle', p ->> 'angle')));
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.media_token_redeem(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  t public.media_tokens;
  m public.clinical_media;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('doctor','nurse','therapist','facility_head','records_officer','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read clinical media' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: clinical reads are not available' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.media_tokens x WHERE x.token_hash = coalesce(p_token_hash, '') AND x.tenant_id = a.tenant_id FOR UPDATE;
  IF NOT FOUND OR t.staff_id <> a.staff_id OR t.acting_role <> a.role THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: link not found' USING ERRCODE = 'P0002';
  END IF;
  IF clock_timestamp() > t.expires_at THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: link_expired' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.clinical_media x WHERE x.tenant_id = t.tenant_id AND x.id = t.media_id;
  IF m.removed_at IS NOT NULL OR NOT public.media_readable(m.tenant_id, m.branch_id, m.kind) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: access_revoked' USING ERRCODE = '42501';
  END IF;
  UPDATE public.media_tokens SET used_count = used_count + 1, last_used_at = clock_timestamp() WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.audit_append(CASE WHEN t.purpose = 'download' THEN 'media_download' ELSE 'media_view' END, 'clinical_media', m.id, 'success',
                              CASE WHEN t.purpose = 'download' THEN 'media_downloaded' ELSE 'media_viewed' END);
  RETURN jsonb_build_object('media_id', m.id, 'purpose', t.purpose, 'content_type', m.content_type, 'size_bytes', m.size_bytes,
                            'sha256', m.sha256, 'object_key', m.object_key, 'file_name', m.file_name,
                            -- 0164: the thumbnail (null on a row without one)
                            'thumb_sha256', m.thumb_sha256,
                            'thumb_content_type', (SELECT bl.content_type FROM public.clinical_media_blobs bl WHERE bl.tenant_id = m.tenant_id AND bl.sha256 = m.thumb_sha256));
END
$$;--> statement-breakpoint

-- DbMediaStore.get of the thumbnail (p_thumb), or of the full image for a row without one; otherwise exactly media_blob_get(text).
CREATE FUNCTION public.media_blob_get(p_token_hash text, p_thumb boolean) RETURNS bytea
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b bytea;
BEGIN
  SELECT bl.content INTO b
    FROM public.media_tokens t
    JOIN public.clinical_media m ON m.tenant_id = t.tenant_id AND m.id = t.media_id
    JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id
     AND bl.sha256 = CASE WHEN coalesce(p_thumb, false) THEN coalesce(m.thumb_sha256, m.sha256) ELSE m.sha256 END
   WHERE t.token_hash = coalesce(p_token_hash, '') AND t.tenant_id = public.app_tenant_id()
     AND t.staff_id = public.app_staff_id() AND t.acting_role = public.app_acting_role()
     AND t.used_count >= 1 AND clock_timestamp() <= t.expires_at
     AND m.removed_at IS NULL AND public.media_readable(m.tenant_id, m.branch_id, m.kind);
  IF b IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN b;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_blob_get(text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.media_blob_get(text, boolean) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.media_list(p_patient uuid, p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.media_reader();
  v_canon uuid := public.patient_canonical(v_tenant, p_patient);
  r jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.id, 'visit_id', m.visit_id, 'branch_id', m.branch_id, 'examination_id', m.examination_id,
           'kind', m.kind, 'angle', m.angle, 'content_type', m.content_type, 'size_bytes', m.size_bytes, 'width', m.width, 'height', m.height,
           'file_name', m.file_name, 'taken_at', m.taken_at, 'uploaded_by', m.uploaded_by, 'uploaded_as', m.uploaded_as,
           'thumb_width', m.thumb_width, 'thumb_height', m.thumb_height)) ORDER BY m.taken_at DESC, m.id), '[]'::jsonb)
    INTO r
    FROM public.clinical_media m
   WHERE m.tenant_id = v_tenant AND m.patient_id = ANY (public.patient_cluster(v_tenant, v_canon))
     AND (p_visit IS NULL OR m.visit_id = p_visit)
     AND m.removed_at IS NULL AND public.media_readable(m.tenant_id, m.branch_id, m.kind);
  -- Audited when something is shown (a reader who lost the branch sees nothing and no longer holds the
  -- branch the audit row would need, CLIN-026).
  IF r <> '[]'::jsonb THEN
    PERFORM public.audit_append('clinical_read', 'patient', v_canon, 'success', 'media_listed');
  END IF;
  RETURN r;
END
$$;
