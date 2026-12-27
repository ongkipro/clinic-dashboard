-- 0649_booking_confirmation: a patient gets one WhatsApp message when a booking is made (appointment_reminders.kind 'booked'), through the same queue,
-- the same neutral fields and the same answers as a reminder. Off until the clinic has the approved template konfirmasi_janji, so nothing changes before.
-- Replaced from its last body: reminder_scan_tenant (0545). Expand only: the check accepts one more kind.
ALTER TABLE "appointment_reminders" DROP CONSTRAINT "appointment_reminders_check";--> statement-breakpoint
ALTER TABLE "appointment_reminders" ADD CONSTRAINT "appointment_reminders_check" CHECK (("appointment_reminders"."kind" in ('h1','same_day','booked') or "appointment_reminders"."kind" ~ '^auto_h[0-9]{1,2}$')
      and ("appointment_reminders"."reply" is null or "appointment_reminders"."reply" in ('confirm','reschedule'))
      and (("appointment_reminders"."reply" is null) = ("appointment_reminders"."reply_message_id" is null)) and (("appointment_reminders"."reply" is null) = ("appointment_reminders"."replied_at" is null))
      and (("appointment_reminders"."followup_id" is not null) = ("appointment_reminders"."reply" is not distinct from 'reschedule')));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.reminder_scan_tenant(p_tenant uuid, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  ap public.appointments;
  v_tz text;
  v_set jsonb;
  v_kind text;
  v_due timestamptz;
  v_local timestamp;
  v_tpl uuid;
  v_out uuid;
  v_queued integer := 0;
  v_refused integer := 0;
  v_ok uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  v_ok := public.automation_template(p_tenant, 'konfirmasi_janji', 'utility');
  -- 0649: the confirmation of a new booking, once per appointment, only while the clinic has the approved template konfirmasi_janji. New = made in the
  -- last 48 hours, so also after a hold that was paid a day later (a new time after a move is a new appointment), or its deposit came in the last 24 hours. Of several sessions made at once only the
  -- first is confirmed, also when that one has begun since; the others have their reminders. One whose own deposit came is confirmed by itself.
  -- Nothing for an appointment within 30 minutes.
  IF v_ok IS NOT NULL THEN
    FOR ap IN SELECT a.* FROM public.appointments a
               JOIN public.tenants_registry tr ON tr.id = a.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended')
              WHERE a.tenant_id = p_tenant AND a.state IN ('booked','confirmed') AND a.starts_at > v_now + interval '30 minutes' AND a.created_at <= v_now
                AND (a.created_at > v_now - interval '48 hours'
                     OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.appointment_id = a.id
                                   AND d.received_at > v_now - interval '24 hours' AND d.received_at <= v_now))
                AND NOT EXISTS (SELECT 1 FROM public.appointment_reminders r WHERE r.tenant_id = a.tenant_id AND r.appointment_id = a.id)
                AND (EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.appointment_id = a.id AND d.received_at <= v_now)
                     OR NOT EXISTS (SELECT 1 FROM public.appointments s WHERE s.tenant_id = a.tenant_id AND s.patient_id = a.patient_id AND s.id <> a.id
                                   AND s.created_at BETWEEN a.created_at - interval '10 minutes' AND a.created_at + interval '10 minutes'
                                   AND (s.starts_at, s.id) < (a.starts_at, a.id)
                                   AND (s.state IN ('booked','confirmed') AND s.starts_at > v_now + interval '30 minutes'
                                        OR EXISTS (SELECT 1 FROM public.appointment_reminders r WHERE r.tenant_id = s.tenant_id AND r.appointment_id = s.id AND r.kind = 'booked'))))
              ORDER BY a.created_at, a.id LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || ap.tenant_id::text, 0));
      -- read again behind the lock: another scan may have written it, or the appointment was cancelled meanwhile
      SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.id AND x.state IN ('booked','confirmed');
      CONTINUE WHEN ap.id IS NULL OR EXISTS (SELECT 1 FROM public.appointment_reminders r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id);
      SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id;
      v_local := v_now AT TIME ZONE v_tz;
      CONTINUE WHEN v_local::time < time '07:00' OR v_local::time >= time '21:00';
      CONTINUE WHEN coalesce((public.patient_wish_now(ap.tenant_id, ap.patient_id)).reminder, 'whatsapp') <> 'whatsapp';
      BEGIN
        v_out := public.outbound_enqueue_do(ap.tenant_id, 'reminder:' || ap.id::text || ':booked', 'care_reminder', ap.patient_id, ap.branch_id,
                                            v_ok, 'appointment', ap.id, v_local::date, NULL, NULL, v_now);
        INSERT INTO public.appointment_reminders (tenant_id, branch_id, appointment_id, patient_id, kind, outbound_id, due_at, created_at)
        VALUES (ap.tenant_id, ap.branch_id, ap.id, public.patient_canonical(ap.tenant_id, ap.patient_id), 'booked', v_out, v_now, v_now);
        v_queued := v_queued + 1;
      EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE 'P0002' OR SQLSTATE '22023' THEN
        IF SQLSTATE NOT IN ('55000','P0002','22023') THEN RAISE; END IF;
        v_refused := v_refused + 1;
      END;
    END LOOP;
  END IF;

  FOR ap IN SELECT a.* FROM public.appointments a
             JOIN public.tenants_registry tr ON tr.id = a.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended')
            WHERE a.tenant_id = p_tenant AND a.state IN ('booked','confirmed') AND a.starts_at > v_now AND a.starts_at < v_now + interval '2 days'
            ORDER BY a.tenant_id, a.starts_at, a.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || ap.tenant_id::text, 0));
    SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id;
    v_local := v_now AT TIME ZONE v_tz;
    CONTINUE WHEN v_local::time < time '07:00' OR v_local::time >= time '21:00';
    -- FF-6: who asked to be called, or for no reminder, gets no message; the front office calls her from the list Besok
    CONTINUE WHEN coalesce((public.patient_wish_now(ap.tenant_id, ap.patient_id)).reminder, 'whatsapp') <> 'whatsapp';
    v_set := public.reminder_setting(ap.tenant_id, ap.branch_id, v_now);
    FOREACH v_kind IN ARRAY ARRAY['h1','same_day'] LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.appointment_reminders r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = v_kind);
      -- 0649: never two messages about one appointment on one day: the confirmation of today says the same
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.appointment_reminders r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'booked'
                               AND (r.created_at AT TIME ZONE v_tz)::date = v_local::date);
      v_due := public.reminder_due_at(ap, v_kind, v_set, v_tz);
      CONTINUE WHEN v_now < v_due;
      CONTINUE WHEN v_kind = 'h1' AND v_local::date <> (ap.starts_at AT TIME ZONE v_tz)::date - 1;
      v_tpl := public.automation_template(ap.tenant_id, 'pengingat_janji', 'utility');
      IF v_tpl IS NULL THEN
        v_refused := v_refused + 1;
        CONTINUE;
      END IF;
      BEGIN
        v_out := public.outbound_enqueue_do(ap.tenant_id, 'reminder:' || ap.id::text || ':' || v_kind, 'care_reminder', ap.patient_id, ap.branch_id,
                                            v_tpl, 'appointment', ap.id, v_local::date, NULL, NULL, v_now);
        INSERT INTO public.appointment_reminders (tenant_id, branch_id, appointment_id, patient_id, kind, outbound_id, due_at, created_at)
        VALUES (ap.tenant_id, ap.branch_id, ap.id, public.patient_canonical(ap.tenant_id, ap.patient_id), v_kind, v_out, v_due, v_now);
        v_queued := v_queued + 1;
      EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE 'P0002' OR SQLSTATE '22023' THEN
        -- '55000' also matches its class: a lock that was not free within the limit (55P03) is the scan's error, never a refusal
        IF SQLSTATE NOT IN ('55000','P0002','22023') THEN RAISE; END IF;
        -- only the enqueue refusals are swallowed (no phone, no sendable number, template unusable / not found); anything else raises
        v_refused := v_refused + 1;
      END;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('queued', v_queued, 'refused', v_refused);
END
$$;
