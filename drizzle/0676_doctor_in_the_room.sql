-- 0676_doctor_in_the_room: what stands between the parts of wave 40. Expand only: one new function without a grant, two bodies replaced, no table and no signature changed.
-- Rollback: the former app reads the same keys; 'assigned' beside the booked person is new and may be missing. Risk: R3 (clinical access), REVIEW_REQUIRED.

-- Who is expected to treat her: the people of her appointments, own appointment first, and the doctor of the visit as Pemeriksaan names them (visit_doctor_now, 0673) before every
-- other doctor. When that doctor comes from the examination or from visit_doctors:
--   one of the booked doctors: nobody gives way (a consultation with one, a laser with the other: both still have her);
--   a doctor from outside the appointments: takes the place of the first booked doctor, whose appointments all give way, and stands last where no doctor is booked;
--   nobody, after a release: the first booked doctor gives way.
-- A nurse, a therapist and a further booked doctor stay. Neither examination nor visit_doctors: the appointments as they are, and nobody for a walk-in.
CREATE FUNCTION public.visit_booked_now(v public.visits) RETURNS TABLE (n integer, staff_id uuid, assigned boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_staff uuid[];
  v_doctor uuid;
  v_how text;
  v_given boolean;
  v_own boolean; -- the doctor of the visit has an appointment of it
  v_was uuid; -- the first booked doctor,
  v_at bigint; -- and the place of the first appointment with that doctor
BEGIN
  SELECT coalesce(array_agg(ap.performer_staff_id ORDER BY (ap.id = v.appointment_id) DESC NULLS LAST, ap.starts_at, ap.id), '{}') INTO v_staff FROM public.appointments ap
   WHERE ap.tenant_id = v.tenant_id AND ap.id IN (SELECT v.appointment_id UNION ALL SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id);
  SELECT d.doctor_id, d.how INTO v_doctor, v_how FROM public.visit_doctor_now(v.tenant_id, v.id) d;
  v_given := coalesce(v_how <> 'booked', false); -- no row at all: no doctor anywhere
  v_own := coalesce(v_doctor = ANY (v_staff), false);
  IF v_given THEN
    SELECT q.s, q.i INTO v_was, v_at FROM unnest(v_staff) WITH ORDINALITY q(s, i) WHERE public.consent_staff_role(v.tenant_id, q.s, v.branch_id, 'doctor') ORDER BY q.i LIMIT 1;
  END IF;
  RETURN QUERY SELECT (row_number() OVER (ORDER BY x.i, x.k))::integer, x.s, x.g FROM (
    SELECT q.i, 1 AS k, q.s, false AS g FROM unnest(v_staff) WITH ORDINALITY q(s, i) WHERE NOT v_given OR q.s IS DISTINCT FROM v_doctor AND (v_own OR q.s IS DISTINCT FROM v_was)
    UNION ALL SELECT coalesce(v_at, cardinality(v_staff) + 1), 0, v_doctor, NOT v_own WHERE v_given AND v_doctor IS NOT NULL) x ORDER BY x.i, x.k;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_booked_now(public.visits) FROM PUBLIC;--> statement-breakpoint

-- 0674 body, two places changed: 'booked' and the last part of 'mine' read visit_booked_now.
CREATE OR REPLACE FUNCTION public.treatment_room_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp' SET jit = off
AS $function$
DECLARE
  a record := public.treatment_actor();
  b public.branches;
  v_today date;
  v_lo timestamptz;
  v_hi timestamptz;
  v_may jsonb;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  IF NOT FOUND OR NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := v_today::timestamp AT TIME ZONE b.timezone;
  v_hi := (v_today + 1)::timestamp AT TIME ZONE b.timezone;
  -- 0674: may this person treat it, once per person and version: the reader, and who started something on the visit (visit_holder_now asks for her)
  SELECT coalesce(jsonb_object_agg(q.staff_id || ':' || q.version_id, public.treatment_may(a.tenant_id, b.id, q.staff_id, q.version_id)), '{}'::jsonb) INTO v_may FROM (
    SELECT DISTINCT w.staff_id, t.catalog_version_id AS version_id FROM public.visits v CROSS JOIN LATERAL (SELECT public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)) AS ids OFFSET 0) cl
      JOIN public.care_plans c ON c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (cl.ids) JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
      CROSS JOIN LATERAL (SELECT a.staff_id UNION SELECT e.started_by FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) w(staff_id)
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi OR v.closed_at >= v_lo AND v.closed_at < v_hi)) q;
  RETURN jsonb_build_object('now', clock_timestamp(), 'today', v_today, 'branch_name', b.name, 'me', a.staff_id,
    'shift_end', (SELECT max(public.roster_instant(s.shift_date, s.ends, b.timezone)) FROM public.staff_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = b.id AND s.staff_id = a.staff_id AND s.shift_date = v_today AND s.kind = 'work'),
    'visits', coalesce((
    SELECT jsonb_agg(x.j ORDER BY x.checked_in_at, x.id) FROM (
      SELECT v.id, v.checked_in_at, jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
               'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'blocker', v.blocker,
               'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                           'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing),
               'room', coalesce(
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.visit_place_now(v.tenant_id, v.id) pl JOIN public.rooms r ON r.tenant_id = v.tenant_id AND r.id = pl.room_id), -- 0674
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.resource_reservations rr JOIN public.rooms r ON r.tenant_id = rr.tenant_id AND r.id = rr.resource_id
                   WHERE rr.tenant_id = v.tenant_id AND (rr.appointment_id = v.appointment_id OR rr.appointment_id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND rr.kind = 'room' AND r.kind = 'treatment'
                   ORDER BY rr.active DESC, (rr.appointment_id = v.appointment_id) DESC NULLS LAST, rr.id LIMIT 1)),
               'taken_by', hs.display_name,
               'holder', CASE WHEN hs.id IS NOT NULL THEN jsonb_build_object('id', hs.id, 'name', hs.display_name, 'since', ho.since, 'note', ho.note, 'me', hs.id = a.staff_id) END,
               'booked', (SELECT jsonb_build_object('id', s.id, 'name', s.display_name, 'assigned', bk.assigned) FROM public.visit_booked_now(v) bk JOIN public.staff s ON s.tenant_id = v.tenant_id AND s.id = bk.staff_id ORDER BY bk.n LIMIT 1),
               'last_finished_at', (SELECT max(e.finished_at) FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id),
               -- "Tugas saya": who treats, assists or supervises, who was set for the patient, or who is booked for the appointment
               'mine', coalesce(ho.staff_id = a.staff_id AND NOT (ho.by_start AND v.treatment = 'done'), false) -- 0674; who only pressed Mulai has nothing more to do once all is done
                 OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), public.treatment_assistant_of(e.tenant_id, e.id), e.supervisor_staff_id))
                 OR ho.staff_id IS NULL AND EXISTS (SELECT 1 FROM public.visit_booked_now(v) bk WHERE bk.staff_id = a.staff_id),
               'items', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage,
                          'execution', x.j) || CASE WHEN x.j IS NULL THEN jsonb_build_object('may', coalesce((v_may ->> (a.staff_id || ':' || t.catalog_version_id))::boolean, false)) ELSE '{}'::jsonb END
                          ORDER BY t.stage, cv.name, t.id)
                   FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                   LEFT JOIN LATERAL (SELECT jsonb_build_object('id', e.id, 'state', e.state, 'stage', e.stage, 'stage_started_at', e.stage_started_at, 'paused_at', e.paused_at, 'outcome', e.outcome) AS j
                                        FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id) x ON true
                  WHERE t.tenant_id = v.tenant_id AND t.id IN ( -- 0187: the two sources by their own index; one OR read every plan item
                          SELECT q.id FROM public.care_plans k JOIN public.plan_items q ON q.tenant_id = k.tenant_id AND q.plan_id = k.id AND q.removed_at IS NULL
                           WHERE k.tenant_id = v.tenant_id AND k.state = 'active' AND k.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, q.id) AND EXISTS (SELECT 1 FROM public.catalog_versions sv JOIN public.catalog_items si ON si.tenant_id = sv.tenant_id AND si.id = sv.item_id AND si.kind = 'service' WHERE sv.tenant_id = q.tenant_id AND sv.id = q.catalog_version_id)
                          UNION SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)), '[]'::jsonb)
             ) AS j
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        CROSS JOIN LATERAL (SELECT public.patient_cluster(v.tenant_id, pt.id) AS ids OFFSET 0) cl
        LEFT JOIN LATERAL public.visit_holder_now(v.tenant_id, v.id, v_may) ho ON true
        LEFT JOIN public.staff hs ON hs.tenant_id = v.tenant_id AND hs.id = ho.staff_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi OR v.closed_at >= v_lo AND v.closed_at < v_hi)
         AND (EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) -- first: a started visit needs no look at its plan
              OR EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                       WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, t.id) AND EXISTS (SELECT 1 FROM public.catalog_versions sv JOIN public.catalog_items si ON si.tenant_id = sv.tenant_id AND si.id = sv.item_id AND si.kind = 'service' WHERE sv.tenant_id = t.tenant_id AND sv.id = t.catalog_version_id)))) x), '[]'::jsonb));
END
$function$;--> statement-breakpoint

-- 0530 body: reads the visit of the own branch only, as treatment_get and rooms_in_use, and the length of a treatment of this patient only.
CREATE OR REPLACE FUNCTION public.rooms_booked_soon(p_visit uuid, p_item uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  v_len interval;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the treatment room' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT make_interval(mins => cv.treatment_min) INTO v_len FROM public.plan_items i JOIN public.care_plans c ON c.tenant_id = i.tenant_id AND c.id = i.plan_id AND c.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, v.patient_id))) JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id WHERE i.tenant_id = a.tenant_id AND i.id = p_item;
  RETURN coalesce((SELECT jsonb_object_agg(q.id, q.at) FROM (
    SELECT t.resource_id AS id, min(t.starts_at) AS at FROM public.booking_taken(a.tenant_id, clock_timestamp(), clock_timestamp() + coalesce(v_len, interval '0'), ARRAY[v.appointment_id]) t
      JOIN public.appointments ap ON ap.tenant_id = a.tenant_id AND ap.id = t.appointment_id AND NOT ap.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, v.patient_id)))
     WHERE t.kind = 'room' AND t.branch_id = v.branch_id AND ap.state <> 'arrived' GROUP BY t.resource_id) q), '{}'::jsonb);
END
$$;
