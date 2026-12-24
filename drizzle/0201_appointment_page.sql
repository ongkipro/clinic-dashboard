-- Appointment pages (PR-6, PR-22, PR-83, PR-48, UX-5, UX-33; PLAN.md ranks 17 to 19). New functions only: no table, no row and no
-- existing function changes, so the previous image keeps running.
--
-- Rank 19: whether a performer's verified STR or practice permit for the branch has run out on a date while the start gate
-- (credential_valid, 0068) would refuse them that day. One recorded document is enough: a clinic may not have entered the other yet. A
-- permit that was never recorded, or was suspended, is not "expired". Booking only warns; the treatment start gate is unchanged.
CREATE FUNCTION public.booking_permit_expired(p_tenant uuid, p_staff uuid, p_branch uuid, p_on date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.staff_credentials c
            WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.state = 'verified'
              AND (c.kind = 'str' OR c.kind IN ('sip','sipp','sipa') AND c.branch_id = p_branch)
              AND c.valid_from <= p_on AND c.expires_on < p_on)
     AND NOT public.credential_valid(p_staff, p_branch,
           (SELECT (p_on + time '12:00') AT TIME ZONE b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_permit_expired(uuid, uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint

-- The performers of a branch whose permit is expired on a date, for the booking screens: ids only, never a number, kind or date of a
-- credential (credential rows stay with their 0068 readers). The five booking writers at the branch.
CREATE FUNCTION public.booking_permits_expired(p_branch uuid, p_on date) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT array_agg(x.staff_id ORDER BY x.staff_id)
      FROM (SELECT DISTINCT sb.staff_id FROM public.staff_branches sb
             WHERE sb.tenant_id = a.tenant_id AND sb.branch_id = p_branch AND sb.role IN ('doctor','nurse','therapist')) x
     WHERE public.booking_permit_expired(a.tenant_id, x.staff_id, p_branch, p_on)), '{}'::uuid[]);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_permits_expired(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_permits_expired(uuid, date) TO clinic_app;--> statement-breakpoint

-- Rank 17: one appointment for its page, to the calendar's nine readers at its branch; an unknown id, another clinic's and another
-- branch's are all "not found". The note, the reason and the DP go to the five writers only; the DP's amount and id only to the Kasir
-- readers (deposit_readable), the others get its result. `result_now` is what deposit_on_patient_change would decide at this moment.
-- `movable`: the booked catalog version is still the active one and the branch still offers the service; otherwise booking_pick has no slot
-- for it, so the page says so instead of offering a change that is always refused.
CREATE FUNCTION public.appointment_detail(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
             'movable', v.state = 'active' AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = v.tenant_id AND bs.branch_id = ap.branch_id AND bs.item_id = v.item_id),
             'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name)
                                  FROM public.resource_reservations r JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                 WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room'), '[]'::jsonb),
             'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.label) ORDER BY x.label)
                                    FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device'), '[]'::jsonb),
             'moved_to', ap.rescheduled_to,
             'moved_from', (SELECT jsonb_build_object('id', o.id, 'starts_at', o.starts_at, 'deposit', CASE WHEN v_write THEN
                                     (SELECT x.state FROM public.booking_deposits x WHERE x.tenant_id = o.tenant_id AND x.appointment_id = o.id AND x.state <> 'held') END)
                              FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.branch_id = ap.branch_id AND o.rescheduled_to = ap.id LIMIT 1),
             'note', CASE WHEN v_write THEN ap.note END,
             'reason', CASE WHEN v_write THEN ap.state_reason END,
             'permit_expired', v_write AND public.appointment_live(ap)
                               AND public.booking_permit_expired(ap.tenant_id, ap.performer_staff_id, ap.branch_id, (ap.starts_at AT TIME ZONE b.timezone)::date),
             'deposit', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object(
                          'id', CASE WHEN v_money THEN d.id END, 'amount', CASE WHEN v_money THEN d.amount END,
                          'state', d.state, 'cutoff_hours', d.cutoff_hours, 'cutoff_at', ap.starts_at - make_interval(hours => d.cutoff_hours),
                          'result_now', CASE WHEN d.state = 'held' THEN
                             CASE WHEN v_now <= ap.starts_at - make_interval(hours => d.cutoff_hours) THEN 'moved_to_balance' ELSE 'forfeited' END END) END)
      FROM public.patients pt
      JOIN public.catalog_versions v ON v.tenant_id = pt.tenant_id AND v.id = ap.catalog_version_id
      JOIN public.staff s ON s.tenant_id = pt.tenant_id AND s.id = ap.performer_staff_id
     WHERE pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_detail(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_detail(uuid) TO clinic_app;--> statement-breakpoint

-- What a change did to the DP that was held before it: none | moved_to_balance | forfeited, which must be the result the
-- person confirmed on the screen (BILL-13: the cutoff may pass, or a DP arrive, while the page is open). The rule stays in one place
-- (deposit_on_patient_change, 0093): the change runs first and a different result raises, which rolls the whole change back.
CREATE FUNCTION public.appointment_deposit_shown(ap public.appointments, p_deposit uuid, p_shown text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_result text := coalesce((SELECT d.state FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.id = p_deposit), 'none');
BEGIN
  IF v_result IS DISTINCT FROM p_shown THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_result_changed' USING ERRCODE = '55000';
  END IF;
  RETURN v_result;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_deposit_shown(public.appointments, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- Batalkan on the patient's request, with the DP result the screen showed. Role, lifecycle, lock and branch: appointment_open.
CREATE FUNCTION public.appointment_cancel_shown(p_appointment uuid, p_reason text, p_shown text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_deposit uuid := (SELECT d.id FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held');
BEGIN
  PERFORM public.appointment_cancel(p_appointment, p_reason);
  RETURN public.appointment_deposit_shown(ap, v_deposit, p_shown);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_cancel_shown(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_cancel_shown(uuid, text, text) TO clinic_app;--> statement-breakpoint

-- Batalkan with Kendala klinik (the DP to the balance), with the DP result the screen showed: a DP received or decided while the page was
-- open is refused too. Owner and manager only, and the audited cause: appointment_cancel_clinic (0159).
CREATE FUNCTION public.appointment_cancel_clinic_shown(p_appointment uuid, p_reason text, p_shown text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_deposit uuid := (SELECT d.id FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held');
BEGIN
  PERFORM public.appointment_cancel_clinic(p_appointment, p_reason);
  RETURN public.appointment_deposit_shown(ap, v_deposit, p_shown);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_cancel_clinic_shown(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_cancel_clinic_shown(uuid, text, text) TO clinic_app;--> statement-breakpoint

-- Ubah Jadwal with the DP result the screen showed (a reschedule decides the DP by the same rule, PR-22).
CREATE FUNCTION public.appointment_reschedule_shown(p_appointment uuid, p_start timestamptz, p_staff uuid, p_shown text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_deposit uuid := (SELECT d.id FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held');
  r jsonb;
BEGIN
  r := public.appointment_reschedule(p_appointment, p_start, p_staff);
  RETURN r || jsonb_build_object('deposit', public.appointment_deposit_shown(ap, v_deposit, p_shown));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_reschedule_shown(uuid, timestamptz, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_reschedule_shown(uuid, timestamptz, uuid, text) TO clinic_app;--> statement-breakpoint

-- Rank 18: rooms, devices and performers of a branch that cannot be used but still hold upcoming appointments: switched off in the branch
-- master; (devices) whose latest calibration or maintenance entry in the logbook that was not corrected says "out_of_service"; or
-- (performers) no longer on the branch's performer list of appointments_window (0067). A read: names, the
-- cause and a count; it changes, moves and sends nothing. The five booking writers at the branch.
CREATE FUNCTION public.booking_resources_down(p_branch uuid) RETURNS jsonb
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
         AND (NOT x.is_active OR 'out_of_service' = (
               SELECT e.result FROM public.logbook_entries e
                WHERE e.tenant_id = x.tenant_id AND e.branch_id = x.branch_id AND e.device_id = x.id AND e.kind IN ('calibration','maintenance')
                  AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = e.tenant_id AND c.corrects = e.id)
                ORDER BY e.performed_on DESC, e.recorded_at DESC, e.id DESC LIMIT 1))
      UNION ALL
      SELECT 'staff', x.id, x.display_name, 'left' FROM public.staff x
       WHERE x.tenant_id = a.tenant_id
         AND NOT (public.roster_staff_at(a.tenant_id, x.id, p_branch)
                  AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = x.tenant_id AND sb.staff_id = x.id AND sb.branch_id = p_branch
                                AND sb.role IN ('doctor','nurse','therapist')))
    ), held AS (
      SELECT w.kind, w.id, w.name, w.cause, count(*)::int AS n, min(ap.starts_at) AS first_at, max(ap.starts_at) AS last_at
        FROM down w
        JOIN public.resource_reservations r ON r.tenant_id = a.tenant_id AND r.branch_id = p_branch AND r.kind = w.kind AND r.resource_id = w.id AND r.active
        JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
       WHERE public.appointment_live(ap) AND ap.ends_at > clock_timestamp()
       GROUP BY w.kind, w.id, w.name, w.cause
    )
    SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'name', x.name, 'cause', x.cause, 'count', x.n, 'first_at', x.first_at, 'last_at', x.last_at)
                     ORDER BY x.first_at, x.name) FROM held x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_resources_down(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_resources_down(uuid) TO clinic_app;
