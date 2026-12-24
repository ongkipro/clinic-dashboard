-- 0391_clinical_values_repairs: q-clinical
-- Repairs of 0344 after a second look. Expand only: two function bodies and one new function with its grant, no table.
-- followup_call_record (0344): the extra day after two missed calls is the next OPEN day. Tomorrow closed made `ahead` true at once, so the third call was
-- offered, and could be missed, on the same day.
-- treatment_room_notes (0344): an answer "the same as last time" is no new fact (it stands in intakes.reviewed_prior), so a patient who is still pregnant had no
-- advice at the second visit. The value is the latest decision on the fact, once.
-- exam_answers_save with the answers the page showed (new overload): the form posts every answer it shows, so a second tab of the same doctor put an old "no"
-- back over a newer "yes" and could be signed. An answer that differs from the stored one is taken only when the page had seen the stored one. The overload without
-- it stays for the previous image; revoke it, and record_sign without the shown parts, in the contract migration.
-- REVIEW_REQUIRED (R3, clinical).
CREATE FUNCTION public.exam_answers_save(p_exam uuid, p jsonb, p_shown jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam); -- locks the row
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p_shown) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p) x WHERE x.value IS DISTINCT FROM e.safety_answers -> x.key AND e.safety_answers -> x.key IS DISTINCT FROM p_shown -> x.key) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: answers_changed' USING ERRCODE = '55000';
  END IF;
  PERFORM public.exam_answers_save(p_exam, p);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_answers_save(uuid, jsonb, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_answers_save(uuid, jsonb, jsonb) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_call_record(p_call uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.followup_call_actor(ARRAY['nurse','doctor','facility_head','fo_cashier']);
  c public.followup_calls;
  v_kind text := p ->> 'result';
  v_note text;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_missed integer;
  v_level text;
  v_yes text;
  v_task uuid;
  v_state text;
BEGIN
  SELECT * INTO c FROM public.followup_calls x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_call FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: call not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'result' - 'answers' - 'note' - 'seen' <> '{}'::jsonb OR coalesce(v_kind, '') NOT IN ('reached','missed','message_sent')
     OR (v_kind = 'reached') <> (p ? 'answers') OR v_kind <> 'reached' AND p ? 'note'
     OR p ? 'seen' AND (v_kind <> 'missed' OR jsonb_typeof(p -> 'seen') <> 'number' OR p ->> 'seen' !~ '^[0-9]{1,4}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: call' USING ERRCODE = '22023';
  END IF;
  v_note := public.safety_text(p, 'note', 3, 500, false);
  IF c.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_closed' USING ERRCODE = '55000';
  END IF;
  v_missed := public.followup_call_missed(c.tenant_id, c.id);
  v_state := c.state;
  IF v_kind = 'reached' THEN
    -- a patient who calls back is recorded at once, also while the extra day or the doctor is waited for; not before the planned day
    IF c.first_due_on > v_today AND NOT public.followup_call_ahead(c.tenant_id, c.branch_id, c.first_due_on, v_today) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_due' USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(p -> 'answers') <> 'object' OR EXISTS (SELECT 1 FROM public.followup_call_questions() q WHERE jsonb_typeof(p -> 'answers' -> q.code) IS DISTINCT FROM 'boolean')
       OR (SELECT count(*) FROM jsonb_object_keys(p -> 'answers')) <> (SELECT count(*) FROM public.followup_call_questions()) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
    END IF;
    SELECT string_agg(q.label, '; ' ORDER BY q.n), (array_agg(q.triage ORDER BY array_position(ARRAY['merah','kuning','hijau'], q.triage)))[1] INTO v_yes, v_level
      FROM public.followup_call_questions() q WHERE (p -> 'answers' ->> q.code)::boolean;
    IF v_yes IS NOT NULL THEN
      v_task := public.complaint_flag_do(a, (SELECT public.patient_canonical(v.tenant_id, v.patient_id) FROM public.visits v WHERE v.tenant_id = c.tenant_id AND v.id = c.visit_id), c.branch_id, c.visit_id, NULL,
        'followup_call', jsonb_build_object('kind', 'klinis', 'triage', v_level, 'summary', 'Telepon tindak lanjut, pasien menjawab ya: ' || v_yes || coalesce('. Catatan: ' || v_note, '')));
    END IF;
    v_state := 'done';
  ELSIF v_kind = 'missed' THEN
    IF c.state <> 'open' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: waits_for_doctor' USING ERRCODE = '55000';
    ELSIF c.due_on > v_today AND NOT public.followup_call_ahead(c.tenant_id, c.branch_id, c.due_on, v_today) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_due' USING ERRCODE = '55000';
    ELSIF (p ->> 'seen')::integer <> v_missed THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: missed_noted' USING ERRCODE = '55000';
    END IF;
    v_state := CASE WHEN v_missed + 1 < 2 THEN 'open' WHEN c.watched THEN 'waiting_doctor' WHEN v_missed + 1 = 2 THEN 'open' ELSE 'unreached' END;
  ELSE
    IF v_missed < 2 AND c.state <> 'waiting_doctor' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_first' USING ERRCODE = '55000';
    ELSIF EXISTS (SELECT 1 FROM public.followup_call_attempts x WHERE x.tenant_id = c.tenant_id AND x.call_id = c.id AND x.kind = 'message_sent') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: message_sent' USING ERRCODE = '55000';
    END IF;
  END IF;
  INSERT INTO public.followup_call_attempts (tenant_id, branch_id, call_id, kind, answers, note, complaint_id, made_by, made_as)
  VALUES (c.tenant_id, c.branch_id, c.id, v_kind, p -> 'answers', v_note, v_task, a.staff_id, a.role);
  UPDATE public.followup_calls SET state = v_state, closed_at = CASE WHEN v_state IN ('done','unreached') THEN clock_timestamp() END,
         due_on = CASE WHEN v_kind = 'missed' AND v_missed + 1 = 2 THEN public.branch_next_open(c.tenant_id, c.branch_id, v_today + 1) ELSE c.due_on END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  IF v_state = 'waiting_doctor' AND c.state = 'open' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (c.tenant_id, 'followup_unreached', 'doctor', c.branch_id, 'followup_call', c.id, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'followup_call', c.id, 'success', 'followup_call_' || v_kind);
  RETURN jsonb_build_object('state', v_state, 'missed', v_missed + CASE WHEN v_kind = 'missed' THEN 1 ELSE 0 END, 'complaint_id', v_task);
END
$$;--> statement-breakpoint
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
        'type', d.device_type, 'due', (SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'on', c.next_due_on) ORDER BY c.next_due_on, c.kind) FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today)) ORDER BY d.label, d.id)
        FROM public.branch_devices d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.is_active AND d.device_type <> 'centrifuge'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'category', cv.category,
        'uses_device', coalesce(cv.category IN ('laser_ablative','laser_non_ablative','microneedling'), false) OR EXISTS (SELECT 1 FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device' AND r.code <> 'centrifuge'),
        'device_types', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device'), '[]'::jsonb),
        'delegations', CASE WHEN cv.category IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'state', public.delegation_state(v.tenant_id, v.branch_id, s.id, cv.category, v_today)) ORDER BY s.display_name, s.id)
            FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) = 'supervised'), '[]'::jsonb) END,
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'device_id', l.device_id, 'device', d.label, 'area', l.area, 'settings', l.settings, 'by', s.display_name, 'at', l.recorded_at) ORDER BY l.recorded_at, l.id)
            FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
            JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.recorded_by
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb),
        'confirmed', (SELECT jsonb_build_object('by', s.display_name, 'at', f.confirmed_at, 'note', f.note) FROM public.treatment_confirmations f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.id = f.execution_id
            JOIN public.staff s ON s.tenant_id = f.tenant_id AND s.id = f.confirmed_by WHERE f.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY f.confirmed_at DESC LIMIT 1),
        'previous', coalesce((SELECT jsonb_agg(q.j) FROM (
            SELECT DISTINCT ON (l.device_id) jsonb_build_object('device_id', l.device_id, 'area', l.area, 'settings', l.settings, 'at', e.started_at, 'outcome', e.outcome, 'stop_reason', e.stop_reason) AS j
              FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
              JOIN public.plan_items ot ON ot.tenant_id = e.tenant_id AND ot.id = e.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
             WHERE l.tenant_id = v.tenant_id AND o.id <> v.id AND o.checked_in_at < v.checked_in_at AND o.patient_id = ANY (v_people) AND ov.item_id = cv.item_id AND l.branch_id = v.branch_id
               AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)
             ORDER BY l.device_id, e.started_at DESC, l.recorded_at DESC) q), '[]'::jsonb)))
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (v_people)
           OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb));
END
$$;
