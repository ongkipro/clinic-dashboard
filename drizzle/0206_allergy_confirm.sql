-- core-allergy (patient safety, R3; RULEBOOK rules 108 and 109, CLINICAL-01 and -02, provisional until the responsible doctor confirms).
-- Defect (0070, 0149, 0190): "Benar" on an allergy an earlier doctor had corrected stored a bare "confirmed", which exam_cautions reads as
-- the BC's own text: the warning of every reader went back to the uncorrected allergy. The rule now, for every kind of fact: "Benar" keeps
-- the value the sheet shows at that moment, whoever wrote it.
--   1. intake_verifications: a confirmation may carry the corrected value it confirms (decision confirmed, corrected_value set), so the
--      record says "confirmed", not "corrected", and exam_cautions (0149, unchanged) shows it. The check is only widened.
--   2. intake_decision_latest (new, internal): the decision in force on a fact. intake_value_before (0190, internal): re-created; the text of
--      a fact in force before an examination, the BC's text included; a clearing is skipped in favour of the text it cleared.
--   3. intake_verify (newest body 0190): "confirmed" stores the value in force. An own decision that is the latest stays as it is. An own
--      decision another examination has overtaken (two branches) no longer counts as given, also for "corrected" and a clearing: repeating
--      it answered success and changed nothing. A clearing always keeps the text it cleared (cleared_value).
--   4. intake_verify with p_shown (new overload, as 0191): refuses a decision made on a value that has changed since the page was rendered
--      (ERR_VERSION_CONFLICT: stale_version). Expand-only: the four-argument function stays for the forms that do not post it yet.
--   5. exam_sheet (newest body 0190): a fact of the intake shows the text in force before this examination (it showed the BC's old text under
--      a warning with the corrected one); an overtaken own decision is not shown as given; every fact, caution and cleared allergy carries
--      `shown`. A signed sheet keeps the text its doctor decided on, else what was in force when it was signed.
-- No row is changed: a bare "confirmed" stored before this migration keeps its meaning. Volatility, SECURITY DEFINER, search_path, grants,
-- locks and the tenant / role / branch checks of the re-created functions are unchanged. tenant_actor_lock (through exam_actor) serialises the
-- clinic's writers, so nothing changes between reading the latest decision and writing the next one.

-- 1
ALTER TABLE "intake_verifications" DROP CONSTRAINT "intake_verifications_decision_check";--> statement-breakpoint
ALTER TABLE "intake_verifications" ADD CONSTRAINT "intake_verifications_decision_check" CHECK ("intake_verifications"."decision" in ('confirmed','corrected') and "intake_verifications"."provenance" = 'clinician_verified' and "intake_verifications"."version" >= 1
      and ("intake_verifications"."decision" = 'confirmed' or "intake_verifications"."corrected_value" is not null) and ("intake_verifications"."corrected_value" is null or length(btrim("intake_verifications"."corrected_value")) between 1 and 500));--> statement-breakpoint

-- 2
-- The order of exam_cautions (0149). Internal.
CREATE FUNCTION public.intake_decision_latest(p_tenant uuid, p_fact uuid) RETURNS public.intake_verifications
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.* FROM public.intake_verifications x WHERE x.tenant_id = p_tenant AND x.fact_id = p_fact ORDER BY x.verified_at DESC, x.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_decision_latest(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The text of a fact in force before examination p_exam (NULL: over all examinations), for a signed one as at its own decision on the fact,
-- else its signature: the latest decision of another examination, else the BC's text. An allergy cleared there counts with the text that was cleared. Internal.
CREATE OR REPLACE FUNCTION public.intake_value_before(p_tenant uuid, p_fact uuid, p_exam uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((
    SELECT CASE WHEN f.kind = 'allergy' AND x.corrected_value = 'Tidak ada alergi' THEN x.cleared_value ELSE coalesce(x.corrected_value, f.value) END
      FROM public.intake_verifications x
     WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id AND x.examination_id IS DISTINCT FROM p_exam
       AND NOT (f.kind = 'allergy' AND x.corrected_value = 'Tidak ada alergi' AND x.cleared_value IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.examinations e
                         LEFT JOIN public.intake_verifications o ON o.tenant_id = e.tenant_id AND o.examination_id = e.id AND o.fact_id = f.id
                        WHERE e.tenant_id = p_tenant AND e.id = p_exam AND e.state = 'signed' AND x.verified_at > coalesce(o.verified_at, e.signed_at))
     ORDER BY x.verified_at DESC, x.id DESC LIMIT 1), f.value)
    FROM public.intake_facts f WHERE f.tenant_id = p_tenant AND f.id = p_fact
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_value_before(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- 3
CREATE OR REPLACE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.examinations := public.exam_draft(p_exam);
  i public.intakes;
  f public.intake_facts;
  w public.intake_verifications; -- this examination's own decision
  l public.intake_verifications; -- the decision in force
  v_value text := CASE WHEN p_decision = 'corrected' THEN btrim(p_value) END;
  v_decision text := p_decision;
  v_before text;
  v_now text;
  v_own boolean;
  v_own_cleared boolean;
  v_cleared text;
BEGIN
  IF coalesce(p_decision, '') NOT IN ('confirmed','corrected')
     OR p_decision = 'corrected' AND length(coalesce(v_value, '')) NOT BETWEEN 1 AND 500
     OR p_decision = 'confirmed' AND p_value IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: verification' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.intakes x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id;
  IF NOT FOUND OR i.state <> 'sent' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intake_not_sent' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO f FROM public.intake_facts x WHERE x.tenant_id = e.tenant_id AND x.id = p_fact;
  SELECT * INTO w FROM public.intake_verifications x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id AND x.fact_id = p_fact FOR UPDATE;
  l := public.intake_decision_latest(e.tenant_id, p_fact);
  v_own := w.id IS NOT NULL AND w.id = l.id;
  v_own_cleared := v_own AND f.kind = 'allergy' AND w.corrected_value IS NOT DISTINCT FROM 'Tidak ada alergi'; -- never NULL
  -- 0144 (review): also an allergy fact the patient's caution shows now (exam_cautions), when it comes from an earlier
  -- visit the BC did not mark "same as before"; otherwise the doctor could never correct or clear it. 0149: any of
  -- the shown facts, not only the first.
  -- 0190: also "confirmed" on an allergy this examination itself cleared, which undoes the clearing.
  IF f.id IS NULL OR NOT (p_decision = 'confirmed' AND v_own_cleared OR f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c WHERE c ->> 'fact_id' = f.id::text)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: fact not found' USING ERRCODE = 'P0002';
  END IF;
  v_before := public.intake_value_before(e.tenant_id, p_fact, e.id);
  v_now := coalesce(l.corrected_value, f.value);
  IF p_decision = 'confirmed' THEN
    -- Rule 108: "Benar" keeps the value the sheet shows (exam_sheet, exam_cautions).
    IF v_own AND NOT v_own_cleared THEN
      RETURN w.version; -- this doctor's own decision is the one shown
    END IF;
    -- Rule 109: the undo of this examination's own clearing, unless "no allergy" was the answer it started from.
    v_value := CASE WHEN v_own_cleared AND v_before <> 'Tidak ada alergi' THEN coalesce(w.cleared_value, v_before) ELSE v_before END;
    v_decision := CASE WHEN v_value = v_before THEN 'confirmed' ELSE 'corrected' END;
    v_value := CASE WHEN v_decision = 'corrected' OR v_value <> f.value THEN v_value END;
  ELSIF v_own AND w.decision = 'corrected' AND w.corrected_value = v_value THEN
    RETURN w.version;
  ELSIF f.kind = 'allergy' AND v_value = 'Tidak ada alergi' THEN
    v_cleared := CASE WHEN v_now = 'Tidak ada alergi' THEN v_before ELSE v_now END;
  END IF;
  IF w.id IS NOT NULL THEN
    UPDATE public.intake_verifications SET decision = v_decision, corrected_value = v_value, version = w.version + 1, cleared_value = v_cleared,
           verified_by = e.author_id, verified_at = clock_timestamp()
     WHERE tenant_id = w.tenant_id AND id = w.id RETURNING * INTO w;
  ELSE
    INSERT INTO public.intake_verifications (tenant_id, branch_id, examination_id, fact_id, decision, corrected_value, cleared_value, verified_by)
    VALUES (e.tenant_id, e.branch_id, e.id, p_fact, v_decision, v_value, v_cleared, e.author_id)
    RETURNING * INTO w;
  END IF;
  PERFORM public.exam_changed(e.branch_id, 'IntakeVerified', 'examination', e.id, 'intake_verified',
    jsonb_build_object('examination_id', e.id, 'fact_id', p_fact, 'decision', v_decision));
  RETURN w.version;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_verify(uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_verify(uuid, uuid, text, text) TO clinic_app;--> statement-breakpoint

-- 4
-- p_shown: the `shown` exam_sheet gave the fact: when the decision in force was made, else when the BC's intake was sent. A fact of another
-- patient is left to intake_verify, which does not find it.
CREATE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text, p_shown timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft(p_exam);
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.intake_facts f JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
              WHERE f.tenant_id = e.tenant_id AND f.id = p_fact
                AND f.patient_id = ANY (public.patient_cluster(e.tenant_id, public.patient_canonical(e.tenant_id, e.patient_id)))
                AND coalesce((public.intake_decision_latest(f.tenant_id, f.id)).verified_at, i.sent_at) <> p_shown) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  RETURN public.intake_verify(p_exam, p_fact, p_decision, p_value);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_verify(uuid, uuid, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_verify(uuid, uuid, text, text, timestamptz) TO clinic_app;--> statement-breakpoint

-- 5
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
              'intake', v.intake, 'doctor', v.doctor),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    -- 0206: with the version of each (shown), which the verification form posts back.
    'cautions', coalesce((SELECT jsonb_agg(x.c || jsonb_build_object('shown', coalesce(x.c -> 'verified_at', x.c -> 'sent_at')) ORDER BY x.n)
                            FROM jsonb_array_elements(public.exam_cautions(v.tenant_id, pt.id)) WITH ORDINALITY x(c, n)), '[]'::jsonb),
    -- 0190: allergies this draft examination cleared that no other row of the sheet still shows, with the value an undo puts back.
    -- 0206: only while that clearing is the latest decision on the fact (another branch may have put it back since).
    'cleared_allergies', coalesce((
      SELECT jsonb_agg(jsonb_build_object('fact_id', y.id, 'value', y.value, 'shown', y.verified_at) ORDER BY y.verified_at, y.id)
        FROM (SELECT f.id, w.verified_at, coalesce(w.cleared_value, public.intake_value_before(w.tenant_id, f.id, e.id)) AS value
                FROM public.intake_verifications w JOIN public.intake_facts f ON f.tenant_id = w.tenant_id AND f.id = w.fact_id
               WHERE w.tenant_id = e.tenant_id AND w.examination_id = e.id AND e.state = 'draft' AND f.kind = 'allergy'
                 AND w.id = (public.intake_decision_latest(w.tenant_id, f.id)).id
                 AND w.corrected_value = 'Tidak ada alergi' AND f.intake_id <> i.id AND NOT f.id = ANY (i.reviewed_prior)) y
       WHERE y.value <> 'Tidak ada alergi'), '[]'::jsonb),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'sent_at', i.sent_at, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id),
              'facts', coalesce((
                SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'provenance', f.provenance, 'prior', f.intake_id <> i.id,
                         -- A confirmation shows the text it confirms (a bare one, also from before 0206: the BC's).
                         'value', coalesce((SELECT coalesce(w.corrected_value, f.value) FROM public.intake_verifications w
                                             WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id AND w.decision = 'confirmed'
                                               AND (e.state = 'signed' OR w.id = (public.intake_decision_latest(f.tenant_id, f.id)).id)),
                                           public.intake_value_before(f.tenant_id, f.id, e.id)),
                         'shown', coalesce((public.intake_decision_latest(f.tenant_id, f.id)).verified_at, (SELECT s.sent_at FROM public.intakes s WHERE s.tenant_id = f.tenant_id AND s.id = f.intake_id)),
                         'verification', (SELECT jsonb_build_object('decision', w.decision, 'corrected_value', w.corrected_value, 'version', w.version,
                                                   'verified_at', w.verified_at, 'provenance', w.provenance)
                                            FROM public.intake_verifications w WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id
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
              'updated_at', e.updated_at, 'signed_at', e.signed_at, 'signed_as', e.signed_as, 'version', rv.version, 'content_hash', rv.content_hash,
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
REVOKE ALL ON FUNCTION public.exam_sheet(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_sheet(uuid) TO clinic_app;
