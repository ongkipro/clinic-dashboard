-- 0306_access_review_repairs: r-access
-- Repairs after the outside review of staff leaving, record copies, clearing of contacts, promo stops and permits (REVIEW-r-access.md).
-- Functions only: two new helpers, the others under the same signature from their newest body. Expand only. REVIEW_REQUIRED (R3).

-- 1. An appointment is staffed while its performer still works there in a role the booked service asks for. Before, any other clinical role counted, so an
-- appointment for a nurse stayed off every list after the nurse kept only the therapist role.
CREATE FUNCTION public.appointment_staffed(ap public.appointments, p_minus_role text, p_minus_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- the roles of the service (booking_eligible); all three when this person is named for it, or when nothing is written down
  SELECT public.staff_works_at(ap.tenant_id, ap.performer_staff_id, ap.branch_id,
    coalesce((SELECT array_agg(DISTINCT r.role) FROM public.service_staff_eligibility e
                CROSS JOIN LATERAL unnest(CASE WHEN e.role IS NOT NULL THEN ARRAY[e.role] WHEN e.staff_id = ap.performer_staff_id THEN ARRAY['doctor','nurse','therapist'] ELSE '{}' END) r(role)
               WHERE e.tenant_id = ap.tenant_id AND e.version_id = ap.catalog_version_id AND e.mode IN ('performs','supervised')), ARRAY['doctor','nurse','therapist']),
    public.appointment_expected(ap), p_minus_role, p_minus_branch)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_staffed(public.appointments, text, uuid) FROM PUBLIC;--> statement-breakpoint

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
     AND (EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id AND ap.performer_staff_id = p_staff)
            AND (v.doctor IN ('not_started','in_progress') OR v.treatment IN ('not_started','in_progress'))
          OR EXISTS (SELECT 1 FROM public.treatment_executions e
                      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.performer_staff_id = p_staff AND e.finished_at IS NULL))
     AND NOT public.staff_works_at(p_tenant, p_staff, v.branch_id, ARRAY['doctor','nurse','therapist'], clock_timestamp(), p_minus_role, p_minus_branch)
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
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.appointments_unstaffed(p_branch uuid, p_from date, p_to date)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calendar' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT array_agg(ap.id ORDER BY ap.starts_at, ap.id) FROM public.appointments ap
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.starts_at >= p_from::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (p_to + 1)::timestamp AT TIME ZONE b.timezone
       AND ap.state <> 'arrived' AND public.appointment_live(ap) AND public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) > clock_timestamp()
       AND NOT public.appointment_staffed(ap, NULL, NULL)), '{}');
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.appointment_replace_staff(p_appointment uuid, p_staff uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment); -- role, branch and tenant; holds the tenant lock
  v_start timestamptz := public.appointment_expected(ap);
  v_end timestamptz := v_start + (ap.ends_at - ap.starts_at);
  v_held boolean;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') OR v_end <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF public.appointment_staffed(ap, NULL, NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still_works_here' USING ERRCODE = '55000';
  END IF;
  IF p_staff IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: staff' USING ERRCODE = '22023';
  END IF;
  -- The conditions of appointment_staff_options: able to perform the service there, on the roster and free.
  IF p_staff = ap.performer_staff_id OR NOT EXISTS (
       SELECT 1 FROM public.staff s JOIN public.catalog_versions v ON v.tenant_id = s.tenant_id AND v.id = ap.catalog_version_id
        WHERE s.tenant_id = ap.tenant_id AND s.id = p_staff
          AND public.booking_eligible(ap.tenant_id, ap.branch_id, v.id, v.category, s.id)
          AND public.staff_available(s.id, ap.branch_id, v_start, v_end)
          AND NOT public.booking_busy(ap.tenant_id, 'staff', s.id, v_start, v_end)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  UPDATE public.resource_reservations SET active = false
   WHERE tenant_id = ap.tenant_id AND branch_id = ap.branch_id AND appointment_id = ap.id AND kind = 'staff' AND active;
  v_held := FOUND;
  UPDATE public.appointments SET performer_staff_id = p_staff WHERE tenant_id = ap.tenant_id AND id = ap.id;
  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    SELECT ap.tenant_id, ap.branch_id, ap.id, 'staff', p_staff, v_start, v_end WHERE v_held;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.appointment_changed(ap, 'AppointmentStaffReplaced', 'appointment_staff_replaced', jsonb_build_object('from_staff_id', ap.performer_staff_id, 'to_staff_id', p_staff));
  RETURN jsonb_build_object('appointment_id', ap.id, 'staff_id', p_staff);
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.appointments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  r public.appointments := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'appointments are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- T-045: an appointment is created held or booked; the later states come from the writers.
    IF NEW.state NOT IN ('held','booked') THEN
      RAISE EXCEPTION 'an appointment is created held or booked' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- appointment_replace_staff: another performer for a scheduled appointment whose performer no longer works at the branch at that time;
  -- nothing else changes. The performer's own reservation was released first; the room and the devices stay reserved (0275).
  IF NEW.performer_staff_id IS DISTINCT FROM OLD.performer_staff_id AND OLD.state IN ('booked','confirmed')
     AND to_jsonb(NEW) - 'performer_staff_id' = to_jsonb(OLD) - 'performer_staff_id'
     AND NOT public.appointment_staffed(OLD, NULL, NULL)
     AND NOT EXISTS (SELECT 1 FROM public.resource_reservations rr
                      WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.kind = 'staff' AND rr.active) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.catalog_version_id, NEW.performer_staff_id, NEW.starts_at, NEW.ends_at,
      NEW.channel, NEW.source, NEW.campaign, NEW.note, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.catalog_version_id, OLD.performer_staff_id, OLD.starts_at, OLD.ends_at,
      OLD.channel, OLD.source, OLD.campaign, OLD.note, OLD.created_by, OLD.created_as, OLD.created_at) THEN
    RAISE EXCEPTION 'an appointment keeps its patient, service, performer, time and source' USING ERRCODE = '42501';
  END IF;
  -- T-045 (PR-83, DEC-055): held → booked; booked → confirmed; booked|confirmed → cancelled, no-show,
  -- rescheduled or arrived (T-047). A releasing state needs its reservations released first.
  IF NOT (OLD.state = 'held' AND NEW.state = 'booked' AND NEW.hold_until IS NULL
          OR OLD.state = 'held' AND NEW.state = 'held' AND OLD.hold_until > clock_timestamp() AND to_jsonb(NEW) - 'hold_until' = to_jsonb(OLD) - 'hold_until'
          OR OLD.state = 'booked' AND NEW.state = 'confirmed'
          OR OLD.state IN ('booked','confirmed') AND NEW.state IN ('cancelled','no_show','rescheduled','arrived')
          OR OLD.state = 'rescheduled' AND OLD.state_reason IS NULL AND to_jsonb(NEW) - 'state_reason' = to_jsonb(OLD) - 'state_reason'
          -- P07 (rulebook 8): a no-show marked by mistake is corrected with its DP, and comes back when the owner takes the correction back
          OR (OLD.state, NEW.state) IN (('no_show','cancelled'),('cancelled','no_show')) AND EXISTS (
               SELECT 1 FROM public.deposit_corrections c JOIN public.booking_deposits d ON d.tenant_id = c.tenant_id AND d.id = c.deposit_id
                WHERE c.tenant_id = NEW.tenant_id AND d.appointment_id = NEW.id AND c.no_show AND (c.reversed_at IS NULL) = (NEW.state = 'cancelled'))) THEN
    RAISE EXCEPTION 'the only change to an appointment here is confirming a hold' USING ERRCODE = '42501';
  END IF;
  IF NEW.state IN ('cancelled','no_show','rescheduled') AND EXISTS (
       SELECT 1 FROM public.resource_reservations rr
        WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.active) THEN
    RAISE EXCEPTION 'release the reservations before leaving the schedule' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint


-- 2. A last day is not planned for an Owner or Admin Pusat (0241); the other order is refused too: neither role is given to somebody with a planned last day.
CREATE OR REPLACE FUNCTION public.staff_role_conflict_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_roles text[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF TG_TABLE_NAME = 'role_requests' THEN
    IF NEW.change <> 'grant' THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME <> 'staff_invitations' THEN
    IF NEW.role IN ('owner','admin_pusat') AND EXISTS (
         SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.staff_id AND m.effective_to > clock_timestamp()) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: leave_planned' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'staff_invitations' THEN
    v_roles := NEW.roles;
  ELSIF NEW.role NOT IN ('records_officer','bc','fo_cashier','central_cs') THEN
    RETURN NEW;
  ELSE
    -- Only a pair this row itself makes: the new role against the roles held.
    SELECT array_agg(r.role) FILTER (WHERE (r.role = 'records_officer') <> (NEW.role = 'records_officer')) || NEW.role INTO v_roles
      FROM public.staff_roles r WHERE r.tenant_id = NEW.tenant_id AND r.staff_id = NEW.staff_id;
  END IF;
  IF public.staff_roles_conflict(v_roles) THEN
    RAISE EXCEPTION 'ERR_ROLE_CONFLICT: the records officer is not also BC, front office or CS' USING ERRCODE = 'P0422';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint


-- 3. The same last day again writes nothing; a withdrawn last day takes its notice back, so a later one is told again.
CREATE OR REPLACE FUNCTION public.staff_end_membership_on(p_staff uuid, p_last_day date)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_membership uuid;
  v_end timestamptz;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  v_membership := public.staff_target(a.tenant_id, a.staff_id, p_staff);
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff)
     OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_staff AND r.role IN ('owner','admin_pusat')) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a last day is not planned for this staff member' USING ERRCODE = '42501';
  END IF;
  SELECT max((p_last_day + 1)::timestamp AT TIME ZONE b.timezone) INTO v_end FROM public.branches b
   WHERE b.tenant_id = a.tenant_id AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = b.tenant_id AND sb.staff_id = p_staff AND sb.branch_id = b.id)
      OR NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = b.tenant_id AND sb.staff_id = p_staff));
  v_end := coalesce(v_end, (p_last_day + 1)::timestamp AT TIME ZONE 'Asia/Jakarta');
  IF v_end IS NULL OR v_end <= clock_timestamp() OR v_end > clock_timestamp() + interval '367 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: last_day' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.memberships m WHERE m.tenant_id = a.tenant_id AND m.id = v_membership AND m.effective_to = v_end) THEN
    RETURN v_end; -- a second press
  END IF;
  UPDATE public.memberships SET effective_to = v_end
   WHERE tenant_id = a.tenant_id AND id = v_membership AND (effective_to IS NULL OR effective_to > clock_timestamp());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: membership already ended' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'staff', p_staff, 'success', 'membership_end_planned');
  PERFORM public.staff_left_notify(a.tenant_id, p_staff, a.staff_id, true);
  RETURN v_end;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.staff_end_membership_withdraw(p_staff uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_membership uuid;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  v_membership := public.staff_target(a.tenant_id, a.staff_id, p_staff);
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  UPDATE public.memberships SET effective_to = NULL WHERE tenant_id = a.tenant_id AND id = v_membership AND effective_to > clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no planned last day' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'staff', p_staff, 'success', 'membership_end_withdrawn');
  IF NOT EXISTS (SELECT 1 FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL)) THEN
    PERFORM public.notification_settle(a.tenant_id, p_staff, '{staff_left}', true);
  END IF;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.staff_left_notify(p_tenant uuid, p_staff uuid, p_by uuid, p_always boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b record;
  v_manager boolean;
BEGIN
  FOR b IN SELECT DISTINCT w.branch_id FROM public.staff_work_items(p_tenant, p_staff, NULL, NULL) w
           UNION SELECT sb.branch_id FROM public.staff_branches sb WHERE p_always AND sb.tenant_id = p_tenant AND sb.staff_id = p_staff LOOP
    v_manager := b.branch_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.staff_branches sb
        JOIN public.staff s ON s.tenant_id = sb.tenant_id AND s.id = sb.staff_id
        JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
       WHERE sb.tenant_id = p_tenant AND sb.branch_id = b.branch_id AND sb.role = 'manager' AND sb.staff_id <> p_staff
         AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()));
    INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    SELECT p_tenant, 'staff_left', CASE WHEN v_manager THEN 'manager' END, CASE WHEN NOT v_manager THEN p_by END, b.branch_id, 'staff', p_staff, p_by
     WHERE NOT EXISTS (SELECT 1 FROM public.notifications n
                        WHERE n.tenant_id = p_tenant AND n.type = 'staff_left' AND n.subject_id = p_staff AND n.branch_id IS NOT DISTINCT FROM b.branch_id
                          AND n.acknowledged_at IS NULL AND n.settled_at IS NULL);
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'staff_left_notify: %', SQLSTATE;
END
$function$;--> statement-breakpoint


-- 4. The role is checked before anything is read, also in a clinic without a branch.
CREATE OR REPLACE FUNCTION public.staff_left_work(p_staff uuid, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  b public.branches;
  v_wide boolean;
  v_branch uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  v_wide := a.role IN ('owner','admin_pusat');
  v_branch := public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = v_branch;
  RETURN (
    WITH w AS MATERIALIZED (SELECT * FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL)),
         mine AS (SELECT * FROM w WHERE w.branch_id = b.id OR v_wide AND w.branch_id IS NULL)
    SELECT jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'last_at', m.effective_to, 'now', clock_timestamp(),
      'branch', jsonb_build_object('id', b.id, 'name', b.name, 'timezone', b.timezone), 'today', to_char(clock_timestamp() AT TIME ZONE b.timezone, 'YYYY-MM-DD'),
      'branches', CASE WHEN v_wide THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) ORDER BY o.name)
                    FROM public.branches o WHERE o.tenant_id = a.tenant_id AND (o.id = b.id OR EXISTS (SELECT 1 FROM w WHERE w.branch_id = o.id))), '[]'::jsonb) ELSE '[]'::jsonb END,
      'counts', coalesce((SELECT jsonb_object_agg(k.kind, k.n) FROM (SELECT mine.kind, count(*)::int AS n FROM mine GROUP BY mine.kind) k), '{}'::jsonb),
      'appointments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'state', x.state, 'patient_id', x.patient_id,
                        'patient_name', x.full_name, 'patient_mrn', x.mrn, 'service', x.name, 'soon', x.soon) ORDER BY x.starts_at, x.id)
          FROM (SELECT ap.id, ap.starts_at, ap.ends_at, ap.state, pt.id AS patient_id, pt.full_name, pt.mrn, cv.name,
                       (ap.starts_at AT TIME ZONE b.timezone)::date <= (clock_timestamp() AT TIME ZONE b.timezone)::date + 2 AS soon
                  FROM mine JOIN public.appointments ap ON ap.tenant_id = a.tenant_id AND ap.id = mine.id
                  JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, ap.patient_id)
                  JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.id = ap.catalog_version_id
                 WHERE mine.kind = 'appointment' ORDER BY ap.starts_at, ap.id LIMIT 200) x), '[]'::jsonb),
      'waiting', coalesce((SELECT jsonb_agg(jsonb_build_object('id', mine.id, 'at', mine.starts_at, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn) ORDER BY mine.starts_at, mine.id)
          FROM mine JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, mine.patient_id) WHERE mine.kind = 'waiting'), '[]'::jsonb),
      'cash', coalesce((SELECT jsonb_agg(jsonb_build_object('id', mine.id, 'at', mine.starts_at) ORDER BY mine.starts_at, mine.id) FROM mine WHERE mine.kind = 'cash'), '[]'::jsonb),
      'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', x.id, 'patient_name', x.full_name, 'patient_mrn', x.mrn, 'plans', x.n) ORDER BY x.full_name, x.id)
          FROM (SELECT pt.id, pt.full_name, pt.mrn, count(*)::int AS n FROM mine
                  JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, mine.patient_id)
                 WHERE mine.kind = 'plan' GROUP BY pt.id, pt.full_name, pt.mrn ORDER BY pt.full_name, pt.id LIMIT 200) x), '[]'::jsonb))
      FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
     WHERE s.tenant_id = a.tenant_id AND s.id = p_staff);
END
$function$;--> statement-breakpoint


-- 5. The copy of a record (CLINICAL-39). A copy checked for one request is not the copy of another one (it can be handed over once). A checked copy that is
-- not complete any more before it was handed over is checked again: until then the task is open, and nobody opens it with later content, its maker included.
-- A correction of the performer also makes a copy incomplete. The doctor opens the copy before the check.
CREATE FUNCTION public.record_copy_task_stale(t public.record_copy_tasks) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- the checked copy is not complete any more, and it was not handed over yet
  SELECT EXISTS (SELECT 1 FROM public.record_copy_requests q WHERE q.tenant_id = t.tenant_id AND q.id = t.copy_request_id AND public.record_copy_outdated(q))
     AND NOT EXISTS (SELECT 1 FROM public.record_copy_handoffs h WHERE h.tenant_id = t.tenant_id AND h.copy_request_id = t.copy_request_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_task_stale(public.record_copy_tasks) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_copy_task_copy(t record_copy_tasks)
 RETURNS SETOF record_copy_requests
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT q.* FROM public.record_copy_requests q WHERE q.tenant_id = t.tenant_id AND q.branch_id = t.branch_id AND q.record_count > 0
     AND CASE WHEN t.copy_request_id IS NOT NULL AND NOT public.record_copy_task_stale(t) THEN q.id = t.copy_request_id
              ELSE q.requested_at >= t.sent_at AND NOT EXISTS (SELECT 1 FROM public.record_copy_tasks o WHERE o.tenant_id = q.tenant_id AND o.copy_request_id = q.id AND o.id <> t.id)
               AND q.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, t.patient_id))) END
   ORDER BY q.requested_at DESC, q.id DESC LIMIT 1
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_copy_outdated(q record_copy_requests)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT count(*) > q.record_count OR coalesce(bool_or(e.signed_at > q.requested_at
      OR EXISTS (SELECT 1 FROM public.record_versions v WHERE v.tenant_id = e.tenant_id AND v.examination_id = e.id AND v.created_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.record_addenda d WHERE d.tenant_id = e.tenant_id AND d.examination_id = e.id AND d.created_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.prescriptions p WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.signed_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.finished_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.visit_id = e.visit_id AND n.signed_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.treatment_performer_corrections c WHERE c.tenant_id = e.tenant_id AND c.visit_id = e.visit_id AND c.signed_at > q.requested_at)), false)
    FROM public.record_copy_scoped(q) e
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_copy_tasks_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.approved_at IS NOT NULL AND NOT (TG_OP = 'UPDATE' AND NEW.branch_id = OLD.branch_id AND NEW.copy_request_id <> OLD.copy_request_id
          AND NEW.approved_at > OLD.approved_at AND public.record_copy_task_stale(OLD))
     OR to_jsonb(NEW) - ARRAY['branch_id','copy_request_id','approved_by','approved_as','approved_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['branch_id','copy_request_id','approved_by','approved_as','approved_at']
     OR NEW.branch_id <> OLD.branch_id AND NEW.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'a copy task is approved once and never deleted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.branch_id <> a.branch_id OR q.requested_by <> a.staff_id AND NOT EXISTS (
       SELECT 1 FROM public.record_copy_tasks t JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
         JOIN LATERAL public.record_copy_task_copy(t) c ON c.id = q.id
        WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id
          AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > clock_timestamp() - interval '30 days' OR r.state <> 'closed' AND public.record_copy_task_stale(t))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  -- The content is read now: after a later signature it would not be what stands in the file.
  IF (q.requested_by <> a.staff_id OR EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = q.tenant_id AND t.copy_request_id = q.id))
     AND public.record_copy_outdated(q) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'scope', jsonb_build_object('all_branches', q.all_branches, 'consented_on', q.consented_on, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id)),
    'clinic', (SELECT legal_name FROM public.tenants WHERE id = q.tenant_id),
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'checked_in_at', v.checked_in_at, 'branch_name', b.name, 'timezone', b.timezone,
                 'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
                 'signed_at', e.signed_at, 'signed_as', e.signed_as,
                 'signer_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.signed_by),
                 'signer_sip', (SELECT c.number FROM public.staff_credentials c
                                 WHERE c.tenant_id = e.tenant_id AND c.staff_id = e.signed_by AND c.kind = 'sip' AND c.state = 'verified'
                                   AND c.branch_id = e.branch_id AND c.valid_from <= (e.signed_at AT TIME ZONE b.timezone)::date
                                   AND (c.expires_on IS NULL OR c.expires_on >= (e.signed_at AT TIME ZONE b.timezone)::date)
                                 ORDER BY c.valid_from DESC, c.id LIMIT 1),
                 'version', cur.version, 'version_at', cur.created_at, 'version_hash', cur.content_hash,
                 'content', cur.content - 'marks' - 'verifications',
                 'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'outcome', x.outcome, 'finished_at', x.finished_at,
                                                 'performer', (SELECT display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = public.treatment_performer_of(x.tenant_id, x.id)),
                                                 'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', n.body, 'reason', n.reason, 'signed_at', n.signed_at,
                                                               'signed_as', n.signed_as, 'content_hash', n.content_hash, 'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = n.signed_by)) ORDER BY n.version)
                                                             FROM public.treatment_notes n WHERE n.tenant_id = x.tenant_id AND n.execution_id = x.id AND n.signed_at IS NOT NULL), '[]'::jsonb))
                                                 ORDER BY x.finished_at, x.id)
                                          FROM public.treatment_executions x
                                          JOIN public.plan_items pi ON pi.tenant_id = x.tenant_id AND pi.id = x.plan_item_id
                                          JOIN public.catalog_versions cv ON cv.tenant_id = pi.tenant_id AND cv.id = pi.catalog_version_id
                                         WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'finished'), '[]'::jsonb),
                 'prescriptions', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'quantity', i.quantity, 'signa', i.signa, 'external_use', i.external_use)
                                                    ORDER BY i.added_at, i.id)
                                             FROM public.prescriptions p
                                             JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
                                             JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                                            WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.state = 'signed'), '[]'::jsonb),
                 'addenda', public.record_addenda_json(e.tenant_id, e.id))
                 ORDER BY e.signed_at, e.id)
               FROM public.record_copy_scoped(q) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_copy_task_approve(p_task uuid, p_copy uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- The check of CLINICAL-39: the right patient, and complete. Not whether the patient may have it. The newest copy counts.
DECLARE
  a record := public.record_copy_actor();
  t public.record_copy_tasks;
  c public.record_copy_requests;
  v_state text;
  v_now timestamptz;
BEGIN
  IF a.role = 'records_officer' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor checks the copy' USING ERRCODE = '42501';
  END IF;
  SELECT r.state INTO v_state FROM public.data_subject_requests r WHERE r.tenant_id = a.tenant_id
     AND r.id = (SELECT x.request_id FROM public.record_copy_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task AND x.branch_id = a.branch_id) FOR SHARE;
  SELECT * INTO t FROM public.record_copy_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task AND x.branch_id = a.branch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: task not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  IF t.approved_at IS NOT NULL AND NOT public.record_copy_task_stale(t) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_approved' USING ERRCODE = '55000';
  END IF;
  IF v_state = 'closed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: closed' USING ERRCODE = '55000';
  END IF;
  IF a.role = 'facility_head' AND v_now < t.sent_at + interval '48 hours' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: doctor_first' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.record_copy_task_copy(t);
  IF p_copy IS NULL OR c.id IS DISTINCT FROM p_copy THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_changed' USING ERRCODE = '55000';
  END IF;
  IF public.record_copy_outdated(c) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_events e WHERE e.tenant_id = a.tenant_id AND e.at >= c.requested_at AND e.staff_id = a.staff_id
                    AND e.object_kind = 'record_copy_request' AND e.object_id = c.id AND e.reason_code = 'record_copy_rendered' AND e.outcome = 'success') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_not_opened' USING ERRCODE = '55000';
  END IF;
  UPDATE public.record_copy_tasks SET copy_request_id = p_copy, approved_by = a.staff_id, approved_as = a.role, approved_at = v_now WHERE id = t.id;
  PERFORM public.audit_append('export', 'record_copy_task', t.id, 'success', 'record_copy_task_approved');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'record_copy_checked', CASE WHEN NOT x.officer THEN 'owner' END, CASE WHEN x.officer THEN t.sent_by END, 'data_subject_request', t.request_id, a.staff_id
    FROM (SELECT public.staff_works_at(a.tenant_id, t.sent_by, NULL, ARRAY['owner'], v_now, NULL, NULL)
              OR public.staff_works_at(a.tenant_id, t.sent_by, NULL, ARRAY['admin_pusat'], v_now, NULL, NULL) AND EXISTS (
                   SELECT 1 FROM public.staff_duties d WHERE d.tenant_id = a.tenant_id AND d.staff_id = t.sent_by AND d.duty = 'data_protection' AND d.ended_at IS NULL) AS officer) x;
  RETURN t.id;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_copy_task_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- The tasks of the active branch: the open ones, and those approved in the last 30 days.
DECLARE
  a record := public.record_copy_actor();
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'patient_id', t.patient_id, 'patient_name', p.full_name, 'mrn', p.mrn, 'sent_at', t.sent_at, 'due_at', t.due_at,
      'approved_at', CASE WHEN NOT c.again THEN t.approved_at END, 'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by AND NOT c.again),
      'copy', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id', c.id, 'at', c.requested_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.requested_by),
              'records', c.record_count, 'outdated', c.outdated, 'all_branches', c.all_branches, 'consented_on', c.consented_on, 'left_out', c.left_out) END,
      'may_approve', (t.approved_at IS NULL OR c.again) AND c.id IS NOT NULL AND NOT c.outdated AND (a.role = 'doctor' OR a.role = 'facility_head' AND v_now >= t.sent_at + interval '48 hours'))
      ORDER BY (CASE WHEN NOT c.again THEN t.approved_at END) NULLS FIRST, t.due_at, t.id), '[]'::jsonb)
    FROM public.record_copy_tasks t
    JOIN public.patients p ON p.tenant_id = t.tenant_id AND p.id = t.patient_id
    JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
    LEFT JOIN LATERAL (SELECT q.*, public.record_copy_outdated(q) AS outdated, t.copy_request_id IS NOT NULL AND public.record_copy_task_stale(t) AS again,
                         q.all_branches IS FALSE AND EXISTS (SELECT 1 FROM public.record_copy_rows(q.tenant_id, public.patient_canonical(q.tenant_id, q.patient_id)) e WHERE e.branch_id <> q.branch_id) AS left_out FROM public.record_copy_task_copy(t) q) c ON true
   WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > v_now - interval '30 days' OR r.state <> 'closed' AND public.record_copy_task_stale(t)));
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.dsr_confirm_copy_handoff(p_id uuid, p_copy_request uuid, p_artifact_sha256 text, p_channel text, p_handed_off_at timestamp with time zone, p_handoff_ref text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_id);
  v_now timestamptz := clock_timestamp();
  v_cluster uuid[];
  c public.record_copy_requests;
  v_existing public.record_copy_handoffs;
  v_ref text := NULLIF(btrim(coalesce(p_handoff_ref, '')), '');
  v_id uuid;
BEGIN
  IF r."right" <> 'access' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  IF r.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: subject_required' USING ERRCODE = '22023';
  END IF;
  IF p_copy_request IS NULL
     OR p_artifact_sha256 IS NULL OR p_artifact_sha256 !~ '^[0-9a-f]{64}$'
     OR p_channel IS NULL OR p_channel NOT IN ('in_person','paper','whatsapp','phone','email')
     OR p_handed_off_at IS NULL OR NOT isfinite(p_handed_off_at) OR p_handed_off_at > v_now
     OR v_ref IS NULL OR length(v_ref) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: handoff_ref_required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO c FROM public.record_copy_requests WHERE tenant_id = a.tenant_id AND id = p_copy_request FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_found' USING ERRCODE = 'P0002';
  END IF;
  IF c.record_count <= 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: copy_handoff_unconfirmed' USING ERRCODE = '22023';
  END IF;
  v_cluster := public.dsr_subject_cluster(a.tenant_id, r.patient_id);
  IF NOT (c.patient_id = ANY (v_cluster)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF p_handed_off_at < c.requested_at OR p_handed_off_at < r.identity_verified_at
     OR EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id AND t.copy_request_id = p_copy_request AND p_handed_off_at < date_trunc('second', t.approved_at)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: chronology_invalid' USING ERRCODE = '22023';
  END IF;

  -- 0228, 0239 (CLINICAL-39): only the copy that was checked is handed over; without a task only one from before the check.
  IF EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id AND t.copy_request_id IS DISTINCT FROM p_copy_request)
     OR c.needs_check AND NOT EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_not_approved' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_existing FROM public.record_copy_handoffs WHERE tenant_id = a.tenant_id AND copy_request_id = p_copy_request FOR UPDATE;
  IF FOUND THEN
    IF v_existing.artifact_sha256 = p_artifact_sha256
       AND v_existing.handoff_channel = p_channel
       AND v_existing.handed_off_at = p_handed_off_at
       AND v_existing.handoff_ref = v_ref THEN
      RETURN v_existing.id;
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: handoff_already_confirmed' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.record_copy_handoffs (tenant_id, copy_request_id, artifact_sha256, handoff_channel, handed_off_at, handoff_ref, confirmed_by, confirmed_at)
  VALUES (a.tenant_id, p_copy_request, p_artifact_sha256, p_channel, p_handed_off_at, v_ref, a.staff_id, v_now)
  RETURNING id INTO v_id;

  PERFORM public.audit_append('export', 'record_copy_request', p_copy_request, 'success', 'record_copy_handoff_confirmed');
  RETURN v_id;
END
$function$;--> statement-breakpoint


-- 6. One person has one open request to be cleared, whichever lead or chat it was asked from: a hold is not passed by a second
-- request. An answer to a request that a colleague answered meanwhile is refused (`seen`: the state the officer had in front of them).
CREATE OR REPLACE FUNCTION public.contact_clearing_request(p_kind text, p_lead uuid, p_conversation uuid, p_asked_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- Passed on by whoever reads the lead or the chat. One open request per lead or chat and kind: a second press returns the first.
DECLARE
  a record;
  v_branch uuid;
  v_cleared uuid;
  v_id uuid;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not pass a data request on' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('data_request') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot record this now' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('erase','question') OR num_nonnulls(p_lead, p_conversation) <> 1
     OR p_asked_at IS NULL OR NOT isfinite(p_asked_at) OR p_asked_at > v_now OR p_asked_at < v_now - interval '365 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: clearing request' USING ERRCODE = '22023';
  END IF;
  IF p_lead IS NOT NULL THEN
    SELECT l.branch_id, l.clearing_id INTO v_branch, v_cleared FROM public.leads l
     WHERE l.tenant_id = a.tenant_id AND l.id = p_lead AND a.role <> 'fo_cashier' AND public.leads_readable(l.tenant_id, l.branch_id, l.assignee_staff_id);
  ELSE
    SELECT c.branch_id, c.clearing_id INTO v_branch, v_cleared FROM public.conversations c
     WHERE c.tenant_id = a.tenant_id AND c.id = p_conversation AND public.inbox_readable(c.tenant_id, c.branch_id);
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: lead or chat not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cleared IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  SELECT k.id INTO v_id FROM public.contact_clearings k
   WHERE k.tenant_id = a.tenant_id AND k.kind = p_kind AND k.state IN ('open','held') AND (k.lead_id = p_lead OR k.conversation_id = p_conversation
          OR p_kind = 'erase' AND EXISTS (SELECT 1 FROM public.contact_clearing_scope(a.tenant_id, p_lead, p_conversation) z
               WHERE z.blocked IS DISTINCT FROM 'patient' AND (k.lead_id = ANY (z.leads) OR k.conversation_id = ANY (z.conversations))))
   ORDER BY k.state = 'held' DESC, k.created_at LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF p_kind = 'erase' AND (public.contact_clearing_scope(a.tenant_id, p_lead, p_conversation)).blocked = 'patient' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_is_patient' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.contact_clearings (tenant_id, branch_id, kind, lead_id, conversation_id, asked_at, due_at, created_by, created_as, created_at)
  VALUES (a.tenant_id, v_branch, p_kind, p_lead, p_conversation, p_asked_at, p_asked_at + interval '72 hours', a.staff_id, a.role, v_now) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'contact_clearing', v_id, 'success', CASE p_kind WHEN 'erase' THEN 'contact_clearing_requested' ELSE 'contact_question_sent' END);
  -- The owner, and every Admin Pusat who carries the data-protection duty.
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'contact_request_new', x.role, x.staff, 'contact_clearing', v_id, a.staff_id
    FROM (SELECT 'owner' AS role, NULL::uuid AS staff UNION ALL
          SELECT DISTINCT NULL, d.staff_id FROM public.staff_duties d JOIN public.staff_roles r ON r.tenant_id = d.tenant_id AND r.staff_id = d.staff_id AND r.role = 'admin_pusat'
           WHERE d.tenant_id = a.tenant_id AND d.duty = 'data_protection' AND d.ended_at IS NULL) x;
  RETURN v_id;
END $function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.contact_clearing_decide(p_id uuid, p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  k public.contact_clearings;
  z record;
  v_now timestamptz;
  v_state text := p ->> 'state';
BEGIN
  SELECT * INTO k FROM public.contact_clearings x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: clearing request not found' USING ERRCODE = 'P0002';
  END IF;
  IF k.state NOT IN ('open','held') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_decided' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'seen' <> k.state || '|' || coalesce(to_jsonb(k.decided_at) #>> '{}', '') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: answered_meanwhile' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - ARRAY['state','told','method','reason','nothing_open','phone_mark','seen'] <> '{}'::jsonb
     OR v_state IS NULL OR v_state NOT IN ('cleared','held','declined','answered') OR (v_state = 'answered') <> (k.kind = 'question') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'told', '') NOT IN ('whatsapp','phone','in_person','letter') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: told' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  IF v_state = 'cleared' THEN
    IF coalesce(p ->> 'method', '') NOT IN ('message_from_number','call_back','in_person') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: method' USING ERRCODE = '22023';
    END IF;
    IF (p -> 'nothing_open') IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: nothing_open' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.conversations c WHERE c.tenant_id = a.tenant_id
       AND c.id = ANY ((SELECT s.conversations FROM public.contact_clearing_scope(a.tenant_id, k.lead_id, k.conversation_id) s)::uuid[]) ORDER BY c.id FOR UPDATE;
    SELECT * INTO z FROM public.contact_clearing_scope(a.tenant_id, k.lead_id, k.conversation_id);
    IF z.blocked IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_%', CASE z.blocked WHEN 'patient' THEN 'is_patient' ELSE z.blocked END USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.contact_clearings o WHERE o.tenant_id = a.tenant_id AND o.id <> k.id AND o.kind = 'erase' AND o.state = 'held'
                  AND (o.lead_id = ANY (z.leads) OR o.conversation_id = ANY (z.conversations))) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_held' USING ERRCODE = '55000';
    END IF;
    IF z.wa IS NOT NULL AND coalesce(p ->> 'phone_mark', '') !~ '^[A-Za-z0-9_-]{43}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: phone_mark' USING ERRCODE = '22023';
    END IF;
    PERFORM public.contact_clearing_apply(a, k.id, z.leads, z.conversations, p ->> 'method', p ->> 'told', CASE WHEN z.wa IS NOT NULL THEN p ->> 'phone_mark' END, 'minta_dihapus', v_now);
  ELSE
    IF v_state <> 'answered' AND NOT coalesce(p ->> 'reason' = ANY (CASE v_state WHEN 'held' THEN ARRAY['payment','complaint','dispute'] ELSE ARRAY['not_owner','withdrawn'] END), false) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    UPDATE public.contact_clearings SET state = v_state, told_channel = p ->> 'told', reason_code = CASE WHEN v_state <> 'answered' THEN p ->> 'reason' END,
        decided_by = a.staff_id, decided_as = a.role, decided_at = v_now
     WHERE id = k.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'contact_clearing', k.id, 'success',
    CASE v_state WHEN 'cleared' THEN 'contact_cleared' WHEN 'held' THEN 'contact_clearing_held' WHEN 'declined' THEN 'contact_clearing_declined' ELSE 'contact_question_answered' END);
  RETURN v_state;
END $function$;--> statement-breakpoint


-- 7. A stop belongs to the person's number, not to one chat: BERHENTI in the chat with one clinic number also counts in the chats with the others (as the stop in
-- the WhatsApp settings already did, 0243), and when one of those chats is matched later.
CREATE OR REPLACE FUNCTION public.promo_stop_handle(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  rt record;
  m public.messages;
  c public.conversations;
  v_now timestamptz := clock_timestamp();
  v_at timestamptz;
  v_ids uuid[];
  v_n integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'phone_number_id' - 'provider_message_id' <> '{}'::jsonb OR p ->> 'provider_message_id' IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: stop' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO rt FROM public.waba_route_resolve(p ->> 'phone_number_id');
  IF rt.tenant_id IS NULL THEN
    RETURN 'no_message';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || rt.tenant_id::text, 0));
  SELECT * INTO m FROM public.messages x WHERE x.tenant_id = rt.tenant_id AND x.provider_message_id = p ->> 'provider_message_id' AND x.direction = 'in';
  IF m.id IS NULL THEN
    RETURN 'no_message';
  END IF;
  SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = m.tenant_id AND x.id = m.conversation_id FOR UPDATE;
  -- the moment the patient wrote it, never later than now; a stop that arrives late does not undo a consent given after it
  -- (Meta writes whole seconds, so the end of that second counts)
  v_at := least(coalesce(date_trunc('second', m.provider_at) + interval '1 second', v_now), v_now);
  UPDATE public.conversations SET stop_requested_at = greatest(stop_requested_at, v_at), updated_at = v_now
   WHERE tenant_id = c.tenant_id AND (id = c.id OR contact_wa_id = c.contact_wa_id);
  -- the matched patient and everybody whose recorded number this is, with their merged records
  SELECT coalesce(array_agg(DISTINCT u.id), '{}') INTO v_ids
    FROM (SELECT x.patient_id AS p FROM public.conversations x WHERE x.tenant_id = c.tenant_id AND (x.id = c.id OR x.contact_wa_id = c.contact_wa_id) AND x.patient_id IS NOT NULL
          UNION SELECT cp.patient_id FROM public.contact_points cp WHERE cp.tenant_id = c.tenant_id AND cp.kind = 'phone' AND cp.value = '+' || c.contact_wa_id) w
    CROSS JOIN LATERAL unnest(public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, w.p))) u(id);
  v_n := public.promo_stop_apply(c.tenant_id, c.branch_id, v_ids, v_at);
  RETURN CASE WHEN v_n > 0 THEN 'withdrawn' ELSE 'noted' END;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.inbox_conversation_update(p_conversation uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.inbox_actor();
  c public.conversations;
  v_now timestamptz;
  v_action text := p ->> 'action';
  v_uuid uuid;
  v_assignee uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_action, '') NOT IN ('assign','unassign','route','match','close','reopen','labels')
     OR p - 'action' - 'staff_id' - 'branch_id' - 'patient_id' - 'labels' - 'reason' <> '{}'::jsonb
     OR p ? 'reason' AND (v_action <> 'match' OR p ->> 'reason' IS NULL OR p ->> 'reason' NOT IN ('nomor_baru','nomor_kedua','nomor_keluarga')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
  END IF;
  c := public.inbox_conversation_for(a.tenant_id, p_conversation);
  v_now := clock_timestamp();
  BEGIN
    v_uuid := coalesce(p ->> 'staff_id', p ->> 'branch_id', p ->> 'patient_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: id' USING ERRCODE = '22023';
  END;
  IF v_action = 'assign' THEN
    -- an active inbox member who can read this conversation's branch
    IF NOT EXISTS (
         SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          WHERE s.tenant_id = c.tenant_id AND s.id = v_uuid AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
            AND (EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'central_cs')
              OR EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id
                           AND sb.role IN ('manager','fo_cashier','bc') AND (c.branch_id IS NULL OR sb.branch_id = c.branch_id)))) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.conversations SET assignee_staff_id = v_uuid, assigned_at = v_now, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'unassign' THEN
    UPDATE public.conversations SET assignee_staff_id = NULL, assigned_at = NULL, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'route' THEN
    -- a brand-wide conversation to one of the caller's branches (or any branch for central_cs); then SET-42
    IF c.branch_id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_routed' USING ERRCODE = '55000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = c.tenant_id AND b.id = v_uuid)
       OR (a.role <> 'central_cs' AND NOT public.app_branch_allowed(v_uuid)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    v_assignee := CASE WHEN c.assignee_staff_id IS NULL AND public.inbox_assignment_mode(c.tenant_id, v_uuid, v_now) = 'bergilir'
                       THEN public.inbox_next_assignee(c.tenant_id, v_uuid, v_now) END;
    UPDATE public.conversations SET branch_id = v_uuid, updated_at = v_now,
           assignee_staff_id = coalesce(assignee_staff_id, v_assignee), assigned_at = CASE WHEN assignee_staff_id IS NULL AND v_assignee IS NOT NULL THEN v_now ELSE assigned_at END
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'match' THEN
    IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = v_uuid) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.promo_number_recorded(c.tenant_id, v_uuid, c.contact_wa_id) THEN
      p := p - 'reason';
    ELSIF NOT p ? 'reason' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: match_reason_required' USING ERRCODE = '55000';
    END IF;
    UPDATE public.conversations SET patient_id = public.patient_canonical(c.tenant_id, v_uuid), updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
    c.stop_requested_at := (SELECT max(x.stop_requested_at) FROM public.conversations x WHERE x.tenant_id = c.tenant_id AND (x.id = c.id OR x.contact_wa_id = c.contact_wa_id));
    IF c.stop_requested_at IS NOT NULL THEN
      PERFORM public.promo_stop_apply(c.tenant_id, c.branch_id, public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, v_uuid)), c.stop_requested_at);
    END IF;
  ELSIF v_action IN ('close','reopen') THEN
    UPDATE public.conversations SET state = CASE WHEN v_action = 'close' THEN 'closed' ELSE 'open' END, updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSE
    IF jsonb_typeof(p -> 'labels') IS DISTINCT FROM 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p -> 'labels') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_]{1,30}$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: labels' USING ERRCODE = '22023';
    END IF;
    UPDATE public.conversations SET labels = ARRAY(SELECT DISTINCT e #>> '{}' FROM jsonb_array_elements(p -> 'labels') e ORDER BY 1), updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'conversation', c.id, 'success', 'inbox_' || v_action || coalesce('_' || (p ->> 'reason'), ''));
  RETURN (SELECT jsonb_build_object('id', x.id, 'branch_id', x.branch_id, 'assignee_staff_id', x.assignee_staff_id, 'patient_id', x.patient_id,
                  'state', x.state, 'labels', to_jsonb(x.labels)) FROM public.conversations x WHERE x.tenant_id = c.tenant_id AND x.id = c.id);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
END
$function$;--> statement-breakpoint


-- 8. The Owner checks a permit alone only when no other Owner could: one who only wrote it down does not count as absent (the holder writes it down again).
CREATE OR REPLACE FUNCTION public.credential_alone_refusal(c staff_credentials, p_owner uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = c.tenant_id AND sb.staff_id = c.staff_id AND sb.role = 'facility_head'
                        AND (c.branch_id IS NULL OR sb.branch_id = c.branch_id)) THEN 'not_facility_head'
    WHEN NOT public.credential_conflicted(c, p_owner) THEN 'not_needed'
    WHEN public.credential_has_verifier(c) THEN 'other_verifier'
    WHEN EXISTS (SELECT 1 FROM public.staff_roles r
                   JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE r.tenant_id = c.tenant_id AND r.role = 'owner' AND r.staff_id <> p_owner
                    AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
                    AND r.staff_id <> c.staff_id AND r.staff_id NOT IN (SELECT public.credential_inviter(c.tenant_id, c.staff_id))) THEN 'other_verifier'
    ELSE NULL END
$function$;
