-- 0521_patient_progress: wclini (CF-8, PR-10). Expand only; no record, plan or photo is rewritten.
-- Perkembangan: what the doctors measured (signed records only), what was done and handed over between, and the doctor's own word at the end of a stage
-- (membaik, tetap, memburuk) with the next step. Nothing is computed into a score. A BC reads treatments, products and skin chips; figures, templates and evaluations
-- are left out of her answer by the database. Data of a branch the reader does not hold is shown only while the patient has an open visit at the active branch (as 0484).
-- Rollback: the older image ignores the table and the functions.--> statement-breakpoint
CREATE TABLE public.plan_evaluations (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  examination_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  stage integer NOT NULL,
  result text NOT NULL,
  next_step text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT plan_evaluations_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT plan_evaluations_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT plan_evaluations_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_evaluations_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_evaluations_exam_fk FOREIGN KEY (tenant_id, examination_id) REFERENCES public.examinations(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_evaluations_plan_fk FOREIGN KEY (tenant_id, plan_id) REFERENCES public.care_plans(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_evaluations_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_evaluations_check CHECK (recorded_as = 'doctor' AND stage BETWEEN 1 AND 20 AND result IN ('better','same','worse') AND length(btrim(next_step)) BETWEEN 3 AND 500)
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.plan_evaluations', 'tenant-shared', 'clinical', '{}', 'plan_evaluation_add (src/modules/clinical/progress)', 'where it was written');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.plan_evaluations', 'never');--> statement-breakpoint
ALTER TABLE public.plan_evaluations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER plan_evaluations_guard BEFORE INSERT OR UPDATE OR DELETE ON public.plan_evaluations FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.plan_evaluations ENABLE ALWAYS TRIGGER plan_evaluations_guard;--> statement-breakpoint
CREATE TRIGGER plan_evaluations_no_truncate BEFORE TRUNCATE ON public.plan_evaluations FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.plan_evaluations ENABLE ALWAYS TRIGGER plan_evaluations_no_truncate;--> statement-breakpoint
CREATE INDEX plan_evaluations_patient_idx ON public.plan_evaluations USING btree (tenant_id, patient_id, recorded_at);--> statement-breakpoint
CREATE INDEX plan_evaluations_plan_idx ON public.plan_evaluations USING btree (tenant_id, plan_id, stage);--> statement-breakpoint
-- The stages of the active plans of which something was given: finished when nothing of the stage is left to do, due when no doctor has judged it since the last treatment.
CREATE FUNCTION public.plan_stages_given(p_tenant uuid, p_people uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('plan_id', z.plan_id, 'title', z.title, 'stage', z.stage, 'last_at', z.last_at, 'finished', z.finished,
           'due', z.finished AND NOT EXISTS (SELECT 1 FROM public.plan_evaluations v WHERE v.tenant_id = p_tenant AND v.plan_id = z.plan_id AND v.stage = z.stage AND v.recorded_at > z.last_at)) ORDER BY z.last_at DESC, z.stage DESC), '[]'::jsonb)
    FROM (SELECT c.id AS plan_id, c.title, t.stage, max(g.last_at) AS last_at,
                 bool_and(t.removed_at IS NOT NULL OR g.n >= t.qty OR public.plan_item_silent(t.tenant_id, t.id)) AS finished
            FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id
            JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
            JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
            CROSS JOIN LATERAL (SELECT count(*) AS n, max(e.finished_at) AS last_at FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id AND e.counted) g
           WHERE c.tenant_id = p_tenant AND c.patient_id = ANY (p_people) AND c.state = 'active'
           GROUP BY c.id, c.title, t.stage HAVING max(g.last_at) IS NOT NULL) z
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_stages_given(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.patient_progress(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  v_people uuid[];
  v_here boolean;
  v_doctor boolean;
BEGIN
  IF a.role NOT IN ('doctor','facility_head','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: progress is read by doctor, facility head and BC' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: clinical reads are not available' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  IF a.branch_id IS NULL OR NOT public.app_branch_allowed(a.branch_id) OR NOT (
       EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id = ANY (v_people))
       OR EXISTS (SELECT 1 FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.patient_id = ANY (v_people))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_here := EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id = ANY (v_people) AND v.closed_at IS NULL);
  v_doctor := a.role <> 'bc';
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'patient_progress_viewed');
  RETURN jsonb_build_object('role', a.role, 'patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    -- something was done at a branch whose data this reader does not see now
    'elsewhere', NOT v_here AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (v_people) AND NOT public.app_branch_allowed(v.branch_id)),
    'treatments', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', e.id, 'at', e.finished_at, 'on', public.stock_local_date(e.tenant_id, e.branch_id, e.finished_at), 'name', cv.name, 'stage', t.stage, 'plan_id', CASE WHEN v_doctor THEN t.plan_id END, 'branch', b.name)) ORDER BY e.finished_at, e.id)
        FROM public.treatment_executions e JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE e.tenant_id = a.tenant_id AND e.counted AND o.patient_id = ANY (v_people) AND (v_here OR public.app_branch_allowed(e.branch_id))), '[]'::jsonb),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'at', d.handed_at, 'on', public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at), 'name', n.name, 'branch', b.name) ORDER BY d.handed_at, d.id)
        FROM public.dispensings d JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
        JOIN LATERAL (SELECT c.name FROM public.catalog_versions c WHERE c.tenant_id = si.tenant_id AND c.item_id = si.catalog_item_id ORDER BY c.state = 'active' DESC, c.version DESC LIMIT 1) n ON true
       WHERE d.tenant_id = a.tenant_id AND d.state = 'handed' AND d.patient_id = ANY (v_people) AND (v_here OR public.app_branch_allowed(d.branch_id))), '[]'::jsonb),
    'skin', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'at', q.created_at, 'on', public.stock_local_date(q.tenant_id, q.branch_id, q.created_at), 'chips', to_jsonb(q.chips), 'by', s.display_name) ORDER BY q.created_at, q.id)
        FROM public.skin_observations q JOIN public.intakes i ON i.tenant_id = q.tenant_id AND i.id = q.intake_id JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.author_id
       WHERE q.tenant_id = a.tenant_id AND i.patient_id = ANY (v_people) AND cardinality(q.chips) > 0 AND (i.state = 'sent' OR i.author_id = a.staff_id) AND (v_here OR public.app_branch_allowed(q.branch_id))), '[]'::jsonb))
    || CASE WHEN v_doctor THEN jsonb_build_object(
    'exams', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'at', e.signed_at, 'on', public.stock_local_date(e.tenant_id, e.branch_id, v.checked_in_at), 'doctor', s.display_name, 'branch', b.name,
              'template', r.content ->> 'template_key', 'values', r.content -> 'template_values') ORDER BY v.checked_in_at, e.id)
        FROM public.examinations e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.author_id CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) r
       WHERE e.tenant_id = a.tenant_id AND e.patient_id = ANY (v_people) AND e.state = 'signed' AND jsonb_typeof(r.content -> 'template_values') = 'object' AND r.content ->> 'template_key' IS NOT NULL
         AND (v_here OR public.app_branch_allowed(e.branch_id))), '[]'::jsonb),
    'evaluations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'plan_id', q.plan_id, 'title', c.title, 'stage', q.stage, 'result', q.result, 'next_step', q.next_step, 'at', q.recorded_at, 'on', public.stock_local_date(q.tenant_id, q.branch_id, q.recorded_at), 'doctor', s.display_name, 'branch', b.name) ORDER BY q.recorded_at, q.id)
        FROM public.plan_evaluations q JOIN public.care_plans c ON c.tenant_id = q.tenant_id AND c.id = q.plan_id JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.recorded_by JOIN public.branches b ON b.tenant_id = q.tenant_id AND b.id = q.branch_id
       WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people) AND (v_here OR public.app_branch_allowed(q.branch_id))), '[]'::jsonb),
    'stages', public.plan_stages_given(a.tenant_id, v_people)) ELSE '{}'::jsonb END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_progress(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_progress(uuid) TO clinic_app;--> statement-breakpoint
-- The doctor's word about a stage, on the own open examination. A changed mind is a new row; the newest counts and the older stays readable.
CREATE FUNCTION public.plan_evaluation_add(p_exam uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  c public.care_plans;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'plan_id' - 'stage' - 'result' - 'next_step' <> '{}'::jsonb OR coalesce(p ->> 'plan_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     OR coalesce(p ->> 'stage', '') !~ '^([1-9]|1[0-9]|20)$' OR coalesce(p ->> 'result', '') NOT IN ('better','same','worse') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: evaluation' USING ERRCODE = '22023';
  END IF;
  c := public.exam_plan(e, (p ->> 'plan_id')::uuid);
  IF NOT EXISTS (SELECT 1 FROM public.plan_items t JOIN public.treatment_executions x ON x.tenant_id = t.tenant_id AND x.plan_item_id = t.id AND x.counted
                  WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.stage = (p ->> 'stage')::integer) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stage_not_given' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.plan_evaluations (tenant_id, branch_id, patient_id, examination_id, plan_id, stage, result, next_step, recorded_by, recorded_as)
  VALUES (e.tenant_id, e.branch_id, e.patient_id, e.id, c.id, (p ->> 'stage')::integer, p ->> 'result', public.safety_text(p, 'next_step', 3, 500, true), e.author_id, 'doctor') RETURNING id INTO v_id;
  PERFORM public.exam_changed(e.branch_id, 'CarePlanUpdated', 'care_plan', c.id, 'plan_evaluated', jsonb_build_object('plan_id', c.id, 'examination_id', e.id));
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_evaluation_add(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.plan_evaluation_add(uuid, jsonb) TO clinic_app;
