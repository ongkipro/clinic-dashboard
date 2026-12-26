-- 0300_schedule_review_repairs: r-schedule
-- REVIEW_REQUIRED (money: booking_hold_desk). Expand-only: functions only, same signatures, owners and grants; no table and no row changes.
-- Repairs of what an outside review of the appointments, holds, staff leaving, interval, permit, report and message functions found and a test or the newest body proved.

-- 1. A late patient keeps her booking at its own time and holds the room, the devices and the performer at the time she named (appointment_expected, 0277).
-- The hand-over to another performer still read the booked time: it reserved the new performer at the old hour, left her free at the real one, and refused
-- once the booked end had passed. Every step reads the time she comes now. Without a late note that is the booked time, so nothing changes there.
-- appointment_replace_staff: 0275 body. A slot that was released (appointment_slot_release) stays released: only the performer is exchanged; before, the new
-- performer got an active reservation of her own while the room and devices were given away, and the booking looked reserved again.
CREATE OR REPLACE FUNCTION public.appointment_replace_staff(p_appointment uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment); -- role, branch and tenant; holds the tenant lock
  v_start timestamptz := public.appointment_expected(ap);
  v_end timestamptz := v_start + (ap.ends_at - ap.starts_at);
  v_held boolean;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') OR v_end <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF public.staff_works_at(ap.tenant_id, ap.performer_staff_id, ap.branch_id, ARRAY['doctor','nurse','therapist'], v_start, NULL, NULL) THEN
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
$$;--> statement-breakpoint

-- appointment_staff_options: 0241 body.
CREATE OR REPLACE FUNCTION public.appointment_staff_options(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.appointments;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_appointment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
      FROM public.staff s JOIN public.catalog_versions v ON v.tenant_id = s.tenant_id AND v.id = ap.catalog_version_id
     WHERE s.tenant_id = a.tenant_id AND s.id <> ap.performer_staff_id
       AND public.booking_eligible(a.tenant_id, ap.branch_id, v.id, v.category, s.id)
       AND public.staff_available(s.id, ap.branch_id, public.appointment_expected(ap), public.appointment_expected(ap) + (ap.ends_at - ap.starts_at))
       AND NOT public.booking_busy(a.tenant_id, 'staff', s.id, public.appointment_expected(ap), public.appointment_expected(ap) + (ap.ends_at - ap.starts_at))), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- appointments_unstaffed: 0241 body.
CREATE OR REPLACE FUNCTION public.appointments_unstaffed(p_branch uuid, p_from date, p_to date) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
       AND NOT public.staff_works_at(ap.tenant_id, ap.performer_staff_id, ap.branch_id, ARRAY['doctor','nurse','therapist'], public.appointment_expected(ap), NULL, NULL)), '{}');
END
$$;--> statement-breakpoint

-- staff_work_items: 0241 body; the appointments only.
CREATE OR REPLACE FUNCTION public.staff_work_items(p_tenant uuid, p_staff uuid, p_minus_role text, p_minus_branch uuid)
RETURNS TABLE (kind text, id uuid, branch_id uuid, patient_id uuid, starts_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'appointment', ap.id, ap.branch_id, ap.patient_id, ap.starts_at FROM public.appointments ap
   WHERE ap.tenant_id = p_tenant AND ap.performer_staff_id = p_staff AND ap.state <> 'arrived' AND public.appointment_live(ap) AND public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) > clock_timestamp()
     AND NOT public.staff_works_at(p_tenant, p_staff, ap.branch_id, ARRAY['doctor','nurse','therapist'], public.appointment_expected(ap), p_minus_role, p_minus_branch)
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
$$;--> statement-breakpoint

-- appointments_guard: 0277 body; one argument.
CREATE OR REPLACE FUNCTION public.appointments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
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
     AND NOT public.staff_works_at(OLD.tenant_id, OLD.performer_staff_id, OLD.branch_id, ARRAY['doctor','nurse','therapist'], public.appointment_expected(OLD), NULL, NULL)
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
$$;--> statement-breakpoint

-- 2. A booking without an active reservation (released, cancelled, moved) names the room and devices it last held. After a late note it also has the rows of the
-- booked time, so a room stood there twice or beside the one that replaced it. appointments_window: 0277 body; appointment_detail: 0279 body.
CREATE OR REPLACE FUNCTION public.appointments_window(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'appointments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', ap.id, 'state', ap.state, 'starts_at', ap.starts_at, 'ends_at', ap.ends_at, 'hold_until', ap.hold_until,
               'no_show_from', public.appointment_no_show_from(ap), 'expected_at', NULLIF(public.appointment_expected(ap), ap.starts_at), 'channel', ap.channel,
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'service_name', v.name, 'version_id', v.id, 'performer_id', ap.performer_staff_id, 'performer_name', s.display_name,
               'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name)
                                    FROM public.resource_reservations r JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active) AND r.starts_at = public.appointment_expected(ap))), '[]'::jsonb),
               'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.label) ORDER BY x.label)
                                      FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                     WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active) AND r.starts_at = public.appointment_expected(ap))), '[]'::jsonb))
             ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap
        JOIN public.patients pt ON pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id) -- T-042
        JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
        JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch
         AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to
         AND NOT (ap.state = 'held' AND ap.hold_until <= clock_timestamp())), '[]'::jsonb),
    'performers', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = a.tenant_id AND public.roster_staff_at(a.tenant_id, s.id, p_branch)
         AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch
                       AND sb.role IN ('doctor','nurse','therapist'))), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.appointment_detail(p_appointment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  ap public.appointments;
  b public.branches;
  d public.booking_deposits;
  v_now timestamptz := clock_timestamp();
  v_write boolean;
  v_money boolean;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calendar' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ap FROM public.appointments WHERE tenant_id = a.tenant_id AND id = p_appointment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  v_write := a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']);
  v_money := public.deposit_readable(a.tenant_id, ap.branch_id);
  IF v_write THEN
    SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.appointment_id = ap.id;
  END IF;
  RETURN (
    SELECT jsonb_build_object(
             'id', ap.id, 'branch_id', b.id, 'branch_name', b.name, 'timezone', b.timezone, 'now', v_now,
             'state', ap.state, 'starts_at', ap.starts_at, 'ends_at', ap.ends_at, 'hold_until', ap.hold_until,
             'no_show_from', public.appointment_no_show_from(ap), 'channel', ap.channel,
             'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
             'service_name', v.name, 'version_id', v.id, 'performer_id', ap.performer_staff_id, 'performer_name', s.display_name,
             'movable', n.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = v.tenant_id AND bs.branch_id = ap.branch_id AND bs.item_id = v.item_id),
             'move_version_id', n.id,
             'price_now', CASE WHEN v_write THEN pr.now END,
             'price_kept', CASE WHEN v_write THEN least(pr.now, public.catalog_branch_price_then(ap.tenant_id, v.item_id, ap.branch_id, public.appointment_price_day(ap))) END,
             'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name)
                                  FROM public.resource_reservations r JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                 WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active) AND r.starts_at = public.appointment_expected(ap))), '[]'::jsonb),
             'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.label) ORDER BY x.label)
                                    FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active) AND r.starts_at = public.appointment_expected(ap))), '[]'::jsonb),
             'moved_to', ap.rescheduled_to,
             'moved_from', (SELECT jsonb_build_object('id', o.id, 'starts_at', o.starts_at, 'deposit', CASE WHEN v_write THEN
                                     (SELECT CASE WHEN x.state = 'held' THEN 'waiting' ELSE x.state END FROM public.booking_deposits x WHERE x.tenant_id = o.tenant_id AND x.appointment_id = o.id) END)
                              FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.branch_id = ap.branch_id AND o.rescheduled_to = ap.id LIMIT 1),
             'note', CASE WHEN v_write THEN ap.note END,
             'reason', CASE WHEN v_write THEN ap.state_reason END,
             'permit_expired', v_write AND public.appointment_live(ap)
                               AND public.booking_permit_expired(ap.tenant_id, ap.performer_staff_id, ap.branch_id, (ap.starts_at AT TIME ZONE b.timezone)::date),
             'deposit', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object(
                          'id', CASE WHEN v_money THEN d.id END, 'amount', CASE WHEN v_money THEN d.amount END,
                          'state', d.state, 'cutoff_hours', d.cutoff_hours, 'cutoff_at', ap.starts_at - make_interval(hours => d.cutoff_hours),
                          'result_now', CASE WHEN d.state = 'held' THEN
                             CASE WHEN EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN 'waiting'
                                  ELSE (public.deposit_change_result(ap, d, false, a.role)).result END END,
                          -- P07: what 'Tidak Datang' does (the visits of that day are counted, the time is not)
                          'no_show_now', CASE WHEN d.state = 'held' AND ap.state IN ('booked','confirmed') THEN (public.deposit_change_result(ap, d, true, a.role)).result END,
                          'visited', CASE WHEN d.state = 'held' AND ap.state IN ('booked','confirmed') THEN public.appointment_visited(ap) END) END)
      FROM public.patients pt
      JOIN public.catalog_versions v ON v.tenant_id = pt.tenant_id AND v.id = ap.catalog_version_id
      LEFT JOIN public.catalog_versions n ON n.tenant_id = v.tenant_id AND n.item_id = v.item_id AND n.state = 'active' AND n.treatment_min IS NOT NULL
      CROSS JOIN LATERAL (SELECT public.catalog_branch_price(v.item_id, ap.branch_id) AS now) pr
      JOIN public.staff s ON s.tenant_id = pt.tenant_id AND s.id = ap.performer_staff_id
     WHERE pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id));
END
$$;--> statement-breakpoint

-- 3. An announced last working day (staff_end_membership_on, 0241) closed the slots after it for the staff (staff_available), not for the public site, which has its
-- own search: a visitor could book someone for a day after she left. _public_booking_pick: 0137 body and the condition of staff_available.
CREATE OR REPLACE FUNCTION public._public_booking_pick(
  p_tenant uuid,
  p_branch uuid,
  p_version uuid,
  p_from timestamptz,
  p_until timestamptz,
  p_staff uuid
) RETURNS TABLE (staff_id uuid, rooms uuid[], devices uuid[])
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.catalog_versions;
  v_b public.branches;
  v_kind text;
  v_rooms uuid[] := '{}';
  v_devices uuid[] := '{}';
  v_pick uuid;
  req record;
  v_day0 timestamptz;
  v_day1 timestamptz;
  v_local_date date;
  v_start_time time;
  v_last_time time;
BEGIN
  IF p_from IS NULL OR p_until IS NULL OR p_until <= p_from THEN
    RETURN;
  END IF;
  SELECT * INTO v FROM public.catalog_versions WHERE tenant_id = p_tenant AND id = p_version AND state = 'active';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT * INTO v_b FROM public.branches WHERE tenant_id = p_tenant AND id = p_branch;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT i.kind INTO v_kind FROM public.catalog_items i WHERE i.tenant_id = p_tenant AND i.id = v.item_id;
  IF v_kind IS DISTINCT FROM 'service'
     OR NOT EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch AND bs.item_id = v.item_id) THEN
    RETURN;
  END IF;

  -- Branch open check (mirrors branch_is_open for single local date without requiring app.staff_id)
  v_local_date := (p_from AT TIME ZONE v_b.timezone)::date;
  IF v_local_date <> ((p_until - interval '1 microsecond') AT TIME ZONE v_b.timezone)::date THEN
    RETURN;
  END IF;
  v_start_time := (p_from AT TIME ZONE v_b.timezone)::time;
  v_last_time := ((p_until - interval '1 microsecond') AT TIME ZONE v_b.timezone)::time;

  IF NOT EXISTS (
    SELECT 1 FROM public.branch_hours h
     WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch
       AND h.weekday = extract(dow FROM (p_from AT TIME ZONE v_b.timezone))
       AND h.opens <= v_start_time
       AND (v_last_time < h.closes OR (h.closes = time '23:59:59.999999' AND v_last_time = h.closes))
  ) OR EXISTS (
    SELECT 1 FROM public.branch_closures c
     WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch AND c.closed_on = v_local_date
       AND (c.from_time IS NULL OR (c.from_time < v_last_time AND v_start_time < c.until_time))
  ) THEN
    RETURN;
  END IF;

  -- One free active room of each required kind, one free active device of each required type
  FOR req IN SELECT sr.kind, sr.code FROM public.service_resources sr WHERE sr.tenant_id = p_tenant AND sr.version_id = v.id AND sr.required ORDER BY sr.kind, sr.code LOOP
    IF req.kind = 'room' THEN
      SELECT x.id INTO v_pick FROM public.rooms x
       WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.kind = req.code AND x.is_active
         AND NOT public.booking_busy(p_tenant, 'room', x.id, p_from, p_until)
       ORDER BY x.id LIMIT 1;
      IF v_pick IS NULL THEN RETURN; END IF;
      v_rooms := v_rooms || v_pick;
    ELSE
      SELECT x.id INTO v_pick FROM public.branch_devices x
       WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.device_type = req.code AND x.is_active
         AND NOT public.booking_busy(p_tenant, 'device', x.id, p_from, p_until)
       ORDER BY x.id LIMIT 1;
      IF v_pick IS NULL THEN RETURN; END IF;
      v_devices := v_devices || v_pick;
    END IF;
  END LOOP;

  -- Performer: eligible, active membership at branch, rostered work shift with no break/leave, not busy
  v_day0 := v_local_date::timestamp AT TIME ZONE v_b.timezone;
  v_day1 := (v_local_date + 1)::timestamp AT TIME ZONE v_b.timezone;
  SELECT s.id INTO v_pick
    FROM public.staff s
   WHERE s.tenant_id = p_tenant AND (p_staff IS NULL OR s.id = p_staff)
     AND public.booking_eligible(p_tenant, p_branch, v.id, v.category, s.id)
     AND public.roster_staff_at(p_tenant, s.id, p_branch)
     AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to >= p_until))
     AND EXISTS (
       SELECT 1 FROM public.staff_shifts w
        WHERE w.tenant_id = p_tenant AND w.branch_id = p_branch AND w.staff_id = s.id AND w.kind = 'work'
          AND w.shift_date = v_local_date
          AND public.roster_instant(w.shift_date, w.starts, v_b.timezone) <= p_from
          AND p_until <= public.roster_instant(w.shift_date, w.ends, v_b.timezone)
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.staff_shifts br
        WHERE br.tenant_id = p_tenant AND br.branch_id = p_branch AND br.staff_id = s.id AND br.kind = 'break'
          AND br.shift_date = v_local_date
          AND public.roster_instant(br.shift_date, br.starts, v_b.timezone) < p_until
          AND p_from < public.roster_instant(br.shift_date, br.ends, v_b.timezone)
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.staff_leave l
        WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.staff_id = s.id AND l.cancelled_at IS NULL
          AND v_local_date BETWEEN l.from_date AND l.to_date
     )
     AND NOT public.booking_busy(p_tenant, 'staff', s.id, p_from, p_until)
   ORDER BY (
     SELECT count(*) FROM public.resource_reservations r
       JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
      WHERE r.tenant_id = p_tenant AND r.kind = 'staff' AND r.resource_id = s.id AND r.active
        AND public.appointment_live(ap)
        AND r.starts_at >= v_day0 AND r.starts_at < v_day1
   ), s.id
   LIMIT 1;
  IF v_pick IS NULL THEN
    RETURN;
  END IF;
  staff_id := v_pick; rooms := v_rooms; devices := v_devices;
  RETURN NEXT;
END
$$;--> statement-breakpoint

-- 4. Late money left the desk's list while it was not in the books: after 90 days, 180 days after the deadline, and when another payment of the same sum came in
-- that carries the reference of another booking's note. booking_hold_desk: 0283 body. A noted sum stays until it is entered (rulebook DEPOSIT-12); a payment
-- whose reference belongs to another note counts for that note only.
CREATE OR REPLACE FUNCTION public.booking_hold_desk(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'service_name', v.name, 'starts_at', ap.starts_at, 'ends_at', ap.ends_at,
                                      'hold_until', ap.hold_until, 'amount', v.booking_dp_amount, 'step', s.step, 'late_amount', n.amount, 'reference', n.reference, 'outcome', n.outcome) ORDER BY ap.starts_at, ap.id)
      FROM public.appointments ap JOIN public.patients pt ON pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id)
      JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
      LEFT JOIN public.booking_hold_notes n ON n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id AND n.kind = 'late_money'
      CROSS JOIN LATERAL (SELECT CASE
        WHEN n.id IS NULL THEN CASE WHEN ap.hold_until > clock_timestamp() - interval '14 days'
          AND (ap.channel = 'online' OR EXISTS (SELECT 1 FROM public.booking_hold_notes o WHERE o.tenant_id = ap.tenant_id AND o.new_appointment_id = ap.id))
          AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes o WHERE o.tenant_id = ap.tenant_id AND o.appointment_id = ap.id AND o.kind IN ('ended','rebooked')) THEN 'lapsed' END
        WHEN NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = ap.tenant_id AND y.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND y.received_at >= ap.created_at
                            AND (upper(y.details ->> 'reference') = upper(n.reference)
                                 OR y.amount = n.amount AND y.invoice_id IS NULL AND y.method IN ('transfer','edc','qris_manual') AND y.received_at >= ap.hold_until
                                    AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes o WHERE o.tenant_id = n.tenant_id AND o.id <> n.id AND o.kind = 'late_money' AND upper(o.reference) = upper(y.details ->> 'reference')))) THEN 'receive'
        WHEN n.outcome = 'refund' AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = ap.tenant_id AND r.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id))
                            AND r.kind = 'balance' AND r.state <> 'failed' AND r.requested_at >= n.recorded_at) THEN 'refund' END AS step) s
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state = 'held' AND ap.hold_until <= clock_timestamp()
       AND (n.id IS NOT NULL OR ap.hold_until > clock_timestamp() - interval '180 days') AND s.step IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- 5. The newest confirmation whose start day has come counts (0258). The start day was compared first, so a rule that was planned for later and then replaced, or
-- taken back, came into force again on its old start day. interval_rule_at: 0258 body; only the order.
CREATE OR REPLACE FUNCTION public.interval_rule_at(p_tenant uuid, p_item uuid, p_on date) RETURNS public.service_interval_rules
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.* FROM public.service_interval_rules r WHERE r.tenant_id = p_tenant AND r.item_id = p_item AND r.effective_from <= p_on
   ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint

-- 6. "One patient, one appointment at a time" compared with the booked time of her other booking, also when she is waited for at a later time that day: a second
-- booking at that later time was accepted. Four bodies, one condition each. booking_create: 0133 body.
CREATE OR REPLACE FUNCTION public.booking_create(p_branch uuid, p_patient uuid, p_version uuid, p_start timestamptz, p_staff uuid,
                                      p_channel text, p_source text, p_campaign text, p_note text, p_hold boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v public.catalog_versions;
  v_end timestamptz;
  v_set jsonb;
  p record;
  v_id uuid := public.uuid_generate_v7();
  v_hold timestamptz;
  v_is_hold boolean := coalesce(p_hold, false); -- impl review r1 P2: a null never skips the event
  x uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new bookings now' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF NOT EXISTS (SELECT 1 FROM public.patients WHERE tenant_id = a.tenant_id AND id = p_patient) OR public.patient_is_merged(a.tenant_id, p_patient) THEN -- T-042
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND id = p_version AND state = 'active';
  IF NOT FOUND OR v.treatment_min IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_channel IS NULL OR p_channel NOT IN ('walk_in','phone','whatsapp','staff','online') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: channel' USING ERRCODE = '22023';
  END IF;
  IF p_source IS NOT NULL AND p_source !~ '^[a-z0-9][a-z0-9_-]{0,39}$' OR p_campaign IS NOT NULL AND p_campaign !~ '^[a-z0-9][a-z0-9_-]{0,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: source' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF p_start IS NULL OR p_start < clock_timestamp() - interval '1 minute' OR p_start > clock_timestamp() + interval '366 days'
     OR extract(epoch FROM (p_start AT TIME ZONE b.timezone)::time) % 900 <> 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END IF;
  -- The public flow (later task): online-bookable services within SET-16 of the branch.
  IF p_channel = 'online' THEN
  -- T-120 ARCH-10 >>
    PERFORM public.real_patient_gate_assert(a.tenant_id);
  -- T-120 ARCH-10 <<
    v_set := public.setting_value_at('SET-16', p_branch, clock_timestamp());
    IF NOT v.online_bookable OR p_start < clock_timestamp() + make_interval(hours => (v_set ->> 'batas')::integer)
       OR (p_start AT TIME ZONE b.timezone)::date > (clock_timestamp() AT TIME ZONE b.timezone)::date + (v_set ->> 'horizon')::integer THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: online_window' USING ERRCODE = '22023';
    END IF;
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  v_end := p_start + make_interval(mins => public.booking_minutes(v));
  -- One patient, one appointment at a time.
  IF EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient))
              AND public.appointment_live(ap)
              AND public.appointment_expected(ap) < v_end AND p_start < public.appointment_expected(ap) + (ap.ends_at - ap.starts_at)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO p FROM public.booking_pick(a.tenant_id, p_branch, v.id, p_start, v_end, p_staff);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  IF v_is_hold THEN
    v_hold := clock_timestamp() + make_interval(mins => (public.setting_value_at('SET-17', NULL, clock_timestamp()))::text::integer);
  END IF;
  INSERT INTO public.appointments (id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until,
                                   channel, source, campaign, note, created_by, created_as)
  VALUES (v_id, a.tenant_id, p_branch, p_patient, v.id, p.staff_id, p_start, v_end, CASE WHEN v_is_hold THEN 'held' ELSE 'booked' END, v_hold,
          p_channel, p_source, p_campaign, NULLIF(btrim(p_note), ''), a.staff_id, a.role);
  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    VALUES (a.tenant_id, p_branch, v_id, 'staff', p.staff_id, p_start, v_end);
    FOREACH x IN ARRAY p.rooms LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (a.tenant_id, p_branch, v_id, 'room', x, p_start, v_end);
    END LOOP;
    FOREACH x IN ARRAY p.devices LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (a.tenant_id, p_branch, v_id, 'device', x, p_start, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.catalog_version_reference(v.id);
  PERFORM public.audit_append('settings_change', 'appointment', v_id, 'success', CASE WHEN v_is_hold THEN 'appointment_held' ELSE 'appointment_booked' END);
  IF NOT v_is_hold THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (p_branch, 'AppointmentBooked', 'appointment', v_id, jsonb_build_object('appointment_id', v_id, 'branch_id', p_branch, 'patient_id', p_patient,
            'catalog_version_id', v.id, 'performer_staff_id', p.staff_id, 'channel', p_channel));
  END IF;
  RETURN jsonb_build_object('appointment_id', v_id, 'state', CASE WHEN v_is_hold THEN 'held' ELSE 'booked' END, 'starts_at', p_start, 'ends_at', v_end,
                            'staff_id', p.staff_id, 'rooms', to_jsonb(p.rooms), 'devices', to_jsonb(p.devices), 'hold_until', v_hold);
END
$$;--> statement-breakpoint

-- appointment_arrive_late: 0277 body.
CREATE OR REPLACE FUNCTION public.appointment_arrive_late(p_appointment uuid, p_expected timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  v_end timestamptz := p_expected + (ap.ends_at - ap.starts_at);
  p record;
  r record;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.branch_id;
  IF p_expected IS NULL OR p_expected <= ap.starts_at OR p_expected < clock_timestamp() - interval '1 minute' OR extract(epoch FROM (p_expected AT TIME ZONE b.timezone)::time) % 900 <> 0
     OR (p_expected AT TIME ZONE b.timezone)::date <> (ap.starts_at AT TIME ZONE b.timezone)::date OR (clock_timestamp() AT TIME ZONE b.timezone)::date <> (ap.starts_at AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  IF EXISTS (SELECT 1 FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.patient_id = ANY (public.patient_cluster(ap.tenant_id, public.patient_canonical(ap.tenant_id, ap.patient_id))) AND o.id <> ap.id
              AND public.appointment_live(o) AND public.appointment_expected(o) < v_end AND p_expected < public.appointment_expected(o) + (o.ends_at - o.starts_at)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;
  SELECT x.* INTO p FROM public.catalog_versions old JOIN public.catalog_versions v ON v.tenant_id = old.tenant_id AND v.item_id = old.item_id AND v.state = 'active'
    CROSS JOIN LATERAL public.booking_pick(ap.tenant_id, ap.branch_id, v.id, p_expected, v_end, ap.performer_staff_id) x
   WHERE old.tenant_id = ap.tenant_id AND old.id = ap.catalog_version_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_late_note(ap, 'expected', p_expected);
  BEGIN
    FOR r IN SELECT 'staff' AS kind, p.staff_id AS id UNION ALL SELECT 'room', unnest(p.rooms) UNION ALL SELECT 'device', unnest(p.devices) LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (ap.tenant_id, ap.branch_id, ap.id, r.kind, r.id, p_expected, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.appointment_changed(ap, 'AppointmentLateExpected', 'appointment_late_expected', '{}'::jsonb);
  RETURN jsonb_build_object('appointment_id', ap.id, 'expected_at', p_expected);
END
$$;--> statement-breakpoint

-- appointment_reschedule: 0279 body.
CREATE OR REPLACE FUNCTION public.appointment_reschedule(p_appointment uuid, p_start timestamptz, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  v public.catalog_versions;
  v_end timestamptz;
  p record;
  v_new uuid := public.uuid_generate_v7();
  x uuid;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = ap.tenant_id AND id = ap.branch_id;
  -- the present version of the booked service (DEPOSIT-13); a version that was replaced can be moved, a service no longer offered here cannot
  SELECT n.* INTO v FROM public.catalog_versions c JOIN public.catalog_versions n ON n.tenant_id = c.tenant_id AND n.item_id = c.item_id AND n.state = 'active'
   WHERE c.tenant_id = ap.tenant_id AND c.id = ap.catalog_version_id AND n.treatment_min IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = n.tenant_id AND bs.branch_id = ap.branch_id AND bs.item_id = n.item_id);
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: service_gone' USING ERRCODE = '55000';
  END IF;
  IF p_start IS NULL OR p_start < clock_timestamp() - interval '1 minute' OR p_start > clock_timestamp() + interval '366 days'
     OR extract(epoch FROM (p_start AT TIME ZONE b.timezone)::time) % 900 <> 0 OR p_start = ap.starts_at AND p_staff IS NOT DISTINCT FROM ap.performer_staff_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END IF;
  v_end := p_start + make_interval(mins => public.booking_minutes(v));
  PERFORM public.appointment_release(ap);
  IF EXISTS (SELECT 1 FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.patient_id = ANY (public.patient_cluster(ap.tenant_id, public.patient_canonical(ap.tenant_id, ap.patient_id))) AND o.id <> ap.id
              AND public.appointment_live(o) AND public.appointment_expected(o) < v_end AND p_start < public.appointment_expected(o) + (o.ends_at - o.starts_at)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO p FROM public.booking_pick(ap.tenant_id, ap.branch_id, v.id, p_start, v_end, p_staff);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.appointments (id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state,
                                   channel, source, campaign, note, created_by, created_as)
  VALUES (v_new, ap.tenant_id, ap.branch_id, ap.patient_id, v.id, p.staff_id, p_start, v_end, 'booked',
          ap.channel, ap.source, ap.campaign, ap.note, public.app_staff_id(), public.app_acting_role());
  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    VALUES (ap.tenant_id, ap.branch_id, v_new, 'staff', p.staff_id, p_start, v_end);
    FOREACH x IN ARRAY p.rooms LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (ap.tenant_id, ap.branch_id, v_new, 'room', x, p_start, v_end);
    END LOOP;
    FOREACH x IN ARRAY p.devices LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (ap.tenant_id, ap.branch_id, v_new, 'device', x, p_start, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.catalog_version_reference(v.id);
  UPDATE public.appointments SET state = 'rescheduled', rescheduled_to = v_new, state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_on_patient_change(ap, 'patient_reschedule', false); -- T-077: the new appointment carries no DP
  PERFORM public.appointment_changed(ap, 'AppointmentRescheduled', 'appointment_rescheduled', jsonb_build_object('new_appointment_id', v_new));
  RETURN jsonb_build_object('appointment_id', v_new, 'starts_at', p_start, 'ends_at', v_end, 'staff_id', p.staff_id,
                            'rooms', to_jsonb(p.rooms), 'devices', to_jsonb(p.devices));
END
$$;--> statement-breakpoint

-- public_booking_otp_verify_and_book: 0277 body.
CREATE OR REPLACE FUNCTION public.public_booking_otp_verify_and_book(p_slug text, p_intent_hash text, p_otp_hash text, p_command_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_t record;
  v_intent public.public_booking_intents;
  v_existing_appt public.appointments;
  v_branch public.branches;
  v_ver public.catalog_versions;
  v_patient_id uuid;
  v_mrn_seq bigint;
  v_mrn text;
  v_pick record;
  v_end timestamptz;
  v_is_hold boolean;
  v_hold_until timestamptz;
  v_appt_id uuid := public.uuid_generate_v7();
  x uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- OD-1 Option B: re-assert real-patient gate inside booking commit transaction!
  PERFORM set_config('app.tenant_id', v_t.tenant_id::text, true);
  PERFORM public.real_patient_gate_assert(v_t.tenant_id);

  IF NOT public.tenant_capability('new_booking') THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- Serialize with tenant clinical/scheduling/doctor-consent writers (canonical lock order: staff_access:<tenant> BEFORE row locks).
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_t.tenant_id::text, 0));

  SELECT * INTO v_intent
    FROM public.public_booking_intents i
   WHERE i.tenant_id = v_t.tenant_id AND i.intent_hash = p_intent_hash
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- T-125 r3 Finding #1: refresh clock AFTER acquiring staff_access and intent row locks so a request
  -- that waited past OTP expiry, branch unpublish, or doctor membership expiry fails closed cleanly!
  v_now := clock_timestamp();

  IF v_intent.consumed_at IS NOT NULL THEN
    IF v_intent.command_key = p_command_key AND v_intent.appointment_id IS NOT NULL THEN
      SELECT * INTO v_existing_appt
        FROM public.appointments ap
       WHERE ap.tenant_id = v_t.tenant_id AND ap.id = v_intent.appointment_id;
      RETURN jsonb_build_object(
        'state', CASE
          WHEN v_existing_appt.state = 'held' AND (v_existing_appt.hold_until IS NULL OR v_existing_appt.hold_until > v_now) THEN 'held'
          WHEN v_existing_appt.state IN ('booked', 'confirmed', 'arrived') THEN 'confirmed'
          ELSE 'inactive'
        END,
        'replayed', true,
        'sourceTag', v_intent.source_tag,
        'startsAt', to_char(v_existing_appt.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'endsAt', to_char(v_existing_appt.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'holdUntil', CASE WHEN v_existing_appt.hold_until IS NOT NULL THEN to_char(v_existing_appt.hold_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END
      );
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intent_already_used' USING ERRCODE = '55000';
  END IF;

  IF v_intent.otp_attempts >= 5 THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_locked');
  END IF;
  IF v_intent.purged_at IS NOT NULL OR v_intent.otp_expires_at <= v_now THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_expired');
  END IF;

  IF v_intent.otp_hash IS DISTINCT FROM p_otp_hash THEN
    IF v_intent.otp_attempts + 1 >= 5 THEN
      UPDATE public.public_booking_intents
         SET otp_attempts = otp_attempts + 1,
             phone_e164 = NULL,
             patient_name = NULL,
             birth_date = NULL,
             sex = NULL,
             purged_at = v_now
       WHERE id = v_intent.id;
    ELSE
      UPDATE public.public_booking_intents
         SET otp_attempts = otp_attempts + 1
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object(
      'state', CASE WHEN v_intent.otp_attempts + 1 >= 5 THEN 'otp_locked' ELSE 'otp_mismatch' END,
      'attemptsRemaining', greatest(0, 5 - (v_intent.otp_attempts + 1))
    );
  END IF;

  SELECT * INTO v_branch
    FROM public.branches b
   WHERE b.tenant_id = v_t.tenant_id AND b.id = v_intent.branch_id
     AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT cv.* INTO v_ver
    FROM public.catalog_versions cv
    JOIN public.public_web_fields wf ON wf.tenant_id = cv.tenant_id AND wf.item_id = cv.item_id
   WHERE cv.tenant_id = v_t.tenant_id AND cv.id = v_intent.catalog_version_id
     AND cv.state = 'active' AND cv.online_bookable = true
     AND wf.published = true
     AND wf.clinical_reviewed_version = cv.version
     AND wf.clinical_reviewed_artifact_sha IS NOT NULL
     AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
       wf.public_slug, cv.name, wf.purpose, wf.performed_by,
       cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
       cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
     );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service_unavailable' USING ERRCODE = 'P0002';
  END IF;

  -- T-125: Re-verify the EXACT consent row under staff_access lock so a mid-flow withdrawal (even followed by re-grant) fails closed immediately!
  IF v_intent.doctor_staff_id IS NOT NULL THEN
    IF v_intent.doctor_consent_id IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.doctor_listing_consents d
        JOIN public.public_sites s ON s.tenant_id = d.tenant_id
        JOIN public.staff st ON st.tenant_id = d.tenant_id AND st.id = d.staff_id
        JOIN public.memberships m ON m.tenant_id = st.tenant_id AND m.id = st.membership_id
        JOIN public.staff_roles sr ON sr.tenant_id = st.tenant_id AND sr.staff_id = st.id AND sr.role = 'doctor'
        JOIN public.staff_branches sb ON sb.tenant_id = st.tenant_id AND sb.staff_id = st.id AND sb.role = 'doctor' AND sb.branch_id = v_branch.id
       WHERE d.tenant_id = v_t.tenant_id
         AND d.id = v_intent.doctor_consent_id
         AND d.staff_id = v_intent.doctor_staff_id
         AND d.state = 'granted'
         AND s.state = 'published' AND s.show_doctors = true
         AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
    ) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: doctor_unavailable' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  SELECT p.id INTO v_patient_id
    FROM public.contact_points cp
    JOIN public.patients p ON p.tenant_id = cp.tenant_id AND p.id = cp.patient_id
   WHERE cp.tenant_id = v_t.tenant_id
     AND cp.kind = 'phone'
     AND cp.value = v_intent.phone_e164
     AND lower(btrim(p.full_name)) = lower(btrim(v_intent.patient_name))
     AND p.birth_date = v_intent.birth_date
     AND NOT public.patient_is_merged(v_t.tenant_id, p.id)
   ORDER BY p.created_at ASC
   LIMIT 1;

  IF v_patient_id IS NULL THEN
    INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (v_t.tenant_id, 1)
      ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
      RETURNING last_seq INTO v_mrn_seq;
    v_mrn := 'RM-' || lpad(v_mrn_seq::text, 6, '0');

    INSERT INTO public.patients (
      tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason,
      religion, occupation, education, marital_status, registered_branch_id,
      created_by, created_as, created_at
    ) VALUES (
      v_t.tenant_id, v_mrn, v_intent.patient_name, v_intent.birth_date, v_intent.sex,
      'online_pending', 'Pendaftaran awal booking online, lengkapi identitas di Front Office',
      'belum_diisi', 'Belum diisi', 'belum_diisi', 'belum_diisi', -- b-access-2: nobody was asked (N03)
      v_branch.id, NULL, 'patient_online', v_now
    ) RETURNING id INTO v_patient_id;

    INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary, created_at)
    VALUES (v_t.tenant_id, v_patient_id, 'phone', v_intent.phone_e164, true, v_now);
  END IF;

  PERFORM public.booking_expire_holds(v_t.tenant_id);
  v_end := v_intent.slot_start + make_interval(mins => public.booking_minutes(v_ver));

  IF EXISTS (
    SELECT 1 FROM public.appointments ap
     WHERE ap.tenant_id = v_t.tenant_id
       AND ap.patient_id = ANY (public.patient_cluster(v_t.tenant_id, v_patient_id))
       AND public.appointment_live(ap)
       AND public.appointment_expected(ap) < v_end AND v_intent.slot_start < public.appointment_expected(ap) + (ap.ends_at - ap.starts_at)
  ) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_pick
    FROM public._public_booking_pick(v_t.tenant_id, v_branch.id, v_ver.id, v_intent.slot_start, v_end, v_intent.doctor_staff_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;

  -- G-33 (review fix): a DP hold needs the service flag AND the branch's SET-10 DP booking switch, the same rule
  -- deposit_receive applies (0133) and the booking page shows (public_booking_catalog dpBooking). Tenant context is
  -- bound above, so setting_value_at resolves this tenant.
  -- P08: and only of a patient the service asks it of, for an amount the lawyer's answer covers.
  v_is_hold := coalesce((public.deposit_setting(v_branch.id, v_now)).enabled, false) AND public.deposit_due(v_ver, v_patient_id) AND public.deposit_covered(v_t.tenant_id, v_ver.booking_dp_amount);
  IF v_is_hold THEN
    -- DEPOSIT-11: one unpaid hold for a verified number, whoever of the family it is for
    IF EXISTS (SELECT 1 FROM public.appointments ap JOIN public.contact_points cp ON cp.tenant_id = ap.tenant_id AND cp.patient_id = ap.patient_id AND cp.kind = 'phone' AND cp.value = v_intent.phone_e164
                WHERE ap.tenant_id = v_t.tenant_id AND ap.state = 'held' AND ap.channel = 'online' AND ap.hold_until > v_now) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: hold_exists' USING ERRCODE = '55000';
    END IF;
    v_hold_until := public.booking_hold_until(v_intent.slot_start, v_now);
  END IF;

  INSERT INTO public.appointments (
    id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id,
    starts_at, ends_at, state, hold_until, channel, source, created_by, created_as
  ) VALUES (
    v_appt_id, v_t.tenant_id, v_branch.id, v_patient_id, v_ver.id, v_pick.staff_id,
    v_intent.slot_start, v_end, CASE WHEN v_is_hold THEN 'held' ELSE 'booked' END,
    v_hold_until, 'online', v_intent.source_tag, NULL, 'patient_online'
  );

  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'staff', v_pick.staff_id, v_intent.slot_start, v_end);
    FOREACH x IN ARRAY v_pick.rooms LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'room', x, v_intent.slot_start, v_end);
    END LOOP;
    FOREACH x IN ARRAY v_pick.devices LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'device', x, v_intent.slot_start, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;

  PERFORM public.catalog_version_reference(v_ver.id);
  UPDATE public.public_booking_intents
     SET consumed_at = v_now,
         appointment_id = v_appt_id,
         command_key = p_command_key,
         phone_e164 = NULL,
         patient_name = NULL,
         birth_date = NULL,
         sex = NULL
   WHERE id = v_intent.id;

  IF NOT v_is_hold THEN
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (
      v_t.tenant_id, v_branch.id, 'AppointmentBooked', 'appointment', v_appt_id,
      jsonb_build_object('appointment_id', v_appt_id, 'branch_id', v_branch.id, 'patient_id', v_patient_id,
                         'catalog_version_id', v_ver.id, 'performer_staff_id', v_pick.staff_id, 'channel', 'online')
    );
  END IF;

  RETURN jsonb_build_object(
    'state', CASE WHEN v_is_hold THEN 'held' ELSE 'confirmed' END,
    'replayed', false,
    'sourceTag', v_intent.source_tag,
    'startsAt', to_char(v_intent.slot_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'endsAt', to_char(v_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'holdUntil', CASE WHEN v_hold_until IS NOT NULL THEN to_char(v_hold_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END
  );
END
$function$;--> statement-breakpoint

-- 7. Figures. target_plans_selected (0187 body): a plan line chosen in two parts (1 and 1 of 2) is chosen in full, as the follow-up and automation scans count it.
CREATE OR REPLACE FUNCTION public.target_plans_selected(p_tenant uuid, p_staff uuid, p_from timestamptz, p_to timestamptz) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::integer FROM (
    SELECT cp.id,
           (SELECT s FROM public.selections s JOIN public.selection_items si ON si.tenant_id = s.tenant_id AND si.selection_id = s.id
              JOIN public.plan_items pi ON pi.tenant_id = si.tenant_id AND pi.id = si.plan_item_id
             WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
             ORDER BY s.confirmed_at DESC, s.id DESC LIMIT 1) AS s_last
      FROM public.care_plans cp
     WHERE cp.tenant_id = p_tenant AND cp.state IN ('active','completed')
       -- 0187: the last selection decides, so only a plan with a selection in the window can count
       AND cp.id IN (SELECT pi.plan_id FROM public.selections s JOIN public.selection_items si ON si.tenant_id = s.tenant_id AND si.selection_id = s.id
                       JOIN public.plan_items pi ON pi.tenant_id = si.tenant_id AND pi.id = si.plan_item_id AND pi.removed_at IS NULL
                      WHERE s.tenant_id = p_tenant AND s.confirmed_at >= p_from AND s.confirmed_at < p_to)
       AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
                         AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty)
  ) x
  WHERE (x.s_last).confirmed_at >= p_from AND (x.s_last).confirmed_at < p_to
    AND coalesce((x.s_last).closing_bc_staff_id,
                 (SELECT sa.closing_bc_staff_id FROM public.commission_sale_attributions sa JOIN public.invoices i ON i.tenant_id = sa.tenant_id AND i.id = sa.invoice_id
                   WHERE sa.tenant_id = p_tenant AND i.visit_id = (x.s_last).visit_id AND sa.state = 'active' AND NOT i.consultation
                   ORDER BY i.issued_at DESC, i.id DESC LIMIT 1),
                 (x.s_last).guiding_bc_staff_id,
                 (SELECT g.staff_id FROM public.guiding_bc_assignments g WHERE g.tenant_id = p_tenant AND g.care_plan_id = x.id AND g.state IN ('active','superseded')
                     AND g.effective_from <= (x.s_last).confirmed_at AND (g.effective_to IS NULL OR g.effective_to > (x.s_last).confirmed_at)
                   ORDER BY g.effective_from DESC, g.id DESC LIMIT 1)) = p_staff
$$;--> statement-breakpoint

-- report_treatment_stops (0236 body): the performer after a correction (treatment_performer_correct), as the export and the commission read it.
CREATE OR REPLACE FUNCTION public.report_treatment_stops(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', x.staff_id, 'name', x.name, 'finished', x.n, 'patient_stop', x.p, 'other_stop', x.o) ORDER BY x.p DESC, x.n DESC, x.name, x.staff_id)
    FROM (SELECT s.id AS staff_id, s.display_name AS name, count(*) AS n, count(*) FILTER (WHERE e.outcome = 'patient_stop') AS p,
                 count(*) FILTER (WHERE e.outcome IN ('medical_stop','clinic_stop')) AS o
            FROM public.treatment_executions e JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
            JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = public.treatment_performer_of(e.tenant_id, e.id)
           WHERE e.tenant_id = a.tenant_id AND e.state = 'finished' AND (a.branch_id IS NULL OR e.branch_id = a.branch_id)
             AND e.finished_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC' AND e.finished_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
             AND (e.finished_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to
           GROUP BY s.id, s.display_name) x), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- report_treatments (0236 body): a service with only an estimated use in the period keeps its row.
CREATE OR REPLACE FUNCTION public.report_treatments(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
  t uuid := a.tenant_id;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  RETURN (
    WITH bt AS (SELECT b.id, b.timezone AS tz FROM public.branches b WHERE b.tenant_id = t AND (a.branch_id IS NULL OR b.id = a.branch_id)),
    f AS (
      SELECT public.package_plan_service(t, e.plan_item_id) AS item_id, 1 AS done, 0::bigint AS value, 0::bigint AS material, 0::bigint AS commission, 0 AS uncosted, 0 AS estimated
        FROM public.treatment_executions e JOIN bt ON bt.id = e.branch_id
       WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at >= v_lo AND e.finished_at < v_hi AND (e.finished_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT CASE WHEN k.source_kind = 'treatment_execution' THEN (SELECT public.package_plan_service(t, e.plan_item_id) FROM public.treatment_executions e WHERE e.tenant_id = t AND e.id = k.source_id)
                  ELSE (SELECT s.service_item_id FROM public.package_sessions s WHERE s.tenant_id = t AND s.id = k.source_id) END, 0, k.amount, 0, 0, 0, 0
        FROM public.kpi_k2_facts(t, p_from, p_to) k JOIN bt ON bt.id = k.branch_id WHERE k.dim IN ('treatment','session')
      UNION ALL
      SELECT public.package_plan_service(t, r.plan_item_id), 0, 0, v.value, 0, (v.uncosted_qty <> 0)::integer, 0
        FROM public.stock_movements m JOIN bt ON bt.id = m.branch_id
        JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
        JOIN public.material_consumptions c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
        JOIN public.material_requests r ON r.tenant_id = c.tenant_id AND r.id = c.request_id
       WHERE m.tenant_id = t AND m.kind = 'consume' AND m.source_kind = 'material_consumption' AND m.created_at >= v_lo AND m.created_at < v_hi
         AND (m.created_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT public.package_plan_service(t, r.plan_item_id), 0, 0, 0, 0, 0, 1
        FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id JOIN bt ON bt.id = c.branch_id
        JOIN public.material_requests r ON r.tenant_id = c.tenant_id AND r.id = c.request_id
       WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi AND (c.consumed_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT CASE WHEN c.source_kind = 'treatment_execution' THEN (SELECT public.package_plan_service(t, e.plan_item_id) FROM public.treatment_executions e WHERE e.tenant_id = t AND e.id = c.source_id) END,
             0, 0, 0, -y.amount, 0, 0
        FROM (SELECT e.contribution_id, e.branch_id, e.accrued_at AS at, e.amount FROM public.commission_entitlements e WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi
              UNION ALL
              SELECT e.contribution_id, x.branch_id, x.adjusted_at, x.amount FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
               WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi) y
        JOIN bt ON bt.id = y.branch_id JOIN public.commission_contributions c ON c.tenant_id = t AND c.id = y.contribution_id AND c.contribution_type = 'performer'
       WHERE (y.at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to),
    g AS (SELECT f.item_id, sum(f.done)::integer AS done, sum(f.value)::bigint AS value, sum(f.material)::bigint AS material, sum(f.commission)::bigint AS commission,
                 sum(f.uncosted)::integer AS uncosted, sum(f.estimated)::integer AS estimated FROM f GROUP BY f.item_id)
    SELECT jsonb_build_object('from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'rows', coalesce(jsonb_agg(jsonb_build_object('item_id', g.item_id,
             'name', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = t AND v.item_id = g.item_id AND v.state IN ('active','superseded') ORDER BY v.version DESC LIMIT 1),
             'done', g.done, 'value', g.value, 'material', g.material, 'commission', g.commission, 'uncosted', g.uncosted, 'estimated', g.estimated)
             ORDER BY g.item_id IS NULL, g.value DESC, g.done DESC, g.item_id), '[]'::jsonb))
      FROM g WHERE g.done <> 0 OR g.value <> 0 OR g.material <> 0 OR g.commission <> 0 OR g.uncosted <> 0 OR g.estimated <> 0);
END
$$;--> statement-breakpoint

-- 8. A renewed permit counts as started by the clinic's own date, not by the server's (between 00.00 and 07.00 WIB these differ). credential_alert_scan_tenant: 0194 body.
CREATE OR REPLACE FUNCTION public.credential_alert_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  c record;
  v_today date;
  v_left integer;
  v_threshold integer;
  v_alert uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'credential_alert_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR c IN
    SELECT k.* FROM public.staff_credentials k
      JOIN public.tenants_registry r ON r.id = k.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
     WHERE k.tenant_id = p_tenant AND k.expires_on IS NOT NULL AND k.state IN ('pending','verified')
       -- Not superseded, by the same rule as credential_valid (review r1 P1-1): a pending renewal does not
       -- silence the expiry alerts of the credential still in force; an ended or verified-and-started one does.
       AND NOT EXISTS (SELECT 1 FROM public.staff_credentials x WHERE x.tenant_id = k.tenant_id AND x.replaces = k.id
                        AND (x.state IN ('suspended','revoked') OR x.state = 'verified' AND x.valid_from <= coalesce(p_today, (clock_timestamp() AT TIME ZONE public.credential_timezone(k.tenant_id, k.staff_id, k.branch_id))::date)))
       AND public.credential_holder_ok(k.tenant_id, k.staff_id, k.branch_id)
     ORDER BY k.tenant_id, k.id
  LOOP
    v_today := coalesce(p_today, (clock_timestamp() AT TIME ZONE public.credential_timezone(c.tenant_id, c.staff_id, c.branch_id))::date);
    v_left := c.expires_on - v_today;
    CONTINUE WHEN v_left < 0 OR v_left > 60;
    v_threshold := CASE WHEN v_left <= 7 THEN 7 WHEN v_left <= 30 THEN 30 ELSE 60 END;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.credential_alerts ca WHERE ca.tenant_id = c.tenant_id AND ca.credential_id = c.id AND ca.threshold <= v_threshold);
    v_alert := NULL;
    INSERT INTO public.credential_alerts (tenant_id, credential_id, threshold, alerted_on) VALUES (c.tenant_id, c.id, v_threshold, v_today)
      ON CONFLICT (tenant_id, credential_id, threshold) DO NOTHING RETURNING id INTO v_alert;
    CONTINUE WHEN v_alert IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id)
    VALUES (c.tenant_id, 'credential_expiry', c.staff_id, c.branch_id, 'staff_credential', c.id);
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT c.tenant_id, 'credential_expiry', 'facility_head', b.id, 'staff_credential', c.id
      FROM public.credential_branches(c.tenant_id, c.staff_id, c.branch_id) b(id);
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint

-- 9. Messages. outbound_claim_tenant: 0243 body. A template that was queued as care and that the provider has since made marketing (wa_template_sync) went out without the
-- promo checks: it is skipped like a withdrawn template (enqueue refuses the same difference). The 366th postponement broke rescheduled_count's check and with it
-- every later send of the clinic: the count stops at 365, the message keeps waiting.
CREATE OR REPLACE FUNCTION public.outbound_claim_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL, p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  tn record;
  o public.outbound_messages;
  t public.wa_templates;
  v_today date;
  v_budget integer;
  v_seen text[];
  v_out jsonb := '[]'::jsonb;
  v_suspended boolean;
  v_tz text;
  v_cap integer;
  v_defer date;
  v_ap public.appointments;
  v_ap_day date;
  v_local time;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'outbound_claim_tenant runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF p_tenant IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: claim' USING ERRCODE = '22023';
  END IF;
  FOR tn IN SELECT DISTINCT o2.tenant_id, o2.waba_id FROM public.outbound_messages o2
             JOIN public.tenants_registry tr ON tr.id = o2.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended')
            WHERE o2.tenant_id = p_tenant AND o2.state = 'queued' ORDER BY o2.tenant_id, o2.waba_id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || tn.tenant_id::text, 0));
    v_suspended := (SELECT tr.lifecycle_state = 'suspended' FROM public.tenants_registry tr WHERE tr.id = tn.tenant_id);
    v_budget := coalesce(public.outbound_budget_limit(tn.tenant_id, tn.waba_id, v_now), 0);
    v_seen := public.outbound_recipients_24h(tn.tenant_id, tn.waba_id, v_now);
    FOR o IN SELECT * FROM public.outbound_messages x
              WHERE x.tenant_id = tn.tenant_id AND x.waba_id = tn.waba_id AND x.state = 'queued'
              ORDER BY x.planned_for, (x.category = 'utility') DESC, x.created_at, x.id FOR UPDATE LOOP
      EXIT WHEN v_n >= p_limit;
      v_tz := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = o.tenant_id AND b.id = o.branch_id), 'Asia/Jakarta');
      v_today := (v_now AT TIME ZONE v_tz)::date;
      CONTINUE WHEN o.planned_for > v_today;
      -- a released row waits 5, 10, 20, then 40 minutes after its last attempt (0193)
      CONTINUE WHEN o.deferred_reason = 'send_retry' AND v_now < o.claimed_at + interval '5 minutes' * power(2, least(o.attempt_count, 8) - 1);
      -- PR-69: a reminder of an appointment that is cancelled, moved, done or already started is not sent (0193)
      v_ap := NULL;
      v_ap_day := NULL;
      IF o.source_kind = 'appointment' THEN
        SELECT * INTO v_ap FROM public.appointments x WHERE x.tenant_id = o.tenant_id AND x.id = o.source_id;
        IF v_ap.id IS NOT NULL AND (v_ap.state NOT IN ('booked','confirmed') OR v_ap.starts_at <= v_now) THEN
          UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'appointment_closed', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
          INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
          VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                  jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'appointment_closed'));
          CONTINUE;
        END IF;
        v_ap_day := (v_ap.starts_at AT TIME ZONE v_tz)::date;
      END IF;
      -- the window the scans queue in (DEC-107, DEC-109: never 21:00-07:00 of the branch) also holds when the message goes out: it waits
      v_local := (v_now AT TIME ZONE v_tz)::time;
      CONTINUE WHEN (v_ap.id IS NOT NULL OR o.category = 'marketing' OR o.command_key LIKE 'auto:%') AND (v_local < time '07:00' OR v_local >= time '21:00');
      -- PR-4: a promo whose marketing consent is gone is not sent (no port call, no budget)
      IF o.category = 'marketing' AND NOT public.promo_allowed(o.tenant_id, o.patient_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'consent_withdrawn', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'consent_withdrawn'));
        CONTINUE;
      END IF;
      -- rule 188: a refusal stops the survey, also one that was already queued
      IF o.command_key LIKE 'auto:kepuasan:%' AND public.promo_stopped(o.tenant_id, o.patient_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'patient_stopped', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'patient_stopped'));
        CONTINUE;
      END IF;
      -- T-100 (review r1 P1-2 d), P27: no promo of any kind goes out while the Q-15 evidence is not approved (never given, revoked, expired)
      IF o.purpose = 'promo' AND NOT public.campaign_gate_open(o.tenant_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'campaign_locked', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'campaign_locked'));
        CONTINUE;
      END IF;
      -- PR-56: a suspended tenant's promos wait; care messages continue
      IF o.category = 'marketing' AND v_suspended THEN
        UPDATE public.outbound_messages SET planned_for = v_today + 1, rescheduled_count = least(rescheduled_count + 1, 365), deferred_reason = 'tenant_suspended'
         WHERE tenant_id = o.tenant_id AND id = o.id;
        CONTINUE;
      END IF;
      -- a row that will not send is skipped before the budget, so it never holds a recipient's slot (review r1 P3-1)
      SELECT * INTO t FROM public.wa_templates x WHERE x.tenant_id = o.tenant_id AND x.id = o.template_id;
      IF t.status <> 'approved' OR t.category <> o.category OR NOT public.outbound_template_ok(o.tenant_id, t.body) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'template_withdrawn', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'template_withdrawn'));
        CONTINUE;
      END IF;
      IF NOT public.inbox_can_send(o.tenant_id, o.waba_id, o.wa_number_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'number_not_sending', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'number_not_sending'));
        CONTINUE;
      END IF;
      -- T-100 (plan r3 §5b): the per-patient daily cap at dispatch (every promo): under the patient's cap lock (after staff_access), today's
      -- count without this row = automation_cap_count(today, today) − 1 (sending/sent today plus due/overdue queued rows, care included).
      -- At the cap → deferred to the first day with room in today+1 … today+7 (cap_reached), else skipped cap_horizon_exceeded.
      IF o.category = 'marketing' THEN
        PERFORM public.automation_cap_lock(o.tenant_id, o.patient_id);
        v_cap := (public.followup_setting(o.tenant_id, 'SET-19', v_now) ->> 'batas_harian')::integer;
        IF public.automation_cap_count(o.tenant_id, o.patient_id, v_today, v_today, v_tz) - 1 >= v_cap THEN
          v_defer := public.outbound_cap_defer_day(o.tenant_id, o.patient_id, v_today, v_cap, v_tz);
          IF v_defer IS NULL THEN
            UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'cap_horizon_exceeded', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
            INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
            VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                    jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'cap_horizon_exceeded'));
          ELSE
            UPDATE public.outbound_messages SET planned_for = v_defer, rescheduled_count = least(rescheduled_count + 1, 365), deferred_reason = 'cap_reached'
             WHERE tenant_id = o.tenant_id AND id = o.id;
          END IF;
          CONTINUE;
        END IF;
      END IF;
      -- W-06 / PR-31: a recipient already reached in 24 h costs nothing; a new one beyond the budget waits for the next window
      IF NOT (o.contact_wa_id = ANY (v_seen)) THEN
        IF cardinality(v_seen) >= v_budget THEN
          -- a reminder is never moved past its appointment's day: on that day it stays due and goes out when the budget frees (0193)
          v_defer := greatest(o.planned_for, least(v_today + 1, coalesce(v_ap_day, v_today + 1)));
          UPDATE public.outbound_messages SET planned_for = v_defer, deferred_reason = 'budget_reached',
                 rescheduled_count = least(rescheduled_count + CASE WHEN v_defer > o.planned_for THEN 1 ELSE 0 END, 365)
           WHERE tenant_id = o.tenant_id AND id = o.id;
          CONTINUE;
        END IF;
        v_seen := v_seen || o.contact_wa_id;
      END IF;
      UPDATE public.outbound_messages SET state = 'sending', attempt_count = attempt_count + 1, claimed_at = v_now, deferred_reason = NULL
       WHERE tenant_id = o.tenant_id AND id = o.id;
      v_n := v_n + 1;
      v_out := v_out || jsonb_build_object(
        'id', o.id, 'attempt', o.attempt_count + 1, 'tenant_id', o.tenant_id, 'meta_waba_id', (SELECT w.meta_waba_id FROM public.waba_accounts w WHERE w.tenant_id = o.tenant_id AND w.id = o.waba_id),
        'phone_number_id', (SELECT n.phone_number_id FROM public.wa_numbers n WHERE n.tenant_id = o.tenant_id AND n.id = o.wa_number_id),
        'to', o.contact_wa_id, 'template_name', t.name, 'template_language', t.language,
        'params', to_jsonb((public.outbound_params(o))[1:t.param_count]),
        'encrypted_token', (SELECT v.encrypted_token FROM public.token_vault v WHERE v.tenant_id = o.tenant_id AND v.waba_id = o.waba_id AND v.revoked_at IS NULL),
        'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped, 'is_current', k.is_current) ORDER BY k.version), '[]'::jsonb)
                   FROM public.tenant_data_keys k WHERE k.tenant_id = o.tenant_id));
    END LOOP;
  END LOOP;
  RETURN v_out;
END
$$;
