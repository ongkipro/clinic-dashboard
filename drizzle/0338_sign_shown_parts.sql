-- 0338_sign_shown_parts: q-clinical
-- C19 (DECIDED-q-clinical.md, owner question 47): the doctor's signature covers everything the page showed. The text keeps its own version
-- (examinations.updated_at, 0191). Next to it stands a hash of the face-map marks, the verified facts and the safety answers, read in the same
-- statement as the page and compared under the row lock the signature is written with; every writer of these parts takes that lock first
-- (exam_draft, exam_draft_late). Two checks and not one hash: a text save must not carry marks of a second tab along unseen, and a doctor who
-- sets a mark or answers a question and then signs must not be refused.
-- exam_answers_save therefore no longer moves updated_at: the editor keeps the version it was opened with, so the own answers refused the own
-- signature until a reload. The hash covers them now. The same body takes four more questions (C4) and the day of the last isotretinoin (C6).
-- Replaced: exam_sheet and exam_answers_save (both from 0219). Expand only; the shorter record_sign overloads stay for the previous image.
-- REVIEW_REQUIRED (R3, clinical signing).
CREATE FUNCTION public.record_shown_parts(e public.examinations) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN e.id IS NULL THEN NULL ELSE public.record_hash(jsonb_build_object('marks', c.c -> 'marks', 'verifications', c.c -> 'verifications', 'safety_answers', e.safety_answers)) END
    FROM (SELECT public.record_content(e) AS c) c
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_shown_parts(public.examinations) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.record_sign(p_exam uuid, p_shown timestamptz, p_parts text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
  e public.examinations;
BEGIN
  IF p_parts IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_parts' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam FOR UPDATE;
  -- Another branch's or doctor's examination is refused by record_sign itself, with its own code.
  IF e.branch_id = a.branch_id AND public.app_branch_allowed(e.branch_id) AND e.author_id = a.staff_id AND public.record_shown_parts(e) <> p_parts THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  RETURN public.record_sign(p_exam, p_shown);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_sign(uuid, timestamptz, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_sign(uuid, timestamptz, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.exam_answers_save(p_exam uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p = '{}'::jsonb OR EXISTS (
       SELECT 1 FROM jsonb_each(p) x
        WHERE x.key NOT IN ('allergy','medication','pregnancy','isotretinoin','blood_thinner','thick_scar','cold_sore','infection','other_clinic','sunburn','nerve_muscle','implant')
           OR CASE WHEN jsonb_typeof(x.value) = 'object' THEN x.value - 'a' - 'note' - 'last' <> '{}'::jsonb OR coalesce(x.value ->> 'a', '') NOT IN ('yes','no','unknown')
                OR x.value ? 'note' AND (jsonb_typeof(x.value -> 'note') <> 'string' OR length(btrim(x.value ->> 'note')) NOT BETWEEN 1 AND 200)
                -- 0338: the day the last isotretinoin was taken, only with "yes"
                OR x.value ? 'last' AND (x.key <> 'isotretinoin' OR x.value ->> 'a' <> 'yes' OR jsonb_typeof(x.value -> 'last') <> 'string' OR x.value ->> 'last' !~ '^\d{4}-\d{2}-\d{2}$') ELSE true END) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
  END IF;
  IF p #>> '{isotretinoin,last}' IS NOT NULL THEN
    PERFORM public.safety_date(p -> 'isotretinoin', 'last');
    IF (p #>> '{isotretinoin,last}')::date NOT BETWEEN DATE '1990-01-01' AND public.safety_today(e.tenant_id, e.branch_id) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: last' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- Only a new answer: the form posts every answer it shows, and the allergy may have been cleared or corrected since.
  IF p #>> '{allergy,a}' = 'yes' AND p -> 'allergy' IS DISTINCT FROM e.safety_answers -> 'allergy' THEN
    PERFORM public.allergy_add(e.visit_id, p #>> '{allergy,note}');
  END IF;
  UPDATE public.examinations SET safety_answers = safety_answers || p WHERE tenant_id = e.tenant_id AND id = e.id;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'safety_answers_saved', '{}'::jsonb);
END
$$;--> statement-breakpoint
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
                                    WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id), '[]'::jsonb),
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
$function$;
