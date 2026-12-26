-- 0499_plan_until_done: wclini (CF-4, PR-10, PR-30). Expand only; no plan, choice or follow-up is rewritten.
-- A plan until it is done: what the patient hopes for (intake), the result the doctor calls reasonable and the week a stage begins (plan_details), "Pikir Dulu"
-- and "Jangan ditawari lagi" (plan_choice_notes), one reader of the running plans for doctor, BC and front office (patient_plans), and a follow-up for a stage
-- that is due and has no appointment.
-- Rule of the follow-ups: "unselected" stays once per plan and now leaves out silenced items and plans the patient is thinking about; "stage_N" comes on the day
-- the stage begins, only after an earlier stage was given, and not with an appointment ahead or an open visit; "think_*" stands on the day that was agreed.
-- Replaced from its last body: followup_scan_tenant.
-- Rollback: the older image writes and reads none of it; the follow-ups it shows carry a known rule.
ALTER TABLE public.intakes ADD COLUMN hope text, ADD COLUMN event_name text, ADD COLUMN event_on date, ADD COLUMN budget_month bigint,
  ADD CONSTRAINT intakes_goals_check CHECK ((hope IS NULL OR length(btrim(hope)) BETWEEN 3 AND 500) AND (event_name IS NULL OR length(btrim(event_name)) BETWEEN 2 AND 80)
    AND (event_on IS NOT NULL OR event_name IS NULL) AND (budget_month IS NULL OR budget_month BETWEEN 1 AND 1000000000)) NOT VALID;--> statement-breakpoint
ALTER TABLE public.intakes VALIDATE CONSTRAINT intakes_goals_check;--> statement-breakpoint

-- Yang diharapkan pasien: with the draft of the intake, by the BC who fills it in. No key left out: a missing one is emptied.
CREATE FUNCTION public.intake_goals_set(p_intake uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.intake_draft(p_intake);
  i public.intakes := x.i;
  v_on date;
  v_today date;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'hope' - 'event_name' - 'event_on' - 'budget_month' <> '{}'::jsonb
     OR p ? 'budget_month' AND (jsonb_typeof(p -> 'budget_month') <> 'number' OR p ->> 'budget_month' !~ '^[1-9][0-9]{0,9}$')
     OR p ? 'event_on' AND p ->> 'event_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: goals' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_on := (p ->> 'event_on')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: event_on' USING ERRCODE = '22023';
  END;
  v_today := public.safety_today(i.tenant_id, i.branch_id);
  IF v_on NOT BETWEEN v_today AND v_today + 1830 OR v_on IS NULL AND p ? 'event_name' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: event_on' USING ERRCODE = '22023';
  END IF;
  UPDATE public.intakes SET hope = public.safety_text(p, 'hope', 3, 500, false), event_name = public.safety_text(p, 'event_name', 2, 80, false), event_on = v_on, budget_month = (p ->> 'budget_month')::bigint,
         updated_at = clock_timestamp()
   WHERE tenant_id = i.tenant_id AND id = i.id AND (hope, event_name, event_on, budget_month)
         IS DISTINCT FROM (public.safety_text(p, 'hope', 3, 500, false), public.safety_text(p, 'event_name', 2, 80, false), v_on, (p ->> 'budget_month')::bigint);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_goals_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_goals_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE TABLE public.plan_details (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  examination_id uuid NOT NULL,
  expected_result text,
  stage_weeks jsonb DEFAULT '{}'::jsonb NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT plan_details_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT plan_details_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT plan_details_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_details_plan_fk FOREIGN KEY (tenant_id, plan_id) REFERENCES public.care_plans(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_details_exam_fk FOREIGN KEY (tenant_id, examination_id) REFERENCES public.examinations(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_details_check CHECK (recorded_as = 'doctor' AND jsonb_typeof(stage_weeks) = 'object' AND (expected_result IS NULL OR length(btrim(expected_result)) BETWEEN 3 AND 500)),
  CONSTRAINT plan_details_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX plan_details_plan_idx ON public.plan_details USING btree (tenant_id, plan_id, recorded_at);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.plan_details', 'tenant-shared', 'clinical', '{}', 'plan_details_set (src/modules/clinical/plans)', 'where it was written');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.plan_details', 'never');--> statement-breakpoint
ALTER TABLE public.plan_details ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER plan_details_guard BEFORE INSERT OR UPDATE OR DELETE ON public.plan_details FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.plan_details ENABLE ALWAYS TRIGGER plan_details_guard;--> statement-breakpoint
CREATE TRIGGER plan_details_no_truncate BEFORE TRUNCATE ON public.plan_details FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.plan_details ENABLE ALWAYS TRIGGER plan_details_no_truncate;--> statement-breakpoint
CREATE TABLE public.plan_choice_notes (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  plan_item_id uuid,
  kind text NOT NULL,
  until_on date,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT plan_choice_notes_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT plan_choice_notes_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT plan_choice_notes_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_choice_notes_plan_fk FOREIGN KEY (tenant_id, plan_id) REFERENCES public.care_plans(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_choice_notes_item_fk FOREIGN KEY (tenant_id, plan_item_id) REFERENCES public.plan_items(tenant_id, id) ON DELETE restrict,
  CONSTRAINT plan_choice_notes_check CHECK (kind IN ('think','silent','offer') AND recorded_as IN ('doctor','bc','fo_cashier') AND (kind = 'think') = (until_on IS NOT NULL) AND (kind = 'think') = (plan_item_id IS NULL)),
  CONSTRAINT plan_choice_notes_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX plan_choice_notes_plan_idx ON public.plan_choice_notes USING btree (tenant_id, plan_id, recorded_at);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.plan_choice_notes', 'tenant-shared', 'clinical', '{}', 'plan_choice_note (src/modules/clinical/plans)', 'where it was written');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.plan_choice_notes', 'never');--> statement-breakpoint
ALTER TABLE public.plan_choice_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER plan_choice_notes_guard BEFORE INSERT OR UPDATE OR DELETE ON public.plan_choice_notes FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.plan_choice_notes ENABLE ALWAYS TRIGGER plan_choice_notes_guard;--> statement-breakpoint
CREATE TRIGGER plan_choice_notes_no_truncate BEFORE TRUNCATE ON public.plan_choice_notes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.plan_choice_notes ENABLE ALWAYS TRIGGER plan_choice_notes_no_truncate;--> statement-breakpoint

-- The doctor's line "Hasil yang masuk akal" and the week each stage begins, counted from the day of the plan; a new version each time, on the own draft examination.
CREATE FUNCTION public.plan_details_set(p_exam uuid, p_plan uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft(p_exam);
  c public.care_plans := public.exam_plan(e, p_plan);
  v_id uuid;
  k text;
  w jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'expected_result' - 'stage_weeks' <> '{}'::jsonb OR jsonb_typeof(p -> 'stage_weeks') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: plan_details' USING ERRCODE = '22023';
  END IF;
  FOR k, w IN SELECT * FROM jsonb_each(p -> 'stage_weeks') LOOP
    IF k !~ '^([1-9]|1[0-9]|20)$' OR jsonb_typeof(w) <> 'number' OR w::text !~ '^[0-9]{1,3}$' OR w::text::integer > 156 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: stage_weeks' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  -- a later stage never begins before an earlier one
  IF EXISTS (SELECT 1 FROM jsonb_each_text(p -> 'stage_weeks') a JOIN jsonb_each_text(p -> 'stage_weeks') b ON a.key::integer < b.key::integer AND a.value::integer > b.value::integer) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: stage_order' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.plan_details (tenant_id, branch_id, plan_id, examination_id, expected_result, stage_weeks, recorded_by, recorded_as)
  VALUES (e.tenant_id, e.branch_id, c.id, e.id, public.safety_text(p, 'expected_result', 3, 500, false), p -> 'stage_weeks', e.author_id, 'doctor') RETURNING id INTO v_id;
  PERFORM public.exam_changed(e.branch_id, 'CarePlanUpdated', 'care_plan', c.id, 'plan_details_set', jsonb_build_object('plan_id', c.id, 'examination_id', e.id));
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_details_set(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.plan_details_set(uuid, uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- An item the patient does not want to hear of again: the newest word about it counts.
CREATE FUNCTION public.plan_item_silent(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT n.kind = 'silent' FROM public.plan_choice_notes n WHERE n.tenant_id = p_tenant AND n.plan_item_id = p_item ORDER BY n.recorded_at DESC, n.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_item_silent(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The doctor, BC or front office of a branch where the patient has been or has an appointment. A plan of another clinic, or of a patient never seen here, is not found.
CREATE FUNCTION public.plan_people(p_patient uuid, OUT a record, OUT people uuid[]) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('doctor','bc','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the plan of a patient is read by doctor, BC and front office' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  IF NOT public.app_branch_allowed(a.branch_id) OR NOT (
       EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id = ANY (people))
       OR EXISTS (SELECT 1 FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.patient_id = ANY (people))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_people(uuid) FROM PUBLIC;--> statement-breakpoint

-- The running plans of a patient with prices of this branch, what was done, paid and is left, the next appointment and what the patient hopes for. The condition, the
-- notes and doses of the items are for the doctor; the front office does not read hope and expected result either.
CREATE FUNCTION public.patient_plans(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.plan_people(p_patient);
  a record := x.a;
  v_today date;
  v_visit uuid;
BEGIN
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  SELECT v.id INTO v_visit FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (x.people) ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1;
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'patient_plans_viewed');
  RETURN jsonb_build_object('today', v_today, 'patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id), 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'plans', public.exam_plans_json(a.tenant_id, p_patient, a.branch_id, a.role = 'doctor'),
    'states', CASE WHEN v_visit IS NULL THEN '{}'::jsonb ELSE public.plan_item_states(a.tenant_id, v_visit) END,
    'extras', coalesce((SELECT jsonb_object_agg(c.id, jsonb_strip_nulls(jsonb_build_object('from', (c.created_at AT TIME ZONE b.timezone)::date, 'branch', b.name, 'stage_weeks', d.stage_weeks,
          'expected_result', CASE WHEN a.role <> 'fo_cashier' THEN d.expected_result END,
          'think_until', (SELECT n.until_on FROM public.plan_choice_notes n WHERE n.tenant_id = c.tenant_id AND n.plan_id = c.id AND n.kind = 'think' ORDER BY n.recorded_at DESC, n.id DESC LIMIT 1),
          'silent', (SELECT jsonb_agg(t.id) FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND public.plan_item_silent(t.tenant_id, t.id)),
          'min_days', (SELECT jsonb_object_agg(q.id, q.min_days) FROM (SELECT t.id, (public.interval_rule_at(t.tenant_id, cv.item_id, v_today)).min_days FROM public.plan_items t
              JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL) q WHERE q.min_days IS NOT NULL))))
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        LEFT JOIN LATERAL (SELECT pd.expected_result, pd.stage_weeks FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = a.tenant_id AND c.state = 'active' AND c.patient_id = ANY (x.people)), '{}'::jsonb),
    'next', (SELECT jsonb_build_object('starts_at', ap.starts_at, 'branch', b.name) FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
              WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (x.people) AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1),
    'goals', CASE WHEN a.role <> 'fo_cashier' THEN (SELECT jsonb_strip_nulls(jsonb_build_object('hope', i.hope, 'event_name', i.event_name, 'event_on', i.event_on, 'budget_month', i.budget_month, 'said_on', i.created_at))
        FROM public.intakes i WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (x.people) AND num_nonnulls(i.hope, i.event_on, i.budget_month) > 0 AND (i.state = 'sent' OR i.author_id = a.staff_id)
       ORDER BY i.created_at DESC, i.id DESC LIMIT 1) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_plans(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_plans(uuid) TO clinic_app;--> statement-breakpoint

-- Pikir Dulu (a day, one follow-up on it), Jangan ditawari lagi, and offering it again. A new day closes the follow-up of the older one.
CREATE FUNCTION public.plan_choice_note(p_patient uuid, p_plan uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record;
  a record;
  l record := public.tenant_actor_lock();
  c public.care_plans;
  v_kind text := p ->> 'kind';
  v_on date;
  v_today date;
  v_item uuid;
  v_id uuid;
BEGIN
  x := public.plan_people(p_patient);
  a := x.a;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.care_plans q WHERE q.tenant_id = a.tenant_id AND q.id = p_plan AND q.patient_id = ANY (x.people) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: plan not found' USING ERRCODE = 'P0002';
  ELSIF c.state <> 'active' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_closed' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'until_on' - 'plan_item_id' <> '{}'::jsonb OR v_kind IS NULL OR v_kind NOT IN ('think','silent','offer')
     OR (v_kind = 'think') <> (p ? 'until_on') OR (v_kind = 'think') = (p ? 'plan_item_id') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choice' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'think' THEN
    v_today := public.safety_today(a.tenant_id, a.branch_id);
    BEGIN
      v_on := (p ->> 'until_on')::date;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
      v_on := NULL;
    END;
    IF v_on IS NULL OR v_on NOT BETWEEN v_today + 1 AND v_today + 180 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: until_on' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT t.id INTO v_item FROM public.plan_items t WHERE t.tenant_id = a.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND t.id::text = p ->> 'plan_item_id';
    IF v_item IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: plan item not found' USING ERRCODE = 'P0002';
    ELSIF public.plan_item_silent(a.tenant_id, v_item) = (v_kind = 'silent') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_same' USING ERRCODE = '55000';
    END IF;
  END IF;
  INSERT INTO public.plan_choice_notes (tenant_id, branch_id, plan_id, plan_item_id, kind, until_on, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, c.id, v_item, v_kind, v_on, a.staff_id, a.role) RETURNING id INTO v_id;
  IF v_kind = 'think' THEN
    UPDATE public.followups f SET state = 'dismissed', outcome = 'dilewati', outcome_note = 'Diganti tanggal baru.', closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE f.tenant_id = a.tenant_id AND f.rule_code = 'plan_unselected' AND f.source_id = c.id AND f.step LIKE 'think\_%' AND f.state = 'open';
    PERFORM public.followup_create(a.tenant_id, a.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'think_' || replace(v_id::text, '-', ''), 'bc',
      public.followup_guiding_bc(a.tenant_id, c.patient_id, NULL, c.id, a.branch_id, clock_timestamp()), v_on, clock_timestamp());
  END IF;
  PERFORM public.audit_append('settings_change', 'care_plan', c.id, 'success', 'plan_choice_' || v_kind);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_choice_note(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.plan_choice_note(uuid, uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE INDEX care_plans_active_idx ON public.care_plans USING btree (tenant_id, id) WHERE state = 'active';--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  t record;
  c record;
  v_now timestamptz := clock_timestamp();
  r record;
  v_today date;
  v_exp date;
  v_d integer;
  v_k integer;
  v_step text;
  v_paid bigint;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'followup_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    -- control_due (Scenario PR-30): a scheduled free control whose source line is issued and not refunded, from control_date − 2 to valid_until
    FOR c IN SELECT cc.id, cc.branch_id, cc.patient_id, cc.control_date, cc.valid_until, il.invoice_id, il.plan_item_id
               FROM public.consultation_controls cc
               JOIN public.invoice_lines il ON il.tenant_id = cc.tenant_id AND il.id = cc.invoice_line_id
               JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
              WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled'
                AND NOT public.consultation_line_refunded(cc.tenant_id, cc.invoice_line_id, NULL, 0) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.control_date - 2 OR v_today > c.valid_until;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'control_due', 'consultation_control', c.id, 'due', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id,
          (SELECT pi.plan_id FROM public.plan_items pi WHERE pi.tenant_id = t.tenant_id AND pi.id = c.plan_item_id), c.branch_id, v_now),
        c.control_date - 2, v_now);
    END LOOP;
    -- package_stage (DEC-105, 0376): an active, unexpired package with an available session, none reserved and no appointment of the patient to come.
    -- Due on package_due_on: the clinic's confirmed interval of the next service after the last session (30 days without one), or 14 days after the
    -- sale when no session was used ('not_started'; our own provisional value). An open step that no longer holds is closed by the scan (diganti);
    -- the step comes back with the next number when the appointment that closed it falls away.
    UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
     WHERE f.tenant_id = t.tenant_id AND f.rule_code = 'package_stage' AND f.state = 'open'
       AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = f.tenant_id AND pk.id = f.source_id AND public.package_waits(pk, v_now)
                         AND (f.step = public.package_step(pk) OR left(f.step, length(public.package_step(pk)) + 1) = public.package_step(pk) || '_'));
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, public.package_due_on(pk) AS due_on, public.package_step(pk) AS step
               FROM public.packages pk WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_waits(pk, v_now) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.due_on;
      SELECT count(*) INTO v_k FROM public.followups f WHERE f.tenant_id = t.tenant_id AND f.rule_code = 'package_stage' AND f.source_id = c.id
         AND f.state = 'dismissed' AND f.outcome = 'diganti' AND (f.step = c.step OR left(f.step, length(c.step) + 1) = c.step || '_');
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_stage', 'package', c.id, c.step || CASE WHEN v_k > 0 THEN '_' || (v_k + 1) ELSE '' END, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), c.due_on, v_now);
    END LOOP;
    -- package_expiry (SET-23): the smallest threshold d already crossed while unused sessions remain; an earlier still-open expiry step of the
    -- package is closed by the scan (dismissed, diganti — no staff).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, pk.validity_end
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_exp := public.followup_branch_today(t.tenant_id, c.branch_id, c.validity_end);
      SELECT min(d) INTO v_d FROM (SELECT (x #>> '{}')::integer AS d FROM jsonb_array_elements(public.followup_setting(t.tenant_id, 'SET-23', v_now)) x) th
       WHERE v_today >= v_exp - d;
      CONTINUE WHEN v_d IS NULL OR v_today > v_exp;
      -- a package that was extended gets a new set of steps for its new last day (d7, then d7_x1): a closed step is never made again
      v_step := 'd' || v_d || coalesce((SELECT '_x' || count(*) FROM public.package_extensions x WHERE x.tenant_id = t.tenant_id AND x.package_id = c.id AND x.kind <> 'restore' HAVING count(*) > 0), '');
      v_k := public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_expiry', 'package', c.id, v_step, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), v_exp - v_d, v_now);
      v_n := v_n + v_k;
      UPDATE public.followups SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
       WHERE tenant_id = t.tenant_id AND rule_code = 'package_expiry' AND source_id = c.id AND state = 'open' AND step <> v_step;
    END LOOP;
    -- instalment_locked: an active package schedule whose package still has an available session; each row past due and not covered by
    -- what was paid since the schedule was set (the T-083 coverage rule).
    FOR c IN SELECT s.id AS schedule_id, s.branch_id, s.patient_id, s.package_id, s.base_paid
               FROM public.instalment_schedules s JOIN public.packages pk ON pk.tenant_id = s.tenant_id AND pk.id = s.package_id AND pk.state = 'active'
              WHERE s.tenant_id = t.tenant_id AND s.state = 'active' AND s.package_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = pk.tenant_id AND ps.package_id = pk.id AND ps.state = 'available') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_paid := public.instalment_target_paid(t.tenant_id, c.package_id, NULL) - c.base_paid;
      FOR r IN SELECT x.id, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
        CONTINUE WHEN r.due_on >= v_today OR v_paid >= r.cum;
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'instalment_locked', 'instalment_row', r.id, 'overdue', 'cs',
          NULL, r.due_on, v_now);
      END LOOP;
    END LOOP;
    -- receivable: an open receivable with a remaining amount; with an active schedule each uncovered row due by today, else one 'open' step.
    FOR c IN SELECT rc.id, rc.branch_id, rc.patient_id, rc.collected_amount, rc.created_at,
                    (SELECT s.id FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS schedule_id,
                    (SELECT s.base_paid FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS base_paid,
                    (SELECT s.version FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS version
               FROM public.receivables rc
              WHERE rc.tenant_id = t.tenant_id AND rc.state = 'open' AND rc.amount - rc.collected_amount - rc.written_off_amount > 0 LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      IF c.schedule_id IS NULL THEN
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id, 'open', 'cs', NULL,
          public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at), v_now);
      ELSE
        FOR r IN SELECT x.seq, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                  WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
          CONTINUE WHEN r.due_on > v_today OR c.collected_amount - c.base_paid >= r.cum;
          v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id,
            CASE WHEN c.version > 1 THEN 'v' || c.version || '_' ELSE '' END || 'row_' || r.seq, 'cs', NULL,
            r.due_on, v_now);
        END LOOP;
      END IF;
    END LOOP;
    -- plan_unselected (SET-22 kunjungan_kedua): an active plan with a non-removed item neither selected nor on an issued invoice line, the
    -- window after the plan's date passed.
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'kunjungan_kedua')::integer;
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, cp.created_at FROM public.care_plans cp
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active' AND NOT EXISTS (SELECT 1 FROM public.plan_choice_notes n WHERE n.tenant_id = cp.tenant_id AND n.plan_id = cp.id AND n.kind = 'think')
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL AND NOT public.plan_item_silent(pi.tenant_id, pi.id)
                  AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty
                  AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                                   WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'unselected', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k, v_now);
    END LOOP;
    -- a stage whose week has come: an earlier stage was given, something of this one is left, and the patient has no appointment ahead and is not here now
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, w.key AS stage, public.followup_branch_today(t.tenant_id, cp.branch_id, cp.created_at) + 7 * w.value::integer AS due_on
               FROM public.care_plans cp
               CROSS JOIN LATERAL (SELECT d.stage_weeks FROM public.plan_details d WHERE d.tenant_id = cp.tenant_id AND d.plan_id = cp.id ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1) d
               CROSS JOIN LATERAL jsonb_each_text(d.stage_weeks) w
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active'
                AND EXISTS (SELECT 1 FROM public.plan_items pi JOIN public.treatment_executions e ON e.tenant_id = pi.tenant_id AND e.plan_item_id = pi.id AND e.counted
                             WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.stage < w.key::integer)
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.stage = w.key::integer AND pi.removed_at IS NULL
                             AND NOT public.plan_item_silent(pi.tenant_id, pi.id)
                             AND (SELECT count(*) FROM public.treatment_executions e WHERE e.tenant_id = pi.tenant_id AND e.plan_item_id = pi.id AND e.counted) < pi.qty
                             AND NOT EXISTS (SELECT 1 FROM public.selection_items si JOIN public.dispensings ds ON ds.tenant_id = si.tenant_id AND ds.selection_item_id = si.id AND ds.state = 'handed'
                                              WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id))
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = cp.tenant_id AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id))) AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = cp.tenant_id AND ap.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                                 AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.due_on;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'stage_' || c.stage, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now), c.due_on, v_now);
    END LOOP;
    -- dormant (SET-22 tidak_datang): a canonical patient with a closed visit, no open visit and no live appointment in the cluster, the last
    -- visit older than the threshold; keyed to that last visit (a later visit and a new dormancy make a new step).
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'tidak_datang')::integer;
    FOR c IN SELECT pt.id AS patient_id, lv.id AS visit_id, lv.branch_id, lv.checked_in_at
               FROM public.patients pt
               CROSS JOIN LATERAL (SELECT v.id, v.branch_id, v.checked_in_at FROM public.visits v
                                    WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1) lv
              WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today <= public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id,
        'visit_' || replace(c.visit_id::text, '-', ''), 'cs', NULL, public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k + 1, v_now);
    END LOOP;
  END LOOP;
  RETURN v_n;
END
$function$;
