-- 0472_leave_over_appointments: ufront
-- A person who is ill on a booked day could not be recorded as away: leave_add refused until every appointment was moved by hand, so the day stayed open for
-- new bookings and Janji Terdampak stayed empty. As a branch closure (0192): refused with the list, and recorded when the manager says so after seeing it. Expand only.
CREATE FUNCTION public.leave_add(p_branch uuid, p_staff uuid, p_kind text, p_from date, p_to date, p_reason text, p_over_appointments boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_id uuid := public.uuid_generate_v7();
  v_over boolean := false;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  b := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_branch, true);
  PERFORM public.booking_expire_holds(a.tenant_id); -- T-044: expired holds never block
  IF p_kind IS NULL OR p_kind NOT IN ('leave','sick','absent') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  IF p_from < (clock_timestamp() AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: leave_past' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT public.roster_staff_at(a.tenant_id, p_staff, p_branch) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: staff_not_at_branch' USING ERRCODE = '22023';
  END IF;
  -- 0341: a second press, an answer that got lost or a second manager made a second leave for the same days; cancelling one then left the other.
  IF EXISTS (SELECT 1 FROM public.staff_leave x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND x.staff_id = p_staff
                AND x.cancelled_at IS NULL AND x.from_date <= p_to AND x.to_date >= p_from) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: leave_overlap' USING ERRCODE = '55000';
  END IF;
  -- T-044 (UX-33, DEC-053): no live appointment of this staff member at the branch in the leave days.
  IF EXISTS (SELECT 1 FROM public.appointments ap
              WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.performer_staff_id = p_staff
                AND public.appointment_live(ap) AND ap.ends_at > clock_timestamp()
                AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to) THEN
    -- 0472: who is ill or cannot come is away whatever is booked; a planned leave (Cuti) still waits until its appointments are moved.
    IF p_over_appointments IS NOT TRUE OR p_kind = 'leave' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment_conflict' USING ERRCODE = '55000';
    END IF;
    v_over := true;
  END IF;
  INSERT INTO public.staff_leave (id, tenant_id, branch_id, staff_id, kind, from_date, to_date, reason, created_by)
  VALUES (v_id, a.tenant_id, p_branch, p_staff, p_kind, p_from, p_to, btrim(p_reason), a.staff_id);
  PERFORM public.roster_changed(p_branch, 'leave_added', 'staff_leave', v_id, jsonb_build_object('staff_id', p_staff, 'leave_id', v_id));
  IF v_over THEN
    PERFORM public.audit_append('settings_change', 'staff_leave', v_id, 'success', 'leave_over_appointments');
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_add(uuid, uuid, text, date, date, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.leave_add(uuid, uuid, text, date, date, text, boolean) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.leave_add(p_branch uuid, p_staff uuid, p_kind text, p_from date, p_to date, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN public.leave_add(p_branch, p_staff, p_kind, p_from, p_to, p_reason, false);
END
$$;--> statement-breakpoint

-- Setujui of a leave the staff member asked for, with the same answer.
CREATE FUNCTION public.leave_request_decide(p_id uuid, p_approve boolean, p_reason text, p_over_appointments boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  q public.leave_requests;
  v_leave uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN -- as leave_return: nothing is learned about which ids exist
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change schedules' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO q FROM public.leave_requests WHERE tenant_id = a.tenant_id AND id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: leave_request' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.branch_authorize(a.tenant_id, a.staff_id, a.role, q.branch_id, true);
  SELECT * INTO q FROM public.leave_requests WHERE tenant_id = a.tenant_id AND id = p_id FOR UPDATE;
  IF q.requested_by = a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: own_leave_request' USING ERRCODE = '42501';
  END IF;
  IF q.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: leave_request_answered' USING ERRCODE = '55000';
  END IF;
  IF p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF p_approve THEN
    v_leave := public.leave_add(q.branch_id, q.requested_by, q.kind, q.from_date, q.to_date, coalesce(q.note, 'Diajukan sendiri oleh staf'), p_over_appointments);
  END IF;
  UPDATE public.leave_requests SET state = CASE WHEN p_approve THEN 'approved' ELSE 'declined' END, decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(),
         decision_reason = CASE WHEN p_approve THEN NULL ELSE btrim(p_reason) END, leave_id = v_leave
   WHERE tenant_id = a.tenant_id AND id = p_id;
  PERFORM public.audit_append('approval', 'leave_request', p_id, 'success', CASE WHEN p_approve THEN 'leave_request_approved' ELSE 'leave_request_declined' END);
  RETURN v_leave;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_request_decide(uuid, boolean, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.leave_request_decide(uuid, boolean, text, boolean) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.leave_request_decide(p_id uuid, p_approve boolean, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN public.leave_request_decide(p_id, p_approve, p_reason, false);
END
$$;
--> statement-breakpoint

-- Janji Terdampak names a person who is away over booked appointments beside those who left (the 0396 body plus cause 'away').
CREATE OR REPLACE FUNCTION public.booking_resources_down(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((
    WITH down AS (
      SELECT 'room' AS kind, x.id, x.name, 'inactive' AS cause FROM public.rooms x
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND NOT x.is_active
      UNION ALL
      SELECT 'device', x.id, x.label, CASE WHEN x.is_active THEN 'out_of_service' ELSE 'inactive' END FROM public.branch_devices x
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch
         AND (NOT x.is_active OR public.device_is_down(x.tenant_id, x.id))
      UNION ALL
      SELECT 'staff', x.id, x.display_name, x.why FROM (SELECT s.*, c.why FROM public.staff s CROSS JOIN (VALUES ('left'), ('away')) c (why)) x WHERE x.tenant_id = a.tenant_id
    ), held AS (
      SELECT w.kind, w.id, w.name, w.cause, count(*)::int AS n, min(ap.starts_at) AS first_at, max(ap.starts_at) AS last_at
        FROM down w
        JOIN public.resource_reservations r ON r.tenant_id = a.tenant_id AND r.branch_id = p_branch AND r.kind = w.kind AND r.resource_id = w.id AND r.active
        JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
       WHERE public.appointment_live(ap) AND ap.ends_at > clock_timestamp()
         AND CASE WHEN w.kind <> 'staff' THEN true WHEN w.cause = 'left' THEN NOT public.appointment_staffed(ap, NULL, NULL)
                  -- 0472: ill or away on the day of the appointment; never why
                  ELSE public.appointment_staffed(ap, NULL, NULL)
                   AND public.staff_on_leave(ap.tenant_id, w.id, ap.branch_id, (ap.starts_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date) END
       GROUP BY w.kind, w.id, w.name, w.cause
    )
    SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'name', x.name, 'cause', x.cause, 'count', x.n, 'first_at', x.first_at, 'last_at', x.last_at)
                     ORDER BY x.first_at, x.name) FROM held x), '[]'::jsonb);
END
$$;
