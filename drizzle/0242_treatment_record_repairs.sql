-- 0242_treatment_record_repairs: b-clinic-3
-- Repairs of the treatment record (GAPS N04, 0238) after its check. A note written by two people is not overwritten unseen; a note is asked only for
-- treatments finished from treatment_notes_from() on; treatment_start refuses what is no treatment (a package, a product handed over, left out or
-- declined); the desk sees that a patient of a control request already has an appointment; the signed notes stand in the patient's copy of the record and
-- in the clinic's export. Each function from its last body: treatment_note_write, treatment_notes_due, treatment_record, patient_treatment_records,
-- control_request_list (0238), treatment_start (0188), record_copy_outdated, record_copy_data (0239), export_snapshot_read (0169). Expand only.

-- From when a note is asked: the moment this ran. An older treatment may still get one, but it is on no list and carries no warning.
DO $do$ BEGIN
  EXECUTE format('CREATE FUNCTION public.treatment_notes_from() RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$ SELECT %L::timestamptz $f$',
                 to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '+00');
END $do$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_notes_from() FROM PUBLIC;--> statement-breakpoint

-- 0238 body. New: `seen`, the written_at of the unsigned note the screen showed; without it an unsigned note that exists is not replaced.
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
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'body' - 'sign' - 'kind' - 'version' - 'reason' - 'seen' <> '{}'::jsonb OR jsonb_typeof(p -> 'sign') IS DISTINCT FROM 'boolean' THEN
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
  IF NOT v_sign THEN
    IF a.staff_id IS DISTINCT FROM e.performer_staff_id AND a.staff_id IS DISTINCT FROM e.assisting_staff_id AND a.staff_id IS DISTINCT FROM e.finished_by THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not_your_treatment' USING ERRCODE = '42501';
    ELSIF v_last > 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_signed' USING ERRCODE = '55000';
    ELSIF o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242: someone else wrote since this screen was opened
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
    END IF;
    IF o.id IS NULL THEN
      INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, written_by, written_as)
      VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1, 'original', v_body, a.staff_id, a.role) RETURNING id INTO v_id;
    ELSE
      UPDATE public.treatment_notes SET body = v_body, written_by = a.staff_id, written_as = a.role, written_at = clock_timestamp() WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
    END IF;
    PERFORM public.audit_append('settings_change', 'treatment_note', v_id, 'success', 'treatment_note_kept');
    RETURN jsonb_build_object('id', v_id, 'version', 1, 'signed', false);
  END IF;
  IF a.staff_id IS DISTINCT FROM e.performer_staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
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
    ELSIF v_kind = 'correction' AND v_body = (SELECT n.body FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.kind <> 'addendum' ORDER BY n.version DESC LIMIT 1) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- what was signed: the treatment as it stands now, with the note
  v_content := public.treatment_record_json(e) || jsonb_strip_nulls(jsonb_build_object('note', v_body, 'kind', v_kind, 'reason', v_reason));
  IF o.id IS NOT NULL AND v_last = 0 THEN
    UPDATE public.treatment_notes SET body = v_body, signed_by = a.staff_id, signed_as = a.role, signed_at = clock_timestamp(), content = v_content, content_hash = public.record_hash(v_content)
     WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, reason, written_by, written_as, signed_by, signed_as, signed_at, content, content_hash)
    VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, v_last + 1, v_kind, v_body, v_reason, a.staff_id, a.role, a.staff_id, a.role, clock_timestamp(), v_content, public.record_hash(v_content)) RETURNING id INTO v_id;
  END IF;
  PERFORM public.audit_append('sign', 'treatment_note', v_id, 'success', 'treatment_note_' || CASE v_kind WHEN 'original' THEN 'signed' WHEN 'correction' THEN 'corrected' ELSE 'added' END);
  RETURN jsonb_build_object('id', v_id, 'version', greatest(v_last + 1, 1), 'signed', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_note_write(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_note_write(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- 0238 body. New: `asked`, and whether the room itself took a control request back.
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
        'may', CASE WHEN a.staff_id = e.performer_staff_id THEN CASE WHEN n.id IS NULL THEN 'sign' WHEN public.treatment_note_open(e.tenant_id, e.id) THEN 'correct' ELSE 'add' END
                    WHEN n.id IS NULL AND a.staff_id IN (e.assisting_staff_id, e.finished_by) THEN 'write' END,
        'aftercare', CASE WHEN e.counted THEN nullif(btrim(coalesce(cv.aftercare_text, '')), '') END,
        'control', (SELECT jsonb_build_object('id', c.id, 'wanted_on', c.wanted_on, 'outcome', c.outcome, 'by_room', c.closed_as IN ('doctor','nurse','therapist')) FROM public.control_visit_requests c
                     WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.asked_at DESC, c.id DESC LIMIT 1)) ORDER BY e.finished_at, e.id)
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        LEFT JOIN public.treatment_notes n ON n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1 AND n.signed_at IS NOT NULL
       WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished'), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_record(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_record(uuid) TO clinic_app;--> statement-breakpoint

-- 0238 body. New: `asked`.
CREATE OR REPLACE FUNCTION public.patient_treatment_records(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','facility_head','records_officer']);
  v_people uuid[];
BEGIN
  IF a.branch_id IS NULL OR NOT public.app_branch_allowed(a.branch_id) OR NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'treatment_records_viewed');
  RETURN coalesce((SELECT jsonb_agg(public.treatment_record_json(x.e) || jsonb_build_object('notes', public.treatment_notes_json(a.tenant_id, (x.e).id), 'asked', (x.e).finished_at >= public.treatment_notes_from()) ORDER BY (x.e).finished_at DESC, (x.e).id DESC)
    FROM (SELECT e FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
           WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'finished' AND v.patient_id = ANY (v_people) ORDER BY e.finished_at DESC, e.id DESC LIMIT 50) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_treatment_records(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_treatment_records(uuid) TO clinic_app;--> statement-breakpoint

-- 0238 body. New: only treatments a note is asked for, and the zone of the branch.
CREATE OR REPLACE FUNCTION public.treatment_notes_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
BEGIN
  IF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'treatment', cv.name, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'finished_at', e.finished_at, 'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id)) ORDER BY e.finished_at, e.id)
    FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.performer_staff_id = a.staff_id AND e.state = 'finished' AND e.finished_at > clock_timestamp() - interval '14 days' AND e.finished_at >= public.treatment_notes_from()
     AND NOT EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_notes_due() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_notes_due() TO clinic_app;--> statement-breakpoint

-- 0238 body. New: `next_on`, the patient's next appointment at this branch, so nobody books the visit twice.
CREATE OR REPLACE FUNCTION public.control_request_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read control visit requests' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN jsonb_build_object('today', public.safety_today(b.tenant_id, b.id), 'requests', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'treatment', cv.name, 'treated_on', (e.finished_at AT TIME ZONE b.timezone)::date,
             'wanted_on', c.wanted_on, 'asked_by', s.display_name,
             'next_on', (SELECT min((ap.starts_at AT TIME ZONE b.timezone)::date) FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.branch_id = c.branch_id
                           AND ap.patient_id = ANY (public.patient_cluster(c.tenant_id, p.id)) AND ap.starts_at > clock_timestamp() AND public.appointment_live(ap))) ORDER BY c.wanted_on, c.asked_at, c.id)
      FROM public.control_visit_requests c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.id = c.execution_id JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.asked_by
     WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_at IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_request_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.control_request_list(uuid) TO clinic_app;--> statement-breakpoint

-- 0188 body. New: only what the room lists can be started (0238 treatment_item_listed), so a product the pharmacy handed over is never used and counted a second time.
CREATE OR REPLACE FUNCTION public.treatment_start(p_key text, p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  r public.material_requests;
  v_item uuid;
  v_performer uuid;
  v_assistant uuid;
  v_supervisor uuid;
  v_room uuid;
  v_request uuid;
  g jsonb;
  b jsonb;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR (p -> 'identity_confirmed') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: confirm the patient''s identity' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'plan_item_id', '')::uuid;
    v_performer := NULLIF(p ->> 'performer_id', '')::uuid;
    v_assistant := NULLIF(p ->> 'assistant_id', '')::uuid;
    v_supervisor := NULLIF(p ->> 'supervisor_id', '')::uuid;
    v_room := NULLIF(p ->> 'room_id', '')::uuid;
    v_request := NULLIF(p ->> 'material_request_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END;
  IF v_item IS NULL OR v_performer IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: plan item and performer' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = v_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: this item was already started on this visit' USING ERRCODE = '55000';
  END IF;
  -- People (P2-3): the assistant a room role of the branch ≠ performer; a supervisor a credentialed doctor ≠ performer.
  IF v_assistant IS NOT NULL AND (v_assistant = v_performer OR NOT (public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'doctor')
       OR public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'therapist'))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: assistant' USING ERRCODE = '22023';
  END IF;
  IF v_supervisor IS NOT NULL AND (v_supervisor = v_performer OR NOT public.consent_staff_role(v.tenant_id, v_supervisor, v.branch_id, 'doctor')
       OR NOT public.credential_valid(v_supervisor, v.branch_id, clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supervisor' USING ERRCODE = '22023';
  END IF;
  -- The material request (P1-1): issued, unconsumed, of this visit, for this item or none, not linked elsewhere.
  IF v_request IS NOT NULL THEN
    SELECT * INTO r FROM public.material_requests x WHERE x.tenant_id = v.tenant_id AND x.id = v_request FOR UPDATE;
    IF NOT FOUND OR r.branch_id <> v.branch_id OR r.visit_id <> v.id OR (r.plan_item_id IS NOT NULL AND r.plan_item_id <> v_item) OR r.state <> 'issued'
       OR EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = r.tenant_id AND c.request_id = r.id)
       OR EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.material_request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material request' USING ERRCODE = '22023';
    END IF;
    v_room := coalesce(v_room, (SELECT d.room_id FROM public.depots d WHERE d.tenant_id = r.tenant_id AND d.id = r.room_depot_id));
  END IF;
  IF v_room IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.rooms x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id AND x.id = v_room AND x.kind = 'treatment' AND x.is_active) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room' USING ERRCODE = '22023';
  END IF;
  -- The gate (0073) for this item, performer and supervisor; payment by the per-item rule (0188 treatment_payment_blocker:
  -- the item paid and not refunded, a package session, a free redo; an addition released or paid).
  g := public.treatment_start_check(v.id, ARRAY[v_item], v_performer, v_supervisor);
  b := g -> 'blockers';
  IF NOT public.treatment_item_listed(v, v_item) THEN -- 0242: a package, or a product handed over, left out or declined, from an old screen
    b := b || to_jsonb('not_in_room'::text);
  END IF;
  IF public.treatment_payment_blocker(v, v_item) IS NOT NULL THEN
    b := b || to_jsonb(public.treatment_payment_blocker(v, v_item));
  END IF;
  IF jsonb_array_length(b) > 0 THEN
    RAISE EXCEPTION 'ERR_START_BLOCKED: %', (SELECT string_agg(x, ',') FROM jsonb_array_elements_text(b) x) USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    INSERT INTO public.treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, room_id, material_request_id, performer_staff_id, assisting_staff_id,
                                             supervisor_staff_id, identity_confirmed, started_by, started_as, start_command_key)
    VALUES (v.tenant_id, v.branch_id, v.id, v_item, v_room, v_request, v_performer, v_assistant, v_supervisor, true, a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
    INSERT INTO public.treatment_execution_events (tenant_id, branch_id, visit_id, execution_id, kind, command_key, by, "as")
    VALUES (v.tenant_id, v.branch_id, v.id, v_id, 'start', p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a start with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.visits SET treatment = 'in_progress' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.audit_append('sign', 'treatment_execution', v_id, 'success', 'treatment_started');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'TreatmentStarted', 'treatment_execution', v_id,
          jsonb_build_object('execution_id', v_id, 'visit_id', v.id, 'plan_item_id', v_item, 'performer_id', v_performer));
  RETURN v_id;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_start(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_start(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- 0239 body. New: a treatment note signed after the copy was made.
CREATE OR REPLACE FUNCTION public.record_copy_outdated(q public.record_copy_requests) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT count(*) > q.record_count OR coalesce(bool_or(e.signed_at > q.requested_at
      OR EXISTS (SELECT 1 FROM public.record_versions v WHERE v.tenant_id = e.tenant_id AND v.examination_id = e.id AND v.created_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.record_addenda d WHERE d.tenant_id = e.tenant_id AND d.examination_id = e.id AND d.created_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.prescriptions p WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.signed_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.finished_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.visit_id = e.visit_id AND n.signed_at > q.requested_at)), false)
    FROM public.record_copy_rows(q.tenant_id, public.patient_canonical(q.tenant_id, q.patient_id)) e
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_outdated(public.record_copy_requests) FROM PUBLIC;--> statement-breakpoint

-- 0239 body. New: the signed notes of each treatment.
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.branch_id <> a.branch_id OR q.requested_by <> a.staff_id AND NOT EXISTS (
       SELECT 1 FROM public.record_copy_tasks t JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
         JOIN LATERAL public.record_copy_task_copy(t) c ON c.id = q.id
        WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id
          AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > clock_timestamp() - interval '30 days')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  -- The content is read now: after a later signature it would not be what stands in the file.
  IF q.requested_by <> a.staff_id AND public.record_copy_outdated(q) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'clinic', (SELECT legal_name FROM public.tenants WHERE id = q.tenant_id),
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'checked_in_at', v.checked_in_at, 'branch_name', b.name, 'timezone', b.timezone,
                 'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
                 'signed_at', e.signed_at, 'signed_as', e.signed_as,
                 'signer_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.signed_by),
                 'signer_sip', (SELECT c.number FROM public.staff_credentials c
                                 WHERE c.tenant_id = e.tenant_id AND c.staff_id = e.signed_by AND c.kind = 'sip' AND c.state = 'verified'
                                   AND c.branch_id = e.branch_id AND c.valid_from <= (e.signed_at AT TIME ZONE b.timezone)::date
                                   AND (c.expires_on IS NULL OR c.expires_on >= (e.signed_at AT TIME ZONE b.timezone)::date)
                                 ORDER BY c.valid_from DESC, c.id LIMIT 1),
                 'version', cur.version, 'version_at', cur.created_at, 'version_hash', cur.content_hash,
                 'content', cur.content - 'marks' - 'verifications',
                 'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'outcome', x.outcome, 'finished_at', x.finished_at,
                                                 'performer', (SELECT display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.performer_staff_id),
                                                 'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', n.body, 'reason', n.reason, 'signed_at', n.signed_at,
                                                               'signed_as', n.signed_as, 'content_hash', n.content_hash, 'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = n.signed_by)) ORDER BY n.version)
                                                             FROM public.treatment_notes n WHERE n.tenant_id = x.tenant_id AND n.execution_id = x.id AND n.signed_at IS NOT NULL), '[]'::jsonb))
                                                 ORDER BY x.finished_at, x.id)
                                          FROM public.treatment_executions x
                                          JOIN public.plan_items pi ON pi.tenant_id = x.tenant_id AND pi.id = x.plan_item_id
                                          JOIN public.catalog_versions cv ON cv.tenant_id = pi.tenant_id AND cv.id = pi.catalog_version_id
                                         WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'finished'), '[]'::jsonb),
                 'prescriptions', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'quantity', i.quantity, 'signa', i.signa, 'external_use', i.external_use)
                                                    ORDER BY i.added_at, i.id)
                                             FROM public.prescriptions p
                                             JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
                                             JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                                            WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.state = 'signed'), '[]'::jsonb),
                 'addenda', public.record_addenda_json(e.tenant_id, e.id))
                 ORDER BY e.signed_at, e.id)
               FROM public.record_copy_rows(q.tenant_id, q.patient_id) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_data(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_data(uuid) TO clinic_app;--> statement-breakpoint

-- 0169 body. New: the treatments with their signed notes.
CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  x public.tenant_exports;
  v_state text;
  v_legal text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_snapshot_read requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO x FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;
  SELECT t.legal_name INTO v_legal FROM public.tenants t WHERE t.id = v_tenant;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_tenant, 'legal_name', coalesce(v_legal, '')),
    'tenant_keys', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped) ORDER BY k.version ASC)
        FROM public.tenant_data_keys k WHERE k.tenant_id = v_tenant
    ), '[]'::jsonb),
    'patients', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
        'identity_type', p.identity_type, 'identity_enc', p.identity_enc, 'religion', p.religion,
        'occupation', p.occupation, 'education', p.education, 'marital_status', p.marital_status,
        'address', p.address, 'ihs_patient_id', p.ihs_patient_id, 'registered_branch_id', p.registered_branch_id,
        'created_at', p.created_at,
        'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.is_primary LIMIT 1)
      ) ORDER BY p.id ASC)
      FROM public.patients p WHERE p.tenant_id = v_tenant
    ), '[]'::jsonb),
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'branch_id', v.branch_id, 'branch_name', b.name, 'patient_id', v.patient_id,
        'kind', v.kind, 'checked_in_at', v.checked_in_at, 'closed_at', v.closed_at
      ) ORDER BY v.checked_in_at ASC, v.id ASC)
      FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
      WHERE v.tenant_id = v_tenant
    ), '[]'::jsonb),
    'record_versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rv.id, 'branch_id', rv.branch_id, 'branch_name', b.name, 'examination_id', rv.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'version', rv.version, 'kind', rv.kind,
        'author_name', st.display_name, 'signed_at', e.signed_at, 'created_at', rv.created_at, 'content', rv.content
      ) ORDER BY rv.created_at ASC, rv.id ASC)
      FROM public.record_versions rv
      JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
      JOIN public.branches b ON b.tenant_id = rv.tenant_id AND b.id = rv.branch_id
      JOIN public.staff st ON st.tenant_id = rv.tenant_id AND st.id = rv.created_by
      WHERE rv.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- HYG-AUDIT-55 (0169): the signed addenda, the only late clinical entry (Pasal 30(6)); exported with the records.
    'record_addenda', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ad.id, 'branch_id', ad.branch_id, 'branch_name', b.name, 'examination_id', ad.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'seq', ad.seq, 'base_version_id', ad.base_version_id,
        'body', ad.body, 'reason', ad.reason, 'content_hash', ad.content_hash, 'author_name', st.display_name,
        'created_as', ad.created_as, 'created_at', ad.created_at
      ) ORDER BY ad.created_at ASC, ad.id ASC)
      FROM public.record_addenda ad
      JOIN public.examinations e ON e.tenant_id = ad.tenant_id AND e.id = ad.examination_id
      JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
      JOIN public.staff st ON st.tenant_id = ad.tenant_id AND st.id = ad.created_by
      WHERE ad.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0242: every finished treatment with the signed notes of the person who gave the care; exported with the records.
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'treatment', cv.name, 'outcome', te.outcome,
        'started_at', te.started_at, 'finished_at', te.finished_at,
        'performer', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = te.tenant_id AND st.id = te.performer_staff_id),
        'note_version', tn.version, 'note_kind', tn.kind, 'note', tn.body, 'reason', tn.reason, 'signed_as', tn.signed_as, 'signed_at', tn.signed_at, 'content_hash', tn.content_hash,
        'signed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tn.tenant_id AND st.id = tn.signed_by)
      ) ORDER BY te.finished_at ASC, te.id ASC, tn.version ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      JOIN public.plan_items ti ON ti.tenant_id = te.tenant_id AND ti.id = te.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = ti.tenant_id AND cv.id = ti.catalog_version_id
      LEFT JOIN public.treatment_notes tn ON tn.tenant_id = te.tenant_id AND tn.execution_id = te.id AND tn.signed_at IS NOT NULL
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    'media', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'patient_id', m.patient_id, 'content_type', m.content_type, 'sha256', m.sha256,
        'content_b64', encode(bl.content, 'base64')
      ) ORDER BY m.created_at ASC, m.id ASC)
      FROM public.clinical_media m
      JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id AND bl.sha256 = m.sha256
      WHERE m.tenant_id = v_tenant AND m.removed_at IS NULL
    ), '[]'::jsonb),
    'invoices', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'branch_id', i.branch_id, 'patient_id', i.patient_id, 'visit_id', i.visit_id,
        'number', i.number, 'state', i.state, 'issued_at', i.issued_at, 'created_at', i.created_at
      ) ORDER BY i.created_at ASC, i.id ASC)
      FROM public.invoices i WHERE i.tenant_id = v_tenant
    ), '[]'::jsonb),
    'invoice_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'invoice_id', l.invoice_id, 'item_id', l.item_id, 'quantity', l.quantity,
        'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total,
        'tax_category', l.tax_category, 'vat_base', l.vat_base, 'vat_amount', l.vat_amount, 'created_at', l.created_at
      ) ORDER BY l.created_at ASC, l.id ASC)
      FROM public.invoice_lines l WHERE l.tenant_id = v_tenant
    ), '[]'::jsonb),
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', y.id, 'branch_id', y.branch_id, 'invoice_id', y.invoice_id, 'patient_id', y.patient_id,
        'method', y.method, 'amount', y.amount, 'is_simulated', y.is_simulated, 'received_at', y.received_at
      ) ORDER BY y.received_at ASC, y.id ASC)
      FROM public.payments y WHERE y.tenant_id = v_tenant
    ), '[]'::jsonb),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pk.id, 'sold_branch_id', pk.sold_branch_id, 'patient_id', pk.patient_id, 'invoice_id', pk.invoice_id,
        'item_id', pk.item_id, 'price', pk.price, 'state', pk.state, 'validity_end', pk.validity_end, 'created_at', pk.created_at
      ) ORDER BY pk.created_at ASC, pk.id ASC)
      FROM public.packages pk WHERE pk.tenant_id = v_tenant
    ), '[]'::jsonb),
    'balance_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', be.id, 'account_id', be.account_id, 'patient_id', ba.patient_id, 'branch_id', be.branch_id,
        'kind', be.kind, 'amount', be.amount, 'balance_after', be.balance_after, 'created_at', be.created_at
      ) ORDER BY be.seq ASC, be.id ASC)
      FROM public.balance_entries be
      JOIN public.balance_accounts ba ON ba.tenant_id = be.tenant_id AND ba.id = be.account_id
      WHERE be.tenant_id = v_tenant
    ), '[]'::jsonb),
    'receivables', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rc.id, 'branch_id', rc.branch_id, 'patient_id', rc.patient_id, 'visit_id', rc.visit_id,
        'amount', rc.amount, 'collected_amount', rc.collected_amount, 'written_off_amount', rc.written_off_amount,
        'state', rc.state, 'created_at', rc.created_at
      ) ORDER BY rc.created_at ASC, rc.id ASC)
      FROM public.receivables rc WHERE rc.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', je.id, 'kind', je.kind, 'event', je.event, 'source_kind', je.source_kind,
        'source_id', je.source_id, 'business_date', je.business_date, 'period', je.period, 'posted_at', je.posted_at
      ) ORDER BY je.posted_at ASC, je.id ASC)
      FROM public.journal_entries je WHERE je.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', jl.id, 'entry_id', jl.entry_id, 'account_id', jl.account_id, 'branch_id', jl.branch_id,
        'debit', jl.debit, 'credit', jl.credit
      ) ORDER BY jl.id ASC)
      FROM public.journal_lines jl WHERE jl.tenant_id = v_tenant
    ), '[]'::jsonb),
    'leads', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ld.id, 'branch_id', ld.branch_id, 'source', ld.source, 'patient_id', ld.patient_id,
        'contact_name_enc', ld.contact_name_enc, 'contact_phone', ld.contact_phone, 'stage', ld.stage, 'created_at', ld.created_at
      ) ORDER BY ld.created_at ASC, ld.id ASC)
      FROM public.leads ld WHERE ld.tenant_id = v_tenant
    ), '[]'::jsonb),
    'conversations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cv.id, 'branch_id', cv.branch_id, 'patient_id', cv.patient_id, 'contact_wa_id', cv.contact_wa_id,
        'contact_name_enc', cv.contact_name_enc, 'state', cv.state, 'last_inbound_at', cv.last_inbound_at, 'created_at', cv.created_at
      ) ORDER BY cv.created_at ASC, cv.id ASC)
      FROM public.conversations cv WHERE cv.tenant_id = v_tenant
    ), '[]'::jsonb),
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ms.id, 'conversation_id', ms.conversation_id, 'direction', ms.direction, 'kind', ms.kind,
        'body_enc', ms.body_enc, 'status', ms.status, 'created_at', ms.created_at
      ) ORDER BY ms.created_at ASC, ms.id ASC)
      FROM public.messages ms WHERE ms.tenant_id = v_tenant
    ), '[]'::jsonb)
  );
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_snapshot_read(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_snapshot_read(uuid, integer) TO clinic_app;
