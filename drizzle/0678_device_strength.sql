-- 0678_device_strength: lane alat (ENG-05, ENG-03; DEC-439). Expand-only; R3 clinical record, REVIEW_REQUIRED.
-- ENG-03. A strength value (Energi, Daya, Kedalaman) of twice or half the last session of the same patient, service, machine, area and head is asked once: "Angka ini
-- benar". It is our typing check, no clinical limit, and it never refuses a value: what was done must be recordable. The tick names the earlier line and both values, and
-- is kept with the new line. Nothing to compare (first session, other machine, area, head, unit, text instead of fields) means nothing is asked.
--   treatment_device_lines.strength_checked : {key, line, was, now, by}, what the person confirmed
-- Shots or lines left empty at the start are added later by device_counts_record: one new row per area with the same settings, the old row stays. No reason is asked.
-- ENG-05. treatment_room_notes gives the "ya" answers of this visit's examination that matter under a machine, in the same read and audit row as before.
-- New: device_strength_fields, device_area_text, device_area_key, device_strength_refs, device_strength_ask (internal); device_counts_record (clinic_app).
-- Replaced from their last bodies: device_line_record (0487), treatment_room_notes (0492).
-- The image before this one posts no `checked`: it keeps working, and only a value of twice or half is refused there ("Data sudah berubah. Muat ulang halaman."), so that an old tab cannot
-- pass it unseen. Rollback: those two bodies back; the column may stay.
ALTER TABLE public.treatment_device_lines ADD COLUMN strength_checked jsonb,
  ADD CONSTRAINT treatment_device_lines_strength_checked_check CHECK (strength_checked IS NULL OR jsonb_typeof(strength_checked) = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE public.treatment_device_lines VALIDATE CONSTRAINT treatment_device_lines_strength_checked_check;--> statement-breakpoint

-- The one strength field per device type, and the field that names the head, wavelength or filter it belongs to. src/modules/treatment/device-fields.ts holds the same (a test compares them).
CREATE FUNCTION public.device_strength_fields(p_type text) RETURNS TABLE (key text, head text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.key, x.head FROM (VALUES ('laser', 'energi', 'panjang_gelombang'), ('laser_ablative', 'energi', 'panjang_gelombang'), ('laser_non_ablative', 'energi', 'panjang_gelombang'),
    ('ipl', 'energi', 'filter'), ('hifu', 'energi', 'kartrid'), ('rf', 'daya', NULL), ('microneedling_device', 'kedalaman', NULL)) x(kind, key, head) WHERE x.kind = p_type
$$;--> statement-breakpoint
-- An area as it is kept: one space between words, none around them. The class is the \s of JavaScript, for \s here knows no no-break space.
CREATE FUNCTION public.device_area_text(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT btrim(regexp_replace(p, '[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g'))
$$;--> statement-breakpoint
CREATE FUNCTION public.device_area_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT lower(public.device_area_text(p)) $$;--> statement-breakpoint
-- The lines to compare with: per machine, area and head those of the last session that had them, before this visit. `session`: 1 is the newest of that machine and area.
-- A line whose words no longer follow from its fields was written while the machine was filed as another type, in another unit: it is left out.
CREATE FUNCTION public.device_strength_refs(p_tenant uuid, p_visit uuid, p_item uuid) RETURNS TABLE (id uuid, device_id uuid, area text, head text, value text, session integer, at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT q.id, q.device_id, q.area, q.head, q.value, q.session::integer, q.at FROM (
    SELECT x.*, dense_rank() OVER (PARTITION BY x.device_id, x.area ORDER BY x.at DESC, x.execution_id DESC) AS session,
           dense_rank() OVER (PARTITION BY x.device_id, x.area, x.head ORDER BY x.at DESC, x.execution_id DESC) AS nth
      FROM (SELECT l.id, l.device_id, public.device_area_key(l.area) AS area, l.fields ->> k.head AS head, l.fields ->> k.key AS value, e.started_at AS at, e.id AS execution_id
              FROM public.visits v JOIN public.visits o ON o.tenant_id = v.tenant_id AND o.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) AND o.id <> v.id AND o.checked_in_at < v.checked_in_at
              JOIN public.treatment_executions e ON e.tenant_id = o.tenant_id AND e.visit_id = o.id
              JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id AND cv.item_id = p_item
              JOIN public.treatment_device_lines l ON l.tenant_id = e.tenant_id AND l.execution_id = e.id AND l.branch_id = v.branch_id
              JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id CROSS JOIN LATERAL public.device_strength_fields(d.device_type) k
             WHERE v.tenant_id = p_tenant AND v.id = p_visit AND l.fields ? k.key AND l.settings = public.device_fields_text(d.device_type, l.fields)
               AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)) x) q WHERE q.nth = 1
$$;--> statement-breakpoint
-- What must be ticked for this value, or null. A known other head is another thing; an unknown one is compared. The last line of the very same head decides
-- where there is one, else the newest session. When that session had the area twice, one line within the factor is enough, else the nearest is named. strengthAsk in device-fields.ts is the same rule for the form.
CREATE FUNCTION public.device_strength_ask(p_tenant uuid, p_visit uuid, p_item uuid, p_device uuid, p_type text, p_area text, p_fields jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN bool_and(c.now >= 2 * c.was OR 2 * c.now <= c.was)
              THEN (array_agg(jsonb_build_object('key', c.key, 'line', c.id, 'was', c.value, 'now', p_fields ->> c.key) ORDER BY abs(c.now - c.was), c.id))[1] END
    FROM (SELECT r.id, r.value, k.key, r.value::numeric AS was, (p_fields ->> k.key)::numeric AS now, coalesce(r.head = p_fields ->> k.head, false) AS exact, bool_or(r.head = p_fields ->> k.head) OVER () AS known,
                 r.session, min(r.session) OVER () AS newest
            FROM public.device_strength_fields(p_type) k JOIN public.device_strength_refs(p_tenant, p_visit, p_item) r ON r.device_id = p_device AND r.area = public.device_area_key(p_area)
             AND (r.head IS NULL OR p_fields ->> k.head IS NULL OR r.head = p_fields ->> k.head)
           WHERE p_fields ? k.key) c WHERE CASE WHEN c.known THEN c.exact ELSE c.session = c.newest END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_strength_fields(text), public.device_area_text(text), public.device_area_key(text), public.device_strength_refs(uuid, uuid, uuid), public.device_strength_ask(uuid, uuid, uuid, uuid, text, text, jsonb) FROM PUBLIC;--> statement-breakpoint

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
  v_area text := public.safety_text(jsonb_build_object('area', public.device_area_text(p ->> 'area')), 'area', 2, 120, true);
  v_ask jsonb;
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
  ELSIF EXISTS (SELECT 1 FROM public.device_strength_fields(v_type)) THEN -- 0678: words would pass the question below; the sheets of both images post fields here, also to correct an old line in words
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settings' USING ERRCODE = '22023';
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
  -- 0678: a strength value of twice or half the last session is asked once. The tick names the line and both values it was shown with; anything else is refused.
  IF v_fields IS NOT NULL THEN
    v_ask := public.device_strength_ask(a.tenant_id, e.visit_id, (SELECT cv.item_id FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id),
      v_device, v_type, v_area, v_fields);
    IF v_ask IS NOT NULL AND p -> 'checked' IS DISTINCT FROM v_ask THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: strength_unchecked' USING ERRCODE = '55000';
    END IF;
  END IF;
  INSERT INTO public.treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, corrects, recorded_by, recorded_as, fields, shots, copied_from, strength_checked)
  VALUES (a.tenant_id, a.branch_id, e.id, v_device, v_area, v_settings, v_corrects, a.staff_id, a.role, v_fields, coalesce(v_fields ->> 'tembakan', v_fields ->> 'garis')::integer, v_from, v_ask || jsonb_build_object('by', a.staff_id))
  ON CONFLICT (tenant_id, corrects) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN -- a colleague's correction or count came first
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_line_corrected' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'device_line_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Isi Tembakan: the counts of the areas that were written down before the first shot. All given areas or none; a count that is there already is changed by Koreksi only.
CREATE FUNCTION public.device_counts_record(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions;
  x jsonb;
  l public.treatment_device_lines;
  v_type text;
  v_key text;
  v_fields jsonb;
  v_id uuid;
  v_ids uuid[] := '{}';
BEGIN
  SELECT * INTO e FROM public.treatment_executions t WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND t.id = p_execution;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.started_at < clock_timestamp() - interval '7 days' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_line_late' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counts' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(p) LOOP
    SELECT * INTO l FROM public.treatment_device_lines t WHERE t.tenant_id = a.tenant_id AND t.execution_id = e.id AND t.id::text = x ->> 'line';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
    END IF;
    SELECT d.device_type INTO v_type FROM public.branch_devices d WHERE d.tenant_id = l.tenant_id AND d.id = l.device_id;
    SELECT f.key INTO v_key FROM public.device_field_list(v_type) f WHERE f.key IN ('tembakan','garis');
    -- lazy: the line does not keep the type it was written under, so words that read the same under both types ("Setelan lain" alone, laser and IPL) pass here and in
    -- device_strength_refs. Upgrade: a column with the type.
    IF l.fields IS NOT NULL AND l.settings <> public.device_fields_text(v_type, l.fields) THEN -- filed as another type since: its words and unit stay as they were written
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_type_changed' USING ERRCODE = '55000';
    END IF;
    IF v_key IS NULL OR l.fields IS NULL OR jsonb_typeof(x -> 'count') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: counts' USING ERRCODE = '22023';
    ELSIF l.fields ? v_key THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_line_corrected' USING ERRCODE = '55000';
    END IF;
    v_fields := public.device_fields_clean(v_type, l.fields || jsonb_build_object(v_key, x -> 'count'));
    INSERT INTO public.treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, corrects, recorded_by, recorded_as, fields, shots, copied_from, strength_checked)
    VALUES (l.tenant_id, l.branch_id, l.execution_id, l.device_id, l.area, public.device_fields_text(v_type, v_fields), l.id, a.staff_id, a.role, v_fields, (v_fields ->> v_key)::integer, l.copied_from, l.strength_checked)
    ON CONFLICT (tenant_id, corrects) DO NOTHING RETURNING id INTO v_id;
    IF v_id IS NULL THEN -- corrected or counted by a colleague meanwhile
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_line_corrected' USING ERRCODE = '55000';
    END IF;
    v_ids := v_ids || v_id;
  END LOOP;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'device_line_recorded');
  RETURN to_jsonb(v_ids);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_counts_record(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_counts_record(uuid, jsonb) TO clinic_app;--> statement-breakpoint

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
    -- 0678 (ENG-05): what the patient answered "ya" to at this visit's examination, of the questions that matter under a machine. Not tied to the adopted values: it is
    -- what was said, no advice. Which question belongs to which treatment is the rule of the examination sheet (doctorQuestions); the page applies it. Only while the visit is open (IAM-5).
    'said', coalesce((SELECT jsonb_object_agg(q.key, jsonb_strip_nulls(jsonb_build_object('a', 'yes', 'note', q.value ->> 'note'))) FROM public.examinations x CROSS JOIN LATERAL jsonb_each(x.safety_answers) q
       WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND v.closed_at IS NULL AND q.key IN ('sunburn','infection','cold_sore','thick_scar','implant') AND q.value ->> 'a' = 'yes'), '{}'::jsonb),
    'hold', coalesce(public.delegation_hold_from(v.tenant_id, v.branch_id) <= v_today, false),
    'away', coalesce((SELECT jsonb_agg(s.display_name ORDER BY s.display_name) FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
        AND public.staff_on_leave(v.tenant_id, s.id, v.branch_id, v_today)), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'overdue', EXISTS (SELECT 1 FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today),
        'type', d.device_type, 'down', public.device_is_down(d.tenant_id, d.id), 'due', (SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'on', c.next_due_on) ORDER BY c.next_due_on, c.kind) FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today)) ORDER BY d.label, d.id)
        FROM public.branch_devices d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.is_active AND d.device_type <> 'centrifuge'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'category', cv.category,
        'uses_device', coalesce(cv.category IN ('laser_ablative','laser_non_ablative','microneedling'), false) OR EXISTS (SELECT 1 FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device' AND r.code <> 'centrifuge'),
        'device_types', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device' AND r.code <> 'centrifuge'), '[]'::jsonb), -- 0678: as in uses_device
        'delegations', CASE WHEN cv.category IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'state', public.delegation_state(v.tenant_id, v.branch_id, s.id, cv.category, v_today)) ORDER BY s.display_name, s.id)
            FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) = 'supervised'), '[]'::jsonb) END,
        'observations', (SELECT public.treatment_observations_json(e.tenant_id, e.id) FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY e.started_at DESC, e.id DESC LIMIT 1),
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'device_id', l.device_id, 'device', d.label, 'type', d.device_type, 'area', l.area, 'settings', l.settings, 'fields', l.fields, 'checked', l.strength_checked - 'by',
            'checked_by', (SELECT c.display_name FROM public.staff c WHERE c.tenant_id = l.tenant_id AND c.id::text = l.strength_checked ->> 'by' AND c.id <> l.recorded_by), 'by', s.display_name, 'at', l.recorded_at) ORDER BY l.recorded_at, l.id)
            FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
            JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.recorded_by
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb),
        'confirmed', (SELECT jsonb_build_object('by', s.display_name, 'at', f.confirmed_at, 'note', f.note) FROM public.treatment_confirmations f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.id = f.execution_id
            JOIN public.staff s ON s.tenant_id = f.tenant_id AND s.id = f.confirmed_by WHERE f.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY f.confirmed_at DESC LIMIT 1),
        -- 0678 (ENG-03): the strength values a new line is compared with
        'strength', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'device_id', r.device_id, 'area', r.area, 'head', r.head, 'value', r.value, 'session', r.session, 'at', r.at) ORDER BY r.device_id, r.area, r.session, r.id)
            FROM public.device_strength_refs(v.tenant_id, v.id, cv.item_id) r), '[]'::jsonb),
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
