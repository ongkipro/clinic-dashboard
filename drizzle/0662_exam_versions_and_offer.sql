-- 0662_exam_versions_and_offer: exam & intake optimistic version checks (1a, 1b),
-- branch offer and stopped stock checks on plan_items (12), and earlier visits reader (22).
-- Expand-only: existing overloads stay intact while the previous image is serving.

-- M1 (Row 1a): version-checked overload of exam_save; returns the stored updated_at inside jsonb (microseconds kept).
CREATE FUNCTION public.exam_save(p_exam uuid, p jsonb, p_shown timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  v_at timestamptz;
BEGIN
  IF e.updated_at IS DISTINCT FROM p_shown THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  PERFORM public.exam_save(p_exam, p);
  SELECT x.updated_at INTO v_at FROM public.examinations x WHERE x.tenant_id = e.tenant_id AND x.id = e.id;
  RETURN to_jsonb(v_at);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_save(uuid, jsonb, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_save(uuid, jsonb, timestamptz) TO clinic_app;
--> statement-breakpoint

-- M2 (Row 1b): intake_save(uuid, jsonb), newest body 0218:389; allows {kind, value: null} to remove a draft fact and its reviewed_prior mark.
CREATE OR REPLACE FUNCTION public.intake_save(p_intake uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.intake_draft(p_intake);
  a record := x.a;
  i public.intakes := x.i;
  v_keys text;
  v_code text;
  f jsonb;
  h public.intake_facts;
  v_kind text;
  v_value text;
  v_reviewed uuid[] := '{}';
  v_seen text[] := '{}';
  o jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: intake' USING ERRCODE = '22023';
  END IF;
  -- Every key at every depth, lower-case, for the refusal classes (PR-9, CLIN-003).
  SELECT string_agg(lower(k), ' ') INTO v_keys FROM (
    WITH RECURSIVE walk(val) AS (
      SELECT p UNION ALL
      SELECT c.v FROM walk w CROSS JOIN LATERAL (
        SELECT e.value AS v FROM jsonb_each(CASE WHEN jsonb_typeof(w.val) = 'object' THEN w.val ELSE '{}' END) e
        UNION ALL
        SELECT e.value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.val) = 'array' THEN w.val ELSE '[]' END) e) c)
    SELECT k.key AS k FROM walk w CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(w.val) = 'object' THEN w.val ELSE '{}' END) k(key)) keys;
  v_code := CASE
    WHEN v_keys ~ '(score|grade|fitzpatrick|skin_type|tipe_kulit|nilai|skor|derajat|level|rating)' OR jsonb_typeof(p -> 'observation') = 'object' AND EXISTS (
           SELECT 1 FROM jsonb_each(p -> 'observation') e WHERE jsonb_typeof(e.value) = 'number')
         OR jsonb_typeof(p #> '{observation,chips}') = 'array' AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(p #> '{observation,chips}') c WHERE jsonb_typeof(c) <> 'string') THEN 'score_field'
    WHEN v_keys ~ '(diagnos|icd|assessment|kesimpulan)' THEN 'diagnosis_forbidden'
    WHEN v_keys ~ '(sign|ttd|tanda_tangan|verified|verifikasi)' THEN 'sign_forbidden'
  END;
  IF v_code IS NOT NULL THEN
    PERFORM public.audit_append('access_denied', 'intake', i.id, 'denied', v_code);
    RETURN jsonb_build_object('ok', false, 'code', v_code);
  END IF;
  -- The allowlist: top level and each part.
  IF p - 'complaint' - 'facts' - 'observation' <> '{}'::jsonb
     OR p ? 'complaint' AND jsonb_typeof(p -> 'complaint') NOT IN ('string','null')
     OR p ? 'complaint' AND jsonb_typeof(p -> 'complaint') = 'string' AND length(btrim(p ->> 'complaint')) NOT BETWEEN 3 AND 1000
     OR p ? 'facts' AND jsonb_typeof(p -> 'facts') <> 'array'
     OR p ? 'observation' AND jsonb_typeof(p -> 'observation') NOT IN ('object','null')
     OR jsonb_typeof(p -> 'observation') = 'object' AND ((p -> 'observation') - 'chips' - 'note' <> '{}'::jsonb
        OR jsonb_typeof(p #> '{observation,chips}') IS DISTINCT FROM 'array'
        OR (p #> '{observation,note}') IS NOT NULL AND jsonb_typeof(p #> '{observation,note}') NOT IN ('string','null')
        OR length(btrim(coalesce(p #>> '{observation,note}', ''))) > 1000
        OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p #> '{observation,chips}') c WHERE c NOT IN ('kering','berminyak','kombinasi','kemerahan','jerawat_aktif','bekas_jerawat','flek','pori_besar','garis_halus','sensitif','iritasi','lainnya'))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: intake' USING ERRCODE = '22023';
  END IF;
  IF p ? 'complaint' THEN
    UPDATE public.intakes SET complaint = NULLIF(btrim(coalesce(p ->> 'complaint', '')), ''), updated_at = clock_timestamp()
     WHERE tenant_id = i.tenant_id AND id = i.id;
  END IF;
  IF p ? 'facts' THEN
    FOR f IN SELECT * FROM jsonb_array_elements(p -> 'facts') LOOP
      IF jsonb_typeof(f) <> 'object' OR f - 'kind' - 'value' - 'same_as' <> '{}'::jsonb OR coalesce(f ->> 'kind', '') NOT IN ('allergy','medication','pregnancy','condition','skincare','prior_treatment','note','change')
         OR (f ? 'value') = (f ? 'same_as')
         OR f ? 'value' AND jsonb_typeof(f -> 'value') <> 'null' AND (jsonb_typeof(f -> 'value') <> 'string' OR length(btrim(f ->> 'value')) NOT BETWEEN 1 AND 500)
         OR (f ->> 'kind') = ANY (v_seen) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: fact' USING ERRCODE = '22023';
      END IF;
      v_kind := f ->> 'kind';
      v_seen := v_seen || v_kind;
      IF f ? 'value' AND jsonb_typeof(f -> 'value') = 'null' THEN
        DELETE FROM public.intake_facts WHERE tenant_id = i.tenant_id AND intake_id = i.id AND kind = v_kind;
        CONTINUE;
      END IF;
      SELECT * INTO h FROM public.intake_history(i.tenant_id, i.patient_id, i.id) hh WHERE hh.kind = v_kind AND v_kind <> 'change'; -- what changed is asked anew at every visit
      IF f ? 'same_as' THEN
        IF h.id IS NULL OR (f ->> 'same_as') IS DISTINCT FROM h.id::text THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: same_as' USING ERRCODE = '22023';
        END IF;
        v_value := NULL;
      ELSE
        v_value := btrim(f ->> 'value');
      END IF;
      -- Replace the draft's fact of this kind; an unchanged answer adds none (CLIN-001).
      DELETE FROM public.intake_facts WHERE tenant_id = i.tenant_id AND intake_id = i.id AND kind = v_kind;
      -- 0218: "the same" is the value in force. After a doctor's correction or clearing the old words are a new answer, and so is "no allergy".
      IF v_value IS NULL OR h.id IS NOT NULL AND v_value = coalesce((public.intake_decision_latest(h.tenant_id, h.id)).corrected_value, h.value)
           AND NOT (h.kind = 'allergy' AND v_value = 'Tidak ada alergi' AND h.value <> v_value) THEN
        v_reviewed := v_reviewed || h.id;
      ELSE
        INSERT INTO public.intake_facts (tenant_id, branch_id, intake_id, patient_id, kind, value, prior_fact_id, author_id)
        VALUES (i.tenant_id, i.branch_id, i.id, i.patient_id, v_kind, v_value, h.id, a.staff_id);
      END IF;
    END LOOP;
    -- reviewed_prior: the history facts answered "same" now, plus earlier ones of kinds not sent in this save.
    UPDATE public.intakes SET reviewed_prior = ARRAY(
             SELECT DISTINCT r FROM unnest(i.reviewed_prior || v_reviewed) r
              WHERE r = ANY (v_reviewed) OR NOT EXISTS (
                SELECT 1 FROM public.intake_facts hf WHERE hf.tenant_id = i.tenant_id AND hf.id = r AND hf.kind = ANY (v_seen))
              ORDER BY r),
           updated_at = clock_timestamp()
     WHERE tenant_id = i.tenant_id AND id = i.id;
  END IF;
  IF p ? 'observation' THEN
    DELETE FROM public.skin_observations WHERE tenant_id = i.tenant_id AND intake_id = i.id;
    o := p -> 'observation';
    IF jsonb_typeof(o) = 'object' AND (jsonb_array_length(o -> 'chips') > 0 OR length(btrim(coalesce(o ->> 'note', ''))) > 0) THEN
      INSERT INTO public.skin_observations (tenant_id, branch_id, intake_id, chips, note, author_id)
      VALUES (i.tenant_id, i.branch_id, i.id, ARRAY(SELECT DISTINCT c FROM jsonb_array_elements_text(o -> 'chips') c ORDER BY c),
              NULLIF(btrim(coalesce(o ->> 'note', '')), ''), a.staff_id);
    END IF;
  END IF;
  PERFORM public.audit_append('settings_change', 'intake', i.id, 'success', 'intake_saved');
  RETURN jsonb_build_object('ok', true);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_save(uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_save(uuid, jsonb) TO clinic_app;
--> statement-breakpoint

-- M3 (Row 1b): version-checked overload of intake_save that also sets goals and returns updated_at inside jsonb.
CREATE FUNCTION public.intake_save(p_intake uuid, p jsonb, p_goals jsonb, p_shown timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.intake_draft(p_intake);
  i public.intakes := x.i;
  r jsonb;
  v_at timestamptz;
BEGIN
  IF i.updated_at IS DISTINCT FROM p_shown THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  r := public.intake_save(p_intake, p);
  IF NOT coalesce((r ->> 'ok')::boolean, false) THEN
    RETURN r;
  END IF;
  PERFORM public.intake_goals_set(p_intake, p_goals);
  SELECT k.updated_at INTO v_at FROM public.intakes k WHERE k.tenant_id = i.tenant_id AND k.id = i.id;
  RETURN jsonb_build_object('ok', true, 'version', v_at);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_save(uuid, jsonb, jsonb, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_save(uuid, jsonb, jsonb, timestamptz) TO clinic_app;
--> statement-breakpoint

-- M4 (Row 1b): intake_open (newest body 0156:138) gives created_at and updated_at the same now();
-- pendampingan_visit (newest body 0368:386) exposes version and saved on the intake object.
CREATE OR REPLACE FUNCTION public.intake_open(p_visit uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.intake_actor_visit(p_visit);
  a record := x.a;
  v public.visits := x.v;
  i public.intakes;
BEGIN
  -- HYG-AUDIT-22: the visit row first (the lock selection_confirm holds), then the intake: a doctor's confirmation of a
  -- visit without a BC and this open serialise, and each sees the other's committed row.
  SELECT * INTO v FROM public.visits w WHERE w.tenant_id = a.tenant_id AND w.id = v.id FOR UPDATE;
  SELECT * INTO i FROM public.intakes WHERE tenant_id = a.tenant_id AND visit_id = v.id;
  IF FOUND THEN
    RETURN i.id;
  END IF;
  INSERT INTO public.intakes (tenant_id, branch_id, visit_id, patient_id, author_id, author_role, created_at, updated_at)
  VALUES (a.tenant_id, v.branch_id, v.id, public.patient_canonical(a.tenant_id, v.patient_id), a.staff_id, 'bc', now(), now())
  RETURNING * INTO i;
  IF v.intake = 'not_started' THEN
    UPDATE public.visits SET intake = 'in_progress' WHERE tenant_id = v.tenant_id AND id = v.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'intake', i.id, 'success', 'intake_opened');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (i.branch_id, 'IntakeOpened', 'intake', i.id, jsonb_build_object('intake_id', i.id, 'visit_id', i.visit_id, 'branch_id', i.branch_id));
  RETURN i.id;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_open(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_open(uuid) TO clinic_app;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.pendampingan_visit(p_visit uuid)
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
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('bc','doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO i FROM public.intakes WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  PERFORM public.audit_append('clinical_read', 'intake', coalesce(i.id, v.id), 'success', 'intake_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
              'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'payment', v.payment,
              -- 0218: the category of the booked service (null: a walk-in), which chooses the safety questions (rule 126).
              'service_category', (SELECT cv.category FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                                    WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id))
                                    ORDER BY (cv.category = 'facial'), (ap.id = v.appointment_id) DESC, ap.id LIMIT 1)), -- 0368: a facial asks less, so another booked service decides
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'sent_at', i.sent_at, 'version', i.updated_at, 'saved', i.updated_at <> i.created_at, 'reviewed_prior', to_jsonb(i.reviewed_prior),
              'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'value', f.value, 'provenance', f.provenance, 'prior_fact_id', f.prior_fact_id,
                                                    'current_value', coalesce(l.corrected_value, f.value), 'verified_at', l.verified_at) ORDER BY f.kind)
                                   FROM public.intake_facts f CROSS JOIN LATERAL public.intake_decision_latest(f.tenant_id, f.id) l WHERE f.tenant_id = i.tenant_id AND f.intake_id = i.id), '[]'::jsonb),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id)) END,
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'value', h.value, 'provenance', h.provenance,
               'sent_at', (SELECT ii.sent_at FROM public.intakes ii WHERE ii.tenant_id = h.tenant_id AND ii.id = h.intake_id),
               -- 0209: the value in force (a doctor's correction or clearing, else the BC's own) and when a doctor last decided on it.
               'current_value', coalesce(l.corrected_value, h.value), 'verified_at', l.verified_at) ORDER BY h.kind)
        FROM public.intake_history(v.tenant_id, v.patient_id, i.id) h
        CROSS JOIN LATERAL public.intake_decision_latest(h.tenant_id, h.id) l), '[]'::jsonb),
    'visits_before', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', ii.visit_id, 'sent_at', ii.sent_at, 'complaint', ii.complaint) ORDER BY ii.sent_at DESC)
        FROM (SELECT * FROM public.intakes ii WHERE ii.tenant_id = v.tenant_id AND ii.state = 'sent' AND ii.id IS DISTINCT FROM i.id
                 AND ii.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id)) ORDER BY ii.sent_at DESC LIMIT 5) ii), '[]'::jsonb));
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pendampingan_visit(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pendampingan_visit(uuid) TO clinic_app;
--> statement-breakpoint

-- M5a (Row 12): whether a service is outside this branch's offered list or a product/material is stopped in Stok.
CREATE FUNCTION public.catalog_item_off(p_tenant uuid, p_branch uuid, p_item uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN ci.kind = 'service'
         AND p_branch IS NOT NULL
         AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch)
         AND NOT EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch AND bs.item_id = ci.id)
      THEN 'service_not_here'
    WHEN ci.kind IN ('product', 'material')
         AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = p_tenant AND si.catalog_item_id = ci.id AND NOT si.active)
      THEN 'item_stopped'
    ELSE NULL
  END
  FROM public.catalog_items ci
  WHERE ci.tenant_id = p_tenant AND ci.id = p_item
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_item_off(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint

-- M5b (Row 12): refuse inserting an unavailable service or stopped product/material into plan_items.
-- Branch comes from clinical_requests (letting kind = 'plan_change' through) or from examinations.
CREATE FUNCTION public.plan_items_offer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_branch uuid;
  v_req_kind text;
  v_item uuid;
  v_why text;
BEGIN
  IF NEW.request_id IS NOT NULL THEN
    SELECT q.branch_id, q.kind INTO v_branch, v_req_kind
      FROM public.clinical_requests q
     WHERE q.tenant_id = NEW.tenant_id AND q.id = NEW.request_id;
    IF v_req_kind = 'plan_change' THEN
      RETURN NEW;
    END IF;
  ELSE
    SELECT e.branch_id INTO v_branch
      FROM public.examinations e
     WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.examination_id;
  END IF;
  SELECT cv.item_id INTO v_item
    FROM public.catalog_versions cv
   WHERE cv.tenant_id = NEW.tenant_id AND cv.id = NEW.catalog_version_id;
  v_why := public.catalog_item_off(NEW.tenant_id, v_branch, v_item);
  IF v_why IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_why USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_items_offer() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER plan_items_offer BEFORE INSERT ON public.plan_items FOR EACH ROW EXECUTE FUNCTION public.plan_items_offer();
--> statement-breakpoint
ALTER TABLE public.plan_items ENABLE ALWAYS TRIGGER plan_items_offer;
--> statement-breakpoint

-- M5c (Row 12): reader of items off at the active branch (services not in branch_services, stopped stock items).
CREATE FUNCTION public.catalog_off_here() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF a.role NOT IN ('doctor', 'facility_head', 'bc', 'nurse', 'therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only clinical staff read branch availability' USING ERRCODE = '42501';
  END IF;
  IF a.branch_id IS NULL OR NOT public.app_branch_allowed(a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('item_id', x.id, 'why', x.why) ORDER BY x.id)
      FROM (
        SELECT ci.id, public.catalog_item_off(a.tenant_id, a.branch_id, ci.id) AS why
          FROM public.catalog_items ci
         WHERE ci.tenant_id = a.tenant_id AND ci.kind IN ('service', 'product', 'material')
      ) x
     WHERE x.why IS NOT NULL
  ), '[]'::jsonb);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_off_here() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.catalog_off_here() TO clinic_app;
--> statement-breakpoint

-- M6 (Row 22): paginated earlier visits for the examination sheet (5 initially, 20 when paging with p_last).
CREATE FUNCTION public.exam_earlier(p_visit uuid, p_last uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  l public.visits;
  v_cluster uuid[];
  v_lim integer := CASE WHEN p_last IS NULL THEN 5 ELSE 20 END;
  v_out jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id
     OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_cluster := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  IF p_last IS NOT NULL THEN
    SELECT * INTO l FROM public.visits x WHERE x.tenant_id = v.tenant_id AND x.id = p_last AND x.patient_id = ANY (v_cluster);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public.audit_append('clinical_read', 'visit', p_visit, 'success', 'earlier_visits_viewed');
  END IF;
  WITH rows AS (
    SELECT pv.id AS visit_id, pv.checked_in_at, br.name AS branch_name, (pv.branch_id = v.branch_id) AS here,
           pi.complaint,
           CASE WHEN pe.state = 'signed' THEN (public.record_current(pe.tenant_id, pe.id)).content ->> 'assessment' ELSE pe.assessment END AS assessment,
           CASE WHEN pe.state = 'signed' THEN ARRAY(SELECT jsonb_array_elements_text((public.record_current(pe.tenant_id, pe.id)).content -> 'icd10_codes'))
                ELSE pe.icd10_codes END AS icd10_codes,
           pa.display_name AS author_name,
           pe.state AS exam_state,
           coalesce(ARRAY(
             SELECT DISTINCT cv.name
               FROM public.treatment_executions te
               JOIN public.plan_items ti ON ti.tenant_id = te.tenant_id AND ti.id = te.plan_item_id
               JOIN public.catalog_versions cv ON cv.tenant_id = ti.tenant_id AND cv.id = ti.catalog_version_id
              WHERE te.tenant_id = pv.tenant_id AND te.visit_id = pv.id AND te.state = 'finished'
              ORDER BY cv.name
           ), '{}'::text[]) AS treatments
      FROM public.visits pv
      JOIN public.branches br ON br.tenant_id = pv.tenant_id AND br.id = pv.branch_id
      LEFT JOIN public.intakes pi ON pi.tenant_id = pv.tenant_id AND pi.visit_id = pv.id AND pi.state = 'sent'
      LEFT JOIN public.examinations pe ON pe.tenant_id = pv.tenant_id AND pe.visit_id = pv.id
      LEFT JOIN public.staff pa ON pa.tenant_id = pe.tenant_id AND pa.id = pe.author_id
     WHERE pv.tenant_id = v.tenant_id
       AND (pv.checked_in_at, pv.id) < (v.checked_in_at, v.id)
       AND (p_last IS NULL OR (pv.checked_in_at, pv.id) < (l.checked_in_at, l.id))
       AND pv.patient_id = ANY (v_cluster)
       AND (pi.id IS NOT NULL OR pe.id IS NOT NULL
            OR EXISTS (SELECT 1 FROM public.treatment_executions te WHERE te.tenant_id = pv.tenant_id AND te.visit_id = pv.id AND te.state = 'finished'))
     ORDER BY pv.checked_in_at DESC, pv.id DESC
     LIMIT v_lim + 1
  ),
  numbered AS (SELECT *, row_number() OVER (ORDER BY checked_in_at DESC, visit_id DESC) AS rn FROM rows)
  SELECT jsonb_build_object(
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'visit_id', n.visit_id, 'checked_in_at', n.checked_in_at, 'branch_name', n.branch_name, 'here', n.here,
        'complaint', n.complaint, 'assessment', n.assessment, 'icd10_codes', to_jsonb(n.icd10_codes),
        'author_name', n.author_name, 'exam_state', n.exam_state, 'treatments', to_jsonb(n.treatments)
      ) ORDER BY n.rn)
      FROM numbered n WHERE n.rn <= v_lim), '[]'::jsonb),
    'more', EXISTS (SELECT 1 FROM numbered n WHERE n.rn > v_lim)
  ) INTO v_out;
  RETURN v_out;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_earlier(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_earlier(uuid, uuid) TO clinic_app;
