-- 0648_plan_session_timing: the doctor says how many days lie between the sessions of a plan item; the plan reader gives what was done and what is booked,
-- the series page starts from that distance, and Belum Dijadwalkan also lists plans without an appointment. Expand only.
ALTER TABLE public.plan_details ADD COLUMN session_days jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE public.plan_details ADD CONSTRAINT plan_details_session_days_check CHECK (jsonb_typeof(session_days) = 'object');--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.plan_details_set(p_exam uuid, p_plan uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft(p_exam);
  c public.care_plans := public.exam_plan(e, p_plan);
  v_id uuid;
  k text;
  w jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'expected_result' - 'stage_weeks' - 'session_days' <> '{}'::jsonb OR jsonb_typeof(p -> 'stage_weeks') IS DISTINCT FROM 'object'
     OR p ? 'session_days' AND jsonb_typeof(p -> 'session_days') <> 'object' THEN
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
  FOR k, w IN SELECT * FROM jsonb_each(coalesce(p -> 'session_days', '{}'::jsonb)) LOOP
    IF jsonb_typeof(w) <> 'number' OR w::text !~ '^[0-9]{1,3}$' OR w::text::integer NOT BETWEEN 1 AND 365
       OR NOT EXISTS (SELECT 1 FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
                       WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.id::text = k AND t.removed_at IS NULL AND it.kind = 'service') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: session_days' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  -- a sender that does not know the distances yet leaves them as they are
  INSERT INTO public.plan_details (tenant_id, branch_id, plan_id, examination_id, expected_result, stage_weeks, session_days, recorded_by, recorded_as)
  VALUES (e.tenant_id, e.branch_id, c.id, e.id, public.safety_text(p, 'expected_result', 3, 500, false), p -> 'stage_weeks',
    coalesce(p -> 'session_days', (SELECT d.session_days FROM public.plan_details d WHERE d.tenant_id = c.tenant_id AND d.plan_id = c.id ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1), '{}'::jsonb), e.author_id, 'doctor') RETURNING id INTO v_id;
  PERFORM public.exam_changed(e.branch_id, 'CarePlanUpdated', 'care_plan', c.id, 'plan_details_set', jsonb_build_object('plan_id', c.id, 'examination_id', e.id));
  RETURN v_id;
END
$$;--> statement-breakpoint
-- An appointment that still stands: it has not ended and nobody came yet, or the patient is here on an open visit and its treatment has not begun.
CREATE FUNCTION public.appointment_stands(ap public.appointments) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.appointment_live(ap) AND CASE WHEN ap.state <> 'arrived' THEN ap.ends_at > clock_timestamp()
    ELSE EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.closed_at IS NULL
                    AND (v.appointment_id = ap.id OR EXISTS (SELECT 1 FROM public.visit_joined_appointments j WHERE j.tenant_id = ap.tenant_id AND j.visit_id = v.id AND j.appointment_id = ap.id))
                    AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
                                      JOIN public.catalog_versions x ON x.tenant_id = t.tenant_id AND x.id = t.catalog_version_id
                                      JOIN public.catalog_versions o ON o.tenant_id = ap.tenant_id AND o.id = ap.catalog_version_id
                                     WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND x.item_id = o.item_id)) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_stands(public.appointments) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_plans(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    'clinic', public.clinic_brand(a.tenant_id), 'legal', public.clinic_legal_below(a.tenant_id), 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'plans', public.exam_plans_json(a.tenant_id, p_patient, a.branch_id, a.role = 'doctor'),
    'states', CASE WHEN v_visit IS NULL THEN '{}'::jsonb ELSE public.plan_item_states(a.tenant_id, v_visit) END,
    'extras', coalesce((SELECT jsonb_object_agg(c.id, jsonb_strip_nulls(jsonb_build_object('from', (c.created_at AT TIME ZONE b.timezone)::date, 'branch', b.name, 'stage_weeks', d.stage_weeks, 'session_days', d.session_days,
          'expected_result', CASE WHEN a.role <> 'fo_cashier' THEN d.expected_result END,
          'think_until', (SELECT n.until_on FROM public.plan_choice_notes n WHERE n.tenant_id = c.tenant_id AND n.plan_id = c.id AND n.kind = 'think' ORDER BY n.recorded_at DESC, n.id DESC LIMIT 1),
          'silent', (SELECT jsonb_agg(t.id) FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND public.plan_item_silent(t.tenant_id, t.id)),
          'min_days', (SELECT jsonb_object_agg(q.id, q.min_days) FROM (SELECT t.id, (public.interval_rule_at(t.tenant_id, cv.item_id, v_today)).min_days FROM public.plan_items t
              JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL) q WHERE q.min_days IS NOT NULL))))
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        LEFT JOIN LATERAL (SELECT pd.expected_result, pd.stage_weeks, pd.session_days FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = a.tenant_id AND c.state = 'active' AND c.patient_id = ANY (x.people)), '{}'::jsonb),
    -- the days a service of the plan was given, and what is booked for a service: for the time line
    'given', coalesce((SELECT jsonb_object_agg(q.id, q.days) FROM (
        SELECT t.id, jsonb_agg((coalesce(e.finished_at, e.started_at) AT TIME ZONE b.timezone)::date ORDER BY e.started_at, e.id) AS days
          FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
          CROSS JOIN LATERAL public.treatment_item_chain(t.tenant_id, t.id) k
          JOIN public.treatment_executions e ON e.tenant_id = t.tenant_id AND e.plan_item_id = ANY (k.items) AND (e.state <> 'finished' OR e.counted)
          JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
         WHERE c.tenant_id = a.tenant_id AND c.state = 'active' AND c.patient_id = ANY (x.people) GROUP BY t.id) q), '{}'::jsonb),
    'booked', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', cv.item_id, 'starts_at', ap.starts_at, 'on', (ap.starts_at AT TIME ZONE b.timezone)::date, 'branch', b.name) ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (x.people) AND public.appointment_stands(ap)), '[]'::jsonb),
    'next', (SELECT jsonb_build_object('starts_at', ap.starts_at, 'branch', b.name) FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
              WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (x.people) AND ap.state <> 'arrived' AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1),
    'goals', CASE WHEN a.role <> 'fo_cashier' THEN (SELECT jsonb_strip_nulls(jsonb_build_object('hope', i.hope, 'event_name', i.event_name, 'event_on', i.event_on, 'budget_month', i.budget_month, 'said_on', i.created_at))
        FROM public.intakes i WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (x.people) AND num_nonnulls(i.hope, i.event_on, i.budget_month) > 0 AND (i.state = 'sent' OR i.author_id = a.staff_id)
       ORDER BY i.created_at DESC, i.id DESC LIMIT 1) END);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.course_sources_of(p_tenant uuid, p_branch uuid, p_patient uuid)
RETURNS TABLE (kind text, id uuid, item_id uuid, version_id uuid, title text, service text, stage integer, left_n integer, booked integer, open_n integer, last_day date, from_day date, min_days integer, offered boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_people uuid[] := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient));
  v_today date := public.followup_branch_today(p_tenant, p_branch, clock_timestamp());
  v_shared uuid[];
  v_visit uuid;
  v_states jsonb := '{}';
BEGIN
  SELECT coalesce(array_agg(DISTINCT q.id), '{}') INTO v_shared
    FROM public.packages pk
    CROSS JOIN LATERAL (SELECT pk.patient_id AS id UNION ALL SELECT b.patient_id FROM public.package_beneficiaries b WHERE b.tenant_id = pk.tenant_id AND b.package_id = pk.id AND b.removed_at IS NULL) o
    CROSS JOIN LATERAL unnest(public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, o.id))) q(id)
   WHERE pk.tenant_id = p_tenant AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
     AND (pk.patient_id = ANY (v_people) OR EXISTS (SELECT 1 FROM public.package_beneficiaries b WHERE b.tenant_id = p_tenant AND b.package_id = pk.id AND b.removed_at IS NULL AND b.patient_id = ANY (v_people)))
     AND public.package_patient_may_use(p_tenant, pk.id, p_patient);
  -- A plan is read at a branch where the patient has been or has an appointment (as patient_plans).
  IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.branch_id = p_branch AND v.patient_id = ANY (v_people))
     OR EXISTS (SELECT 1 FROM public.appointments x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.patient_id = ANY (v_people)) THEN
    SELECT v.id INTO v_visit FROM public.visits v WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (v_people) ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1;
    v_states := CASE WHEN v_visit IS NULL THEN '{}'::jsonb ELSE public.plan_item_states(p_tenant, v_visit) END;
  ELSE
    v_states := NULL;
  END IF;
  RETURN QUERY
  WITH src AS (
    SELECT 'package'::text AS kind, pk.id, s.service_item_id AS item_id, cv.name AS title, NULL::integer AS stage, count(*)::integer AS left_n, public.package_last_day(pk) AS last_day, NULL::date AS stage_day, pk.created_at
      FROM public.packages pk
      JOIN public.package_sessions s ON s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available'
      JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
     WHERE pk.tenant_id = p_tenant AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp() AND pk.patient_id = ANY (v_shared) AND public.package_patient_may_use(p_tenant, pk.id, p_patient)
       AND (pk.invoice_id IS NULL OR public.package_paid(pk) > 0) -- sold and nothing received yet: nothing to schedule
     GROUP BY pk.id, pk.tenant_id, s.service_item_id, cv.name, pk.created_at
    UNION ALL
    SELECT 'plan', t.id, it.id, NULL, t.stage, least(greatest(0, t.qty - coalesce((v_states -> t.id::text ->> 'done')::numeric, 0)), CASE WHEN public.plan_item_one_a_visit(t.tenant_id, t.id) THEN t.qty ELSE 1 END)::integer, NULL, -- toxin, filler, threads: one visit, whatever the amount
           ((c.created_at AT TIME ZONE b.timezone)::date + 7 * (d.stage_weeks ->> t.stage::text)::integer), t.created_at
      FROM public.care_plans c
      JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
      JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id AND it.kind = 'service'
      LEFT JOIN LATERAL (SELECT pd.stage_weeks FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
     WHERE v_states IS NOT NULL AND c.tenant_id = p_tenant AND c.state = 'active' AND c.patient_id = ANY (v_people)
       AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND NOT public.contraindication_held(t.tenant_id, t.id) AND NOT public.plan_item_silent(t.tenant_id, t.id)),
  stands AS ( -- what already stands for a service: to come, or here today and neither begun nor on a session kept for the visit
    SELECT i.item_id, i.kind, count(ap.id)::integer AS n, max((ap.starts_at AT TIME ZONE ab.timezone)::date) FILTER (WHERE ap.patient_id = ANY (v_people)) AS last_on
      FROM (SELECT DISTINCT src.item_id, src.kind FROM src) i
      JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.item_id = i.item_id
      JOIN public.appointments ap ON ap.tenant_id = p_tenant AND ap.catalog_version_id = cv.id AND ap.patient_id = ANY (CASE WHEN i.kind = 'package' THEN v_people || v_shared ELSE v_people END)
      JOIN public.branches ab ON ab.tenant_id = ap.tenant_id AND ab.id = ap.branch_id
     WHERE public.appointment_live(ap) AND CASE WHEN ap.state <> 'arrived' THEN ap.ends_at > clock_timestamp()
       ELSE EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.closed_at IS NULL
                       AND (v.appointment_id = ap.id OR EXISTS (SELECT 1 FROM public.visit_joined_appointments j WHERE j.tenant_id = ap.tenant_id AND j.visit_id = v.id AND j.appointment_id = ap.id))
                       AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = v.tenant_id AND s.reserved_visit_id = v.id AND s.service_item_id = i.item_id)
                       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
                                         JOIN public.catalog_versions x ON x.tenant_id = t.tenant_id AND x.id = t.catalog_version_id
                                        WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND x.item_id = i.item_id)) END
     GROUP BY i.item_id, i.kind)
  SELECT q.kind, q.id, q.item_id, av.id, q.title, coalesce(av.name, ''), q.stage, q.left_n, coalesce(st.n, 0),
         least(q.left_n, greatest(0, (sum(q.left_n) OVER (PARTITION BY q.kind, q.item_id))::integer - coalesce(st.n, 0))), q.last_day,
         greatest(v_today, coalesce(greatest(lo.d, st.last_on) + coalesce(pd.days, r.min_days, 30), v_today), coalesce(q.stage_day, v_today)), r.min_days,
         av.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch AND bs.item_id = q.item_id)
    FROM src q
    LEFT JOIN LATERAL (SELECT cv.id, cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.item_id = q.item_id AND cv.state = 'active' AND cv.treatment_min IS NOT NULL ORDER BY cv.id DESC LIMIT 1) av ON true
    LEFT JOIN stands st ON st.item_id = q.item_id AND st.kind = q.kind
    CROSS JOIN LATERAL (SELECT public.interval_last_on(p_tenant, p_patient, q.item_id, NULL) AS d) lo
    LEFT JOIN LATERAL (SELECT (d.session_days ->> q.id::text)::integer AS days FROM public.plan_items t JOIN public.plan_details d ON d.tenant_id = t.tenant_id AND d.plan_id = t.plan_id
                        WHERE q.kind = 'plan' AND t.tenant_id = p_tenant AND t.id = q.id ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1) pd ON true
    LEFT JOIN LATERAL public.interval_rule_here(p_tenant, p_branch, q.item_id, v_today) r ON true
   WHERE q.left_n > 0
   ORDER BY q.kind, q.stage NULLS FIRST, q.last_day NULLS LAST, q.created_at, q.id, q.item_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.course_sources(p_branch uuid, p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) OR public.patient_is_merged(a.tenant_id, p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'today', public.followup_branch_today(a.tenant_id, p_branch, clock_timestamp()),
    'busy', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'from', ap.starts_at, 'to', ap.ends_at) ORDER BY ap.starts_at) FROM public.appointments ap
              WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient))) AND public.appointment_live(ap) AND ap.ends_at > clock_timestamp()), '[]'::jsonb),
    'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', s.kind, 'id', s.id, 'item_id', s.item_id, 'version_id', s.version_id, 'title', s.title, 'service', s.service, 'stage', s.stage,
              'left', s.left_n, 'booked', s.booked, 'open', s.open_n, 'last_day', s.last_day, 'from', s.from_day, 'min_days', s.min_days,
              'plan_days', CASE WHEN s.kind = 'plan' THEN (SELECT (d.session_days ->> s.id::text)::integer FROM public.plan_items t JOIN public.plan_details d ON d.tenant_id = t.tenant_id AND d.plan_id = t.plan_id
                             WHERE t.tenant_id = a.tenant_id AND t.id = s.id ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1) END, 'offered', s.offered,
              'owing', s.kind = 'package' AND EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = a.tenant_id AND pk.id = s.id AND pk.invoice_id IS NOT NULL AND public.package_paid(pk) + pk.moved_to_balance < pk.price)))
         FROM public.course_sources_of(a.tenant_id, p_branch, p_patient) s), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- Plans that run, by what comes next: a patient with a live appointment ahead is "booked", one who asked for time is "thinking", the rest waits for the desk.
-- Counted from the first signed examination on; items refused, held or silenced are no work. No condition, note or dose leaves it.
CREATE FUNCTION public.plan_unscheduled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read plans without an appointment' USING ERRCODE = '42501';
  END IF;
  IF a.role NOT IN ('owner','central_cs') AND a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an active branch is needed' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH p AS MATERIALIZED (
      SELECT c.id, c.patient_id, c.branch_id, c.title, c.created_by, b.name AS branch, (clock_timestamp() AT TIME ZONE b.timezone)::date AS today, (c.created_at AT TIME ZONE b.timezone)::date AS made_on,
             public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)) AS people, d.stage_weeks, d.session_days
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        JOIN public.examinations e ON e.tenant_id = c.tenant_id AND e.id = c.created_exam_id AND e.state <> 'draft'
        LEFT JOIN LATERAL (SELECT pd.stage_weeks, pd.session_days FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = a.tenant_id AND c.state = 'active' AND (a.role IN ('owner','central_cs') OR c.branch_id = a.branch_id)),
    i AS MATERIALIZED (
      SELECT p.id AS plan_id, t.id, t.stage, cv.item_id, cv.name, m.qty, least(m.qty, g.n) AS done, greatest(0, m.qty - g.n) AS left_n, g.last_on
        FROM p JOIN public.plan_items t ON t.tenant_id = a.tenant_id AND t.plan_id = p.id AND t.removed_at IS NULL
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id AND it.kind = 'service'
        CROSS JOIN LATERAL public.treatment_item_chain(t.tenant_id, t.id) k
        CROSS JOIN LATERAL (SELECT CASE WHEN public.plan_item_one_a_visit(t.tenant_id, t.id) THEN t.qty ELSE 1 END AS qty) m -- visits: toxin, filler and threads go in at one, whatever the amount (planSessions)
        CROSS JOIN LATERAL (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0)::integer AS n, max((coalesce(e.finished_at, e.started_at) AT TIME ZONE b.timezone)::date) AS last_on
                              FROM public.treatment_executions e JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
                             WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = ANY (k.items) AND (e.state <> 'finished' OR e.counted)) g
       WHERE NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND NOT public.contraindication_held(t.tenant_id, t.id) AND NOT public.plan_item_silent(t.tenant_id, t.id)),
    n AS (SELECT DISTINCT ON (i.plan_id) i.* FROM i WHERE i.left_n > 0 ORDER BY i.plan_id, i.stage, i.done DESC, i.id), -- a service already begun goes on first
    w AS MATERIALIZED (
      SELECT p.*, n.id AS plan_item_id, n.item_id, n.name AS service, n.stage, s.left_n, s.done, s.qty,
             greatest(p.made_on, coalesce(p.made_on + 7 * (p.stage_weeks ->> n.stage::text)::integer, p.made_on),
                      n.last_on + coalesce((p.session_days ->> n.id::text)::integer, r.min_days, 30)) AS due_on,
             EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (p.people) AND public.appointment_stands(ap)) AS booked,
             coalesce((SELECT q.until_on FROM public.plan_choice_notes q WHERE q.tenant_id = a.tenant_id AND q.plan_id = p.id AND q.kind = 'think' ORDER BY q.recorded_at DESC, q.id DESC LIMIT 1) > p.today, false) AS thinking
        FROM p JOIN n ON n.plan_id = p.id
        CROSS JOIN LATERAL (SELECT sum(x.left_n) AS left_n, sum(x.done) AS done, sum(x.qty) AS qty FROM i x WHERE x.plan_id = p.id) s
        LEFT JOIN LATERAL public.interval_rule_here(a.tenant_id, p.branch_id, n.item_id, p.today) r ON true),
    v AS (SELECT * FROM w WHERE NOT w.booked AND NOT w.thinking)
    SELECT jsonb_build_object('running', (SELECT count(*) FROM w), 'booked', (SELECT count(*) FROM w WHERE w.booked), 'thinking', (SELECT count(*) FROM w WHERE w.thinking AND NOT w.booked),
      'total', (SELECT count(*) FROM v), 'due', (SELECT count(*) FROM v WHERE v.due_on <= v.today), 'rows', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'patient', public.kasir_patient_json(a.tenant_id, x.patient_id, false), 'branch_id', x.branch_id, 'branch', x.branch, 'title', x.title,
                 'doctor', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = a.tenant_id AND st.id = x.created_by), 'plan_item_id', x.plan_item_id, 'item_id', x.item_id, 'service', x.service,
                 'stage', x.stage, 'left', x.left_n, 'done', x.done, 'qty', x.qty, 'due_on', x.due_on, 'due', x.due_on <= x.today) ORDER BY x.due_on, x.id)
          FROM (SELECT * FROM v ORDER BY v.due_on, v.id LIMIT 200) x), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_unscheduled() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.plan_unscheduled() TO clinic_app;
