-- 0325_clinic_cause_rules: q-day
-- 1. DP (question 52, RULEBOOK 3, 4 and 195): when nobody of the clinic is there to perform the appointment, the clinic is the cause of a move, a cancellation
--    or a no-show, whatever the hour and whoever handles it. The DP waits for the patient's choice, balance or money. One rule: appointment_clinic_cause.
--    It holds for what is decided from now on; a DP decided before stays as it was decided.
-- 2. Another performer can be chosen while the booking still waits for its DP; the deadline of the hold stays.
-- 3. Booking roles see that a practice permit does not hold on the day (question 33): one answer for not recorded, not checked, suspended or withdrawn.
-- 4. Central CS reads that a DP is held, not how much (N10).
-- Expand only: one wider check, one index, four new functions, ten replaced bodies. REVIEW_REQUIRED (R3, money).

-- Front office, Central CS and Admin Pusat handle such a change too, so their role stands in the record of the choice.
ALTER TABLE public.deposit_claims DROP CONSTRAINT deposit_claims_check;--> statement-breakpoint
ALTER TABLE public.deposit_claims ADD CONSTRAINT deposit_claims_check CHECK ("deposit_claims"."cause" in ('clinic','doctor','declined') and "deposit_claims"."state" in ('unconfirmed','waiting','balance','closed')
      and ("deposit_claims"."reason" is null or length(btrim("deposit_claims"."reason")) between 3 and 500) and "deposit_claims"."opened_as" in ('owner','admin_pusat','manager','fo_cashier','central_cs','doctor')
      and num_nonnulls("deposit_claims"."confirmed_by", "deposit_claims"."confirmed_as", "deposit_claims"."confirmed_at") in (0, 3) and ("deposit_claims"."confirmed_as" is null or "deposit_claims"."confirmed_as" in ('owner','admin_pusat','manager','fo_cashier','central_cs','doctor'))
      and ("deposit_claims"."state" not in ('waiting','balance') or "deposit_claims"."confirmed_at" is not null) and ("deposit_claims"."state" <> 'unconfirmed' or "deposit_claims"."confirmed_at" is null));--> statement-breakpoint

-- Was this performer replaced? One probe per appointment.
CREATE INDEX "domain_events_staff_replaced_idx" ON "domain_events" USING btree ("tenant_id","aggregate_id") WHERE "domain_events"."type" = 'AppointmentStaffReplaced';--> statement-breakpoint

-- Why the clinic, not the patient, causes a change of this appointment; null: the patient's own rule holds.
--   left      nobody named on it works there at that time (appointment_staffed). A performer who was still there at the appointment and left later does not count.
--   away      the manager recorded leave, sickness or absence of the performer on that day at this branch, or sickness at another branch.
--   replaced  the clinic put another performer in and the patient does not come to that one. Not for a no-show (she kept the booking), and not when she paid
--             the DP after the replacement (p_paid_at).
CREATE FUNCTION public.appointment_clinic_cause(ap public.appointments, p_no_show boolean, p_paid_at timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN NOT public.appointment_staffed(ap, NULL, NULL)
         AND NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                          WHERE s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id AND m.effective_to <= clock_timestamp()
                            AND m.effective_to >= public.appointment_expected(ap) + (ap.ends_at - ap.starts_at)) THEN 'left'
    WHEN EXISTS (SELECT 1 FROM public.staff_leave l JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
                  WHERE l.tenant_id = ap.tenant_id AND l.staff_id = ap.performer_staff_id AND l.cancelled_at IS NULL AND (l.branch_id = ap.branch_id OR l.kind = 'sick')
                    AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN l.from_date AND l.to_date) THEN 'away'
    WHEN NOT p_no_show AND EXISTS (SELECT 1 FROM public.domain_events e WHERE e.tenant_id = ap.tenant_id AND e.aggregate_id = ap.id AND e.type = 'AppointmentStaffReplaced'
                                      AND e.occurred_at > coalesce(p_paid_at, '-infinity')) THEN 'replaced' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_clinic_cause(public.appointments, boolean, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- deposit_change_result: 0277_deposit_hold_terms.sql body, with the clinic as the cause
CREATE OR REPLACE FUNCTION public.deposit_change_result(ap appointments, d booking_deposits, p_no_show boolean, p_role text, OUT result text, OUT why text) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_cutoff timestamptz := ap.starts_at - make_interval(hours => d.cutoff_hours);
  v_seen text;
BEGIN
  IF d.is_opening THEN -- the patient never read a forfeit rule for it (rulebook 14)
    result := 'moved_to_balance'; why := 'opening'; RETURN;
  END IF;
  -- question 52: the clinic is the cause, before any hour is looked at. She was treated here on another visit that day: then it is no no-show (visited_here below).
  IF public.appointment_clinic_cause(ap, p_no_show, d.received_at) IS NOT NULL AND (NOT p_no_show OR public.appointment_visited(ap) IS DISTINCT FROM 'here') THEN
    result := CASE WHEN d.method = 'balance' THEN 'moved_to_balance' ELSE 'waiting' END; why := 'clinic'; RETURN; -- as deposit_clinic_cause records it
  END IF;
  IF NOT p_no_show AND clock_timestamp() <= v_cutoff THEN
    result := 'moved_to_balance'; why := 'before_cutoff'; RETURN;
  END IF;
  -- booked inside the limit: 30 minutes from the payment to think again (rulebook 5, own choice)
  IF NOT p_no_show AND ap.created_at > v_cutoff AND clock_timestamp() <= d.received_at + interval '30 minutes' THEN
    result := 'moved_to_balance'; why := 'grace'; RETURN;
  END IF;
  v_seen := public.appointment_visited(ap);
  IF v_seen = 'here' THEN
    result := 'visited_here'; RETURN;
  END IF;
  IF v_seen = 'elsewhere' AND p_role NOT IN ('owner','manager') THEN
    result := 'visited_elsewhere'; RETURN;
  END IF;
  IF NOT d.forfeits THEN -- DEPOSIT-16 and 18: the terms this DP was taken under have no forfeit
    result := 'moved_to_balance'; why := 'no_forfeit'; RETURN;
  END IF;
  result := 'forfeited'; why := CASE WHEN p_no_show THEN 'no_show' ELSE 'after_cutoff' END;
END
$$;--> statement-breakpoint

-- What stands in the record; the reason of a leave (sickness, absence) is not written there.
CREATE FUNCTION public.appointment_cause_text(p_cause text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_cause WHEN 'left' THEN 'Petugas tidak lagi bertugas pada jadwal ini' WHEN 'away' THEN 'Petugas berhalangan pada jadwal ini' WHEN 'replaced' THEN 'Petugas diganti oleh klinik' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_cause_text(text) FROM PUBLIC;--> statement-breakpoint

-- deposit_on_patient_change: 0277_deposit_hold_terms.sql body
CREATE OR REPLACE FUNCTION public.deposit_on_patient_change(ap appointments, p_code text, p_no_show boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  d public.booking_deposits;
  x record;
  v_cause text;
BEGIN
  SELECT * INTO d FROM public.booking_deposits o WHERE o.tenant_id = ap.tenant_id AND o.appointment_id = ap.id AND o.state = 'held' FOR UPDATE;
  v_cause := public.appointment_clinic_cause(ap, p_no_show, d.received_at);
  IF d.id IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id) THEN -- P07: the clinic is the cause; the patient chooses
    RETURN;
  END IF;
  SELECT * INTO x FROM public.deposit_change_result(ap, d, p_no_show, public.app_acting_role());
  IF x.why = 'clinic' THEN -- question 52: it waits for the patient's choice, whoever handles the change
    PERFORM public.deposit_clinic_cause(d, 'clinic', public.appointment_cause_text(v_cause), NULL, public.app_staff_id(), public.app_acting_role());
    PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause');
    RETURN;
  END IF;
  IF x.result NOT IN ('moved_to_balance','forfeited') THEN -- P07 (rulebook 7): she was here that day
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', x.result USING ERRCODE = '55000';
  END IF;
  PERFORM public.deposit_decide(d, x.result, CASE WHEN p_no_show THEN CASE x.why WHEN 'opening' THEN 'no_show_opening' WHEN 'no_forfeit' THEN 'no_show_kept' ELSE 'no_show' END ELSE p_code || '_' || x.why END,
                                public.app_staff_id(), public.app_acting_role(), NULL, NULL);
END
$$;--> statement-breakpoint

-- appointment_reschedule_shown: 0201_appointment_page.sql body
CREATE OR REPLACE FUNCTION public.appointment_reschedule_shown(p_appointment uuid, p_start timestamptz, p_staff uuid, p_shown text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_deposit uuid := (SELECT d.id FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held');
  r jsonb;
  v_cause text := public.appointment_clinic_cause(ap, false, (SELECT d.received_at FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.id = v_deposit));
BEGIN
  IF p_start = ap.starts_at AND p_staff = ap.performer_staff_id THEN -- N9: said as what it is
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_slot' USING ERRCODE = '22023';
  END IF;
  r := public.appointment_reschedule(p_appointment, p_start, p_staff);
  -- moved because of the clinic: the patient keeps the price of the booking day (appointment_price_day reads the reason, 0279)
  UPDATE public.appointments SET state_reason = public.appointment_cause_text(v_cause) WHERE tenant_id = ap.tenant_id AND id = ap.id AND v_cause IS NOT NULL;
  RETURN r || jsonb_build_object('deposit', public.appointment_deposit_shown(ap, v_deposit, p_shown));
END
$$;--> statement-breakpoint

-- appointment_reschedule_clinic: 0272_deposit_outcomes_repairs.sql body
CREATE OR REPLACE FUNCTION public.appointment_reschedule_clinic(p_appointment uuid, p_start timestamptz, p_staff uuid, p_shown text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  d public.booking_deposits;
  r jsonb;
BEGIN
  IF public.app_acting_role() NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF p_start = ap.starts_at AND p_staff = ap.performer_staff_id THEN -- N9: said as what it is
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_slot' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN -- decided before the move, so that the patient's rule below finds nothing left to decide
    PERFORM public.deposit_clinic_cause(d, 'clinic', btrim(p_reason), NULL, public.app_staff_id(), public.app_acting_role());
  END IF;
  r := public.appointment_reschedule(p_appointment, p_start, p_staff);
  UPDATE public.appointments SET state_reason = btrim(p_reason) WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause');
  RETURN r || jsonb_build_object('deposit', public.appointment_deposit_shown(ap, d.id, p_shown));
END
$$;--> statement-breakpoint

-- appointment_cancel: 0093_deposits.sql body
CREATE OR REPLACE FUNCTION public.appointment_cancel(p_appointment uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  -- question 52: nobody was there to perform it, so the figures (K12) count it for the clinic too
  v_cause text := CASE WHEN public.appointment_clinic_cause(ap, false, (SELECT d.received_at FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held')) IS NOT NULL THEN 'clinic' END;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = 'cancelled', cancel_cause = v_cause, state_reason = btrim(p_reason), state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_on_patient_change(ap, 'patient_cancel', false); -- T-077: a patient-caused cancel
  PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_cancelled', '{}'::jsonb);
END
$$;--> statement-breakpoint

-- deposit_visited: 0277_deposit_hold_terms.sql body
CREATE OR REPLACE FUNCTION public.deposit_visited(p_appointment uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_role text := public.app_acting_role();
  v_staff uuid := public.app_staff_id();
  v_note text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_seen text;
  v_keep boolean;
  d public.booking_deposits;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'outcome' - 'reason' <> '{}'::jsonb OR coalesce(p ->> 'outcome', '') NOT IN ('balance','forfeit') OR length(v_note) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: visited' USING ERRCODE = '22023';
  END IF;
  v_keep := p ->> 'outcome' = 'balance';
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  v_seen := public.appointment_visited(ap);
  IF v_seen IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_visited' USING ERRCODE = '55000';
  END IF;
  IF v_role NOT IN ('owner','manager') AND (NOT v_keep OR v_seen = 'elsewhere') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: manager_settles' USING ERRCODE = '42501';
  END IF;
  IF NOT v_keep AND v_note IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT v_keep AND clock_timestamp() < ap.starts_at THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: before_no_show_time' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = CASE WHEN v_keep THEN 'cancelled' ELSE 'no_show' END, state_reason = CASE WHEN v_keep THEN 'Pasien datang, layanan tidak dilakukan' END,
         state_changed_at = clock_timestamp(), state_changed_by = v_staff
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN
    v_keep := v_keep OR d.is_opening OR NOT d.forfeits OR public.appointment_clinic_cause(ap, false, d.received_at) IS NOT NULL; -- question 52
    PERFORM public.deposit_decide(d, CASE WHEN v_keep THEN 'moved_to_balance' ELSE 'forfeited' END, CASE WHEN v_keep THEN 'visited_not_served' ELSE 'no_show' END, v_staff, v_role, NULL, NULL, v_note);
    PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', CASE WHEN v_keep THEN 'deposit_to_balance' ELSE 'deposit_forfeited_by_manager' END);
  END IF;
  IF p ->> 'outcome' = 'balance' THEN
    PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_visited_not_served', '{}'::jsonb);
  ELSE
    PERFORM public.appointment_changed(ap, 'AppointmentNoShow', 'appointment_no_show', '{}'::jsonb);
  END IF;
  RETURN jsonb_build_object('appointment_id', ap.id, 'deposit', CASE WHEN d.id IS NULL THEN 'none' WHEN v_keep THEN 'moved_to_balance' ELSE 'forfeited' END);
END
$$;--> statement-breakpoint

-- appointments_guard: 0306_access_review_repairs.sql body, a booking that waits for its DP too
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
  IF NEW.performer_staff_id IS DISTINCT FROM OLD.performer_staff_id AND (OLD.state IN ('booked','confirmed') OR OLD.state = 'held' AND OLD.hold_until > clock_timestamp())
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

-- appointment_replace_staff: 0306_access_review_repairs.sql body; the hold keeps its deadline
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
  IF NOT (ap.state IN ('booked','confirmed') OR ap.state = 'held' AND ap.hold_until > clock_timestamp()) OR v_end <= clock_timestamp() THEN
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

-- appointment_late_options: 0277_deposit_hold_terms.sql body; the amount for the readers of the Kasir only, as on the appointment (N10)
CREATE OR REPLACE FUNCTION public.appointment_late_options(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  v_times jsonb := '[]'::jsonb;
  v_today boolean;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.branch_id;
  v_today := (ap.starts_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date;
  IF ap.state IN ('booked','confirmed') AND v_today THEN
    BEGIN
      PERFORM public.appointment_release(ap);
      v_times := coalesce((SELECT jsonb_agg(x ORDER BY x) FROM public.appointment_free_later(ap) x), '[]'::jsonb);
      RAISE EXCEPTION 'read only' USING ERRCODE = 'P0L8E';
    EXCEPTION WHEN SQLSTATE 'P0L8E' THEN NULL;
    END;
  END IF;
  RETURN jsonb_build_object('today', v_today, 'times', v_times, 'expected_at', NULLIF(public.appointment_expected(ap), ap.starts_at), 'release_from', public.appointment_release_from(ap),
    'reserved', EXISTS (SELECT 1 FROM public.resource_reservations r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.active),
    'deposit_held', EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held'),
    'deposit', (SELECT CASE WHEN public.deposit_readable(ap.tenant_id, ap.branch_id) THEN d.amount END FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held'));
END
$$;--> statement-breakpoint

-- appointment_no_room: 0283_deposit_hold_repairs.sql body, the same amount rule
CREATE OR REPLACE FUNCTION public.appointment_no_room(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  d public.booking_deposits;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.branch_id;
  IF (clock_timestamp() AT TIME ZONE b.timezone)::date <> (ap.starts_at AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_today' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NULL THEN -- without a DP the ordinary cancellation does it
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_deposit' USING ERRCODE = '55000';
  END IF;
  IF public.appointment_visited(ap) IS NOT NULL THEN -- P07: she was treated that day; the owner or the manager decides
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visited_here' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(ap);
  IF EXISTS (SELECT 1 FROM public.appointment_free_later(ap)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still_room' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_late_note(ap, 'no_room', NULL);
  UPDATE public.appointments SET state = 'cancelled', state_reason = 'Terlambat, tidak ada tempat lagi hari ini', state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_decide(d, 'moved_to_balance', 'late_no_room', public.app_staff_id(), public.app_acting_role(), NULL, NULL);
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_to_balance');
  PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_late_no_room', '{}'::jsonb);
  RETURN jsonb_build_object('appointment_id', ap.id, 'amount', CASE WHEN public.deposit_readable(ap.tenant_id, ap.branch_id) THEN d.amount END);
END
$$;--> statement-breakpoint

-- What 'Tidak Datang' does to the held DP of each booking in the calendar, so the question on a row says what will happen. No amount, no patient.
CREATE FUNCTION public.deposit_no_show_results(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_object_agg(ap.id, (public.deposit_change_result(ap, d, true, a.role)).result)
      FROM public.appointments ap JOIN public.booking_deposits d ON d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held'
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state IN ('booked','confirmed')
       AND ap.starts_at >= p_from::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (p_to + 1)::timestamp AT TIME ZONE b.timezone), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_no_show_results(uuid, date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_no_show_results(uuid, date, date) TO clinic_app;--> statement-breakpoint

-- Performers of the branch whose permit does not hold on that date for another reason than its end (that is booking_permits_expired). The same test as the
-- start of a treatment (credential_valid). Which reason it is, is not said: a booking does not need it (UU 27/2022 art. 16(2)).
CREATE FUNCTION public.booking_permits_not_valid(p_branch uuid, p_on date) RETURNS uuid[]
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
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT array_agg(x.staff_id ORDER BY x.staff_id)
      FROM (SELECT DISTINCT sb.staff_id FROM public.staff_branches sb
             WHERE sb.tenant_id = a.tenant_id AND sb.branch_id = p_branch AND sb.role IN ('doctor','nurse','therapist')) x
     WHERE NOT public.credential_valid(x.staff_id, p_branch, (p_on + time '12:00') AT TIME ZONE b.timezone)
       AND NOT public.booking_permit_expired(a.tenant_id, x.staff_id, p_branch, p_on)), '{}'::uuid[]);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_permits_not_valid(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_permits_not_valid(uuid, date) TO clinic_app;
