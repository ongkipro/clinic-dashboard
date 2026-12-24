-- 0369_move_slots: d-front. Ubah Jadwal could not move an appointment by a quarter of an hour: booking_slots counts the appointment itself as busy, while
-- appointment_reschedule frees it first. This reader gives the starts that appointment_reschedule accepts: it frees the appointment's own reservations inside a
-- block that is always rolled back, so nothing is written. The time it has now with the same performer is left out (it is no change).
CREATE FUNCTION public.appointment_move_slots(p_appointment uuid, p_version uuid, p_date date, p_staff uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.appointments;
  v_out jsonb;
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
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  BEGIN
    PERFORM public.appointment_release(ap);
    v_out := public.booking_slots(ap.branch_id, p_version, p_date, p_staff);
    RAISE EXCEPTION 'undo' USING ERRCODE = 'MV001'; -- the variable stays, the release does not
  EXCEPTION WHEN SQLSTATE 'MV001' THEN
    NULL;
  END;
  RETURN (SELECT coalesce(jsonb_agg(s.v ORDER BY s.n), '[]'::jsonb) FROM jsonb_array_elements(v_out) WITH ORDINALITY s(v, n)
           WHERE NOT ((s.v ->> 'starts_at')::timestamptz = ap.starts_at AND (s.v ->> 'staff_id')::uuid IS NOT DISTINCT FROM ap.performer_staff_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_move_slots(uuid, uuid, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_move_slots(uuid, uuid, date, uuid) TO clinic_app;
