-- HYG-AUDIT-117: two front-office writers met a live appointment without saying so (PR-6, PR-7, PR-71, PR-2; DEC-054, DEC-057, DEC-058).
-- Each gets a sibling with one more argument, the explicit answer of the person at the screen; the old signature stays (expand-only,
-- the previous image still runs) and asks with `false`, so neither path can skip the check. No existing row is read or changed here.
--
-- visit_walk_in(patient, branch, separate): the 0067 body plus one check. A patient with a booked or confirmed appointment today (branch
-- time) at this branch is refused `has_appointment`: the walk-in would leave the booking open, with its reservations and a held DP that a
-- later no-show forfeits. p_separate = true opens a genuinely separate visit and is audited as such.
CREATE FUNCTION public.visit_walk_in(p_patient uuid, p_branch uuid, p_separate boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  b public.branches := public.queue_branch(a, p_branch);
  v public.visits;
  t public.queue_tickets;
  v_booked boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) OR public.patient_is_merged(a.tenant_id, p_patient) THEN -- T-042
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient)) AND x.closed_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_open' USING ERRCODE = '55000';
  END IF;
  -- HYG-AUDIT-117: the states visit_check_in accepts, over the merge cluster.
  v_booked := EXISTS (SELECT 1 FROM public.appointments ap
                       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient))
                         AND ap.state IN ('booked','confirmed')
                         AND (ap.starts_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date);
  IF v_booked AND p_separate IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: has_appointment' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.visits (tenant_id, branch_id, patient_id, kind, checked_in_by)
  VALUES (a.tenant_id, b.id, p_patient, 'walk_in', a.staff_id)
  RETURNING * INTO v;
  t := public.queue_issue(v);
  PERFORM public.visit_changed(v, 'VisitCheckedIn', CASE WHEN v_booked THEN 'visit_walk_in_separate' ELSE 'visit_walk_in' END);
  RETURN jsonb_build_object('visit_id', v.id, 'number', public.queue_number(t));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_walk_in(uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_walk_in(uuid, uuid, boolean) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_walk_in(p_patient uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN public.visit_walk_in(p_patient, p_branch, false);
END
$$;--> statement-breakpoint

-- branch_closure_add(..., over_appointments): the 0058 body plus the DEC-054 check leave_add makes. A closure over a live appointment is
-- refused `appointment_conflict`; p_over_appointments = true still records it (an emergency closure), audited as such. The check follows
-- the insert, so an invalid or overlapping closure keeps its own answer; the refusal rolls the insert back.
CREATE FUNCTION public.branch_closure_add(p_branch uuid, p_date date, p_from time, p_until time, p_reason text, p_over_appointments boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  b := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_branch, true);
  PERFORM public.booking_expire_holds(a.tenant_id); -- as leave_add: expired holds never block
  IF p_date IS NULL OR p_date < (clock_timestamp() AT TIME ZONE b.timezone)::date OR p_date > (clock_timestamp() AT TIME ZONE b.timezone)::date + 730 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: closure_date' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.branch_closures (tenant_id, branch_id, closed_on, from_time, until_time, reason, created_by)
    VALUES (a.tenant_id, p_branch, p_date, p_from, p_until, btrim(coalesce(p_reason, '')), a.staff_id) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation THEN
    DECLARE v_c text;
    BEGIN
      GET STACKED DIAGNOSTICS v_c = CONSTRAINT_NAME;
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', coalesce(NULLIF(v_c, ''), 'invalid value') USING ERRCODE = '22023';
    END;
  END;
  -- HYG-AUDIT-117 (DEC-054, UX-33): live appointments that overlap the closed interval, in branch time.
  IF EXISTS (SELECT 1 FROM public.appointments ap
              WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch
                AND public.appointment_live(ap) AND ap.ends_at > clock_timestamp()
                AND (ap.starts_at AT TIME ZONE b.timezone) < CASE WHEN p_until IS NULL THEN (p_date + 1)::timestamp ELSE p_date + p_until END
                AND (ap.ends_at AT TIME ZONE b.timezone) > p_date + coalesce(p_from, time '00:00')) THEN
    IF p_over_appointments IS NOT TRUE THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment_conflict' USING ERRCODE = '55000';
    END IF;
    PERFORM public.audit_append('settings_change', 'branch_closure', v_id, 'success', 'branch_closure_over_appointments');
  END IF;
  PERFORM public.branch_changed(p_branch, 'closures', 'branch_closure', v_id);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_closure_add(uuid, date, time, time, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_closure_add(uuid, date, time, time, text, boolean) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_closure_add(p_branch uuid, p_date date, p_from time, p_until time, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN public.branch_closure_add(p_branch, p_date, p_from, p_until, p_reason, false);
END
$$;
