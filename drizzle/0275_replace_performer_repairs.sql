-- 0275_replace_performer_repairs: c-base-3
-- Repair of appointment_replace_staff (0241, P28): it released every reservation of the appointment and reserved the room and the devices again,
-- which the unique key over (appointment, kind, resource) refused, because that key also counts released rows: a raw 23505 for every service with a
-- room or device. Now only the performer is exchanged and the room and devices keep their rows (the readers list each row, so a second row would
-- show a room twice). It also asks exactly what appointment_staff_options asks: an appointment made before the service got a new version, or
-- before the branch stopped offering it, is kept and can be handed over too.
-- The key goes: someone who takes the same appointment over a second time has a released row already. resource_reservations_no_overlap (0061)
-- still refuses a second active row of one resource for one appointment. An index keeps the reads by appointment. No writer uses ON CONFLICT here,
-- so an older image works on.
-- Replaced from their last bodies: appointment_replace_staff (0241), appointments_guard (0272; one condition).

ALTER TABLE "resource_reservations" DROP CONSTRAINT "resource_reservations_appointment_resource_key";--> statement-breakpoint
CREATE INDEX "resource_reservations_appointment_idx" ON "resource_reservations" USING btree ("tenant_id","appointment_id");--> statement-breakpoint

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
     AND NOT public.staff_works_at(OLD.tenant_id, OLD.performer_staff_id, OLD.branch_id, ARRAY['doctor','nurse','therapist'], OLD.starts_at, NULL, NULL)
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

CREATE OR REPLACE FUNCTION public.appointment_replace_staff(p_appointment uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment); -- role, branch and tenant; holds the tenant lock
BEGIN
  IF ap.state NOT IN ('booked','confirmed') OR ap.ends_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF public.staff_works_at(ap.tenant_id, ap.performer_staff_id, ap.branch_id, ARRAY['doctor','nurse','therapist'], ap.starts_at, NULL, NULL) THEN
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
          AND public.staff_available(s.id, ap.branch_id, ap.starts_at, ap.ends_at)
          AND NOT public.booking_busy(ap.tenant_id, 'staff', s.id, ap.starts_at, ap.ends_at)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  UPDATE public.resource_reservations SET active = false
   WHERE tenant_id = ap.tenant_id AND branch_id = ap.branch_id AND appointment_id = ap.id AND kind = 'staff' AND active;
  UPDATE public.appointments SET performer_staff_id = p_staff WHERE tenant_id = ap.tenant_id AND id = ap.id;
  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    VALUES (ap.tenant_id, ap.branch_id, ap.id, 'staff', p_staff, ap.starts_at, ap.ends_at);
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.appointment_changed(ap, 'AppointmentStaffReplaced', 'appointment_staff_replaced', jsonb_build_object('from_staff_id', ap.performer_staff_id, 'to_staff_id', p_staff));
  RETURN jsonb_build_object('appointment_id', ap.id, 'staff_id', p_staff);
END
$$;
