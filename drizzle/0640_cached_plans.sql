-- 0640_cached_plans: three functions that answer the same as before, with less work (found while measuring the demo seed).
-- 1. account_memberships runs once for every request of a signed-in person. A SQL function that cannot be inlined (SECURITY DEFINER) is planned again on
--    every call: 0.4 ms of planning for 0.04 ms of reading. The same query in plpgsql keeps its plan for the connection.
CREATE OR REPLACE FUNCTION public.account_memberships(p_account_id uuid)
 RETURNS TABLE(tenant_id uuid, membership_id uuid, staff_id uuid, role text, branch_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT m.tenant_id, m.id, s.id, r.role,
         CASE WHEN r.role IN ('manager','facility_head','records_officer','fo_cashier','bc',
                              'doctor','nurse','therapist','pharmacist')
              THEN COALESCE((SELECT array_agg(b.branch_id ORDER BY b.branch_id)
                               FROM public.staff_branches b
                              WHERE b.tenant_id = r.tenant_id AND b.staff_role_id = r.id), '{}')
              ELSE NULL END
    FROM public.memberships m
    JOIN public.tenants_registry g ON g.id = m.tenant_id AND g.lifecycle_state <> 'closed'
    JOIN public.staff s ON s.tenant_id = m.tenant_id AND s.membership_id = m.id
    JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id
   WHERE m.account_id = p_account_id
     AND m.effective_from <= now()
     AND (m.effective_to IS NULL OR m.effective_to > now());
END
$function$;--> statement-breakpoint
-- 2. and 3. clock_timestamp() is volatile, so "at > clock_timestamp() - ..." is no condition for an index: every Datang and Pulang (under the clinic's
--    staff_access lock) and every export read the whole Log Audit of the clinic. With the moment in a variable they read the last minutes (audit_events_tenant_at_idx).
CREATE OR REPLACE FUNCTION public.attendance_mark(p_kind text, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  s record;
  o record;
  h record;
  v_now timestamptz;
  v_minute bigint;
  v_id uuid;
  v_today date;
  v_since timestamptz;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF p_kind IS NULL OR p_kind NOT IN ('in','out') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  v_since := clock_timestamp() - interval '10 minutes';
  IF (SELECT count(*) FROM public.audit_events e WHERE e.tenant_id = a.tenant_id AND e.at > v_since AND e.staff_id = a.staff_id
         AND e.action = 'access_denied' AND e.reason_code = 'attendance_code_refused') >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'attendance_codes');
  END IF;
  v_now := clock_timestamp();
  v_minute := floor(extract(epoch FROM v_now) / 60)::bigint;
  SELECT x.id, x.branch_id, b.name, b.timezone INTO s
    FROM public.attendance_screens x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
   WHERE x.tenant_id = a.tenant_id AND x.revoked_at IS NULL AND public.attendance_place(a.tenant_id, a.staff_id, x.branch_id)
     AND p_code IN (public.attendance_code(x.token_hash, v_minute), public.attendance_code(x.token_hash, v_minute - 1))
   ORDER BY x.branch_id = a.branch_id DESC NULLS LAST, x.id LIMIT 1;
  IF NOT FOUND THEN
    PERFORM public.audit_append('access_denied', 'staff', a.staff_id, 'denied', 'attendance_code_refused');
    RETURN jsonb_build_object('ok', false, 'reason', 'attendance_code');
  END IF;
  SELECT * INTO o FROM public.attendance_last(a.tenant_id, a.staff_id, s.branch_id, v_now);
  -- two taps on one place: the button under the finger has become the other one
  IF v_now < coalesce(o.left_at, o.came_at) + interval '2 minutes' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attendance_just_now' USING ERRCODE = '55000';
  END IF;
  IF p_kind = 'in' THEN
    IF o.current AND o.left_at IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attendance_in' USING ERRCODE = '55000';
    END IF;
    v_today := (v_now AT TIME ZONE s.timezone)::date;
    SELECT x.* INTO h FROM public.attendance_shifts(a.tenant_id, s.branch_id, v_today - 1, v_today + 1, a.staff_id) x
     WHERE x.starts - interval '4 hours' <= v_now AND v_now < x.ends ORDER BY x.starts LIMIT 1;
    INSERT INTO public.staff_attendance (tenant_id, branch_id, staff_id, work_date) VALUES (a.tenant_id, s.branch_id, a.staff_id, coalesce(h.work_date, v_today)) RETURNING staff_attendance.id INTO v_id;
    INSERT INTO public.attendance_entries (tenant_id, attendance_id, came_at, screen_id, entered_by, entered_as) VALUES (a.tenant_id, v_id, v_now, s.id, a.staff_id, a.role);
  ELSE
    IF o.id IS NULL OR o.left_at IS NOT NULL AND NOT o.current THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attendance_not_in' USING ERRCODE = '55000';
    END IF;
    v_id := o.id;
    INSERT INTO public.attendance_entries (tenant_id, attendance_id, came_at, left_at, screen_id, entered_by, entered_as) VALUES (a.tenant_id, v_id, o.came_at, v_now, s.id, a.staff_id, a.role);
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'kind', p_kind, 'branch', s.name, 'timezone', s.timezone, 'at', v_now);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.export_allowance()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_since timestamptz;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  PERFORM pg_advisory_xact_lock(hashtextextended('export_allowance:' || a.tenant_id::text || ':' || a.staff_id::text, 0));
  v_since := clock_timestamp() - interval '5 minutes';
  -- MF-9: the files of one download are written in one transaction, so they are one export (xmin is the transaction that wrote the audit row)
  IF (SELECT count(DISTINCT e.xmin::text) FROM public.audit_events e
       WHERE e.tenant_id = a.tenant_id AND e.at > v_since AND e.staff_id = a.staff_id
         AND e.action = 'export' AND e.outcome = 'success'
         AND e.object_kind IN ('report','journal','subledger','coretax','payout_batch','tenant_export')) >= 5 THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: exports' USING ERRCODE = '54000';
  END IF;
END
$function$;
