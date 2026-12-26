-- 0530_walk_in_with_time: wfront (FF-4; PR-71, PR-6, UX-6). Expand only. It books and checks in, in one command: REVIEW_REQUIRED.
-- Somebody walks in and wants a facial now. Until now the visit opened without a place: whoever booked by phone a minute later got the person and the room.
-- visit_walk_in_booked makes the appointment of today (booking_create, channel walk_in) and the arrival (visit_check_in) together, with one queue
-- number, or nothing. The other way to come, without a service, stays as it was (visit_walk_in).
-- Rollback: the older image never calls the new functions.
CREATE FUNCTION public.visit_walk_in_booked(p_patient uuid, p_branch uuid, p_version uuid, p_start timestamptz, p_staff uuid, p_separate boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  b public.branches := public.queue_branch(a, p_branch);
  v_visit uuid;
  r jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) OR public.patient_is_merged(a.tenant_id, p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient)) AND x.closed_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_open' USING ERRCODE = '55000';
  END IF;
  -- as visit_walk_in: the booking she has today comes first, unless this is another visit
  IF p_separate IS NOT TRUE AND EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient))
                AND ap.state IN ('booked','confirmed') AND (ap.starts_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: has_appointment' USING ERRCODE = '55000';
  END IF;
  r := public.booking_create(b.id, p_patient, p_version, p_start, p_staff, 'walk_in', NULL, NULL, NULL, false);
  v_visit := public.visit_check_in((r ->> 'appointment_id')::uuid); -- today and within two hours, or nothing is kept
  RETURN r || jsonb_build_object('visit_id', v_visit, 'number', (SELECT public.queue_number(t) FROM public.queue_tickets t WHERE t.tenant_id = a.tenant_id AND t.visit_id = v_visit));
END
$$;--> statement-breakpoint

-- Where else in the clinic the service is free first, from now until the end of p_to: branch, name and the first time. No patient and no staff name.
CREATE FUNCTION public.booking_first_elsewhere(p_branch uuid, p_version uuid, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF NOT EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = a.tenant_id AND v.id = p_version AND v.state = 'active') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_to IS NULL OR p_to - (clock_timestamp() AT TIME ZONE b.timezone)::date NOT BETWEEN 0 AND 7 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', o.id, 'branch_name', o.name, 'timezone', o.timezone, 'starts_at', f.at) ORDER BY f.at, o.name)
                     FROM public.branches o
                     CROSS JOIN LATERAL (SELECT min(s.starts_at) AS at FROM public.booking_open_starts(a.tenant_id, o.id, p_version, (clock_timestamp() AT TIME ZONE o.timezone)::date, p_to, NULL, NULL, NULL, NULL) s) f
                    WHERE o.tenant_id = a.tenant_id AND o.id <> b.id AND f.at IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- For the room: which rooms are booked for somebody else before a treatment that starts now would be over. {room: time}; a warning, never a block.
CREATE FUNCTION public.rooms_booked_soon(p_visit uuid, p_item uuid) RETURNS jsonb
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
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  SELECT make_interval(mins => cv.treatment_min) INTO v_len FROM public.plan_items i JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id WHERE i.tenant_id = a.tenant_id AND i.id = p_item;
  RETURN coalesce((SELECT jsonb_object_agg(q.id, q.at) FROM (
    SELECT t.resource_id AS id, min(t.starts_at) AS at FROM public.booking_taken(a.tenant_id, clock_timestamp(), clock_timestamp() + coalesce(v_len, interval '0'), ARRAY[v.appointment_id]) t
      JOIN public.appointments ap ON ap.tenant_id = a.tenant_id AND ap.id = t.appointment_id AND NOT ap.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, v.patient_id)))
     WHERE t.kind = 'room' AND t.branch_id = v.branch_id AND ap.state <> 'arrived' GROUP BY t.resource_id) q), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_walk_in_booked(uuid, uuid, uuid, timestamptz, uuid, boolean), public.booking_first_elsewhere(uuid, uuid, date), public.rooms_booked_soon(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_walk_in_booked(uuid, uuid, uuid, timestamptz, uuid, boolean), public.booking_first_elsewhere(uuid, uuid, date), public.rooms_booked_soon(uuid, uuid) TO clinic_app;
