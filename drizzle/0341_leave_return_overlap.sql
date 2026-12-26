-- 0341_leave_return_overlap: d-lead
-- Leave (PR-48): the same person is not recorded away twice for the same days at one branch, and someone who is back early can be planned again:
-- a leave that has begun could neither be cancelled nor shortened. Replaces staff_leave_guard (0060) and leave_add (0062); leave_return is new; planned_to keeps
-- the end that was planned, to_date the last day taken, so every reader of the leave days is right without a change.
ALTER TABLE "staff_leave" ADD COLUMN "planned_to" date;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.staff_leave_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_today date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'leave is cancelled, never deleted' USING ERRCODE = '42501';
  END IF;
  v_today := public.roster_today(NEW.tenant_id, NEW.branch_id);
  IF TG_OP = 'INSERT' THEN
    IF NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'leave is recorded active; cancellation is a later change' USING ERRCODE = '42501';
    END IF;
    IF NEW.planned_to IS NOT NULL THEN
      RAISE EXCEPTION 'leave is recorded with its end; an earlier return is a later change' USING ERRCODE = '42501';
    END IF;
    IF NEW.from_date < v_today THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: leave_past' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;
  -- 0341: back at work before the leave ends. Only the days from today on fall away; the days taken stay as they were.
  IF OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NULL AND OLD.from_date < v_today AND OLD.to_date >= v_today AND NEW.to_date = v_today - 1
     AND NEW.planned_to = OLD.to_date AND to_jsonb(NEW) - '{to_date,planned_to}'::text[] = to_jsonb(OLD) - '{to_date,planned_to}'::text[] THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.staff_id, NEW.kind, NEW.from_date, NEW.to_date, NEW.reason, NEW.created_by, NEW.created_at, NEW.planned_to)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.staff_id, OLD.kind, OLD.from_date, OLD.to_date, OLD.reason, OLD.created_by, OLD.created_at, OLD.planned_to) THEN
    RAISE EXCEPTION 'leave is never edited; cancel it and add another' USING ERRCODE = '42501';
  END IF;
  IF OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL THEN
    RAISE EXCEPTION 'a leave is cancelled once' USING ERRCODE = '42501';
  END IF;
  IF OLD.from_date < v_today THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: leave_past' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.leave_add(p_branch uuid, p_staff uuid, p_kind text, p_from date, p_to date, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_id uuid := public.uuid_generate_v7();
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
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment_conflict' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.staff_leave (id, tenant_id, branch_id, staff_id, kind, from_date, to_date, reason, created_by)
  VALUES (v_id, a.tenant_id, p_branch, p_staff, p_kind, p_from, p_to, btrim(p_reason), a.staff_id);
  PERFORM public.roster_changed(p_branch, 'leave_added', 'staff_leave', v_id, jsonb_build_object('staff_id', p_staff, 'leave_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.leave_return(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_branch uuid;
  r public.staff_leave;
  v_today date;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN -- as leave_cancel: nothing is learned about which ids exist
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change schedules' USING ERRCODE = '42501';
  END IF;
  SELECT branch_id INTO v_branch FROM public.staff_leave WHERE tenant_id = a.tenant_id AND id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: leave not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.branch_authorize(a.tenant_id, a.staff_id, a.role, v_branch, true);
  SELECT * INTO r FROM public.staff_leave WHERE tenant_id = a.tenant_id AND id = p_id FOR UPDATE;
  v_today := public.roster_today(a.tenant_id, v_branch);
  IF r.cancelled_at IS NOT NULL OR r.from_date >= v_today OR r.to_date < v_today THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: leave_not_running' USING ERRCODE = '55000';
  END IF;
  UPDATE public.staff_leave SET to_date = v_today - 1, planned_to = r.to_date WHERE tenant_id = a.tenant_id AND id = p_id;
  PERFORM public.roster_changed(v_branch, 'leave_returned', 'staff_leave', p_id, jsonb_build_object('staff_id', r.staff_id, 'leave_id', p_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_return(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.leave_return(uuid) TO clinic_app;
