-- 0509_point_patterns: wclini (CF-6, PR-10, CLIN-004). Expand only; no point, plan or note is rewritten.
-- Many points of a plan in one save (marks_save), and named patterns of points: names and places, never a dose or a product (point_patterns). New drawings: neck and
-- back of the body. New unit: helai (threads), wherever a dose of a point, a plan item, a consent item or a request has a unit.
-- Replaced from their last bodies, only the two lists longer: mark_set, plan_item_add, clinical_request_create, treatment_points_save.
-- Rollback: the older image cannot name the new drawings and the new unit; restore forward after such a point was signed.
DO $$
DECLARE
  c record;
  v_n integer := 0;
BEGIN
  FOR c IN SELECT k.conrelid::regclass AS tbl, k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k
            WHERE k.contype = 'c' AND k.connamespace = 'public'::regnamespace AND k.conname IN
              ('face_map_marks_point_check','face_map_marks_dose_check','plan_items_check','procedure_consent_items_check','clinical_requests_kind_check') LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', c.tbl, c.conname,
      replace(replace(c.def, '''cm2''::text]', '''cm2''::text, ''helai''::text]'), '''face_right''::text, ''body''::text]', '''face_right''::text, ''body''::text, ''neck''::text, ''body_back''::text]'));
    v_n := v_n + 1;
  END LOOP;
  IF v_n <> 5 OR (SELECT count(*) FROM pg_constraint k WHERE k.connamespace = 'public'::regnamespace AND pg_get_constraintdef(k.oid) ~ '''(helai|body_back)''') <> 5 THEN
    RAISE EXCEPTION 'five checks expected, % found', v_n;
  END IF;
END
$$;--> statement-breakpoint
-- One place on a drawing: which drawing, where, its name; nothing else.
CREATE FUNCTION public.point_place_ok(q jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(q) IS DISTINCT FROM 'object' THEN false ELSE coalesce(q - 'template' - 'x' - 'y' - 'label' = '{}'::jsonb
    AND q ->> 'template' IN ('face_front','face_left','face_right','body','neck','body_back')
    AND jsonb_typeof(q -> 'x') = 'number' AND (q ->> 'x') ~ '^([0-9]{1,3}|1000)$' AND jsonb_typeof(q -> 'y') = 'number' AND (q ->> 'y') ~ '^([0-9]{1,3}|1000)$'
    AND jsonb_typeof(q -> 'label') = 'string' AND length(btrim(q ->> 'label')) BETWEEN 1 AND 120, false) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.point_place_ok(jsonb) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.mark_set(p_exam uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  v_id uuid;
  v_version uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'template' - 'layer' - 'x' - 'y' - 'label' - 'catalog_version_id' - 'dose_micro' - 'dose_unit' <> '{}'::jsonb
     OR coalesce(p ->> 'template', '') NOT IN ('face_front','face_left','face_right','body','neck','body_back')
     OR coalesce(p ->> 'layer', '') NOT IN ('keluhan','pemeriksaan','tindakan')
     OR jsonb_typeof(p -> 'x') IS DISTINCT FROM 'number' OR (p ->> 'x') !~ '^[0-9]{1,4}$'
     OR jsonb_typeof(p -> 'y') IS DISTINCT FROM 'number' OR (p ->> 'y') !~ '^[0-9]{1,4}$'
     OR jsonb_typeof(p -> 'label') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'label')) NOT BETWEEN 1 AND 120
     OR (p ->> 'layer' = 'tindakan') <> (p ? 'dose_micro' AND p ? 'dose_unit')
     OR (p ? 'dose_micro') <> (p ? 'dose_unit')
     OR p ? 'dose_micro' AND (jsonb_typeof(p -> 'dose_micro') <> 'number' OR (p ->> 'dose_micro') !~ '^[0-9]{1,10}$')
     OR p ? 'dose_unit' AND coalesce(p ->> 'dose_unit', '') NOT IN ('unit','ml','mg','cm2','helai')
     OR p ? 'catalog_version_id' AND (p ->> 'layer' <> 'tindakan'
          OR coalesce(p ->> 'catalog_version_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mark' USING ERRCODE = '22023';
  END IF;
  v_version := (p ->> 'catalog_version_id')::uuid;
  IF v_version IS NOT NULL THEN
    PERFORM public.exam_version(e.tenant_id, v_version, ARRAY['service','product','material']);
  END IF;
  -- the CHECKs (0–1000, 1–10⁹) refuse out-of-range values as 23514; map them to invalid input
  BEGIN
    INSERT INTO public.face_map_marks (tenant_id, branch_id, examination_id, template, layer, x, y, label, catalog_version_id, dose_micro, dose_unit)
    VALUES (e.tenant_id, e.branch_id, e.id, p ->> 'template', p ->> 'layer', (p ->> 'x')::integer, (p ->> 'y')::integer, btrim(p ->> 'label'),
            v_version, (p ->> 'dose_micro')::bigint, p ->> 'dose_unit')
    RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mark' USING ERRCODE = '22023';
  END;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'mark_set', '{}'::jsonb);
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.plan_item_add(p_exam uuid, p_plan uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft(p_exam);
  c public.care_plans := public.exam_plan(e, p_plan);
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'stage' - 'catalog_version_id' - 'qty' - 'dose_micro' - 'dose_unit' - 'note' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'stage') IS DISTINCT FROM 'number' OR (p ->> 'stage') !~ '^[0-9]{1,2}$'
     OR jsonb_typeof(p -> 'qty') IS DISTINCT FROM 'number' OR (p ->> 'qty') !~ '^[0-9]{1,4}$'
     OR coalesce(p ->> 'catalog_version_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR (p ? 'dose_micro') <> (p ? 'dose_unit')
     OR p ? 'dose_micro' AND (jsonb_typeof(p -> 'dose_micro') <> 'number' OR (p ->> 'dose_micro') !~ '^[0-9]{1,10}$')
     OR p ? 'dose_unit' AND coalesce(p ->> 'dose_unit', '') NOT IN ('unit','ml','mg','cm2','helai')
     OR p ? 'note' AND (jsonb_typeof(p -> 'note') <> 'string' OR length(btrim(p ->> 'note')) NOT BETWEEN 1 AND 500) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: plan_item' USING ERRCODE = '22023';
  END IF;
  PERFORM public.exam_version(e.tenant_id, (p ->> 'catalog_version_id')::uuid, ARRAY['service','product','package']);
  BEGIN
    INSERT INTO public.plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty, dose_micro, dose_unit, note)
    VALUES (e.tenant_id, c.branch_id, c.id, e.id, (p ->> 'stage')::integer, (p ->> 'catalog_version_id')::uuid, (p ->> 'qty')::integer,
            (p ->> 'dose_micro')::bigint, p ->> 'dose_unit', btrim(p ->> 'note'))
    RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: plan_item' USING ERRCODE = '22023';
  END;
  PERFORM public.exam_changed(e.branch_id, 'CarePlanUpdated', 'care_plan', c.id, 'plan_item_added',
    jsonb_build_object('plan_id', c.id, 'examination_id', e.id, 'item_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.clinical_request_create(p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.request_actor(ARRAY['bc','doctor','nurse','therapist']);
  v public.visits;
  e public.examinations;
  c public.care_plans;
  t public.plan_items;
  v_kind text := p ->> 'kind';
  v_ver uuid;
  v_stage integer;
  v_qty integer;
  v_dose bigint;
  v_unit text;
  v_id uuid;
  v_event uuid;
  r text;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'kind' - 'plan_id' - 'catalog_version_id' - 'stage' - 'qty' - 'target_item_id' - 'dose_micro' - 'dose_unit' - 'reason' <> '{}'::jsonb
     OR coalesce(v_kind, '') NOT IN ('addition','plan_change','substitution')
     OR coalesce(p ->> 'plan_id', '') !~ uuid_re OR coalesce(p ->> 'catalog_version_id', '') !~ uuid_re
     OR (v_kind = 'addition') = (p ? 'target_item_id') OR p ? 'target_item_id' AND coalesce(p ->> 'target_item_id', '') !~ uuid_re
     OR jsonb_typeof(p -> 'stage') IS DISTINCT FROM 'number' OR (p ->> 'stage') !~ '^[0-9]{1,2}$'
     OR jsonb_typeof(p -> 'qty') IS DISTINCT FROM 'number' OR (p ->> 'qty') !~ '^[0-9]{1,4}$'
     OR (p ? 'dose_micro') <> (p ? 'dose_unit')
     OR p ? 'dose_micro' AND (jsonb_typeof(p -> 'dose_micro') <> 'number' OR (p ->> 'dose_micro') !~ '^[0-9]{1,10}$')
     OR p ? 'dose_unit' AND coalesce(p ->> 'dose_unit', '') NOT IN ('unit','ml','mg','cm2','helai')
     OR jsonb_typeof(p -> 'reason') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'reason')) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'bc' AND p ? 'dose_micro' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: bc_may_not_set_dose' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit FOR UPDATE;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_examination' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO c FROM public.care_plans x WHERE x.tenant_id = v.tenant_id AND x.id = (p ->> 'plan_id')::uuid FOR UPDATE;
  IF NOT FOUND OR NOT c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: plan not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.state <> 'active' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_closed' USING ERRCODE = '55000';
  END IF;
  v_ver := (p ->> 'catalog_version_id')::uuid;
  v_stage := (p ->> 'stage')::integer;
  v_qty := (p ->> 'qty')::integer;
  v_dose := (p ->> 'dose_micro')::bigint;
  v_unit := p ->> 'dose_unit';
  IF v_kind <> 'addition' THEN
    SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = c.tenant_id AND x.id = (p ->> 'target_item_id')::uuid FOR UPDATE;
    IF NOT FOUND OR t.plan_id <> c.id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: plan item not found' USING ERRCODE = 'P0002';
    END IF;
    IF t.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_removed' USING ERRCODE = '55000';
    END IF;
    -- 0190 (DEC-074 (1)): treated, or being treated, on this visit.
    IF EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = t.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_started' USING ERRCODE = '55000';
    END IF;
    IF v_kind = 'plan_change' THEN
      IF v_ver <> t.catalog_version_id THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: version_changed' USING ERRCODE = '22023';
      END IF;
      IF a.role = 'bc' THEN
        v_dose := t.dose_micro;
        v_unit := t.dose_unit;
      END IF;
      IF v_stage = t.stage AND v_qty = t.qty AND v_dose IS NOT DISTINCT FROM t.dose_micro AND v_unit IS NOT DISTINCT FROM t.dose_unit THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
      END IF;
    ELSIF v_ver = t.catalog_version_id THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: same_item' USING ERRCODE = '22023';
    END IF;
  END IF;
  PERFORM public.exam_version(v.tenant_id, v_ver, ARRAY['service','product','package']);
  BEGIN
    INSERT INTO public.clinical_requests (tenant_id, branch_id, visit_id, patient_id, examination_id, plan_id, kind, target_item_id, catalog_version_id,
                                          stage, qty, dose_micro, dose_unit, reason, requested_by, requested_as)
    VALUES (v.tenant_id, v.branch_id, v.id, public.patient_canonical(v.tenant_id, v.patient_id), e.id, c.id, v_kind, t.id, v_ver,
            v_stage, v_qty, v_dose, v_unit, btrim(p ->> 'reason'), a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_request_pending' USING ERRCODE = '55000';
    WHEN check_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: request' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'clinical_request', v_id, 'success', 'clinical_request_created');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ClinicalRequestCreated', 'clinical_request', v_id,
          jsonb_build_object('request_id', v_id, 'visit_id', v.id, 'plan_id', c.id, 'branch_id', v.branch_id, 'kind', v_kind))
  RETURNING id INTO v_event;
  FOREACH r IN ARRAY ARRAY['doctor','facility_head'] LOOP
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id, raised_by)
    VALUES (v.tenant_id, 'clinical_request_pending', r, v.branch_id, 'clinical_request', v_id, v_event, a.staff_id);
  END LOOP;
  RETURN v_id;
END
$function$;--> statement-breakpoint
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
  ELSIF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM e.assisting_staff_id AND a.staff_id IS DISTINCT FROM e.finished_by THEN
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
-- The points of the treatment on the draft, all at once: added, altered and dropped in one save. "seen" names the points the screen showed, so a point another
-- window wrote in between is never dropped unseen. The other layers stay.
CREATE FUNCTION public.marks_save(p_exam uuid, p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  q jsonb;
  v_version uuid;
  v_had uuid[]; -- products that stood in the draft: one that left the catalog meanwhile may stay on its point
  v_now text[];
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'seen' - 'points' <> '{}'::jsonb OR jsonb_typeof(p -> 'seen') IS DISTINCT FROM 'array' OR jsonb_typeof(p -> 'points') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: points' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p -> 'points') > 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: too_many_points' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(array_agg(k.id::text ORDER BY k.id::text), '{}'), coalesce(array_agg(DISTINCT k.catalog_version_id) FILTER (WHERE k.catalog_version_id IS NOT NULL), '{}') INTO v_now, v_had
    FROM public.face_map_marks k WHERE k.tenant_id = e.tenant_id AND k.examination_id = e.id AND k.layer = 'tindakan';
  IF v_now IS DISTINCT FROM ARRAY(SELECT s FROM jsonb_array_elements_text(p -> 'seen') s ORDER BY s) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_changed' USING ERRCODE = '55000';
  END IF;
  IF jsonb_array_length(p -> 'points') = 0 AND cardinality(v_now) = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: points' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.face_map_marks k WHERE k.tenant_id = e.tenant_id AND k.examination_id = e.id AND k.layer = 'tindakan';
  FOR q IN SELECT o.v FROM jsonb_array_elements(p -> 'points') WITH ORDINALITY o(v, n) ORDER BY o.n LOOP
    IF NOT public.point_place_ok(q - 'catalog_version_id' - 'dose_micro' - 'dose_unit') OR jsonb_typeof(q -> 'dose_micro') IS DISTINCT FROM 'number' OR (q ->> 'dose_micro') !~ '^[1-9][0-9]{0,9}$'
       OR (q ->> 'dose_micro')::bigint > 1000000000 OR coalesce(q ->> 'dose_unit', '') NOT IN ('unit','ml','mg','cm2','helai')
       OR q ? 'catalog_version_id' AND coalesce(q ->> 'catalog_version_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: point' USING ERRCODE = '22023';
    END IF;
    v_version := (q ->> 'catalog_version_id')::uuid;
    IF v_version IS NOT NULL AND v_version <> ALL (v_had) THEN
      PERFORM public.exam_version(e.tenant_id, v_version, ARRAY['service','product','material']);
      v_had := v_had || v_version;
    END IF;
    INSERT INTO public.face_map_marks (tenant_id, branch_id, examination_id, template, layer, x, y, label, catalog_version_id, dose_micro, dose_unit)
    VALUES (e.tenant_id, e.branch_id, e.id, q ->> 'template', 'tindakan', (q ->> 'x')::integer, (q ->> 'y')::integer, btrim(q ->> 'label'), v_version, (q ->> 'dose_micro')::bigint, q ->> 'dose_unit');
  END LOOP;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'marks_saved', '{}'::jsonb);
  RETURN jsonb_array_length(p -> 'points');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.marks_save(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.marks_save(uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- Pola titik: a name and its places, of one doctor, readable by the doctors of the clinic. Taken away by its maker; the row stays.
CREATE TABLE public.point_patterns (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  points jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  removed_at timestamp with time zone,
  CONSTRAINT point_patterns_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT point_patterns_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT point_patterns_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT point_patterns_check CHECK (length(btrim(name)) BETWEEN 3 AND 80 AND jsonb_typeof(points) = 'array' AND jsonb_array_length(points) BETWEEN 1 AND 200)
);--> statement-breakpoint
CREATE UNIQUE INDEX point_patterns_name_key ON public.point_patterns USING btree (tenant_id, lower(btrim(name))) WHERE removed_at IS NULL;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.point_patterns', 'tenant-shared', 'clinical', '{}', 'point_pattern_save (src/modules/clinical/exam)', 'no branch: the doctors of the clinic');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.point_patterns', 'never');--> statement-breakpoint
ALTER TABLE public.point_patterns ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION public.point_patterns_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' AND OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL AND to_jsonb(NEW) - 'removed_at' = to_jsonb(OLD) - 'removed_at' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'point_patterns: a pattern is made and taken away, never altered' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.point_patterns_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER point_patterns_guard BEFORE INSERT OR UPDATE OR DELETE ON public.point_patterns FOR EACH ROW EXECUTE FUNCTION public.point_patterns_guard();--> statement-breakpoint
ALTER TABLE public.point_patterns ENABLE ALWAYS TRIGGER point_patterns_guard;--> statement-breakpoint
CREATE TRIGGER point_patterns_no_truncate BEFORE TRUNCATE ON public.point_patterns FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.point_patterns ENABLE ALWAYS TRIGGER point_patterns_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.point_pattern_save(p_name text, p_points jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
  v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 3 AND 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pattern_name' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_points) IS DISTINCT FROM 'array' OR jsonb_array_length(p_points) NOT BETWEEN 1 AND 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_points) q WHERE NOT public.point_place_ok(q)) THEN -- a dose or a product is refused here too
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pattern_points' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.point_patterns (tenant_id, name, points, created_by) VALUES (a.tenant_id, btrim(p_name), p_points, a.staff_id)
  ON CONFLICT (tenant_id, lower(btrim(name))) WHERE removed_at IS NULL DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pattern_name_taken' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'point_pattern', v_id, 'success', 'point_pattern_saved');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.point_pattern_save(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.point_pattern_save(text, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.point_pattern_remove(p_pattern uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
BEGIN
  UPDATE public.point_patterns SET removed_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND id = p_pattern AND created_by = a.staff_id AND removed_at IS NULL;
  IF NOT FOUND THEN -- another doctor's, another clinic's, or gone
    RAISE EXCEPTION 'ERR_NOT_FOUND: pattern not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('settings_change', 'point_pattern', p_pattern, 'success', 'point_pattern_removed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.point_pattern_remove(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.point_pattern_remove(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.point_patterns_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'points', x.points, 'by', s.display_name, 'own', x.created_by = a.staff_id) ORDER BY x.created_by <> a.staff_id, lower(x.name)), '[]'::jsonb)
            FROM public.point_patterns x JOIN public.staff s ON s.tenant_id = x.tenant_id AND s.id = x.created_by WHERE x.tenant_id = a.tenant_id AND x.removed_at IS NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.point_patterns_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.point_patterns_list() TO clinic_app;