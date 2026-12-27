-- 0651: a booking made by the front office or Central CS can wait for its DP (Janji Baru). booking_create: 0300 body; the time of the hold and when there is one.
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
  v_dp boolean := false; -- the hold waits for a DP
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
  -- 0651: a booking made by the clinic waits for its DP as long as an online one, and only when that DP is asked of this patient and may be taken.
  IF v_is_hold AND p_channel <> 'online' AND v.booking_dp_enabled THEN
    v_dp := coalesce((public.deposit_setting(p_branch, clock_timestamp())).enabled, false) AND public.deposit_due(v, p_patient) AND public.deposit_covered(a.tenant_id, v.booking_dp_amount);
    v_is_hold := v_dp;
  END IF;
  IF v_dp THEN
    v_hold := public.booking_hold_until(p_start, clock_timestamp());
  ELSIF v_is_hold THEN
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
$$;
