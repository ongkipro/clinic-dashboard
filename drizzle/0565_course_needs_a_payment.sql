-- 0565_course_needs_a_payment: wfront (FF-8, PR-23). Expand only: replaces course_sources_of and course_sources (0560), same signature and rights.
-- A package that was sold and not paid at all is not offered to Jadwalkan Rangkaian and is refused by course_book. One that is partly paid can be scheduled
-- as a whole (the next session opens with the next instalment, BILL-8); course_sources says so with `owing`, without an amount. REVIEW_REQUIRED with 0560.
-- Rollback: the older image ignores the new key.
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
              'left', s.left_n, 'booked', s.booked, 'open', s.open_n, 'last_day', s.last_day, 'from', s.from_day, 'min_days', s.min_days, 'offered', s.offered,
              'owing', s.kind = 'package' AND EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = a.tenant_id AND pk.id = s.id AND pk.invoice_id IS NOT NULL AND public.package_paid(pk) + pk.moved_to_balance < pk.price)))
         FROM public.course_sources_of(a.tenant_id, p_branch, p_patient) s), '[]'::jsonb));
END
$$;
