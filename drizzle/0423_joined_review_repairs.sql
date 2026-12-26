-- 0423_joined_review_repairs: x-b-patient, repairs of the review of 0368, 0376 and 0382. Expand only: function bodies.
-- appointment_no_show (0382): refused while the patient's visit is open, with a held DP too. visit_join_appointment, visit_same_day (0368): the join is
-- offered after the day too, since a no-show stays refused then. treatment_room_list (0368): an active room before a released one.
-- exam_sheet (0338), pharmacy_room_depot (0082): read the joined appointments. appointments_package_planned (0376): by the owner of the package.
CREATE OR REPLACE FUNCTION public.appointment_no_show(p_appointment uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF clock_timestamp() < public.appointment_no_show_from(ap) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: before_no_show_time' USING ERRCODE = '22023';
  END IF;
  -- She is here now, or was treated here that day: no no-show, with or without a DP. After a visit closed without care the ordinary rules hold (rulebook 7).
  IF public.appointment_here(ap) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN public.appointment_visited(ap) = 'here'
      AND EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held') THEN 'visited_here' ELSE 'patient_is_here' END USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = 'no_show', state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_on_patient_change(ap, 'no_show', true); -- T-077 (PR-83): the DP is forfeited
  PERFORM public.appointment_changed(ap, 'AppointmentNoShow', 'appointment_no_show', '{}'::jsonb);
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.visit_join_appointment(p_visit uuid, p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  ap public.appointments;
  v public.visits;
  d public.booking_deposits;
BEGIN
  PERFORM public.booking_expire_holds(a.tenant_id);
  SELECT * INTO ap FROM public.appointments WHERE tenant_id = a.tenant_id AND id = p_appointment FOR UPDATE;
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF ap.id IS NULL OR v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment or visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  -- The visit began on the day of the appointment (appointment_here); joining may come later: after midnight, or when the desk forgot it.
  IF public.appointment_here(ap) IS DISTINCT FROM v.id THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: other_visit' USING ERRCODE = '55000';
  END IF;
  UPDATE public.appointments SET state = 'arrived', state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
   WHERE tenant_id = ap.tenant_id AND id = ap.id
  RETURNING * INTO ap;
  INSERT INTO public.visit_joined_appointments (tenant_id, branch_id, visit_id, appointment_id, joined_by, joined_as)
  VALUES (a.tenant_id, v.branch_id, v.id, ap.id, a.staff_id, a.role);
  IF v.closed_at IS NOT NULL THEN -- an open visit keeps the performer and the room until it closes (visit_close)
    UPDATE public.resource_reservations SET active = false WHERE tenant_id = ap.tenant_id AND branch_id = ap.branch_id AND appointment_id = ap.id AND active;
  END IF;
  -- The bill takes the DP of the appointment the visit was opened on; the DP of a joined one is paid from the balance.
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held'
     AND NOT EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = x.tenant_id AND c.deposit_id = x.id AND c.state = 'waiting') FOR UPDATE;
  IF d.id IS NOT NULL THEN
    PERFORM public.deposit_decide(d, 'moved_to_balance', 'joined_visit', a.staff_id, a.role, NULL, NULL);
    PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_to_balance');
  END IF;
  PERFORM public.appointment_changed(ap, 'AppointmentJoinedVisit', 'appointment_joined_visit', jsonb_build_object('visit_id', v.id));
  RETURN jsonb_build_object('visit_id', v.id, 'appointment_id', ap.id, 'deposit', d.id IS NOT NULL);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.visit_same_day(p_branch uuid, p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  b public.branches;
  v_today date;
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the arrivals' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'joinable', coalesce((SELECT jsonb_agg(jsonb_build_object('appointment_id', x.id, 'visit_id', v.id, 'checked_in_at', v.checked_in_at, 'open', v.closed_at IS NULL,
                            'service', cv.name, 'starts_at', x.starts_at,
                            'deposit', EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = x.tenant_id AND d.appointment_id = x.id AND d.state = 'held')) ORDER BY x.starts_at, x.id)
        FROM (SELECT ap.id, ap.tenant_id, ap.starts_at, ap.catalog_version_id, public.appointment_here(ap) AS visit_id FROM public.appointments ap
               WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.state IN ('booked','confirmed') AND (p_appointment IS NULL OR ap.id = p_appointment)
                 AND (p_appointment IS NOT NULL OR ap.starts_at >= v_today::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (v_today + 1)::timestamp AT TIME ZONE b.timezone)) x
        JOIN public.visits v ON v.tenant_id = x.tenant_id AND v.id = x.visit_id
        JOIN public.catalog_versions cv ON cv.tenant_id = x.tenant_id AND cv.id = x.catalog_version_id), '[]'::jsonb),
    'joined', coalesce((SELECT jsonb_agg(jsonb_build_object('appointment_id', ap.id, 'visit_id', v.id, 'checked_in_at', v.checked_in_at, 'open', v.closed_at IS NULL,
                            'service', cv.name, 'starts_at', ap.starts_at) ORDER BY ap.starts_at, ap.id)
        FROM public.visit_joined_appointments j
        JOIN public.visits v ON v.tenant_id = j.tenant_id AND v.id = j.visit_id
        JOIN public.appointments ap ON ap.tenant_id = j.tenant_id AND ap.id = j.appointment_id
        JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE j.tenant_id = a.tenant_id AND j.branch_id = b.id
         AND CASE WHEN p_appointment IS NULL THEN v.closed_at IS NULL OR (v.closed_at AT TIME ZONE b.timezone)::date = v_today ELSE ap.id = p_appointment END), '[]'::jsonb));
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
                 OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), e.assisting_staff_id, e.supervisor_staff_id))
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
                           WHERE k.tenant_id = v.tenant_id AND k.state = 'active' AND k.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, q.id)
                          UNION SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)), '[]'::jsonb)
             ) AS j
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        CROSS JOIN LATERAL (SELECT public.patient_cluster(v.tenant_id, pt.id) AS ids OFFSET 0) cl
        LEFT JOIN LATERAL public.visit_room_now(v.tenant_id, v.id) vr ON true
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi OR v.closed_at >= v_lo AND v.closed_at < v_hi)
         AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                       WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, t.id))
              OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id))) x), '[]'::jsonb));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.exam_sheet(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  i public.intakes;
  e public.examinations;
  rv public.record_versions;
  c jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id
     OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO i FROM public.intakes WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  SELECT * INTO e FROM public.examinations WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  -- T-053: a signed examination shows its latest version (the row itself never changes after signing).
  rv := public.record_current(v.tenant_id, e.id);
  c := CASE WHEN e.state = 'signed' THEN rv.content ELSE to_jsonb(e) END;
  PERFORM public.audit_append('clinical_read', 'examination', coalesce(e.id, v.id), 'success', 'exam_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
              'intake', v.intake, 'doctor', v.doctor,
              'service_category', (SELECT cv.category FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                                    WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id),
              -- 0338: the device types of the booked treatment (radiofrequency and HIFU have no category of their own)
              'service_devices', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.appointments ap JOIN public.service_resources r ON r.tenant_id = ap.tenant_id AND r.version_id = ap.catalog_version_id AND r.kind = 'device'
                                    WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id))), '[]'::jsonb),
              -- what else was booked and joined to this visit: its safety questions are asked too
              'joined_categories', coalesce((SELECT jsonb_agg(DISTINCT cv.category) FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                                    WHERE ap.tenant_id = v.tenant_id AND cv.category IS NOT NULL AND ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)), '[]'::jsonb),
              -- 0219 (rule 112): a signature given now comes after the day of the visit.
              'past_day', (SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date > (v.checked_in_at AT TIME ZONE b.timezone)::date
                             FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    -- 0206: with the version of each (shown), which the verification form posts back.
    'cautions', coalesce((SELECT jsonb_agg(x.c || jsonb_build_object('shown', coalesce(x.c -> 'verified_at', x.c -> 'sent_at')) ORDER BY x.n)
                            FROM jsonb_array_elements(public.exam_cautions(v.tenant_id, pt.id)) WITH ORDINALITY x(c, n)), '[]'::jsonb),
    -- 0190: allergies this draft examination cleared that no other row of the sheet still shows, with the value an undo puts back.
    -- 0206: only while that clearing is the latest decision on the fact (another branch may have put it back since).
    'cleared_allergies', coalesce((
      SELECT jsonb_agg(jsonb_build_object('fact_id', y.id, 'value', y.value, 'shown', y.verified_at) ORDER BY y.verified_at, y.id)
        FROM (SELECT DISTINCT ON (lower(z.value)) z.* FROM (SELECT f.id, w.verified_at, coalesce(w.cleared_value, public.intake_value_before(w.tenant_id, f.id, e.id)) AS value
                FROM public.intake_verifications w JOIN public.intake_facts f ON f.tenant_id = w.tenant_id AND f.id = w.fact_id
               WHERE w.tenant_id = e.tenant_id AND w.examination_id = e.id AND e.state = 'draft' AND f.kind = 'allergy'
                 AND w.id = (public.intake_decision_latest(w.tenant_id, f.id)).id
                 AND w.corrected_value = 'Tidak ada alergi' AND NOT coalesce(i.state = 'sent' AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)), false)) z
               ORDER BY lower(z.value), z.verified_at DESC, z.id DESC) y
       -- 0219: an allergy recorded twice is one line, and none once a record of it stands again.
       WHERE y.value <> 'Tidak ada alergi' AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(public.exam_cautions(v.tenant_id, pt.id)) q WHERE lower(q ->> 'value') = lower(y.value))), '[]'::jsonb),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'sent_at', i.sent_at, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id),
              'facts', coalesce((
                SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'provenance', f.provenance, 'prior', f.intake_id <> i.id,
                         -- A confirmation shows the text it confirms (a bare one, also from before 0206: the BC's).
                         'value', coalesce((SELECT coalesce(w.corrected_value, f.value) FROM public.intake_verifications w
                                             WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id AND w.decision = 'confirmed' AND w.verified_by = e.author_id
                                               AND (e.state = 'signed' OR w.id = (public.intake_decision_latest(f.tenant_id, f.id)).id)),
                                           public.intake_value_before(f.tenant_id, f.id, e.id)),
                         'shown', coalesce((public.intake_decision_latest(f.tenant_id, f.id)).verified_at, (SELECT s.sent_at FROM public.intakes s WHERE s.tenant_id = f.tenant_id AND s.id = f.intake_id)),
                         'verification', (SELECT jsonb_build_object('decision', w.decision, 'corrected_value', w.corrected_value, 'version', w.version,
                                                   'verified_at', w.verified_at, 'provenance', w.provenance)
                                            FROM public.intake_verifications w WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id
                                             -- 0219: a decision of the doctor before the hand-over is not the signer's.
                                             AND w.verified_by = e.author_id
                                             AND (e.state = 'signed' OR w.id = (public.intake_decision_latest(f.tenant_id, f.id)).id)))
                         ORDER BY f.intake_id <> i.id, f.kind, f.id)
                  FROM public.intake_facts f
                 WHERE f.tenant_id = i.tenant_id AND i.state = 'sent' AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior))), '[]'::jsonb)) END,
    'examination', CASE WHEN e.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', e.id, 'state', e.state, 'author_id', e.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
              'subjective', c -> 'subjective', 'objective', c -> 'objective',
              'assessment', c -> 'assessment', 'plan_note', c -> 'plan_note',
              'template_key', c -> 'template_key', 'template_values', c -> 'template_values',
              'vitals', c -> 'vitals', 'icd10_codes', c -> 'icd10_codes',
              'safety_answers', coalesce(c -> 'safety_answers', '{}'::jsonb), 'signed_late', coalesce(e.signed_late, false),
              'added_after_close', coalesce(CASE WHEN e.state = 'signed' THEN c ELSE public.record_content(e) END -> 'added_after_close', '[]'::jsonb),
              'copies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'content', x.content, 'reason', x.reason, 'contact_note', x.contact_note, 'created_at', x.created_at,
                          'author_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.author_id),
                          'to_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.to_staff_id),
                          'by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.created_by)) ORDER BY x.seq)
                          FROM public.exam_draft_events x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id), '[]'::jsonb),
              'updated_at', e.updated_at, 'shown_parts', public.record_shown_parts(e), 'signed_at', e.signed_at, 'signed_as', e.signed_as, 'version', rv.version, 'content_hash', rv.content_hash,
              'marks', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.id, 'template', m.template, 'layer', m.layer, 'x', m.x, 'y', m.y,
                                   'label', m.label, 'catalog_version_id', m.catalog_version_id, 'dose_micro', m.dose_micro, 'dose_unit', m.dose_unit)) ORDER BY m.created_at, m.id)
                                   FROM public.face_map_marks m WHERE m.tenant_id = e.tenant_id AND m.examination_id = e.id), '[]'::jsonb)) END,
    'earlier', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'checked_in_at', x.checked_in_at, 'branch_name', x.branch_name, 'complaint', x.complaint,
               'assessment', x.assessment, 'icd10_codes', to_jsonb(x.icd10_codes), 'author_name', x.author_name) ORDER BY x.checked_in_at DESC)
        FROM (SELECT pv.id, pv.checked_in_at, br.name AS branch_name, pi.complaint,
                     CASE WHEN pe.state = 'signed' THEN (public.record_current(pe.tenant_id, pe.id)).content ->> 'assessment' ELSE pe.assessment END AS assessment,
                     CASE WHEN pe.state = 'signed' THEN ARRAY(SELECT jsonb_array_elements_text((public.record_current(pe.tenant_id, pe.id)).content -> 'icd10_codes'))
                          ELSE pe.icd10_codes END AS icd10_codes,
                     pa.display_name AS author_name
                FROM public.visits pv
                JOIN public.branches br ON br.tenant_id = pv.tenant_id AND br.id = pv.branch_id
                LEFT JOIN public.intakes pi ON pi.tenant_id = pv.tenant_id AND pi.visit_id = pv.id AND pi.state = 'sent'
                LEFT JOIN public.examinations pe ON pe.tenant_id = pv.tenant_id AND pe.visit_id = pv.id
                LEFT JOIN public.staff pa ON pa.tenant_id = pe.tenant_id AND pa.id = pe.author_id
               WHERE pv.tenant_id = v.tenant_id AND pv.id <> v.id AND pv.checked_in_at < v.checked_in_at
                 AND pv.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))
                 AND (pi.id IS NOT NULL OR pe.id IS NOT NULL)
               ORDER BY pv.checked_in_at DESC LIMIT 5) x), '[]'::jsonb),
    'plans', public.exam_plans_json(v.tenant_id, pt.id, v.branch_id, true));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.pharmacy_room_depot(p_tenant uuid, p_branch uuid, p_appointment uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(
    (SELECT d.id FROM public.resource_reservations rr
       JOIN public.depots d ON d.tenant_id = rr.tenant_id AND d.branch_id = rr.branch_id AND d.room_id = rr.resource_id AND d.kind = 'ruang' AND d.active
      WHERE p_appointment IS NOT NULL AND rr.tenant_id = p_tenant AND rr.kind = 'room' AND (rr.appointment_id = p_appointment OR rr.appointment_id IN (SELECT j.appointment_id FROM public.visits v
              JOIN public.visit_joined_appointments j ON j.tenant_id = v.tenant_id AND j.visit_id = v.id WHERE v.tenant_id = p_tenant AND v.appointment_id = p_appointment))
      ORDER BY rr.active DESC, (rr.appointment_id = p_appointment) DESC, d.created_at, d.id LIMIT 1),
    (SELECT d.id FROM public.depots d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.kind = 'ruang' AND d.active
      ORDER BY d.created_at, d.id LIMIT 1))
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.appointments_package_planned() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.appointment_live(NEW) AND NEW.ends_at > clock_timestamp() THEN
    UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE f.tenant_id = NEW.tenant_id AND f.rule_code = 'package_stage' AND f.state = 'open'
       AND EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = f.tenant_id AND pk.id = f.source_id
                    AND pk.patient_id = ANY (public.patient_cluster(NEW.tenant_id, public.patient_canonical(NEW.tenant_id, NEW.patient_id))));
  END IF;
  RETURN NEW;
END
$$;
