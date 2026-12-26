-- 0524_second_look_clinical: eclinicalcheck
-- Second look at the repairs of the outside review (REVIEW-e-clinical-check.md). Bodies from their newest version, same signatures and grants:
--   allergy_names_none (0510): also the free-text "no" that the pages know (isNegated).
--   intake_verify with the shown version (0298): Koreksi on the sheet no more writes "NKDA" or "nihil" over an allergy that warns, and an answer that
--     only says "no" in own words is settled without a reason.
--   incident_print (0475): the first doctor of an examination that was handed over is masked outside.
--   treatment_note_write, treatment_points_save, treatment_record, treatment_points, treatment_room_list: the assistant is the one of the signed correction (0347).

CREATE OR REPLACE FUNCTION public.allergy_names_none(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT x = '' OR x IN ('tidak ada alergi','tidak ada','tidak tahu','tidak','tidak punya alergi','tidak ada riwayat alergi','tidak diketahui','belum ada','belum tahu','nihil','kosong','none','na','n a','nkda','negatif','no','nil','tanpa alergi')
      OR x ~ '^((tidak|tdk|tak)( (ada|punya|memiliki|sedang|pernah))?|belum (ada|pernah))( (riwayat|keluhan))?( alergi)?( (obat|makanan|apa ?pun))?$'
    FROM (SELECT lower(btrim(regexp_replace(coalesce(p_value, ''), '[^[:alnum:]]+', ' ', 'g'))) AS x) y
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text, p_shown timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  v_old text; -- the allergy that warns, when this fact is one
  v_next uuid;
  v_version integer;
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
              WHERE f.tenant_id = e.tenant_id AND f.id = p_fact AND (i.id IS NOT NULL OR f.intake_id IS NULL)
                AND f.patient_id = ANY (public.patient_cluster(e.tenant_id, public.patient_canonical(e.tenant_id, e.patient_id)))
                AND coalesce((public.intake_decision_latest(f.tenant_id, f.id)).verified_at, i.sent_at, f.created_at) <> p_shown) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  SELECT lower(c ->> 'value') INTO v_old FROM public.intake_facts f, jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c
   WHERE f.tenant_id = e.tenant_id AND f.id = p_fact AND f.kind = 'allergy'
     AND lower(c ->> 'value') = lower(coalesce((public.intake_decision_latest(f.tenant_id, f.id)).corrected_value, f.value));
  -- Rule 109: an allergy that warns is cleared by allergy_decide, with its reason; no word for "none" or "not known" is written over it.
  -- An answer that itself names no allergy ("Tidak ada riwayat alergi") warns of nothing and needs none.
  IF p_decision = 'corrected' AND public.allergy_names_none(p_value) AND v_old IS NOT NULL AND NOT public.allergy_names_none(v_old) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  v_version := public.intake_verify(p_exam, p_fact, p_decision, p_value);
  -- As allergy_decide: a correction settles every record of the same allergy, which the caution shows once.
  WHILE p_decision = 'corrected' AND lower(btrim(p_value)) <> v_old LOOP
    SELECT (c ->> 'fact_id')::uuid INTO v_next FROM jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c WHERE lower(c ->> 'value') = v_old;
    EXIT WHEN NOT FOUND;
    PERFORM public.intake_verify(p_exam, v_next, p_decision, p_value);
  END LOOP;
  RETURN v_version;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.incident_print(p_incident uuid, p_outside boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.safety_reader(ARRAY['facility_head','owner','auditor']);
  i public.clinical_incidents;
  v jsonb;
  v_names text[];
  k text;
  v_mrn text;
  v_patients uuid[];
BEGIN
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = a.tenant_id AND x.id = p_incident;
  IF NOT FOUND OR NOT public.app_branch_allowed(i.branch_id) OR a.role = 'facility_head' AND a.branch_id IS DISTINCT FROM i.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'clinical_incident', i.id, 'success', CASE WHEN coalesce(p_outside, true) THEN 'incident_print_outside' ELSE 'incident_print' END);
  v := public.incident_json(i, true, NOT coalesce(p_outside, true) AND a.role = 'facility_head') || jsonb_build_object('outside', coalesce(p_outside, true),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id), 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'reports', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('channel', l.channel, 'recipient', l.recipient, 'due_on', l.due_on, 'batch_no', l.batch_no, 'sent_on', l.sent_on, 'reference', l.reference)) ORDER BY l.added_at, l.id)
      FROM public.clinical_incident_reports l WHERE l.tenant_id = i.tenant_id AND l.incident_id = i.id AND l.withdrawn_at IS NULL), '[]'::jsonb));
  IF coalesce(p_outside, true) THEN
    v_patients := public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id,
      coalesce(i.patient_id, (SELECT c.patient_id FROM public.complaint_tasks c WHERE c.tenant_id = i.tenant_id AND c.id = i.complaint_id))));
    SELECT array_agg(n) INTO v_names FROM (
      SELECT p.full_name AS n FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (v_patients)
      UNION SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND (s.id IN (i.reported_by, i.officer_id, i.closed_by) OR EXISTS (
        SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = i.tenant_id AND e.visit_id = i.visit_id AND s.id IN (e.performer_staff_id, e.assisting_staff_id, e.supervisor_staff_id, public.treatment_performer_of(e.tenant_id, e.id), public.treatment_assistant_of(e.tenant_id, e.id)))
        OR EXISTS (SELECT 1 FROM public.examinations m WHERE m.tenant_id = i.tenant_id AND m.visit_id = i.visit_id AND s.id IN (m.author_id, m.signed_by))
        OR EXISTS (SELECT 1 FROM public.examinations m JOIN public.exam_draft_events h ON h.tenant_id = m.tenant_id AND h.examination_id = m.id AND h.author_id = s.id WHERE m.tenant_id = i.tenant_id AND m.visit_id = i.visit_id)) -- handed over
      UNION SELECT i.reviewer_name) x WHERE n IS NOT NULL;
    FOREACH k IN ARRAY ARRAY['summary','immediate_response','investigation','root_cause','corrective_action'] LOOP
      IF v ? k THEN
        FOR v_mrn IN SELECT p.mrn FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (v_patients) UNION ALL SELECT NULL LOOP
          v := jsonb_set(v, ARRAY[k], to_jsonb(public.incident_masked(v ->> k, v_names, v_mrn)));
        END LOOP;
      END IF;
    END LOOP;
    v := v - ARRAY['reported_name','officer_name','reviewer_name','patient_id','patient_name','patient_mrn','complaint_id','mine','printed_by'];
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_note_write(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  o public.treatment_notes;
  v_body text;
  v_reason text;
  v_kind text;
  v_sign boolean;
  v_last integer;
  v_content jsonb;
  v_id uuid;
  v_seen timestamptz;
  v_category text;
  v_details jsonb;
  v_before jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'body' - 'sign' - 'kind' - 'version' - 'reason' - 'seen' - 'points' - 'details' <> '{}'::jsonb OR jsonb_typeof(p -> 'sign') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_seen := (p ->> 'seen')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END;
  v_sign := (p ->> 'sign')::boolean;
  v_body := public.safety_text(p, 'body', 3, 4000, true);
  IF e.state <> 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO o FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1;
  SELECT coalesce(max(n.version), 0) INTO v_last FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL;
  -- 0492: the fields of this kind of treatment; a screen that knows no fields leaves them as they stand
  SELECT cv.category INTO v_category FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id;
  SELECT n.details INTO v_before FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.kind <> 'addendum' ORDER BY n.version DESC LIMIT 1;
  IF p ->> 'kind' IS NOT DISTINCT FROM 'addendum' THEN
    IF p ? 'details' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: details' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_details := CASE WHEN p ? 'details' THEN public.note_details_clean(v_category, p -> 'details') ELSE v_before END;
  END IF;
  IF NOT v_sign THEN
    IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM public.treatment_assistant_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM e.finished_by THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not_your_treatment' USING ERRCODE = '42501';
    ELSIF v_last > 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_signed' USING ERRCODE = '55000';
    ELSIF o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242: someone else wrote since this screen was opened
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
    END IF;
    IF o.id IS NULL THEN
      INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, details, written_by, written_as)
      VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1, 'original', v_body, v_details, a.staff_id, a.role) RETURNING id INTO v_id;
    ELSE
      UPDATE public.treatment_notes SET body = v_body, details = v_details, written_by = a.staff_id, written_as = a.role, written_at = clock_timestamp() WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
    END IF;
    PERFORM public.audit_append('settings_change', 'treatment_note', v_id, 'success', 'treatment_note_kept');
    RETURN jsonb_build_object('id', v_id, 'version', 1, 'signed', false);
  END IF;
  IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  -- the points are part of what is signed: the signer signs the version the screen showed
  IF p ? 'points' AND coalesce(p ->> 'points', '') !~ '^[0-9]{1,6}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF coalesce((SELECT max(x.version) FROM public.treatment_points x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id), 0) <> coalesce((p ->> 'points')::integer, 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_changed' USING ERRCODE = '55000';
  END IF;
  v_kind := coalesce(p ->> 'kind', 'original');
  IF v_kind NOT IN ('original','correction','addendum') OR (v_kind = 'original') <> (v_last = 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN v_last > 0 THEN 'note_signed' ELSE 'not_signed' END USING ERRCODE = '55000';
  END IF;
  IF v_last = 0 AND o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
  END IF;
  IF v_last > 0 THEN
    v_reason := public.safety_text(p, 'reason', 3, 500, true);
    IF (p ->> 'version') IS DISTINCT FROM v_last::text THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND NOT public.treatment_note_open(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND v_body = (SELECT n.body FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.kind <> 'addendum' ORDER BY n.version DESC LIMIT 1) AND v_details IS NOT DISTINCT FROM v_before THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- what was signed: the treatment as it stands now, with the note
  v_content := public.treatment_record_json(e) || jsonb_strip_nulls(jsonb_build_object('details', v_details, 'details_text', public.note_details_text(v_details), 'note', v_body, 'kind', v_kind, 'reason', v_reason));
  -- an injection without its product could never be found by a recall; a medical stop or a stop by the clinic is never held
  IF v_kind <> 'addendum' AND e.outcome IN ('completed','patient_stop') AND public.note_needs_product(v_category) AND v_details ->> 'no_product' IS NULL AND jsonb_array_length(v_content -> 'materials') = 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_missing' USING ERRCODE = '55000';
  END IF;
  IF o.id IS NOT NULL AND v_last = 0 THEN
    UPDATE public.treatment_notes SET body = v_body, details = v_details, signed_by = a.staff_id, signed_as = a.role, signed_at = clock_timestamp(), content = v_content, content_hash = public.record_hash(v_content)
     WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, details, reason, written_by, written_as, signed_by, signed_as, signed_at, content, content_hash)
    VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, v_last + 1, v_kind, v_body, v_details, v_reason, a.staff_id, a.role, a.staff_id, a.role, clock_timestamp(), v_content, public.record_hash(v_content)) RETURNING id INTO v_id;
  END IF;
  PERFORM public.audit_append('sign', 'treatment_note', v_id, 'success', 'treatment_note_' || CASE v_kind WHEN 'original' THEN 'signed' WHEN 'correction' THEN 'corrected' ELSE 'added' END);
  RETURN jsonb_build_object('id', v_id, 'version', greatest(v_last + 1, 1), 'signed', true);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_points_save(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  cur public.treatment_points;
  v_products jsonb;
  v_points jsonb := '[]'::jsonb;
  q jsonb;
  v_name text;
  v_signed boolean;
  v_reason text;
  v_at timestamptz;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'points' - 'seen' - 'sign' - 'reason' <> '{}'::jsonb OR jsonb_typeof(p -> 'points') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p -> 'sign') IS DISTINCT FROM 'boolean' OR coalesce(p ->> 'seen', '') !~ '^[0-9]{1,6}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: points' USING ERRCODE = '22023';
  END IF;
  v_signed := EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL);
  IF v_signed THEN
    IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
    ELSIF NOT public.treatment_note_open(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_closed' USING ERRCODE = '55000';
    ELSIF NOT (p ->> 'sign')::boolean THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_signed' USING ERRCODE = '55000';
    ELSIF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                        JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
    END IF;
    v_reason := public.safety_text(p, 'reason', 3, 500, true);
  ELSIF (p ->> 'sign')::boolean THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_signed' USING ERRCODE = '55000';
  ELSIF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM public.treatment_assistant_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM e.finished_by THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: not_your_treatment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO cur FROM public.treatment_points x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id ORDER BY x.version DESC LIMIT 1;
  IF coalesce(cur.version, 0) <> (p ->> 'seen')::integer THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_changed' USING ERRCODE = '55000';
  END IF;
  IF jsonb_array_length(p -> 'points') > 200 OR jsonb_array_length(p -> 'points') = 0 AND cur.id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: points' USING ERRCODE = '22023';
  END IF;
  v_products := public.treatment_points_products(e);
  FOR q IN SELECT x FROM jsonb_array_elements(p -> 'points') WITH ORDINALITY o(x, n) ORDER BY o.n LOOP
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR q - 'template' - 'x' - 'y' - 'label' - 'item_id' - 'dose_micro' - 'dose_unit' <> '{}'::jsonb
       OR coalesce(q ->> 'template', '') NOT IN ('face_front','face_left','face_right','body','neck','body_back') OR coalesce(q ->> 'dose_unit', '') NOT IN ('unit','ml','mg','cm2','helai')
       OR jsonb_typeof(q -> 'x') IS DISTINCT FROM 'number' OR (q ->> 'x') !~ '^([0-9]{1,3}|1000)$' OR jsonb_typeof(q -> 'y') IS DISTINCT FROM 'number' OR (q ->> 'y') !~ '^([0-9]{1,3}|1000)$'
       OR jsonb_typeof(q -> 'label') IS DISTINCT FROM 'string' OR length(btrim(q ->> 'label')) NOT BETWEEN 1 AND 120
       OR jsonb_typeof(q -> 'dose_micro') IS DISTINCT FROM 'number' OR (q ->> 'dose_micro') !~ '^([1-9][0-9]{0,8}|1000000000)$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: point' USING ERRCODE = '22023';
    END IF;
    v_name := NULL;
    IF q ? 'item_id' THEN
      SELECT x ->> 'name' INTO v_name FROM jsonb_array_elements(v_products) x WHERE x ->> 'id' = q ->> 'item_id';
      IF v_name IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product' USING ERRCODE = '22023';
      END IF;
    END IF;
    v_points := v_points || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('template', q -> 'template', 'x', q -> 'x', 'y', q -> 'y', 'label', btrim(q ->> 'label'),
      'dose_micro', q -> 'dose_micro', 'dose_unit', q -> 'dose_unit', 'item_id', q -> 'item_id', 'name', v_name)));
  END LOOP;
  IF cur.points = v_points THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: points_same' USING ERRCODE = '22023';
  END IF;
  v_at := clock_timestamp();
  INSERT INTO public.treatment_points (tenant_id, branch_id, visit_id, execution_id, version, points, saved_by, saved_as, saved_at, reason, signed_at, content_hash)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, coalesce(cur.version, 0) + 1, v_points, a.staff_id, a.role, v_at, v_reason, CASE WHEN v_signed THEN v_at END,
          CASE WHEN v_signed THEN public.record_hash(jsonb_build_object('execution_id', e.id, 'version', coalesce(cur.version, 0) + 1, 'points', v_points, 'reason', v_reason, 'signed_by', a.staff_id, 'signed_as', a.role, 'signed_at', v_at)) END)
  RETURNING id INTO v_id;
  PERFORM public.audit_append(CASE WHEN v_signed THEN 'sign' ELSE 'settings_change' END, 'treatment_execution', e.id, 'success', CASE WHEN v_signed THEN 'treatment_points_corrected' ELSE 'treatment_points_saved' END);
  RETURN jsonb_build_object('id', v_id, 'version', coalesce(cur.version, 0) + 1);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_record(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  pt public.patients;
  b public.branches;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_record_viewed');
  RETURN jsonb_build_object('today', public.safety_today(v.tenant_id, v.branch_id), 'timezone', b.timezone, 'branch', b.name, 'address', b.address,
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = v.tenant_id), 'patient', pt.full_name, 'mrn', pt.mrn,
    'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'items', coalesce((SELECT jsonb_agg(public.treatment_record_json(e) || jsonb_build_object('notes', public.treatment_notes_json(e.tenant_id, e.id), 'asked', e.finished_at >= public.treatment_notes_from(),
        'may', CASE WHEN a.staff_id = public.treatment_performer_of(e.tenant_id, e.id) THEN CASE WHEN n.id IS NULL THEN 'sign' WHEN public.treatment_note_open(e.tenant_id, e.id) THEN 'correct' ELSE 'add' END
                    WHEN n.id IS NULL AND a.staff_id IN (public.treatment_assistant_of(e.tenant_id, e.id), e.finished_by) THEN 'write' END,
        'aftercare', CASE WHEN e.counted THEN nullif(btrim(coalesce(cv.aftercare_text, '')), '') END,
        'control', (SELECT jsonb_build_object('id', c.id, 'wanted_on', c.wanted_on, 'outcome', c.outcome, 'by_room', c.closed_as IN ('doctor','nurse','therapist'), 'starts_at', (
                        WITH RECURSIVE moved(id, state, starts_at, rescheduled_to) AS ( -- the booked appointment and the ones it was moved to
                          SELECT ap.id, ap.state, ap.starts_at, ap.rescheduled_to FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.appointment_id
                          UNION
                          SELECT ap.id, ap.state, ap.starts_at, ap.rescheduled_to FROM moved JOIN public.appointments ap ON ap.tenant_id = c.tenant_id AND ap.id = moved.rescheduled_to)
                        SELECT moved.starts_at FROM moved WHERE moved.state IN ('booked','confirmed') LIMIT 1)) FROM public.control_visit_requests c
                     WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.asked_at DESC, c.id DESC LIMIT 1)) ORDER BY e.finished_at, e.id)
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        LEFT JOIN public.treatment_notes n ON n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1 AND n.signed_at IS NOT NULL
       WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished'), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_points(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_points_viewed');
  RETURN jsonb_build_object('timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id),
    'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'injected', coalesce(cv.category IN ('filler','toxin','threads','injection'), false),
        'plan', public.treatment_points_plan(v.tenant_id, v.id, t.id), 'execution_id', e.id,
        'done', public.treatment_points_json(v.tenant_id, e.id),
        'products', CASE WHEN e.id IS NULL THEN '[]'::jsonb ELSE public.treatment_points_products(e) END,
        'may', CASE WHEN e.id IS NULL THEN NULL
                    WHEN NOT EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL)
                      THEN CASE WHEN a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), public.treatment_assistant_of(e.tenant_id, e.id), e.finished_by) THEN 'write' END
                    WHEN a.staff_id = public.treatment_performer_of(e.tenant_id, e.id) AND public.treatment_note_open(e.tenant_id, e.id) THEN 'correct' END,
        'used', CASE WHEN e.state IS DISTINCT FROM 'finished' THEN NULL ELSE coalesce((
            SELECT jsonb_agg(jsonb_build_object('item_id', u.item, 'unit', u.unit, 'amount', u.amount)) FROM (
              SELECT si.catalog_item_id AS item, si.unit, sum(cl.quantity) AS amount FROM public.treatment_requests(e) q
                JOIN public.material_consumption_lines cl ON cl.tenant_id = q.tenant_id AND cl.request_id = q.id AND cl.quantity > 0
                JOIN public.stock_items si ON si.tenant_id = cl.tenant_id AND si.id = cl.item_id GROUP BY 1, 2) u), '[]'::jsonb) END) ORDER BY t.stage, cv.name, t.id)
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      LEFT JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id
     WHERE t.tenant_id = v.tenant_id AND (e.id IS NOT NULL OR t.removed_at IS NULL AND c.state = 'active'
            AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) AND public.treatment_item_listed(v, t.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_room_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  b public.branches;
  v_today date;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  IF NOT FOUND OR NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := v_today::timestamp AT TIME ZONE b.timezone;
  v_hi := (v_today + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN jsonb_build_object('now', clock_timestamp(), 'today', v_today, 'branch_name', b.name, 'visits', coalesce((
    SELECT jsonb_agg(x.j ORDER BY x.checked_in_at, x.id) FROM (
      SELECT v.id, v.checked_in_at, jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
               'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'blocker', v.blocker,
               'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                           'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing),
               'room', coalesce(
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.treatment_executions e JOIN public.rooms r ON r.tenant_id = e.tenant_id AND r.id = e.room_id
                   WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id ORDER BY e.started_at DESC LIMIT 1),
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.id = vr.room_id), -- 0238
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.resource_reservations rr JOIN public.rooms r ON r.tenant_id = rr.tenant_id AND r.id = rr.resource_id
                   WHERE rr.tenant_id = v.tenant_id AND (rr.appointment_id = v.appointment_id OR rr.appointment_id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND rr.kind = 'room' AND r.kind = 'treatment'
                   ORDER BY rr.active DESC, (rr.appointment_id = v.appointment_id) DESC NULLS LAST, rr.id LIMIT 1)),
               'taken_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = vr.staff_id),
               -- "Tugas saya": who treats, assists or supervises, who was set for the patient, or who is booked for the appointment
               'mine', coalesce(vr.staff_id = a.staff_id, false)
                 OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), public.treatment_assistant_of(e.tenant_id, e.id), e.supervisor_staff_id))
                 OR vr.staff_id IS NULL AND EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND ap.performer_staff_id = a.staff_id),
               'items', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage,
                          'execution', (SELECT jsonb_build_object('id', e.id, 'state', e.state, 'stage', e.stage, 'stage_started_at', e.stage_started_at,
                                                                  'paused_at', e.paused_at, 'outcome', e.outcome)
                                          FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
                          ORDER BY t.stage, cv.name, t.id)
                   FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                  WHERE t.tenant_id = v.tenant_id AND t.id IN ( -- 0187: the two sources by their own index; one OR read every plan item
                          SELECT q.id FROM public.care_plans k JOIN public.plan_items q ON q.tenant_id = k.tenant_id AND q.plan_id = k.id AND q.removed_at IS NULL
                           WHERE k.tenant_id = v.tenant_id AND k.state = 'active' AND k.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, q.id) AND EXISTS (SELECT 1 FROM public.catalog_versions sv JOIN public.catalog_items si ON si.tenant_id = sv.tenant_id AND si.id = sv.item_id AND si.kind = 'service' WHERE sv.tenant_id = q.tenant_id AND sv.id = q.catalog_version_id)
                          UNION SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)), '[]'::jsonb)
             ) AS j
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        CROSS JOIN LATERAL (SELECT public.patient_cluster(v.tenant_id, pt.id) AS ids OFFSET 0) cl
        LEFT JOIN LATERAL public.visit_room_now(v.tenant_id, v.id) vr ON true
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi OR v.closed_at >= v_lo AND v.closed_at < v_hi)
         AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                       WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, t.id) AND EXISTS (SELECT 1 FROM public.catalog_versions sv JOIN public.catalog_items si ON si.tenant_id = sv.tenant_id AND si.id = sv.item_id AND si.kind = 'service' WHERE sv.tenant_id = t.tenant_id AND sv.id = t.catalog_version_id))
              OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id))) x), '[]'::jsonb));
END
$function$;
