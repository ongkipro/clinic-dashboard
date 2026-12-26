-- 0543_test_spots: wclini (CF-10, PR-14; RULEBOOK CLINICAL-20 judged again). Expand only.
-- Tes spot for a service on a laser or IPL: device, settings, area, the day to look (typed, no number of ours), a photo of the visit; that day the patient stands in Telepon Pasien.
-- The result is aman, ulang dengan setelan lain, or tunda, each a new row; "salah catat" takes a spot out of the lists and keeps it. It never blocks a treatment.
-- Read by the room roles while the patient's visit is open at their branch (spots of every branch, as 0484), and on a closed visit only what was noted there.
-- Replaced from its last body: followup_call_list (names the spots of the visit to the clinical roles; the front office still reads name and number only).
-- Rollback: the older image ignores the tables and the functions; the calls stay ordinary follow-up calls.--> statement-breakpoint
CREATE TABLE public.test_spots (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  catalog_version_id uuid NOT NULL,
  device_id uuid NOT NULL,
  area text NOT NULL,
  settings text NOT NULL,
  fields jsonb,
  media_id uuid,
  look_on date NOT NULL,
  done_by uuid NOT NULL,
  done_as text NOT NULL,
  done_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT test_spots_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT test_spots_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT test_spots_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spots_visit_fk FOREIGN KEY (tenant_id, visit_id) REFERENCES public.visits(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spots_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spots_version_fk FOREIGN KEY (tenant_id, catalog_version_id) REFERENCES public.catalog_versions(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spots_device_fk FOREIGN KEY (tenant_id, device_id) REFERENCES public.branch_devices(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spots_media_fk FOREIGN KEY (tenant_id, media_id) REFERENCES public.clinical_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spots_by_fk FOREIGN KEY (tenant_id, done_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spots_check CHECK (done_as IN ('doctor','nurse') AND length(btrim(area)) BETWEEN 2 AND 120 AND length(btrim(settings)) BETWEEN 2 AND 600 AND (fields IS NULL OR jsonb_typeof(fields) = 'object'))
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.test_spots', 'tenant-shared', 'treatment', '{}', 'test_spot_add (src/modules/treatment/test-spots.ts)', 'where it was done');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.test_spots', 'never');--> statement-breakpoint
ALTER TABLE public.test_spots ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER test_spots_guard BEFORE INSERT OR UPDATE OR DELETE ON public.test_spots FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.test_spots ENABLE ALWAYS TRIGGER test_spots_guard;--> statement-breakpoint
CREATE TRIGGER test_spots_no_truncate BEFORE TRUNCATE ON public.test_spots FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.test_spots ENABLE ALWAYS TRIGGER test_spots_no_truncate;--> statement-breakpoint
CREATE TABLE public.test_spot_results (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  spot_id uuid NOT NULL,
  result text NOT NULL,
  note text,
  media_id uuid,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT test_spot_results_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT test_spot_results_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT test_spot_results_spot_fk FOREIGN KEY (tenant_id, spot_id) REFERENCES public.test_spots(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spot_results_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spot_results_media_fk FOREIGN KEY (tenant_id, media_id) REFERENCES public.clinical_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spot_results_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT test_spot_results_check CHECK (recorded_as IN ('doctor','nurse') AND result IN ('safe','other_settings','postponed','void') AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300) AND (note IS NOT NULL OR result IN ('safe','postponed')))
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.test_spot_results', 'tenant-shared', 'treatment', '{}', 'test_spot_result (src/modules/treatment/test-spots.ts)', 'where it was looked at');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.test_spot_results', 'never');--> statement-breakpoint
ALTER TABLE public.test_spot_results ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER test_spot_results_guard BEFORE INSERT OR UPDATE OR DELETE ON public.test_spot_results FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.test_spot_results ENABLE ALWAYS TRIGGER test_spot_results_guard;--> statement-breakpoint
CREATE TRIGGER test_spot_results_no_truncate BEFORE TRUNCATE ON public.test_spot_results FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.test_spot_results ENABLE ALWAYS TRIGGER test_spot_results_no_truncate;--> statement-breakpoint
CREATE INDEX test_spots_patient_idx ON public.test_spots USING btree (tenant_id, patient_id, done_at);--> statement-breakpoint
CREATE INDEX test_spots_visit_idx ON public.test_spots USING btree (tenant_id, visit_id);--> statement-breakpoint
CREATE INDEX test_spot_results_spot_idx ON public.test_spot_results USING btree (tenant_id, spot_id, recorded_at);--> statement-breakpoint
CREATE FUNCTION public.service_is_light(p_tenant uuid, p_version uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.id = p_version AND cv.category IN ('laser_ablative','laser_non_ablative'))
      OR EXISTS (SELECT 1 FROM public.service_resources r WHERE r.tenant_id = p_tenant AND r.version_id = p_version AND r.kind = 'device' AND r.code = ANY (ARRAY['laser','laser_ablative','laser_non_ablative','ipl']))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.service_is_light(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.test_spot_photo(p_tenant uuid, p_people uuid[], p text) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  IF nullif(p, '') IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT m.id INTO v_id FROM public.clinical_media m WHERE m.tenant_id = p_tenant AND m.id::text = p AND m.kind = 'photo' AND m.removed_at IS NULL AND m.patient_id = ANY (p_people) AND public.media_open(m);
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: photo not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.test_spot_photo(uuid, uuid[], text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.test_spot_json(s public.test_spots) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'visit_id', s.visit_id, 'item_id', cv.item_id, 'service', cv.name, 'device', d.label, 'area', s.area, 'settings', s.settings, 'look_on', s.look_on, 'done_at', s.done_at, 'by', b.display_name,
           'timezone', br.timezone, 'branch', br.name, 'photo', CASE WHEN s.media_id IS NOT NULL THEN (SELECT m.id FROM public.clinical_media m WHERE m.tenant_id = s.tenant_id AND m.id = s.media_id AND m.removed_at IS NULL AND public.media_open(m)) END,
           'result', r.result, 'note', r.note, 'looked_at', r.recorded_at, 'looked_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.recorded_by),
           'result_photo', (SELECT m.id FROM public.clinical_media m WHERE m.tenant_id = r.tenant_id AND m.id = r.media_id AND m.removed_at IS NULL AND public.media_open(m)))
    FROM public.catalog_versions cv JOIN public.branch_devices d ON d.tenant_id = s.tenant_id AND d.id = s.device_id JOIN public.staff b ON b.tenant_id = s.tenant_id AND b.id = s.done_by JOIN public.branches br ON br.tenant_id = s.tenant_id AND br.id = s.branch_id
    LEFT JOIN LATERAL (SELECT x.* FROM public.test_spot_results x WHERE x.tenant_id = s.tenant_id AND x.spot_id = s.id ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1) r ON true
   WHERE cv.tenant_id = s.tenant_id AND cv.id = s.catalog_version_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.test_spot_json(public.test_spots) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.test_spot_add(p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_version uuid;
  v_device uuid;
  v_type text;
  v_fields jsonb;
  v_settings text;
  v_on date;
  v_patient uuid;
  v_id uuid;
BEGIN
  IF a.role NOT IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor or nurse makes a test spot' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'version_id' - 'device_id' - 'area' - 'fields' - 'settings' - 'look_on' - 'media_id' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: spot' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT cv.id INTO v_version FROM public.catalog_versions cv JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
   WHERE cv.tenant_id = a.tenant_id AND cv.id::text = p ->> 'version_id' AND public.service_is_light(a.tenant_id, cv.id);
  IF v_version IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: service' USING ERRCODE = '22023';
  END IF;
  SELECT d.id, d.device_type INTO v_device, v_type FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id::text = p ->> 'device_id' AND d.is_active AND d.device_type = ANY (ARRAY['laser','laser_ablative','laser_non_ablative','ipl']);
  IF v_device IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: device' USING ERRCODE = '22023';
  END IF;
  IF p ? 'fields' THEN
    v_fields := public.device_fields_clean(v_type, p -> 'fields');
    v_settings := public.device_fields_text(v_type, v_fields);
  ELSE
    v_settings := public.safety_text(p, 'settings', 2, 300, true);
  END IF;
  v_on := public.safety_date(p, 'look_on');
  IF v_on IS NULL OR v_on <= v_today OR v_on > v_today + 90 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: look_on' USING ERRCODE = '22023';
  END IF;
  v_patient := public.patient_canonical(v.tenant_id, v.patient_id);
  INSERT INTO public.test_spots (tenant_id, branch_id, patient_id, visit_id, catalog_version_id, device_id, area, settings, fields, media_id, look_on, done_by, done_as)
  VALUES (v.tenant_id, v.branch_id, v_patient, v.id, v_version, v_device, public.safety_text(p, 'area', 2, 120, true), v_settings, v_fields, public.test_spot_photo(v.tenant_id, public.patient_cluster(v.tenant_id, v_patient), p ->> 'media_id'), v_on, a.staff_id, a.role)
  RETURNING id INTO v_id;
  INSERT INTO public.followup_calls (tenant_id, branch_id, visit_id, first_due_on, due_on) VALUES (v.tenant_id, v.branch_id, v.id, v_on, v_on) ON CONFLICT (tenant_id, visit_id, first_due_on) DO NOTHING;
  PERFORM public.audit_append('sign', 'visit', v.id, 'success', 'test_spot_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.test_spot_add(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.test_spot_add(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.test_spot_result(p_spot uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  s public.test_spots;
  v_people uuid[];
  v_result text := p ->> 'result';
  v_last public.test_spot_results;
  v_id uuid;
BEGIN
  IF a.role NOT IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor or nurse reads a test spot' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.test_spots x WHERE x.tenant_id = a.tenant_id AND x.id = p_spot FOR UPDATE;
  IF FOUND THEN
    v_people := public.patient_cluster(s.tenant_id, public.patient_canonical(s.tenant_id, s.patient_id));
  END IF;
  IF s.id IS NULL OR s.branch_id <> a.branch_id AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND v.patient_id = ANY (v_people)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: test spot not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'result' - 'note' - 'media_id' - 'seen' <> '{}'::jsonb OR coalesce(v_result, '') NOT IN ('safe','other_settings','postponed','void') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: result' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_last FROM public.test_spot_results x WHERE x.tenant_id = s.tenant_id AND x.spot_id = s.id ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1;
  IF v_last.result IS DISTINCT FROM nullif(p ->> 'seen', '') OR v_last.result = 'void' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: result_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.test_spot_results (tenant_id, branch_id, spot_id, result, note, media_id, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, s.id, v_result, public.safety_text(p, 'note', 3, 300, v_result IN ('other_settings','void')), public.test_spot_photo(a.tenant_id, v_people, p ->> 'media_id'), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('sign', 'visit', s.visit_id, 'success', 'test_spot_' || v_result);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.test_spot_result(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.test_spot_result(uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- What the room shows: the spots of the patient, the services and devices one can be made for, today's photos, the signed skin type, and per laser or IPL item of this visit whose service it is.
CREATE FUNCTION public.test_spots_read(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_people uuid[];
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'test_spots_viewed');
  RETURN jsonb_build_object('today', public.safety_today(v.tenant_id, v.branch_id), 'open', v.closed_at IS NULL, 'may', a.role IN ('doctor','nurse'),
    'skin', CASE WHEN v.closed_at IS NULL THEN public.patient_skin_type(v.tenant_id, v_people) END,
    'spots', coalesce((SELECT jsonb_agg(q.j ORDER BY q.done_at DESC, q.id DESC) FROM (SELECT s.id, s.done_at, public.test_spot_json(s) AS j FROM public.test_spots s
        WHERE s.tenant_id = v.tenant_id AND s.patient_id = ANY (v_people) AND (v.closed_at IS NULL OR s.visit_id = v.id)) q WHERE q.j ->> 'result' IS DISTINCT FROM 'void'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_object_agg(t.id, cv.item_id) FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        WHERE t.tenant_id = v.tenant_id AND c.patient_id = ANY (v_people) AND public.service_is_light(t.tenant_id, cv.id) AND (t.removed_at IS NULL AND c.state = 'active' OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '{}'::jsonb),
    'services', CASE WHEN v.closed_at IS NULL AND a.role IN ('doctor','nurse') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('version_id', q.id, 'item_id', q.item_id, 'name', q.name) ORDER BY q.name, q.id) FROM (
        SELECT DISTINCT ON (cv.item_id) cv.id, cv.item_id, cv.name FROM public.catalog_versions cv JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
         WHERE cv.tenant_id = v.tenant_id AND cv.state = 'active' ORDER BY cv.item_id, cv.version DESC) q WHERE public.service_is_light(v.tenant_id, q.id)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'devices', CASE WHEN v.closed_at IS NULL AND a.role IN ('doctor','nurse') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'type', d.device_type) ORDER BY d.label, d.id) FROM public.branch_devices d
        WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.is_active AND d.device_type = ANY (ARRAY['laser','laser_ablative','laser_non_ablative','ipl'])), '[]'::jsonb) ELSE '[]'::jsonb END,
    'photos', CASE WHEN a.role IN ('doctor','nurse') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'area', m.area, 'taken_at', m.taken_at) ORDER BY m.taken_at DESC, m.id) FROM public.clinical_media m
        JOIN public.visits o ON o.tenant_id = m.tenant_id AND o.id = m.visit_id WHERE m.tenant_id = v.tenant_id AND m.patient_id = ANY (v_people) AND m.kind = 'photo' AND m.removed_at IS NULL AND o.branch_id = v.branch_id AND (o.id = v.id OR o.closed_at IS NULL) AND public.media_open(m)), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.test_spots_read(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.test_spots_read(uuid) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_call_list(p_view text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.followup_call_actor(ARRAY['nurse','doctor','facility_head','fo_cashier']);
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_clinical boolean := a.role <> 'fo_cashier';
BEGIN
  IF p_view IS NULL OR p_view NOT IN ('due','next','closed') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: view' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('today', v_today, 'role', a.role, 'calls', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn,
             'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.kind = 'phone' AND cp.is_primary LIMIT 1),
             'treated_on', (v.checked_in_at AT TIME ZONE b.timezone)::date, 'due_on', c.due_on, 'state', c.state, 'missed', m.n, 'message_sent', s.sent, 'closed_at', c.closed_at,
             'last_at', l.made_at, 'last_by', l.by_name, 'complaint_id', l.complaint_id, 'ahead', c.closed_at IS NULL AND c.state = 'open' AND h.ahead)
             || CASE WHEN v_clinical THEN jsonb_build_object('visit_id', v.id, 'watched', c.watched,
                  'test_spots', (SELECT string_agg(j ->> 'service' || ', ' || (j ->> 'area'), '; ') FROM (SELECT public.test_spot_json(s) AS j FROM public.test_spots s WHERE s.tenant_id = c.tenant_id AND s.visit_id = c.visit_id AND s.look_on = c.first_due_on) q WHERE j ->> 'result' IS DISTINCT FROM 'void'), 'answers', l.answers, 'note', l.note,
                  'treatments', (SELECT string_agg(DISTINCT cv.name, ', ') FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
                                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop'),
                  'doctor', (SELECT st.display_name FROM public.examinations x JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.author_id WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id))
                ELSE '{}'::jsonb END ORDER BY CASE WHEN p_view = 'closed' THEN NULL ELSE c.due_on END, c.closed_at DESC, p.full_name, c.id)
      FROM public.followup_calls c
      JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id
      JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
      JOIN public.patients p ON p.tenant_id = c.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      CROSS JOIN LATERAL (SELECT public.followup_call_missed(c.tenant_id, c.id) AS n) m
      CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.followup_call_attempts x WHERE x.tenant_id = c.tenant_id AND x.call_id = c.id AND x.kind = 'message_sent') AS sent) s
      CROSS JOIN LATERAL (SELECT public.followup_call_ahead(c.tenant_id, c.branch_id, c.due_on, v_today) AS ahead) h
      LEFT JOIN LATERAL (SELECT x.made_at, x.answers, x.note, x.complaint_id, (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.made_by) AS by_name
                           FROM public.followup_call_attempts x WHERE x.tenant_id = c.tenant_id AND x.call_id = c.id ORDER BY x.made_at DESC, x.id DESC LIMIT 1) l ON true
     WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id
       AND CASE p_view WHEN 'closed' THEN c.closed_at > clock_timestamp() - interval '30 days'
             WHEN 'due' THEN c.closed_at IS NULL AND (c.due_on <= v_today OR h.ahead OR c.state = 'waiting_doctor' OR m.n >= 2 AND NOT s.sent)
             ELSE c.closed_at IS NULL AND c.due_on > v_today AND c.due_on <= v_today + 14 AND c.state = 'open' AND NOT h.ahead AND NOT (m.n >= 2 AND NOT s.sent) END), '[]'::jsonb));
END
$$;
