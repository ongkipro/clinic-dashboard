-- 0506_treatment_photos: wclini (CF-5, PR-32, CLIN-015; rights changed: outside review). Expand only; no photo is rewritten.
-- Before and after per treatment: a photo may name its treatment (plan item of the visit), the moment and, seen from the side, left or right.
-- Rights: a therapist may add photos to an open visit of the active branch: the face, the body where the facility head opened it (rule bc_body_photos, as for a BC),
-- never an intimate area, never a document; and take back an own one. What a therapist may read does not change. Photo consent, area and visit rules hold as before.
-- media_mark_set corrects the mark of a photo by its uploader, a doctor, a nurse or the facility head; bytes and time never change.
-- Replaced from their last bodies: media_uploader, media_add, media_list, media_remove, media_compare, media_guard.
-- Rollback: the older image ignores the marks; a photo by a therapist stays readable.
ALTER TABLE public.clinical_media ADD COLUMN plan_item_id uuid, ADD COLUMN moment text, ADD COLUMN side text,
  ADD CONSTRAINT clinical_media_plan_item_fk FOREIGN KEY (tenant_id, plan_item_id) REFERENCES public.plan_items(tenant_id, id) ON DELETE restrict,
  ADD CONSTRAINT clinical_media_mark_check CHECK ((plan_item_id IS NULL) = (moment IS NULL) AND (moment IS NULL OR kind = 'photo' AND moment IN ('before','after')) AND (side IS NULL OR kind = 'photo' AND side IN ('left','right'))),
  DROP CONSTRAINT clinical_media_uploader_check,
  ADD CONSTRAINT clinical_media_uploader_check CHECK (uploaded_as IN ('bc','doctor','nurse','therapist') AND (uploaded_as NOT IN ('bc','therapist') OR kind = 'photo'));--> statement-breakpoint
CREATE INDEX clinical_media_plan_item_idx ON public.clinical_media USING btree (tenant_id, plan_item_id) WHERE plan_item_id IS NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_uploader(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() a;
  IF role NOT IN ('bc','doctor','nurse','therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not add clinical media' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
-- A treatment a photo of this visit may name: a service of a plan of this patient.
CREATE FUNCTION public.media_plan_item(v public.visits, p_item text) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.id FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
   WHERE t.tenant_id = v.tenant_id AND t.id::text = p_item AND it.kind = 'service'
     AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_plan_item(public.visits, text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_add(p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.media_uploader();
  v public.visits;
  v_exam uuid;
  v_area text := p ->> 'area';
  v_doctor uuid;
  v_item uuid;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'kind' - 'angle' - 'width' - 'height' - 'sha256' - 'content_type' - 'size_bytes' - 'file_name' - 'taken_at' - 'examination_id'
          - 'thumb_sha256' - 'thumb_width' - 'thumb_height' - 'area' - 'intimate' - 'plan_item_id' - 'moment' - 'side' <> '{}'::jsonb
     OR coalesce(p ->> 'kind', '') NOT IN ('photo','document')
     OR (p ->> 'kind' = 'photo') <> (p ? 'angle' AND p ? 'width' AND p ? 'height')
     OR p ? 'width' AND (jsonb_typeof(p -> 'width') <> 'number' OR (p ->> 'width') !~ '^[0-9]{1,5}$')
     OR p ? 'height' AND (jsonb_typeof(p -> 'height') <> 'number' OR (p ->> 'height') !~ '^[0-9]{1,5}$')
     OR jsonb_typeof(p -> 'size_bytes') IS DISTINCT FROM 'number' OR (p ->> 'size_bytes') !~ '^[0-9]{1,7}$'
     OR coalesce(p ->> 'sha256', '') !~ '^[0-9a-f]{64}$'
     OR p ? 'examination_id' AND coalesce(p ->> 'examination_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p ? 'taken_at' AND coalesce(p ->> 'taken_at', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
     -- 0271: what the photo shows; the confirmations come with an intimate one and only with it
     OR p ? 'area' AND (p ->> 'kind' <> 'photo' OR coalesce(p ->> 'area', '') NOT IN ('face','body','intimate'))
     OR (p ? 'plan_item_id') <> (p ? 'moment') OR p ? 'moment' AND (p ->> 'kind' <> 'photo' OR coalesce(p ->> 'moment', '') NOT IN ('before','after'))
     OR p ? 'side' AND (p ->> 'kind' <> 'photo' OR coalesce(p ->> 'side', '') NOT IN ('left','right'))
     OR (p ? 'intimate') <> (coalesce(p ->> 'area', '') = 'intimate')
     -- 0164: the thumbnail keys come together, on a photo only
     OR (p ? 'thumb_sha256' OR p ? 'thumb_width' OR p ? 'thumb_height')
        AND NOT (p ->> 'kind' = 'photo' AND p ? 'thumb_sha256' AND p ? 'thumb_width' AND p ? 'thumb_height')
     OR p ? 'thumb_sha256' AND coalesce(p ->> 'thumb_sha256', '') !~ '^[0-9a-f]{64}$'
     OR p ? 'thumb_width' AND (jsonb_typeof(p -> 'thumb_width') <> 'number' OR (p ->> 'thumb_width') !~ '^[0-9]{1,3}$')
     OR p ? 'thumb_height' AND (jsonb_typeof(p -> 'thumb_height') <> 'number' OR (p ->> 'thumb_height') !~ '^[0-9]{1,3}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: media' USING ERRCODE = '22023';
  END IF;
  IF a.role IN ('bc','therapist') AND p ->> 'kind' <> 'photo' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a BC or therapist adds photos only' USING ERRCODE = '42501';
  END IF;
  -- 0271: BC take face photos (body photos where the facility head opened them, rule bc_body_photos); an unnamed one of theirs is a face photo.
  IF a.role = 'bc' THEN
    v_area := coalesce(v_area, 'face');
    IF NOT public.media_area_open(a.tenant_id, a.branch_id, NULL, v_area, NULL) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: bc_face_only' USING ERRCODE = '42501';
    END IF;
  END IF;
  -- a therapist takes what a BC takes: the face, the body by the same rule, never an intimate area
  IF a.role = 'therapist' THEN
    v_area := coalesce(v_area, 'face');
    IF v_area = 'intimate' OR v_area = 'body' AND NOT public.consent_rule_on(a.tenant_id, a.branch_id, 'bc_body_photos') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: bc_face_only' USING ERRCODE = '42501';
    END IF;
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
  -- 0271: an intimate photo only at a doctor's request, with the patient's spoken agreement, without the face, a companion offered.
  IF v_area = 'intimate' THEN
    v_doctor := CASE WHEN a.role = 'doctor' THEN a.staff_id ELSE (SELECT e.author_id FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) END;
    IF v_doctor IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intimate_doctor' USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(p -> 'intimate') <> 'object' OR (p -> 'intimate') - 'agreed' - 'no_face' - 'companion' <> '{}'::jsonb OR (p #> '{intimate,agreed}') IS DISTINCT FROM 'true'::jsonb
       OR (p #> '{intimate,no_face}') IS DISTINCT FROM 'true'::jsonb OR coalesce(p #>> '{intimate,companion}', '') NOT IN ('present','declined') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: intimate' USING ERRCODE = '22023';
    END IF;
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
  IF p ? 'plan_item_id' THEN
    v_item := public.media_plan_item(v, p ->> 'plan_item_id');
    IF v_item IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  v_exam := (p ->> 'examination_id')::uuid;
  IF v_exam IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.id = v_exam AND e.visit_id = v.id AND e.state = 'draft') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: examination_not_draft' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.clinical_media (tenant_id, branch_id, patient_id, visit_id, examination_id, kind, angle, content_type, size_bytes, width, height,
                                       sha256, object_key, file_name, taken_at, uploaded_by, uploaded_as, thumb_sha256, thumb_width, thumb_height,
                                       area, intimate_requested_by, intimate_agreed_at, intimate_companion, plan_item_id, moment, side)
    VALUES (v.tenant_id, v.branch_id, public.patient_canonical(v.tenant_id, v.patient_id), v.id, v_exam, p ->> 'kind', p ->> 'angle', p ->> 'content_type',
            (p ->> 'size_bytes')::integer, (p ->> 'width')::integer, (p ->> 'height')::integer, p ->> 'sha256',
            'tenants/' || v.tenant_id::text || '/clinical-media/' || (p ->> 'sha256'), btrim(coalesce(p ->> 'file_name', '')),
            coalesce((p ->> 'taken_at')::timestamptz, clock_timestamp()), a.staff_id, a.role,
            p ->> 'thumb_sha256', (p ->> 'thumb_width')::integer, (p ->> 'thumb_height')::integer,
            v_area, v_doctor, CASE WHEN v_doctor IS NOT NULL THEN clock_timestamp() END, p #>> '{intimate,companion}', v_item, p ->> 'moment', p ->> 'side')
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
           'area', m.area, 'side', m.side, 'moment', m.moment, 'plan_item_id', m.plan_item_id,
           'treatment', (SELECT cv.name FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = m.tenant_id AND t.id = m.plan_item_id), 'thumb_width', m.thumb_width, 'thumb_height', m.thumb_height)) ORDER BY m.taken_at DESC, m.id), '[]'::jsonb)
    INTO r
    FROM public.clinical_media m
   WHERE m.tenant_id = v_tenant AND m.patient_id = ANY (public.patient_cluster(v_tenant, v_canon))
     AND (p_visit IS NULL OR m.visit_id = p_visit)
     AND m.removed_at IS NULL AND public.media_open(m);
  -- Audited when something is shown (a reader who lost the branch sees nothing and no longer holds the
  -- branch the audit row would need, CLIN-026).
  IF r <> '[]'::jsonb THEN
    PERFORM public.audit_append('clinical_read', 'patient', v_canon, 'success', 'media_listed');
  END IF;
  RETURN r;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_remove(p_media uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  m public.clinical_media;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('bc','doctor','nurse','therapist','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not remove clinical media' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO m FROM public.clinical_media x WHERE x.tenant_id = a.tenant_id AND x.id = p_media FOR UPDATE;
  IF NOT FOUND OR m.removed_at IS NOT NULL OR m.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(m.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role <> 'facility_head' AND m.uploaded_by <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the uploader or a facility head removes' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = m.tenant_id AND e.id = m.examination_id AND e.state = 'signed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: examination_signed' USING ERRCODE = '55000';
  END IF;
  UPDATE public.clinical_media SET removed_at = clock_timestamp(), removed_by = a.staff_id, removed_as = a.role, removed_reason = btrim(p_reason)
   WHERE tenant_id = m.tenant_id AND id = m.id;
  PERFORM public.audit_append('settings_change', 'clinical_media', m.id, 'success', 'media_removed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (m.branch_id, 'ClinicalMediaRemoved', 'clinical_media', m.id, jsonb_build_object('media_id', m.id, 'visit_id', m.visit_id, 'branch_id', m.branch_id));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_compare(p_a uuid, p_b uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.media_reader();
  ma public.clinical_media;
  mb public.clinical_media;
  x public.clinical_media;
  v_protocol jsonb;
  v_reasons text[] := '{}';
  wa bigint;
  wb bigint;
BEGIN
  IF p_a IS NULL OR p_b IS NULL OR p_a = p_b THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compare' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO ma FROM public.clinical_media m WHERE m.tenant_id = v_tenant AND m.id = p_a;
  SELECT * INTO mb FROM public.clinical_media m WHERE m.tenant_id = v_tenant AND m.id = p_b;
  IF ma.id IS NULL OR mb.id IS NULL OR ma.removed_at IS NOT NULL OR mb.removed_at IS NOT NULL
     OR NOT public.media_open(ma) OR NOT public.media_open(mb) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  IF ma.kind <> 'photo' OR mb.kind <> 'photo'
     OR public.patient_canonical(v_tenant, ma.patient_id) <> public.patient_canonical(v_tenant, mb.patient_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compare' USING ERRCODE = '22023';
  END IF;
  IF mb.taken_at < ma.taken_at OR mb.taken_at = ma.taken_at AND mb.id < ma.id THEN
    x := ma; ma := mb; mb := x;
  END IF;
  v_protocol := public.setting_value_at('SET-29', NULL, clock_timestamp());
  IF ma.angle <> mb.angle THEN
    v_reasons := v_reasons || 'angle_differs'::text;
  END IF;
  IF ma.side <> mb.side THEN
    v_reasons := v_reasons || 'side_differs'::text;
  END IF;
  IF NOT (coalesce(v_protocol, '[]'::jsonb) @> to_jsonb(ma.angle) AND coalesce(v_protocol, '[]'::jsonb) @> to_jsonb(mb.angle)) THEN
    v_reasons := v_reasons || 'angle_not_in_protocol'::text;
  END IF;
  wa := ma.width::bigint * mb.height::bigint;
  wb := mb.width::bigint * ma.height::bigint;
  IF abs(wa - wb) * 20 > greatest(wa, wb) THEN
    v_reasons := v_reasons || 'aspect_differs'::text;
  END IF;
  IF mb.taken_at - ma.taken_at < interval '24 hours' THEN
    v_reasons := v_reasons || 'time_too_close'::text;
  END IF;
  PERFORM public.audit_append('clinical_read', 'clinical_media', ma.id, 'success', 'media_compared');
  RETURN jsonb_build_object('status', CASE WHEN cardinality(v_reasons) = 0 THEN 'comparable' ELSE 'warning' END,
                            'comparable', cardinality(v_reasons) = 0, 'reasons', to_jsonb(v_reasons),
                            'earlier', jsonb_build_object('id', ma.id, 'angle', ma.angle, 'taken_at', ma.taken_at, 'width', ma.width, 'height', ma.height),
                            'later', jsonb_build_object('id', mb.id, 'angle', mb.angle, 'taken_at', mb.taken_at, 'width', mb.width, 'height', mb.height));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || (coalesce(n, o) ->> 'tenant_id'), 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'clinical media are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'clinical_media' AND n ->> 'removed_at' IS NOT NULL THEN
      RAISE EXCEPTION 'media open present' USING ERRCODE = '42501';
    END IF;
    IF TG_TABLE_NAME = 'media_tokens' AND (n ->> 'used_count')::integer <> 0 THEN
      RAISE EXCEPTION 'a token opens unused' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'clinical_media_blobs' THEN
    RAISE EXCEPTION 'media bytes never change' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'media_tokens' THEN
    IF (n ->> 'used_count')::integer <> (o ->> 'used_count')::integer + 1 OR n ->> 'last_used_at' IS NULL
       OR n - 'used_count' - 'last_used_at' IS DISTINCT FROM o - 'used_count' - 'last_used_at' THEN
      RAISE EXCEPTION 'a token changes only by use' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0271: the area is who may open the photo, not its content; it may be named or corrected (media_area_set, audited with the new value).
  IF o ->> 'removed_at' IS NULL AND n ->> 'area' IS NOT NULL AND n ->> 'area' IS DISTINCT FROM o ->> 'area' AND n - 'area' IS NOT DISTINCT FROM o - 'area' THEN
    RETURN NEW;
  END IF;
  -- the mark of a photo (treatment, moment, side) names it; media_mark_set corrects it, audited.
  IF o ->> 'removed_at' IS NULL AND n - 'plan_item_id' - 'moment' - 'side' IS NOT DISTINCT FROM o - 'plan_item_id' - 'moment' - 'side' AND n IS DISTINCT FROM o THEN
    RETURN NEW;
  END IF;
  IF o ->> 'removed_at' IS NOT NULL OR n ->> 'removed_at' IS NULL
     OR n - 'removed_at' - 'removed_by' - 'removed_as' - 'removed_reason' IS DISTINCT FROM o - 'removed_at' - 'removed_by' - 'removed_as' - 'removed_reason' THEN
    RAISE EXCEPTION 'media change only by removal, once' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.examination_id AND e.state = 'signed') THEN
    RAISE EXCEPTION 'media of a signed examination are final' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- Names or corrects the treatment, moment and side of a photo. An empty mark takes the treatment away again.
CREATE FUNCTION public.media_mark_set(p_media uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  m public.clinical_media;
  v public.visits;
  v_item uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('bc','doctor','nurse','therapist','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not name a photo' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'plan_item_id' - 'moment' - 'side' <> '{}'::jsonb OR (p ? 'plan_item_id') <> (p ? 'moment')
     OR p ? 'moment' AND coalesce(p ->> 'moment', '') NOT IN ('before','after') OR p ? 'side' AND coalesce(p ->> 'side', '') NOT IN ('left','right') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mark' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO m FROM public.clinical_media x WHERE x.tenant_id = a.tenant_id AND x.id = p_media FOR UPDATE;
  IF NOT FOUND OR m.removed_at IS NOT NULL OR m.kind <> 'photo' OR m.branch_id IS DISTINCT FROM a.branch_id OR NOT public.media_open(m) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role IN ('bc','therapist') AND m.uploaded_by <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the uploader, a doctor, a nurse or the facility head names a photo' USING ERRCODE = '42501';
  END IF;
  IF p ? 'plan_item_id' THEN
    SELECT * INTO v FROM public.visits x WHERE x.tenant_id = m.tenant_id AND x.id = m.visit_id;
    v_item := public.media_plan_item(v, p ->> 'plan_item_id');
    IF v_item IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF (m.plan_item_id, m.moment, m.side) IS NOT DISTINCT FROM (v_item, p ->> 'moment', p ->> 'side') THEN
    RETURN;
  END IF;
  UPDATE public.clinical_media SET plan_item_id = v_item, moment = p ->> 'moment', side = p ->> 'side' WHERE tenant_id = m.tenant_id AND id = m.id;
  PERFORM public.audit_append('settings_change', 'clinical_media', m.id, 'success', 'media_marked');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_mark_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.media_mark_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- What the acting role may photograph on a visit, and the treatments a photo can name: how far each is, and how many photos before and after it has. No photo is shown, so nothing is audited.
CREATE FUNCTION public.media_visit(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.media_reader();
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = v_tenant AND x.id = p_visit;
  IF NOT FOUND OR NOT public.media_readable(v_tenant, v.branch_id, 'photo') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('areas', CASE WHEN public.app_role_in(ARRAY['doctor','nurse']) THEN '["face","body","intimate"]'::jsonb
      WHEN public.app_role_in(ARRAY['bc','therapist']) THEN CASE WHEN public.consent_rule_on(v_tenant, v.branch_id, 'bc_body_photos') THEN '["face","body"]'::jsonb ELSE '["face"]'::jsonb END ELSE '[]'::jsonb END,
    'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'state', q.state,
      'before', (SELECT count(*) FROM public.clinical_media m WHERE m.tenant_id = v_tenant AND m.visit_id = v.id AND m.plan_item_id = q.id AND m.moment = 'before' AND m.removed_at IS NULL),
      'after', (SELECT count(*) FROM public.clinical_media m WHERE m.tenant_id = v_tenant AND m.visit_id = v.id AND m.plan_item_id = q.id AND m.moment = 'after' AND m.removed_at IS NULL)) ORDER BY q.stage, q.created_at, q.id)
    FROM (SELECT t.id, t.stage, t.created_at, cv.name,
                 CASE WHEN EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v_tenant AND e.visit_id = v.id AND e.plan_item_id = t.id AND e.state <> 'finished') THEN 'running'
                      WHEN EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v_tenant AND e.visit_id = v.id AND e.plan_item_id = t.id) THEN 'done' ELSE 'waiting' END AS state
            FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
            JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
           WHERE t.tenant_id = v_tenant AND it.kind = 'service' AND c.patient_id = ANY (public.patient_cluster(v_tenant, public.patient_canonical(v_tenant, v.patient_id)))
             AND (EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v_tenant AND e.visit_id = v.id AND e.plan_item_id = t.id)
                  OR v.closed_at IS NULL AND c.state = 'active' AND t.removed_at IS NULL)) q), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_visit(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.media_visit(uuid) TO clinic_app;
