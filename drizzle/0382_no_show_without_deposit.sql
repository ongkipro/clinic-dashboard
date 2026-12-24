-- Tidak Datang of a patient who is here is refused only when the appointment has no held DP (corrects appointment_no_show of 0368).
-- Expand-only: one function body.
CREATE OR REPLACE FUNCTION public.appointment_no_show(p_appointment uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF clock_timestamp() < public.appointment_no_show_from(ap) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: before_no_show_time' USING ERRCODE = '22023';
  END IF;
  -- 0368, 0382: without a held DP, a patient who is here, or was treated here that day, did not stay away: the appointment is joined to that visit.
  -- A held DP keeps the rules of 0325: visited_here after care, else the ordinary no-show.
  IF public.appointment_here(ap) IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_is_here' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = 'no_show', state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_on_patient_change(ap, 'no_show', true); -- T-077 (PR-83): the DP is forfeited
  PERFORM public.appointment_changed(ap, 'AppointmentNoShow', 'appointment_no_show', '{}'::jsonb);
END
$function$;
