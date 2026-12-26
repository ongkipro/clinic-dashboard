-- 0487_device_fields: wclini (CF-2, PR-14, decision C12). Expand only; every existing line stays as the text it is.
-- Settings of a device in fields, several areas in one save, and numbers of the last session taken over after a tick. No number ever comes from the app:
-- a copy is the clinic's own earlier line of the same device and patient, and is refused without "Ini yang dipakai hari ini".
--   treatment_device_lines.fields      : key -> plain decimal text (or words under 'lain'), by the list of device_field_list
--   treatment_device_lines.shots       : Tembakan (laser, IPL) or Garis (HIFU) as a number; the shot counter of a device reads it
--   treatment_device_lines.copied_from : the earlier line the numbers were taken from
-- Replaced from their last bodies: device_line_record (0231), treatment_room_notes (0462: gives the fields back).
-- Rollback: the older image posts "settings" as text, which stays accepted, and reads settings, which is written from the fields.
ALTER TABLE public.treatment_device_lines ADD COLUMN fields jsonb, ADD COLUMN shots integer, ADD COLUMN copied_from uuid,
  ADD CONSTRAINT treatment_device_lines_fields_check CHECK ((fields IS NULL OR jsonb_typeof(fields) = 'object') AND (shots IS NULL OR shots BETWEEN 1 AND 1000000)) NOT VALID,
  ADD CONSTRAINT treatment_device_lines_copied_from_fk FOREIGN KEY (tenant_id, copied_from) REFERENCES public.treatment_device_lines(tenant_id, id) ON DELETE restrict NOT VALID;--> statement-breakpoint
ALTER TABLE public.treatment_device_lines VALIDATE CONSTRAINT treatment_device_lines_fields_check;--> statement-breakpoint
ALTER TABLE public.treatment_device_lines VALIDATE CONSTRAINT treatment_device_lines_copied_from_fk;--> statement-breakpoint

-- The fields per device type (C12), in the order of the sheet. src/modules/treatment/device-fields.ts holds the same list for the form (a test compares them).
CREATE FUNCTION public.device_field_list(p_type text) RETURNS TABLE (n integer, key text, word text, unit text, decimals integer)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.n, x.key, x.word, x.unit, x.decimals FROM (VALUES
    (1, 'panjang_gelombang', '', 'nm', 0, 'laser'), (2, 'energi', '', 'J/cm2', 2, 'laser'), (3, 'spot', 'spot', 'mm', 1, 'laser'), (4, 'pulsa', 'pulsa', 'ms', 3, 'laser'), (5, 'frekuensi', '', 'Hz', 1, 'laser'), (6, 'tembakan', '', 'tembakan', 0, 'laser'),
    (1, 'filter', 'filter', 'nm', 0, 'ipl'), (2, 'energi', '', 'J/cm2', 2, 'ipl'), (3, 'pulsa', 'pulsa', 'ms', 3, 'ipl'), (4, 'tembakan', '', 'tembakan', 0, 'ipl'),
    (1, 'daya', '', 'watt', 1, 'rf'), (2, 'suhu', 'suhu', '°C', 1, 'rf'), (3, 'menit', '', 'menit', 0, 'rf'),
    (1, 'kartrid', 'kartrid', 'mm', 1, 'hifu'), (2, 'energi', '', 'J', 2, 'hifu'), (3, 'garis', '', 'garis', 0, 'hifu'),
    (1, 'kedalaman', 'kedalaman', 'mm', 2, 'microneedling_device'), (2, 'kecepatan', 'kecepatan', '', 0, 'microneedling_device'), (3, 'lintasan', '', 'lintasan', 0, 'microneedling_device')
  ) x(n, key, word, unit, decimals, kind) WHERE x.kind = CASE WHEN p_type IN ('laser_ablative','laser_non_ablative') THEN 'laser' ELSE p_type END ORDER BY x.n
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_field_list(text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.device_fields_clean(p_type text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text;
  v text;
  d integer;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p = '{}'::jsonb OR NOT EXISTS (SELECT 1 FROM public.device_field_list(p_type)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settings' USING ERRCODE = '22023';
  END IF;
  FOR k, v IN SELECT * FROM jsonb_each_text(p) LOOP
    SELECT f.decimals INTO d FROM public.device_field_list(p_type) f WHERE f.key = k;
    IF jsonb_typeof(p -> k) <> 'string' OR k = 'lain' AND (v <> btrim(v) OR length(v) NOT BETWEEN 2 AND 120)
       OR k <> 'lain' AND (NOT FOUND OR v !~ '^(0|[1-9][0-9]{0,5})(\.[0-9]{0,2}[1-9])?$' OR v::numeric <= 0 OR scale(v::numeric) > d) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: settings' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  RETURN p;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_fields_clean(text, jsonb) FROM PUBLIC;--> statement-breakpoint
-- "1064 nm, 1,6 J/cm2, spot 8 mm, 1200 tembakan, mode toning"
CREATE FUNCTION public.device_fields_text(p_type text, p jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT concat_ws(', ', (SELECT string_agg(btrim(concat_ws(' ', nullif(f.word, ''), replace(p ->> f.key, '.', ','), nullif(f.unit, ''))), ', ' ORDER BY f.n) FROM public.device_field_list(p_type) f WHERE p ? f.key), p ->> 'lain')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_fields_text(text, jsonb) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.device_line_record(p_execution uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions;
  v_device uuid;
  v_corrects uuid;
  v_id uuid;
  v_type text;
  v_fields jsonb;
  v_from uuid;
  v_settings text;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_execution;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.started_at < clock_timestamp() - interval '7 days' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_line_late' USING ERRCODE = '55000';
  END IF;
  SELECT d.id, d.device_type INTO v_device, v_type FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id::text = p ->> 'device_id' AND (d.is_active OR nullif(p ->> 'corrects', '') IS NOT NULL);
  IF v_device IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  IF nullif(p ->> 'corrects', '') IS NOT NULL THEN
    SELECT l.id INTO v_corrects FROM public.treatment_device_lines l WHERE l.tenant_id = a.tenant_id AND l.execution_id = e.id AND l.id::text = p ->> 'corrects';
    IF v_corrects IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.treatment_device_lines l WHERE l.tenant_id = a.tenant_id AND l.corrects = v_corrects) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_line_corrected' USING ERRCODE = '55000';
    END IF;
  END IF;
  -- 0487: the settings in fields; the words of the record are written from them, so both can never differ
  IF p ? 'fields' THEN
    v_fields := public.device_fields_clean(v_type, p -> 'fields');
    v_settings := public.device_fields_text(v_type, v_fields);
  ELSE
    v_settings := public.safety_text(p, 'settings', 2, 300, true);
  END IF;
  -- numbers taken over from an earlier session: the same device, the same patient, and confirmed by the person who used them today
  IF nullif(p ->> 'copied_from', '') IS NOT NULL THEN
    IF p -> 'confirmed' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: copied_unconfirmed' USING ERRCODE = '22023';
    END IF;
    SELECT l.id INTO v_from FROM public.treatment_device_lines l JOIN public.treatment_executions o ON o.tenant_id = l.tenant_id AND o.id = l.execution_id JOIN public.visits ov ON ov.tenant_id = o.tenant_id AND ov.id = o.visit_id
      JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
     WHERE l.tenant_id = a.tenant_id AND l.id::text = p ->> 'copied_from' AND l.device_id = v_device AND ov.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)));
    IF v_from IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: earlier line not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  INSERT INTO public.treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, corrects, recorded_by, recorded_as, fields, shots, copied_from)
  VALUES (a.tenant_id, a.branch_id, e.id, v_device, public.safety_text(p, 'area', 2, 120, true), v_settings, v_corrects, a.staff_id, a.role, v_fields, coalesce(v_fields ->> 'tembakan', v_fields ->> 'garis')::integer, v_from) RETURNING id INTO v_id;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'device_line_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Several areas of one device in one save: all of them or none.
CREATE FUNCTION public.device_lines_record(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  x jsonb;
  v_ids uuid[] := '{}';
BEGIN
  IF jsonb_typeof(p -> 'areas') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'areas') NOT BETWEEN 1 AND 12 OR p - 'areas' - 'device_id' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: areas' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(p -> 'areas') LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR x ? 'corrects' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: areas' USING ERRCODE = '22023';
    END IF;
    v_ids := v_ids || public.device_line_record(p_execution, x || jsonb_build_object('device_id', p -> 'device_id'));
  END LOOP;
  RETURN to_jsonb(v_ids);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_lines_record(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_lines_record(uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.treatment_room_notes(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_today date;
  v_people uuid[];
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(v.tenant_id, v.branch_id);
  v_people := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'device_lines_viewed');
  RETURN jsonb_build_object('rescue', public.filler_rescue_json(v.tenant_id, v.branch_id),
    -- C5, C6: what the patient said about pregnancy, breast feeding and isotretinoin, only where the branch confirmed the advice that is shown with it
    'advice', CASE WHEN EXISTS (SELECT 1 FROM public.clinical_values_adopted x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id) THEN jsonb_build_object(
      'pregnancy', coalesce((SELECT jsonb_agg(coalesce((public.intake_decision_latest(f.tenant_id, f.id)).corrected_value, f.value) ORDER BY f.id) FROM public.intakes i
          JOIN public.intake_facts f ON f.tenant_id = i.tenant_id AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)) AND f.kind = 'pregnancy' WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'sent'), '[]'::jsonb),
      'answers', coalesce((SELECT jsonb_strip_nulls(jsonb_build_object('pregnancy', x.safety_answers -> 'pregnancy', 'isotretinoin', x.safety_answers -> 'isotretinoin')) FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id), '{}'::jsonb)) END,
    'hold', coalesce(public.delegation_hold_from(v.tenant_id, v.branch_id) <= v_today, false),
    'away', coalesce((SELECT jsonb_agg(s.display_name ORDER BY s.display_name) FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
        AND public.staff_on_leave(v.tenant_id, s.id, v.branch_id, v_today)), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'overdue', EXISTS (SELECT 1 FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today),
        'type', d.device_type, 'down', public.device_is_down(d.tenant_id, d.id), 'due', (SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'on', c.next_due_on) ORDER BY c.next_due_on, c.kind) FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today)) ORDER BY d.label, d.id)
        FROM public.branch_devices d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.is_active AND d.device_type <> 'centrifuge'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'category', cv.category,
        'uses_device', coalesce(cv.category IN ('laser_ablative','laser_non_ablative','microneedling'), false) OR EXISTS (SELECT 1 FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device' AND r.code <> 'centrifuge'),
        'device_types', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device'), '[]'::jsonb),
        'delegations', CASE WHEN cv.category IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'state', public.delegation_state(v.tenant_id, v.branch_id, s.id, cv.category, v_today)) ORDER BY s.display_name, s.id)
            FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) = 'supervised'), '[]'::jsonb) END,
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'device_id', l.device_id, 'device', d.label, 'area', l.area, 'settings', l.settings, 'fields', l.fields, 'by', s.display_name, 'at', l.recorded_at) ORDER BY l.recorded_at, l.id)
            FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
            JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.recorded_by
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb),
        'confirmed', (SELECT jsonb_build_object('by', s.display_name, 'at', f.confirmed_at, 'note', f.note) FROM public.treatment_confirmations f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.id = f.execution_id
            JOIN public.staff s ON s.tenant_id = f.tenant_id AND s.id = f.confirmed_by WHERE f.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY f.confirmed_at DESC LIMIT 1),
        -- every area of the last session with that device, in the order it was written: a session on two areas has two lines
        'previous', coalesce((SELECT jsonb_agg(q.j ORDER BY q.device_id, q.recorded_at, q.id) FROM (
            SELECT l.device_id, l.recorded_at, l.id, dense_rank() OVER (PARTITION BY l.device_id ORDER BY e.started_at DESC, e.id DESC) AS nth,
                   jsonb_build_object('id', l.id, 'device_id', l.device_id, 'area', l.area, 'settings', l.settings, 'fields', l.fields, 'at', e.started_at, 'outcome', e.outcome, 'stop_reason', e.stop_reason) AS j
              FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
              JOIN public.plan_items ot ON ot.tenant_id = e.tenant_id AND ot.id = e.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
             WHERE l.tenant_id = v.tenant_id AND o.id <> v.id AND o.checked_in_at < v.checked_in_at AND o.patient_id = ANY (v_people) AND ov.item_id = cv.item_id AND l.branch_id = v.branch_id
               AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)) q WHERE q.nth = 1), '[]'::jsonb)))
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (v_people)
           OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb));
END
$$;
