-- 0563_result_pictures: wclini (CF-11, PR-32). Expand only.
-- Hasil Perawatan: one picture made of two photos of a patient (clinic name, dates, eyes covered when wished), kept only after the patient agreed to it: this picture,
-- these places, until this day. It stands on the active "publication" consent (consents, 0059): when that is withdrawn, when the day has passed, when one of the photos is
-- removed or named intimate, result_open() is false and nothing of it is listed or served; what was posted where stays readable until someone wrote that it is down.
-- Never for a patient who was under 18 in the earlier photo or is now. Without consent nothing is stored: the page shows the pair on the screen only.
-- Download is off until the owner switches it on (SET-53); showing in the room works without it. The app posts nothing.
-- The picture is kept here, not in the media store: a few hundred of them, and the store's cleaning knows only photos.
-- Rollback: the older image never calls these functions and ignores SET-53.--> statement-breakpoint
INSERT INTO public.setting_defs (key, group_slug, label, kind, scope, spec, default_value, changers, drafts) VALUES
  ('SET-53', 'klinis', 'Unduh gambar Hasil Perawatan', 'value', 'tenant', '{"t":"obj","f":[{"k":"aktif","l":"Boleh diunduh untuk publikasi","s":{"t":"bool"}}]}'::jsonb, '{"aktif":false}'::jsonb, ARRAY['owner']::text[], '[]'::jsonb);--> statement-breakpoint
CREATE TABLE public.result_pictures (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  consent_id uuid NOT NULL,
  before_id uuid NOT NULL,
  after_id uuid NOT NULL,
  item_id uuid NOT NULL,
  eyes_covered boolean NOT NULL,
  places text[] NOT NULL,
  ends_on date NOT NULL,
  picture bytea NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  made_by uuid NOT NULL,
  made_as text NOT NULL,
  created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT result_pictures_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT result_pictures_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT result_pictures_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_pictures_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_pictures_consent_fk FOREIGN KEY (tenant_id, consent_id) REFERENCES public.consents(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_pictures_before_fk FOREIGN KEY (tenant_id, before_id) REFERENCES public.clinical_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_pictures_after_fk FOREIGN KEY (tenant_id, after_id) REFERENCES public.clinical_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_pictures_item_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.catalog_items(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_pictures_by_fk FOREIGN KEY (tenant_id, made_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_pictures_check CHECK (before_id <> after_id AND made_as IN ('bc','doctor') AND places <@ ARRAY['social','website','print']::text[] AND cardinality(places) <= 3
    AND octet_length(picture) BETWEEN 1 AND 3145728 AND width BETWEEN 200 AND 4096 AND height BETWEEN 200 AND 4096)
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.result_pictures', 'tenant-shared', 'clinical', '{}', 'result_add (src/modules/clinical/results/results.ts)', 'where it was made; shown in every branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.result_pictures', 'never');--> statement-breakpoint
ALTER TABLE public.result_pictures ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER result_pictures_guard BEFORE INSERT OR UPDATE OR DELETE ON public.result_pictures FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.result_pictures ENABLE ALWAYS TRIGGER result_pictures_guard;--> statement-breakpoint
CREATE TRIGGER result_pictures_no_truncate BEFORE TRUNCATE ON public.result_pictures FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.result_pictures ENABLE ALWAYS TRIGGER result_pictures_no_truncate;--> statement-breakpoint
CREATE INDEX result_pictures_patient_idx ON public.result_pictures (tenant_id, patient_id);--> statement-breakpoint
CREATE INDEX result_pictures_ends_idx ON public.result_pictures (tenant_id, ends_on);--> statement-breakpoint
CREATE TABLE public.result_picture_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  picture_id uuid NOT NULL,
  kind text NOT NULL,
  use_id uuid,
  place text,
  note text,
  by_staff uuid NOT NULL,
  by_role text NOT NULL,
  created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT result_picture_events_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT result_picture_events_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT result_picture_events_picture_fk FOREIGN KEY (tenant_id, picture_id) REFERENCES public.result_pictures(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_picture_events_use_fk FOREIGN KEY (tenant_id, use_id) REFERENCES public.result_picture_events(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_picture_events_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_picture_events_by_fk FOREIGN KEY (tenant_id, by_staff) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT result_picture_events_check CHECK (by_role IN ('bc','doctor') AND CASE kind
    WHEN 'taken' THEN place IN ('social','website','print') AND length(btrim(note)) BETWEEN 3 AND 200 AND use_id IS NULL
    WHEN 'down' THEN use_id IS NOT NULL AND place IS NULL AND note IS NULL
    WHEN 'stopped' THEN use_id IS NULL AND place IS NULL AND length(btrim(note)) BETWEEN 3 AND 300
    ELSE false END IS TRUE)
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.result_picture_events', 'tenant-shared', 'clinical', '{}', 'result_take, result_down, result_stop (src/modules/clinical/results/results.ts)', 'the acting branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.result_picture_events', 'never');--> statement-breakpoint
ALTER TABLE public.result_picture_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER result_picture_events_guard BEFORE INSERT OR UPDATE OR DELETE ON public.result_picture_events FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.result_picture_events ENABLE ALWAYS TRIGGER result_picture_events_guard;--> statement-breakpoint
CREATE TRIGGER result_picture_events_no_truncate BEFORE TRUNCATE ON public.result_picture_events FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.result_picture_events ENABLE ALWAYS TRIGGER result_picture_events_no_truncate;--> statement-breakpoint
CREATE UNIQUE INDEX result_picture_events_stop_key ON public.result_picture_events (tenant_id, picture_id) WHERE kind = 'stopped';--> statement-breakpoint
CREATE UNIQUE INDEX result_picture_events_down_key ON public.result_picture_events (tenant_id, use_id) WHERE kind = 'down';--> statement-breakpoint
CREATE INDEX result_picture_events_picture_idx ON public.result_picture_events (tenant_id, picture_id, created_at);--> statement-breakpoint
-- Who works with it: BC and doctor at a branch.
CREATE FUNCTION public.result_actor(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.approval_actor() a;
  IF role IS NULL OR role NOT IN ('bc','doctor') OR branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: result pictures are for BC and doctor' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: clinical reads are not available' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_actor() FROM PUBLIC;--> statement-breakpoint
-- Why a pair may not leave the patient's own screen; null: it may, once she agreed. Read without the caller's rights, so what it says holds for everyone.
CREATE FUNCTION public.result_barrier(p_tenant uuid, p_before uuid, p_after uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN count(*) < 2 OR bool_or(m.kind <> 'photo' OR m.removed_at IS NOT NULL) THEN 'photo_gone'
    WHEN bool_or(m.area IS NULL) THEN 'area_unknown'
    WHEN bool_or(m.area NOT IN ('face','body')) THEN 'intimate'
    WHEN bool_or(p.birth_date IS NULL OR p.birth_date + interval '18 years' > public.stock_local_date(m.tenant_id, m.branch_id, m.taken_at)
      OR p.birth_date + interval '18 years' > public.safety_today(m.tenant_id, m.branch_id)) THEN 'under_age' END
    FROM public.clinical_media m JOIN public.patients p ON p.tenant_id = m.tenant_id AND p.id = public.patient_canonical(m.tenant_id, m.patient_id)
   WHERE m.tenant_id = p_tenant AND m.id IN (p_before, p_after)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_barrier(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Why a stored picture is closed now; null: open. Asked at every list, view and download.
CREATE FUNCTION public.result_closed(r public.result_pictures) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.result_picture_events e WHERE e.tenant_id = r.tenant_id AND e.picture_id = r.id AND e.kind = 'stopped') THEN 'stopped'
    WHEN NOT EXISTS (SELECT 1 FROM public.consents c WHERE c.tenant_id = r.tenant_id AND c.id = r.consent_id AND c.purpose = 'publication' AND c.withdrawn_at IS NULL) THEN 'withdrawn'
    WHEN r.ends_on < public.safety_today(r.tenant_id, r.branch_id) THEN 'ended'
    ELSE public.result_barrier(r.tenant_id, r.before_id, r.after_id) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_closed(public.result_pictures) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.result_json(r public.result_pictures) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'item_id', r.item_id, 'treatment', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = r.tenant_id AND v.item_id = r.item_id ORDER BY v.state = 'active' DESC, v.version DESC LIMIT 1),
    'before_on', (SELECT public.stock_local_date(m.tenant_id, m.branch_id, m.taken_at) FROM public.clinical_media m WHERE m.tenant_id = r.tenant_id AND m.id = r.before_id),
    'after_on', (SELECT public.stock_local_date(m.tenant_id, m.branch_id, m.taken_at) FROM public.clinical_media m WHERE m.tenant_id = r.tenant_id AND m.id = r.after_id),
    'eyes_covered', r.eyes_covered, 'places', to_jsonb(r.places), 'ends_on', r.ends_on, 'width', r.width, 'height', r.height, 'closed', public.result_closed(r),
    'made_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.made_by), 'made_on', public.stock_local_date(r.tenant_id, r.branch_id, r.created_at),
    'uses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'place', e.place, 'note', e.note, 'on', public.stock_local_date(e.tenant_id, e.branch_id, e.created_at),
        'by', s.display_name, 'down_on', public.stock_local_date(d.tenant_id, d.branch_id, d.created_at), 'down_by', ds.display_name) ORDER BY e.created_at, e.id)
      FROM public.result_picture_events e JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.by_staff
      LEFT JOIN public.result_picture_events d ON d.tenant_id = e.tenant_id AND d.use_id = e.id AND d.kind = 'down'
      LEFT JOIN public.staff ds ON ds.tenant_id = d.tenant_id AND ds.id = d.by_staff
     WHERE e.tenant_id = r.tenant_id AND e.picture_id = r.id AND e.kind = 'taken'), '[]'::jsonb))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_json(public.result_pictures) FROM PUBLIC;--> statement-breakpoint
-- The patient must be one this branch knows (as patient_progress, 0521).
CREATE FUNCTION public.result_patient(p_tenant uuid, p_branch uuid, p_patient uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v uuid[];
BEGIN
  IF EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient) THEN
    v := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient));
  END IF;
  IF v IS NULL OR NOT public.app_branch_allowed(p_branch) OR NOT (
       EXISTS (SELECT 1 FROM public.visits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.patient_id = ANY (v))
       OR EXISTS (SELECT 1 FROM public.appointments x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.patient_id = ANY (v))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_patient(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.result_page(p_patient uuid, p_before uuid, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.result_actor();
  v_people uuid[] := public.result_patient(a.tenant_id, a.branch_id, p_patient);
BEGIN
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'result_pictures_viewed');
  RETURN jsonb_build_object('patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'clinic', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'today', public.safety_today(a.tenant_id, a.branch_id),
    'consent', EXISTS (SELECT 1 FROM public.consents c WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (v_people) AND c.purpose = 'publication' AND c.withdrawn_at IS NULL),
    'barrier', CASE WHEN p_before IS NOT NULL AND p_after IS NOT NULL THEN public.result_barrier(a.tenant_id, p_before, p_after) END,
    -- the day each photo shows, in the time of its branch, as it is printed on the picture
    'days', coalesce((SELECT jsonb_object_agg(m.id, public.stock_local_date(m.tenant_id, m.branch_id, m.taken_at)) FROM public.clinical_media m
                       WHERE m.tenant_id = a.tenant_id AND m.patient_id = ANY (v_people) AND m.kind = 'photo' AND m.removed_at IS NULL AND public.media_open(m)), '{}'::jsonb),
    'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.item_id, 'name', q.name) ORDER BY q.last DESC, q.name) FROM (
        SELECT cv.item_id, max(cv.name) AS name, max(e.finished_at) AS last FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
          JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
         WHERE e.tenant_id = a.tenant_id AND e.counted AND v.patient_id = ANY (v_people) GROUP BY cv.item_id) q), '[]'::jsonb),
    'pictures', coalesce((SELECT jsonb_agg(public.result_json(r) ORDER BY r.created_at DESC, r.id) FROM public.result_pictures r WHERE r.tenant_id = a.tenant_id AND r.patient_id = ANY (v_people)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_page(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.result_page(uuid, uuid, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.result_add(p_patient uuid, p jsonb, p_picture bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.result_actor();
  l record := public.tenant_actor_lock();
  v_people uuid[] := public.result_patient(a.tenant_id, a.branch_id, p_patient);
  v_photos uuid[] := ARRAY[(p ->> 'before')::uuid, (p ->> 'after')::uuid];
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_ends date := public.safety_date(p, 'ends_on');
  v_places text[];
  v_consent uuid;
  v_why text;
  m public.clinical_media;
  v_id uuid := public.uuid_generate_v7();
BEGIN
  IF jsonb_typeof(p -> 'agreed') IS DISTINCT FROM 'boolean' OR NOT (p ->> 'agreed')::boolean THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: agreed' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p -> 'places') IS DISTINCT FROM 'array' OR jsonb_typeof(p -> 'eyes_covered') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: places' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}') INTO v_places FROM jsonb_array_elements_text(p -> 'places') x;
  IF NOT v_places <@ ARRAY['social','website','print'] THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: places' USING ERRCODE = '22023';
  END IF;
  IF v_ends <= v_today OR v_ends > (v_today + interval '5 years')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: ends_on' USING ERRCODE = '22023';
  END IF;
  IF p_picture IS NULL OR octet_length(p_picture) NOT BETWEEN 1 AND 3145728 OR public.media_sniff(p_picture) IS DISTINCT FROM 'image/jpeg' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: picture' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.clinical_media x WHERE x.tenant_id = a.tenant_id AND x.id = ANY (v_photos) AND x.patient_id = ANY (v_people) AND x.kind = 'photo' AND x.removed_at IS NULL AND public.media_open(x)) <> 2 THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: photo not found' USING ERRCODE = 'P0002';
  END IF;
  IF (SELECT x.taken_at FROM public.clinical_media x WHERE x.tenant_id = a.tenant_id AND x.id = v_photos[1]) >= (SELECT x.taken_at FROM public.clinical_media x WHERE x.tenant_id = a.tenant_id AND x.id = v_photos[2]) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: photo_order' USING ERRCODE = '22023';
  END IF;
  v_why := public.result_barrier(a.tenant_id, v_photos[1], v_photos[2]);
  IF v_why IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_why USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
                   JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                  WHERE e.tenant_id = a.tenant_id AND e.counted AND v.patient_id = ANY (v_people) AND cv.item_id = (p ->> 'item_id')::uuid) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: treatment' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO v_consent FROM public.consents c WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (v_people) AND c.purpose = 'publication' AND c.withdrawn_at IS NULL ORDER BY c.granted_at DESC, c.id LIMIT 1 FOR SHARE;
  IF v_consent IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_consent' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.result_pictures (id, tenant_id, branch_id, patient_id, consent_id, before_id, after_id, item_id, eyes_covered, places, ends_on, picture, width, height, made_by, made_as)
  VALUES (v_id, a.tenant_id, a.branch_id, public.patient_canonical(a.tenant_id, p_patient), v_consent, v_photos[1], v_photos[2], (p ->> 'item_id')::uuid, (p ->> 'eyes_covered')::boolean, v_places, v_ends, p_picture,
          (p ->> 'width')::integer, (p ->> 'height')::integer, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'result_picture', v_id, 'success', 'result_picture_agreed');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_add(uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.result_add(uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
-- Boleh Ditunjukkan: every open picture of the clinic, without the name of the patient; and what still hangs somewhere although it is closed.
CREATE FUNCTION public.results_shown() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.result_actor();
BEGIN
  PERFORM public.audit_append('clinical_read', 'branch', a.branch_id, 'success', 'result_list_viewed');
  RETURN jsonb_build_object('download', coalesce((public.followup_setting(a.tenant_id, 'SET-53', clock_timestamp()) ->> 'aktif')::boolean, false),
    'open', coalesce((SELECT jsonb_agg(q.j - 'uses' - 'made_by' ORDER BY q.j ->> 'treatment', q.created_at DESC) FROM (
        SELECT public.result_json(r) AS j, r.created_at FROM public.result_pictures r WHERE r.tenant_id = a.tenant_id AND public.result_closed(r) IS NULL) q), '[]'::jsonb),
    'down', coalesce((SELECT jsonb_agg(jsonb_build_object('use_id', e.id, 'patient_id', r.patient_id, 'treatment', public.result_json(r) ->> 'treatment', 'place', e.place, 'note', e.note,
              'on', public.stock_local_date(e.tenant_id, e.branch_id, e.created_at), 'closed', public.result_closed(r)) ORDER BY e.created_at, e.id)
        FROM public.result_picture_events e JOIN public.result_pictures r ON r.tenant_id = e.tenant_id AND r.id = e.picture_id
       WHERE e.tenant_id = a.tenant_id AND e.kind = 'taken' AND NOT EXISTS (SELECT 1 FROM public.result_picture_events d WHERE d.tenant_id = e.tenant_id AND d.use_id = e.id AND d.kind = 'down')
         AND public.result_closed(r) IS NOT NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.results_shown() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.results_shown() TO clinic_app;--> statement-breakpoint
-- The bytes. p_use: a download written down by the same person in the last ten minutes; without it a look on the screen.
CREATE FUNCTION public.result_picture_get(p_id uuid, p_use uuid) RETURNS bytea
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.result_actor();
  r public.result_pictures;
BEGIN
  SELECT * INTO r FROM public.result_pictures x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
  IF NOT FOUND OR public.result_closed(r) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: picture not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_use IS NOT NULL AND NOT (coalesce((public.followup_setting(a.tenant_id, 'SET-53', clock_timestamp()) ->> 'aktif')::boolean, false)
     AND EXISTS (SELECT 1 FROM public.result_picture_events e WHERE e.tenant_id = a.tenant_id AND e.id = p_use AND e.picture_id = r.id AND e.kind = 'taken' AND e.by_staff = a.staff_id
                    AND e.created_at > clock_timestamp() - interval '10 minutes')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: download not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append(CASE WHEN p_use IS NULL THEN 'media_view' ELSE 'media_download' END, 'result_picture', r.id, 'success', CASE WHEN p_use IS NULL THEN 'result_picture_viewed' ELSE 'result_picture_downloaded' END);
  RETURN r.picture;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_picture_get(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.result_picture_get(uuid, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.result_take(p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.result_actor();
  l record := public.tenant_actor_lock();
  r public.result_pictures;
  v_note text := public.safety_text(p, 'note', 3, 200, true);
  v_id uuid;
BEGIN
  SELECT * INTO r FROM public.result_pictures x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: picture not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.result_closed(r) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: picture_closed' USING ERRCODE = '55000';
  END IF;
  IF NOT coalesce((public.followup_setting(a.tenant_id, 'SET-53', clock_timestamp()) ->> 'aktif')::boolean, false) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: download_off' USING ERRCODE = '42501';
  END IF;
  IF NOT coalesce(p ->> 'place' = ANY (r.places), false) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: place' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.result_picture_events (tenant_id, branch_id, picture_id, kind, place, note, by_staff, by_role) VALUES (a.tenant_id, a.branch_id, r.id, 'taken', p ->> 'place', v_note, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('media_download', 'result_picture', r.id, 'success', 'result_picture_taken');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_take(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.result_take(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.result_down(p_use uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.result_actor();
  l record := public.tenant_actor_lock();
  e public.result_picture_events;
  v_id uuid;
BEGIN
  SELECT * INTO e FROM public.result_picture_events x WHERE x.tenant_id = a.tenant_id AND x.id = p_use AND x.kind = 'taken';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: place not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.result_picture_events d WHERE d.tenant_id = a.tenant_id AND d.use_id = e.id AND d.kind = 'down') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_down' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.result_picture_events (tenant_id, branch_id, picture_id, kind, use_id, by_staff, by_role) VALUES (a.tenant_id, a.branch_id, e.picture_id, 'down', e.id, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'result_picture', e.picture_id, 'success', 'result_picture_down');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_down(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.result_down(uuid) TO clinic_app;--> statement-breakpoint
-- The patient (or the clinic) takes back one picture; the others and the general consent stay.
CREATE FUNCTION public.result_stop(p_id uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.result_actor();
  l record := public.tenant_actor_lock();
  r public.result_pictures;
  v_reason text := public.safety_text(jsonb_build_object('reason', p_reason), 'reason', 3, 300, true);
  v_id uuid;
BEGIN
  SELECT * INTO r FROM public.result_pictures x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: picture not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.result_patient(a.tenant_id, a.branch_id, r.patient_id);
  IF EXISTS (SELECT 1 FROM public.result_picture_events e WHERE e.tenant_id = a.tenant_id AND e.picture_id = r.id AND e.kind = 'stopped') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_stopped' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.result_picture_events (tenant_id, branch_id, picture_id, kind, note, by_staff, by_role) VALUES (a.tenant_id, a.branch_id, r.id, 'stopped', v_reason, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'result_picture', r.id, 'success', 'result_picture_stopped');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.result_stop(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.result_stop(uuid, text) TO clinic_app;
