-- 0560_course_and_friends: wfront (FF-8, FF-9; PR-6, PR-23, PR-83, UX-5). Expand only: new functions on appointment_links (0520). It books and lets
-- arrive several appointments at once: REVIEW_REQUIRED.
-- FF-8 Jadwalkan Rangkaian: a package of five sessions or five treatments of a plan were booked one by one, and nobody saw how many were still to be
-- booked. course_sources says what of a patient can be scheduled: `left` paid or planned and not given, `booked` appointments that already stand for the
-- same service, `open` the rest. course_book books that many at most, each by booking_create, all or none, and ties them (kind course).
--   * a package counts its sessions still available, a plan item what is not done by plan_item_states (0455); items refused, held by the doctor or not to
--     be offered again are left out.
--   * two packages with the same service share the appointments that stand; a package that is shared counts those of everybody who may use it.
--   * a session after the last day of the package is refused. The confirmed interval of the clinic is proposed and warned about, as in Janji Baru.
-- FF-9 Datang Bersama: appointment_add_friend books another patient at the same time and ties both (kind friends, at most four); each keeps an own
-- appointment, number, record and bill. visit_check_in_friends lets everybody who still stands that day arrive in one press.
-- Rollback: the older image never calls these functions; what they booked are ordinary appointments.
CREATE FUNCTION public.course_sources_of(p_tenant uuid, p_branch uuid, p_patient uuid)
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
     GROUP BY pk.id, pk.tenant_id, s.service_item_id, cv.name, pk.created_at
    UNION ALL
    SELECT 'plan', t.id, it.id, NULL, t.stage, greatest(0, t.qty - coalesce((v_states -> t.id::text ->> 'done')::numeric, 0))::integer, NULL,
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
         greatest(v_today, coalesce(greatest(lo.d, st.last_on) + coalesce(r.min_days, 30), v_today), coalesce(q.stage_day, v_today)), r.min_days,
         av.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch AND bs.item_id = q.item_id)
    FROM src q
    LEFT JOIN LATERAL (SELECT cv.id, cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.item_id = q.item_id AND cv.state = 'active' AND cv.treatment_min IS NOT NULL ORDER BY cv.id DESC LIMIT 1) av ON true
    LEFT JOIN stands st ON st.item_id = q.item_id AND st.kind = q.kind
    CROSS JOIN LATERAL (SELECT public.interval_last_on(p_tenant, p_patient, q.item_id, NULL) AS d) lo
    LEFT JOIN LATERAL public.interval_rule_here(p_tenant, p_branch, q.item_id, v_today) r ON true
   WHERE q.left_n > 0
   ORDER BY q.kind, q.stage NULLS FIRST, q.last_day NULLS LAST, q.created_at, q.id, q.item_id;
END
$$;--> statement-breakpoint
-- For the booking roles: names of package and service, numbers and days. No title or condition of the plan, no note, no amount.
CREATE FUNCTION public.course_sources(p_branch uuid, p_patient uuid) RETURNS jsonb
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
              'left', s.left_n, 'booked', s.booked, 'open', s.open_n, 'last_day', s.last_day, 'from', s.from_day, 'min_days', s.min_days, 'offered', s.offered))
         FROM public.course_sources_of(a.tenant_id, p_branch, p_patient) s), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- p_items: [{"start": instant, "staff": uuid or null}], one a day, at most what is open. All of them or none.
CREATE FUNCTION public.course_book(p_branch uuid, p_patient uuid, p_kind text, p_source uuid, p_item uuid, p_items jsonb, p_channel text, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  s record;
  i record;
  v_ids uuid[] := '{}';
  v_link uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) OR public.patient_is_merged(a.tenant_id, p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sessions' USING ERRCODE = '22023';
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  SELECT * INTO s FROM public.course_sources_of(a.tenant_id, p_branch, p_patient) x WHERE x.kind = p_kind AND x.id = p_source AND x.item_id = p_item;
  IF s.id IS NULL OR s.version_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: nothing to schedule' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_array_length(p_items) > s.open_n THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: course_rest' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(DISTINCT ((x.value ->> 'start')::timestamptz AT TIME ZONE b.timezone)::date) FROM jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: one_a_day' USING ERRCODE = '22023';
  END IF;
  IF s.last_day IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE ((x.value ->> 'start')::timestamptz AT TIME ZONE b.timezone)::date > s.last_day) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: package_ends' USING ERRCODE = '22023';
  END IF;
  FOR i IN SELECT (x.value ->> 'start')::timestamptz AS at, (x.value ->> 'staff')::uuid AS staff FROM jsonb_array_elements(p_items) x ORDER BY 1 LOOP
    v_ids := v_ids || (public.booking_create(p_branch, p_patient, s.version_id, i.at, i.staff, p_channel, NULL, NULL, p_note, false) ->> 'appointment_id')::uuid;
  END LOOP;
  IF cardinality(v_ids) > 1 THEN
    v_link := public.appointments_tie(a.tenant_id, 'course', v_ids);
  END IF;
  RETURN jsonb_build_object('link_id', v_link, 'appointments', to_jsonb(v_ids));
END
$$;--> statement-breakpoint

-- ── Datang Bersama (FF-9) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.appointment_add_friend(p_appointment uuid, p_patient uuid, p_version uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.appointments;
  v_link uuid;
  r jsonb;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  ap := public.appointment_open(p_appointment); -- role, clinic and branch
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM public.appointment_mates(ap, 'friends')) >= 4 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: friends_full' USING ERRCODE = '55000';
  END IF;
  IF public.patient_canonical(a.tenant_id, p_patient) = public.patient_canonical(a.tenant_id, ap.patient_id)
     OR EXISTS (SELECT 1 FROM public.appointment_mates(ap, 'friends') m WHERE public.patient_canonical(a.tenant_id, m.patient_id) = public.patient_canonical(a.tenant_id, p_patient)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_patient' USING ERRCODE = '22023';
  END IF;
  r := public.booking_create(ap.branch_id, p_patient, p_version, ap.starts_at, p_staff, ap.channel, NULL, NULL, NULL, false);
  SELECT l.link_id INTO v_link FROM public.appointment_links l WHERE l.tenant_id = a.tenant_id AND l.kind = 'friends' AND l.appointment_id = ap.id;
  IF v_link IS NULL THEN
    v_link := public.appointments_tie(a.tenant_id, 'friends', ARRAY[ap.id, (r ->> 'appointment_id')::uuid]);
  ELSE
    INSERT INTO public.appointment_links (tenant_id, branch_id, link_id, kind, appointment_id, linked_by, linked_as)
    VALUES (a.tenant_id, ap.branch_id, v_link, 'friends', (r ->> 'appointment_id')::uuid, a.staff_id, a.role);
  END IF;
  RETURN jsonb_build_object('link_id', v_link, 'appointment_id', r ->> 'appointment_id');
END
$$;--> statement-breakpoint
-- Everybody of the group who still stands that day arrives, each with an own visit (and with the other services of that visit). [visit ids], the pressed one first.
CREATE FUNCTION public.visit_check_in_friends(p_appointment uuid) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_out uuid[];
  v_all uuid[];
  x uuid;
BEGIN
  SELECT array_agg(m.id ORDER BY m.starts_at, m.id) INTO v_all FROM public.appointments ap CROSS JOIN LATERAL public.appointment_mates(ap, 'friends') m
   WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_appointment AND m.id <> ap.id AND m.state IN ('booked','confirmed');
  v_out := ARRAY[public.visit_check_in_together(p_appointment)];
  FOREACH x IN ARRAY coalesce(v_all, '{}') LOOP
    v_out := v_out || public.visit_check_in_together(x);
  END LOOP;
  RETURN v_out;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.course_sources_of(uuid, uuid, uuid), public.course_sources(uuid, uuid), public.course_book(uuid, uuid, text, uuid, uuid, jsonb, text, text),
  public.appointment_add_friend(uuid, uuid, uuid, uuid), public.visit_check_in_friends(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.course_sources(uuid, uuid), public.course_book(uuid, uuid, text, uuid, uuid, jsonb, text, text),
  public.appointment_add_friend(uuid, uuid, uuid, uuid), public.visit_check_in_friends(uuid) TO clinic_app;
