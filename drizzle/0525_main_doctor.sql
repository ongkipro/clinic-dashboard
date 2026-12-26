-- 0525_main_doctor: wclini (CF-9, PR-10, ACCESS-26). Expand only; no plan is rewritten, care_plans.created_by stays who made it.
-- Dokter utama: an optional doctor of the patient, and the doctor who carries an active plan after its maker has left. One insert-only table (patient_doctors): the newest row counts.
-- When a doctor leaves, the active plans in that name join the work left behind (staff_work_items, kind doctor_plan), so the count at Akhiri Keanggotaan, the manager's
-- notification and Pekerjaan yang Ditinggalkan hold them until each has a new doctor; "told" is the tick that the patient knows.
-- Ringkasan untuk Dokter Baru (doctor_brief): safety facts of every branch for a doctor with an open visit of the patient at the active branch, audited.
-- Changed rights: media_open also opens a photo of another branch, not an intimate or unnamed one, to a doctor while the patient has an open visit at the active branch.
-- Replaced from their last bodies: staff_work_items, patient_last_with (one more key, "main"), media_open.
-- Rollback: the older image ignores the table and the keys; it does not know the kind doctor_plan and shows it without a name.--> statement-breakpoint
CREATE TABLE public.patient_doctors (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  kind text NOT NULL,
  plan_id uuid,
  doctor_id uuid,
  from_doctor_id uuid,
  why text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT patient_doctors_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT patient_doctors_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT patient_doctors_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_doctors_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_doctors_plan_fk FOREIGN KEY (tenant_id, plan_id) REFERENCES public.care_plans(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_doctors_doctor_fk FOREIGN KEY (tenant_id, doctor_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_doctors_from_fk FOREIGN KEY (tenant_id, from_doctor_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_doctors_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_doctors_check CHECK (kind IN ('main','plan','told') AND (kind = 'main') = (plan_id IS NULL) AND (kind = 'main' OR doctor_id IS NOT NULL)
    AND why IN ('wish','plan','left') AND (kind = 'main' OR why = 'left' AND from_doctor_id IS NOT NULL))
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.patient_doctors', 'tenant-shared', 'clinical', '{}', 'patient_main_doctor_set, left_doctor_plans_give (src/modules/clinical/doctors)', 'where it was written');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_doctors', 'never');--> statement-breakpoint
ALTER TABLE public.patient_doctors ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER patient_doctors_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_doctors FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.patient_doctors ENABLE ALWAYS TRIGGER patient_doctors_guard;--> statement-breakpoint
CREATE TRIGGER patient_doctors_no_truncate BEFORE TRUNCATE ON public.patient_doctors FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_doctors ENABLE ALWAYS TRIGGER patient_doctors_no_truncate;--> statement-breakpoint
CREATE INDEX patient_doctors_patient_idx ON public.patient_doctors USING btree (tenant_id, patient_id, recorded_at) WHERE kind = 'main';--> statement-breakpoint
CREATE INDEX patient_doctors_plan_idx ON public.patient_doctors USING btree (tenant_id, plan_id, recorded_at) WHERE kind <> 'main';--> statement-breakpoint
CREATE INDEX patient_doctors_doctor_idx ON public.patient_doctors USING btree (tenant_id, doctor_id) WHERE kind = 'plan';--> statement-breakpoint
CREATE INDEX patient_doctors_from_idx ON public.patient_doctors USING btree (tenant_id, from_doctor_id, recorded_at) WHERE kind <> 'main';--> statement-breakpoint
CREATE INDEX care_plans_doctor_idx ON public.care_plans USING btree (tenant_id, created_by) WHERE state = 'active';--> statement-breakpoint
CREATE FUNCTION public.patient_doctor_now(p_tenant uuid, p_people uuid[]) RETURNS public.patient_doctors
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM public.patient_doctors d WHERE d.tenant_id = p_tenant AND d.kind = 'main' AND d.patient_id = ANY (p_people) ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_doctor_now(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
-- Who carries a plan: the last doctor it was given to, else who made it.
CREATE FUNCTION public.plan_doctor(p public.care_plans) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT d.doctor_id FROM public.patient_doctors d WHERE d.tenant_id = p.tenant_id AND d.plan_id = p.id AND d.kind = 'plan' ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1), p.created_by)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_doctor(public.care_plans) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.branch_doctors(p_tenant uuid, p_branch uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.display_name) ORDER BY x.display_name, x.id), '[]'::jsonb)
    FROM (SELECT DISTINCT s.id, s.display_name FROM public.staff s JOIN public.staff_branches sb ON sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch AND sb.role = 'doctor'
           WHERE s.tenant_id = p_tenant AND public.staff_works_at(p_tenant, s.id, p_branch, ARRAY['doctor'], 'infinity', NULL, NULL)) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_doctors(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Dokter utama on the profile. A name and a day, nothing clinical: everyone who books or treats at the active branch reads it.
CREATE FUNCTION public.patient_main_doctor(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  v_people uuid[];
  d public.patient_doctors;
BEGIN
  IF a.role NOT IN ('doctor','bc','fo_cashier','manager','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the main doctor' USING ERRCODE = '42501';
  END IF;
  IF NOT public.app_branch_allowed(a.branch_id) OR NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  d := public.patient_doctor_now(a.tenant_id, v_people);
  RETURN jsonb_build_object('seen', d.id,
    'now', CASE WHEN d.doctor_id IS NOT NULL THEN (SELECT jsonb_build_object('id', s.id, 'name', s.display_name, 'why', d.why, 'at', d.recorded_at, 'by', w.display_name,
              'here', public.staff_works_at(a.tenant_id, s.id, a.branch_id, ARRAY['doctor'], 'infinity', NULL, NULL), 'works', public.staff_works_at(a.tenant_id, s.id, NULL, ARRAY['doctor'], 'infinity', NULL, NULL))
              FROM public.staff s, public.staff w WHERE s.tenant_id = a.tenant_id AND s.id = d.doctor_id AND w.tenant_id = a.tenant_id AND w.id = d.recorded_by) END,
    -- the doctor of the newest running plan, offered and never set by itself
    'plan', (SELECT jsonb_build_object('id', s.id, 'name', s.display_name) FROM (SELECT public.plan_doctor(c) AS id FROM public.care_plans c WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (v_people) AND c.state = 'active' ORDER BY c.created_at DESC, c.id DESC LIMIT 1) q
               JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = q.id WHERE public.staff_works_at(a.tenant_id, s.id, a.branch_id, ARRAY['doctor'], 'infinity', NULL, NULL)),
    'doctors', public.branch_doctors(a.tenant_id, a.branch_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_main_doctor(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_main_doctor(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.patient_main_doctor_set(p_patient uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l record := public.tenant_actor_lock();
  a record := public.approval_actor();
  v_people uuid[];
  d public.patient_doctors;
  v_doctor uuid;
  v_id uuid;
BEGIN
  IF a.role NOT IN ('doctor','bc','fo_cashier','manager','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not set the main doctor' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change this now' USING ERRCODE = '42501';
  END IF;
  IF NOT public.app_branch_allowed(a.branch_id) OR NOT EXISTS (SELECT 1 FROM public.patients q WHERE q.tenant_id = a.tenant_id AND q.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'doctor_id' - 'why' - 'seen' <> '{}'::jsonb OR p ? 'doctor_id' AND coalesce(p ->> 'doctor_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     OR p ? 'seen' AND coalesce(p ->> 'seen', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' OR coalesce(p ->> 'why', '') NOT IN ('wish','plan') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: doctor' USING ERRCODE = '22023';
  END IF;
  v_people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  PERFORM 1 FROM public.patients q WHERE q.tenant_id = a.tenant_id AND q.id = public.patient_canonical(a.tenant_id, p_patient) FOR UPDATE;
  d := public.patient_doctor_now(a.tenant_id, v_people);
  IF d.id IS DISTINCT FROM (p ->> 'seen')::uuid THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: doctor_changed' USING ERRCODE = '55000';
  END IF;
  v_doctor := (p ->> 'doctor_id')::uuid;
  IF v_doctor IS NOT DISTINCT FROM d.doctor_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: doctor_same' USING ERRCODE = '22023';
  END IF;
  IF v_doctor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.branch_doctors(a.tenant_id, a.branch_id)) x WHERE (x ->> 'id')::uuid = v_doctor) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_doctor_here' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.patient_doctors (tenant_id, branch_id, patient_id, kind, doctor_id, from_doctor_id, why, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, public.patient_canonical(a.tenant_id, p_patient), 'main', v_doctor, d.doctor_id, p ->> 'why', a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'patient', p_patient, 'success', CASE WHEN v_doctor IS NULL THEN 'main_doctor_cleared' ELSE 'main_doctor_set' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_main_doctor_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_main_doctor_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.staff_work_items(p_tenant uuid, p_staff uuid, p_minus_role text, p_minus_branch uuid)
 RETURNS TABLE(kind text, id uuid, branch_id uuid, patient_id uuid, starts_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT 'appointment', ap.id, ap.branch_id, ap.patient_id, ap.starts_at FROM public.appointments ap
   WHERE ap.tenant_id = p_tenant AND ap.performer_staff_id = p_staff AND ap.state <> 'arrived' AND public.appointment_live(ap) AND public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) > clock_timestamp()
     AND NOT public.appointment_staffed(ap, p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'waiting', v.id, v.branch_id, v.patient_id, v.checked_in_at FROM public.visits v
    JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
   WHERE v.tenant_id = p_tenant AND v.closed_at IS NULL
     AND (v.checked_in_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date
     AND (EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND ap.performer_staff_id = p_staff
                     AND NOT public.appointment_staffed(ap, p_minus_role, p_minus_branch))
            AND (v.doctor IN ('not_started','in_progress') OR v.treatment IN ('not_started','in_progress'))
          OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.plan_items i ON i.tenant_id = e.tenant_id AND i.id = e.plan_item_id
                      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.performer_staff_id = p_staff AND e.finished_at IS NULL
                        AND NOT public.staff_works_at(p_tenant, p_staff, v.branch_id, coalesce((SELECT array_agg(DISTINCT r.role) FROM public.service_staff_eligibility s
                              CROSS JOIN LATERAL unnest(CASE WHEN s.role IS NOT NULL THEN ARRAY[s.role] WHEN s.staff_id = p_staff THEN ARRAY['doctor','nurse','therapist'] ELSE '{}' END) r(role)
                             WHERE s.tenant_id = i.tenant_id AND s.version_id = i.catalog_version_id AND s.mode IN ('performs','supervised')), ARRAY['doctor','nurse','therapist']),
                              clock_timestamp(), p_minus_role, p_minus_branch)))
  UNION ALL
  SELECT 'exam', e.id, e.branch_id, e.patient_id, e.created_at FROM public.examinations e
   WHERE e.tenant_id = p_tenant AND e.author_id = p_staff AND e.state = 'draft'
     AND NOT public.staff_works_at(p_tenant, p_staff, e.branch_id, ARRAY['doctor'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'chat', c.id, c.branch_id, c.patient_id, c.last_inbound_at FROM public.conversations c
   WHERE c.tenant_id = p_tenant AND c.assignee_staff_id = p_staff AND c.state = 'open'
     AND NOT public.staff_works_at(p_tenant, p_staff, c.branch_id, ARRAY['central_cs','manager','fo_cashier','bc'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'lead', l.id, l.branch_id, l.patient_id, l.created_at FROM public.leads l
   WHERE l.tenant_id = p_tenant AND l.assignee_staff_id = p_staff AND l.stage NOT IN ('converted','lost')
     AND NOT public.staff_works_at(p_tenant, p_staff, l.branch_id, ARRAY['central_cs','bc','manager'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'followup', f.id, f.branch_id, f.patient_id, f.created_at FROM public.followups f
   WHERE f.tenant_id = p_tenant AND f.assignee_staff_id = p_staff AND f.state = 'open'
     AND NOT public.staff_works_at(p_tenant, p_staff, f.branch_id, CASE WHEN f.role_queue = 'bc' THEN ARRAY['bc'] ELSE ARRAY['central_cs','manager'] END, 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'cash', s.id, s.branch_id, NULL, s.opened_at FROM public.cash_shifts s
   WHERE s.tenant_id = p_tenant AND s.cashier_id = p_staff AND s.state IN ('open','recount')
     AND NOT public.staff_works_at(p_tenant, p_staff, s.branch_id, ARRAY[s.cashier_role], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'plan', cp.id, cp.branch_id, cp.patient_id, g.effective_from FROM public.guiding_bc_assignments g
    JOIN public.care_plans cp ON cp.tenant_id = g.tenant_id AND cp.id = g.care_plan_id AND cp.state = 'active'
   WHERE g.tenant_id = p_tenant AND g.staff_id = p_staff AND g.state = 'active'
     AND NOT public.staff_works_at(p_tenant, p_staff, cp.branch_id, ARRAY['bc'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  -- 0525: an active plan carried by a doctor who no longer works as doctor at its branch
  SELECT 'doctor_plan', cp.id, cp.branch_id, cp.patient_id, cp.created_at FROM public.care_plans cp
   WHERE cp.tenant_id = p_tenant AND cp.state = 'active'
     AND (cp.created_by = p_staff OR cp.id IN (SELECT d.plan_id FROM public.patient_doctors d WHERE d.tenant_id = p_tenant AND d.kind = 'plan' AND d.doctor_id = p_staff))
     AND public.plan_doctor(cp) = p_staff
     AND NOT public.staff_works_at(p_tenant, p_staff, cp.branch_id, ARRAY['doctor'], 'infinity', p_minus_role, p_minus_branch)
$function$;--> statement-breakpoint
-- The plans a doctor left behind at one branch, the doctors who can carry them, and those given in the last 30 days whose patient has not been told.
-- For the manager of the branch, Owner and Admin Pusat, as the rest of the list: patient, title of the plan and how much is left; no condition, note or dose.
CREATE FUNCTION public.left_doctor_plans(p_staff uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  v_branch uuid := public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
BEGIN
  RETURN jsonb_build_object('branch_id', v_branch, 'doctors', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(public.branch_doctors(a.tenant_id, v_branch)) x WHERE (x ->> 'id')::uuid <> p_staff),
    'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_id', c.id, 'title', c.title, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
          'next_at', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, pt.id)) AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp())) ORDER BY pt.full_name, pt.id, c.created_at)
        FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL) w JOIN public.care_plans c ON c.tenant_id = a.tenant_id AND c.id = w.id
        JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, c.patient_id) WHERE w.kind = 'doctor_plan' AND w.branch_id = v_branch), '[]'::jsonb),
    'tell', coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', q.patient_id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'doctor', s.display_name, 'at', q.at) ORDER BY pt.full_name, q.patient_id)
        FROM (SELECT DISTINCT ON (public.patient_canonical(a.tenant_id, d.patient_id)) public.patient_canonical(a.tenant_id, d.patient_id) AS patient_id, d.doctor_id, d.kind, d.recorded_at AS at
                FROM public.patient_doctors d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.from_doctor_id = p_staff AND d.kind IN ('plan','told') AND d.recorded_at > clock_timestamp() - interval '30 days'
               ORDER BY public.patient_canonical(a.tenant_id, d.patient_id), d.recorded_at DESC, d.id DESC) q
        JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = q.patient_id JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = q.doctor_id WHERE q.kind = 'plan'), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.left_doctor_plans(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.left_doctor_plans(uuid, uuid) TO clinic_app;--> statement-breakpoint
-- All chosen plans to one doctor, or none. A patient whose main doctor was the one who left gets the new one too.
CREATE FUNCTION public.left_doctor_plans_give(p_staff uuid, p_branch uuid, p_plans uuid[], p_doctor uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l record := public.tenant_actor_lock();
  a record := public.approval_actor();
  v_branch uuid := public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
  c public.care_plans;
  v_n integer := 0;
  v_canon uuid;
BEGIN
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change this now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_plans), 0) NOT BETWEEN 1 AND 500 OR p_doctor IS NULL OR p_doctor = p_staff
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.branch_doctors(a.tenant_id, v_branch)) x WHERE (x ->> 'id')::uuid = p_doctor) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', CASE WHEN coalesce(cardinality(p_plans), 0) = 0 THEN 'plans' ELSE 'not_a_doctor_here' END USING ERRCODE = '22023';
  END IF;
  FOR c IN SELECT * FROM public.care_plans x WHERE x.tenant_id = a.tenant_id AND x.id = ANY (p_plans) ORDER BY x.id FOR UPDATE LOOP
    IF NOT EXISTS (SELECT 1 FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL) w WHERE w.kind = 'doctor_plan' AND w.id = c.id AND w.branch_id = v_branch) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_given' USING ERRCODE = '55000';
    END IF;
    v_canon := public.patient_canonical(a.tenant_id, c.patient_id);
    INSERT INTO public.patient_doctors (tenant_id, branch_id, patient_id, kind, plan_id, doctor_id, from_doctor_id, why, recorded_by, recorded_as)
    VALUES (a.tenant_id, v_branch, v_canon, 'plan', c.id, p_doctor, p_staff, 'left', a.staff_id, a.role);
    IF (public.patient_doctor_now(a.tenant_id, public.patient_cluster(a.tenant_id, v_canon))).doctor_id = p_staff THEN
      INSERT INTO public.patient_doctors (tenant_id, branch_id, patient_id, kind, doctor_id, from_doctor_id, why, recorded_by, recorded_as)
      VALUES (a.tenant_id, v_branch, v_canon, 'main', p_doctor, p_staff, 'left', a.staff_id, a.role);
    END IF;
    PERFORM public.audit_append('settings_change', 'care_plan', c.id, 'success', 'plan_doctor_changed');
    v_n := v_n + 1;
  END LOOP;
  IF v_n <> (SELECT count(DISTINCT x) FROM unnest(p_plans) x) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: plan not found' USING ERRCODE = 'P0002';
  END IF;
  -- as staff_left_settled (0321): the notification goes when nothing is left at the branch
  UPDATE public.notifications n SET settled_at = clock_timestamp()
   WHERE n.tenant_id = a.tenant_id AND n.subject_id = p_staff AND n.type = 'staff_left' AND n.branch_id = v_branch AND n.acknowledged_at IS NULL AND n.settled_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id WHERE s.tenant_id = n.tenant_id AND s.id = p_staff AND m.effective_to > clock_timestamp())
     AND NOT EXISTS (SELECT 1 FROM public.staff_work_items(n.tenant_id, p_staff, NULL, NULL) w WHERE w.branch_id = v_branch);
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.left_doctor_plans_give(uuid, uuid, uuid[], uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.left_doctor_plans_give(uuid, uuid, uuid[], uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.left_doctor_told(p_staff uuid, p_branch uuid, p_patient uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l record := public.tenant_actor_lock();
  a record := public.approval_actor();
  v_branch uuid := public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
  d public.patient_doctors;
  v_id uuid;
BEGIN
  SELECT * INTO d FROM public.patient_doctors x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.from_doctor_id = p_staff AND x.kind IN ('plan','told')
     AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient))) ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1;
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  ELSIF d.kind = 'told' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_told' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.patient_doctors (tenant_id, branch_id, patient_id, kind, plan_id, doctor_id, from_doctor_id, why, recorded_by, recorded_as)
  VALUES (a.tenant_id, v_branch, d.patient_id, 'told', d.plan_id, d.doctor_id, p_staff, 'left', a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'patient', d.patient_id, 'success', 'new_doctor_told');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.left_doctor_told(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.left_doctor_told(uuid, uuid, uuid) TO clinic_app;--> statement-breakpoint
-- Ringkasan untuk Dokter Baru: the safety facts of every branch, each with its day and branch. Only a doctor, only with an open visit at the active branch.
CREATE FUNCTION public.doctor_brief(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  v public.visits;
  v_people uuid[];
  d public.patient_doctors;
BEGIN
  IF a.role <> 'doctor' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the summary is read by a doctor' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: clinical reads are not available' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR v.closed_at IS NOT NULL OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: open visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  d := public.patient_doctor_now(v.tenant_id, v_people);
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'doctor_brief_viewed');
  RETURN jsonb_build_object(
    'patient', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'mrn', p.mrn, 'birth_date', p.birth_date, 'sex', p.sex) FROM public.patients p WHERE p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id),
    'main', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = d.doctor_id),
    'skin', public.patient_skin_type(v.tenant_id, v_people),
    'allergies', public.exam_cautions(v.tenant_id, v.patient_id),
    'medicines', public.patient_medicine_facts(v.tenant_id, v_people),
    -- what the patient told a BC (sent intake, the doctor's correction counts) and a doctor, newest first
    'told', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', q.kind, 'value', q.value, 'on', q.day, 'branch', q.branch) ORDER BY q.at DESC, q.id DESC)
        FROM (SELECT f.id, f.kind, coalesce((public.intake_decision_latest(f.tenant_id, f.id)).corrected_value, f.value) AS value, i.sent_at AS at, public.stock_local_date(i.tenant_id, i.branch_id, i.sent_at) AS day, b.name AS branch,
                     row_number() OVER (PARTITION BY f.kind ORDER BY i.sent_at DESC, f.id DESC) AS n
                FROM public.intake_facts f JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent' JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
               WHERE f.tenant_id = v.tenant_id AND f.patient_id = ANY (v_people) AND f.kind IN ('pregnancy','condition','prior_treatment')) q WHERE q.n <= CASE q.kind WHEN 'pregnancy' THEN 1 ELSE 5 END), '[]'::jsonb),
    'answers', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('question', q.key, 'answer', q.value ->> 'a', 'note', q.value ->> 'note', 'on', q.day, 'branch', q.branch)) ORDER BY q.key)
        FROM (SELECT DISTINCT ON (s.key) s.key, s.value, public.stock_local_date(e.tenant_id, e.branch_id, e.updated_at) AS day, b.name AS branch
                FROM public.examinations e JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id CROSS JOIN LATERAL jsonb_each(e.safety_answers) s
               WHERE e.tenant_id = v.tenant_id AND e.patient_id = ANY (v_people) AND e.state = 'signed' AND s.value ->> 'a' <> 'unknown' ORDER BY s.key, e.updated_at DESC, e.id DESC) q WHERE q.value ->> 'a' = 'yes' OR q.key = 'pregnancy'), '[]'::jsonb),
    -- filler and threads stay in the tissue: every one that was given here
    'inside', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'category', cv.category, 'on', public.stock_local_date(e.tenant_id, e.branch_id, e.finished_at), 'branch', b.name, 'doctor', s.display_name) ORDER BY e.finished_at DESC, e.id DESC)
        FROM public.treatment_executions e JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.performer_staff_id
       WHERE e.tenant_id = v.tenant_id AND e.state = 'finished' AND o.patient_id = ANY (v_people) AND cv.category IN ('filler','threads')), '[]'::jsonb),
    -- a strong reaction in a signed note, a complaint that was red, an incident: the fact with its day; the incident's own text stays in its register
    'reactions', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('source', q.source, 'what', q.what, 'treatment', q.treatment, 'on', q.day, 'branch', q.branch)) ORDER BY q.day DESC, q.source)
        FROM (SELECT 'note' AS source, n.details ->> 'reaction' AS what, cv.name AS treatment, public.stock_local_date(e.tenant_id, e.branch_id, e.started_at) AS day, b.name AS branch
                FROM public.treatment_executions e JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
                JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                JOIN LATERAL (SELECT x.details FROM public.treatment_notes x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.signed_at IS NOT NULL ORDER BY x.version DESC LIMIT 1) n ON true
               WHERE e.tenant_id = v.tenant_id AND o.patient_id = ANY (v_people) AND n.details ->> 'reaction' IN ('severe','blister','pale')
              UNION ALL SELECT 'complaint', t.summary, NULL, public.stock_local_date(t.tenant_id, t.branch_id, t.created_at), b.name FROM public.complaint_tasks t JOIN public.branches b ON b.tenant_id = t.tenant_id AND b.id = t.branch_id
               WHERE t.tenant_id = v.tenant_id AND t.patient_id = ANY (v_people) AND t.kind = 'klinis' AND t.was_red
              UNION ALL SELECT 'incident', i.classification, NULL, public.stock_local_date(i.tenant_id, i.branch_id, i.occurred_at), b.name FROM public.clinical_incidents i JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
               WHERE i.tenant_id = v.tenant_id AND i.patient_id = ANY (v_people)) q), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.doctor_brief(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.doctor_brief(uuid) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_open(m public.clinical_media) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.media_readable(m.tenant_id, m.branch_id, m.kind) AND (m.kind <> 'photo' OR public.media_area_open(m.tenant_id, m.branch_id, m.patient_id, m.area, m.uploaded_by))
      -- 0525: a doctor sees the face and body photos of every branch while the patient is with her at the active branch
      OR m.kind = 'photo' AND m.area IN ('face','body') AND public.app_acting_role() = 'doctor' AND coalesce(public.media_readable(m.tenant_id, NULLIF(current_setting('app.active_branch_id', true), '')::uuid, 'photo'), false)
         AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = m.tenant_id AND v.branch_id = NULLIF(current_setting('app.active_branch_id', true), '')::uuid AND v.closed_at IS NULL
                        AND v.patient_id = ANY (public.patient_cluster(m.tenant_id, public.patient_canonical(m.tenant_id, m.patient_id))))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_last_with(p_patient uuid, p_branch uuid, p_version uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.catalog_versions;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_version;
  IF v.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient or service not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN nullif(jsonb_strip_nulls(coalesce((SELECT jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'on', (e.finished_at AT TIME ZONE b.timezone)::date, 'same', cv.item_id = v.item_id,
                   'here', public.booking_eligible(a.tenant_id, p_branch, v.id, v.category, s.id))
            FROM public.visits w
            JOIN public.treatment_executions e ON e.tenant_id = w.tenant_id AND e.visit_id = w.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop'
            JOIN public.plan_items i ON i.tenant_id = e.tenant_id AND i.id = e.plan_item_id
            JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
            JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
            JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.performer_staff_id
           WHERE w.tenant_id = a.tenant_id AND w.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient)))
           ORDER BY (cv.item_id = v.item_id) DESC, e.finished_at DESC, e.id DESC LIMIT 1), '{}'::jsonb)
    -- 0525: Dokter utama goes before it
    || jsonb_build_object('main', (SELECT jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'here', public.booking_eligible(a.tenant_id, p_branch, v.id, v.category, s.id))
         FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = (public.patient_doctor_now(a.tenant_id, public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient)))).doctor_id
          AND public.staff_works_at(a.tenant_id, s.id, NULL, ARRAY['doctor'], 'infinity', NULL, NULL)))), '{}'::jsonb);
END
$$;
