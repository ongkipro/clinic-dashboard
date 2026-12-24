-- 0317: r-schedule, second look. Repairs of the second outside review of appointments, late money, online booking, messages, import and reports. Expand-only:
-- fourteen bodies are replaced, nothing is added; owner, grants, volatility and search_path stay.

-- 1. "Any performer" at the booked time that finds the present performer made the same booking again and decided its DP (forfeited after the limit).
-- appointment_reschedule: 0300 body; one check after the pick.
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
  IF p_start = ap.starts_at AND p.staff_id = ap.performer_staff_id THEN -- "any performer" found the same one: nothing would change but the DP
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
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

-- 2. A slot that was given free named a room twice when the same later time had been noted twice, and both rooms when the second note took another one.
-- A booking holds one room of a kind and one device of a type; the last one counts. appointment_detail and appointments_window: 0300 bodies.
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
             'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name) ORDER BY y.name) FROM (SELECT DISTINCT ON (x.kind) x.id, x.name AS name
                                  FROM public.resource_reservations r JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                 WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active) AND r.starts_at = public.appointment_expected(ap)) ORDER BY x.kind, r.id DESC) y), '[]'::jsonb),
             'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name) ORDER BY y.name) FROM (SELECT DISTINCT ON (x.device_type) x.id, x.label AS name
                                    FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active) AND r.starts_at = public.appointment_expected(ap)) ORDER BY x.device_type, r.id DESC) y), '[]'::jsonb),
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
               'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name) ORDER BY y.name) FROM (SELECT DISTINCT ON (x.kind) x.id, x.name AS name
                                    FROM public.resource_reservations r JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active) AND r.starts_at = public.appointment_expected(ap)) ORDER BY x.kind, r.id DESC) y), '[]'::jsonb),
               'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name) ORDER BY y.name) FROM (SELECT DISTINCT ON (x.device_type) x.id, x.label AS name
                                      FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                     WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active) AND r.starts_at = public.appointment_expected(ap)) ORDER BY x.device_type, r.id DESC) y), '[]'::jsonb))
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

-- 3. A time that runs into another booking of the same patient was offered to her as free. It is refused by appointment_arrive_late, and appointment_no_room
-- answered "still room", so her DP had no way out. appointment_free_later: 0277 body; the condition of appointment_arrive_late.
CREATE OR REPLACE FUNCTION public.appointment_free_later(ap public.appointments) RETURNS SETOF timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.at
    FROM public.branches b
    JOIN public.catalog_versions old ON old.tenant_id = ap.tenant_id AND old.id = ap.catalog_version_id
    JOIN public.catalog_versions v ON v.tenant_id = old.tenant_id AND v.item_id = old.item_id AND v.state = 'active'
    CROSS JOIN LATERAL (SELECT ((ap.starts_at AT TIME ZONE b.timezone)::date + make_interval(mins => i * 15)) AT TIME ZONE b.timezone AS at FROM generate_series(0, 95) i) t
   WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id AND t.at > ap.starts_at AND t.at > clock_timestamp()
     AND EXISTS (SELECT 1 FROM public.booking_pick(ap.tenant_id, ap.branch_id, v.id, t.at, t.at + (ap.ends_at - ap.starts_at), ap.performer_staff_id))
     AND NOT EXISTS (SELECT 1 FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.patient_id = ANY (public.patient_cluster(ap.tenant_id, public.patient_canonical(ap.tenant_id, ap.patient_id))) AND o.id <> ap.id
                       AND public.appointment_live(o) AND public.appointment_expected(o) < t.at + (ap.ends_at - ap.starts_at) AND t.at < public.appointment_expected(o) + (o.ends_at - o.starts_at))
   ORDER BY t.at
$$;--> statement-breakpoint

-- 4. One payment without the noted reference took every note of that sum of the patient off the "receive" list, and one payout every promised refund.
-- A payment now counts for one note, the newest deadline first; a payout for one promise, or for as many as its sum covers. booking_hold_desk: 0300 body.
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
        WHEN NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = ap.tenant_id AND y.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND y.received_at >= ap.created_at AND upper(y.details ->> 'reference') = upper(n.reference))
          AND (SELECT count(*) FROM public.payments y WHERE y.tenant_id = ap.tenant_id AND y.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND y.received_at >= ap.created_at
                  AND y.amount = n.amount AND y.invoice_id IS NULL AND y.method IN ('transfer','edc','qris_manual') AND y.received_at >= ap.hold_until
                  AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes o WHERE o.tenant_id = n.tenant_id AND o.id <> n.id AND o.kind = 'late_money' AND upper(o.reference) = upper(y.details ->> 'reference')))
           <= (SELECT count(*) FROM public.booking_hold_notes o JOIN public.appointments h ON h.tenant_id = o.tenant_id AND h.id = o.appointment_id
                WHERE o.tenant_id = n.tenant_id AND o.kind = 'late_money' AND o.amount = n.amount AND h.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND (h.hold_until, o.id) > (ap.hold_until, n.id)
                  AND NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = h.tenant_id AND y.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND y.received_at >= h.created_at AND upper(y.details ->> 'reference') = upper(o.reference))) THEN 'receive'
        WHEN n.outcome = 'refund' AND (SELECT r.n <= o.n AND r.total < o.total + n.amount
            FROM (SELECT count(*) AS n, coalesce(sum(x.amount), 0) AS total FROM public.refunds x WHERE x.tenant_id = ap.tenant_id AND x.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id))
                     AND x.kind = 'balance' AND x.state <> 'failed' AND x.requested_at >= n.recorded_at) r,
                 (SELECT count(*) AS n, coalesce(sum(x.amount), 0) AS total FROM public.booking_hold_notes x JOIN public.appointments h ON h.tenant_id = x.tenant_id AND h.id = x.appointment_id
                   WHERE x.tenant_id = n.tenant_id AND x.kind = 'late_money' AND x.outcome = 'refund' AND h.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND (x.recorded_at, x.id) > (n.recorded_at, n.id)) o) THEN 'refund' END AS step) s
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state = 'held' AND ap.hold_until <= clock_timestamp()
       AND (n.id IS NOT NULL OR ap.hold_until > clock_timestamp() - interval '180 days') AND s.step IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- 5. A time that began while the visitor typed the code was still booked. public_booking_otp_verify_and_book: 0300 body; one check.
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

  IF v_intent.slot_start <= v_now THEN -- a clinic without a minimum notice (SET-16 batas 0): the time may have begun while the code was typed
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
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

-- 6. The clock and the state of the clinic were those of before the wait for the lock. outbound_claim_tenant: 0300 body; both are read again.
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
    -- the wait may have passed 21:00, the start of an appointment, or the end of the clinic's contract
    IF p_now IS NULL THEN v_now := clock_timestamp(); END IF;
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = tn.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended'));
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
$$;--> statement-breakpoint

-- 7. A patient who waits for a doctor's service was not named when the doctor role of someone who is also a nurse ends: any clinical role was enough. The roles of
-- the booked service count, as for a booking that has not arrived. staff_work_items: 0306 body; the "waiting" part.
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
     AND (EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id AND ap.performer_staff_id = p_staff
                     AND NOT public.appointment_staffed(ap, p_minus_role, p_minus_branch))
            AND (v.doctor IN ('not_started','in_progress') OR v.treatment IN ('not_started','in_progress'))
          OR EXISTS (SELECT 1 FROM public.treatment_executions e
                      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.performer_staff_id = p_staff AND e.finished_at IS NULL)
            AND NOT public.staff_works_at(p_tenant, p_staff, v.branch_id, ARRAY['doctor','nurse','therapist'], clock_timestamp(), p_minus_role, p_minus_branch))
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

-- 8. A later opening file for a patient who was merged since wrote to the merged record: the balance was refused, a package, DP or receivable went to the old one.
-- A missing revision passed the check of the approval. import_apply: 0226 body; two lines.
CREATE OR REPLACE FUNCTION public.import_apply(p_tenant_id uuid, p_actor_staff_id uuid, p_batch_id uuid, p_revision integer, p_manifest_sha256 text, p_entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET log_parameter_max_length_on_error TO '0'
AS $function$
DECLARE
  a record;
  v_b public.import_batches%ROWTYPE;
  v_now timestamptz;
  v_e jsonb;
  v_row public.import_rows%ROWTYPE;
  v_existing public.source_id_map%ROWTYPE;
  v_had_reversed boolean;
  v_local_id uuid;
  v_fact_id uuid;
  v_fact_kind text;
  v_patient_id uuid;
  v_patient_hash text;
  v_acc_id uuid;
  v_acc_bal bigint;
  v_mrn_seq bigint;
  v_branch_tz text;
  v_cutover_ts timestamptz;
  v_cat_item_id uuid;
  v_cat_ver_id uuid;
  v_full_name text;
  v_birth_str text;
  v_birth_date date;
  v_sex text;
  v_phone text;
  v_cat_code text;
  v_cat_ver_str text;
  v_rem_str text;
  v_hist_str text;
  v_exp_str text;
  v_exp_date date;
  v_rem_sessions integer;
  v_hist_used integer;
  v_base_val bigint;
  v_rem_mod bigint;
  v_sess_val bigint;
  v_i integer;
  v_tuple text;
  v_computed_digest text;
  v_applied integer := 0;
  v_replayed integer := 0;
  v_reimported integer := 0;
  v_facts integer := 0;
  v_pending_left integer := 0;
BEGIN
  -- Fail closed if server-level ordinary or sampled statement/duration logging is enabled without bind-parameter suppression (r7/r8 P2 #2).
  IF (coalesce(current_setting('log_statement', true), 'none') <> 'none'
      OR coalesce(current_setting('log_min_duration_statement', true), '-1') <> '-1'
      OR coalesce(current_setting('log_min_duration_sample', true), '-1') <> '-1'
      OR coalesce(nullif(current_setting('log_transaction_sample_rate', true), '')::double precision, 0) > 0)
     AND coalesce(current_setting('log_parameter_max_length', true), '-1') <> '0' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: unsafe server parameter logging configuration' USING ERRCODE = '42501', DETAIL = '', HINT = '';
  END IF;
  SELECT * INTO a FROM public._import_executor_owner(p_tenant_id, p_actor_staff_id);
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  v_now := clock_timestamp();

  SELECT * INTO v_b FROM public.import_batches
   WHERE tenant_id = a.tenant_id AND id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: import batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.state <> 'approved' OR v_b.payload_purged_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch must be approved and unpurged' USING ERRCODE = '55000';
  END IF;
  IF v_b.approved_revision IS DISTINCT FROM p_revision OR v_b.approved_manifest_sha256 IS DISTINCT FROM p_manifest_sha256 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: approval revision or manifest mismatch' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ledger_periods lp
     WHERE lp.tenant_id = a.tenant_id AND lp.period = to_char(v_b.cutover_date, 'YYYY-MM')
  ) THEN
    RAISE EXCEPTION 'ERR_PERIOD_LOCKED: cutover period is locked' USING ERRCODE = '55000';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) <> v_b.row_count THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: entries must cover every batch row' USING ERRCODE = '22023';
  END IF;

  UPDATE public.import_batches SET state = 'applying' WHERE tenant_id = a.tenant_id AND id = p_batch_id;

  FOR v_e IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
    IF jsonb_typeof(v_e) <> 'object' OR coalesce(v_e->>'rowNo', '') !~ '^[1-9][0-9]{0,3}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_row FROM public.import_rows
     WHERE tenant_id = a.tenant_id
       AND batch_id = p_batch_id
       AND entity = (v_e->>'entity')
       AND row_no = (v_e->>'rowNo')::int
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: import row missing' USING ERRCODE = 'P0002';
    END IF;
    IF v_row.applied_state <> 'pending' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: duplicate entry in apply request' USING ERRCODE = '22023';
    END IF;
    IF v_row.branch_id IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening row requires branch_id' USING ERRCODE = '22023';
    END IF;

    -- Pre-validate fields and compute cryptographic SQL apply_digest over the EXACT values being applied (r2 P1 #1 & P2 #5):
    IF jsonb_typeof(v_e->'data') <> 'object' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
    END IF;

    IF v_row.entity = 'patients' THEN
      v_full_name := btrim(coalesce(v_e->'data'->>'fullName', ''));
      v_birth_str := coalesce(v_e->'data'->>'birthDate', '');
      v_sex := coalesce(v_e->'data'->>'sex', '');
      v_phone := NULLIF(btrim(coalesce(v_e->'data'->>'phone', '')), '');
      IF length(v_full_name) < 2 OR length(v_full_name) > 120
         OR v_sex NOT IN ('female', 'male')
         OR (v_phone IS NOT NULL AND v_phone !~ '^\+[1-9][0-9]{7,14}$') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
      END IF;
      v_birth_date := public._import_parse_iso_date(v_birth_str);
      v_tuple := 'v1|patients|' || v_row.branch_id::text || '|' || v_full_name || '|' || v_birth_str || '|' || v_sex || '|' || coalesce(v_phone, '');
    ELSE
      v_patient_hash := coalesce(v_e->'data'->>'patientSourceKeyHash', '');
      IF v_patient_hash !~ '^[0-9a-f]{64}$' OR v_row.amount_idr <= 0 THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
      END IF;
      IF v_row.entity = 'packages' THEN
        v_cat_code := upper(btrim(coalesce(v_e->'data'->>'catalogCode', '')));
        v_cat_ver_str := coalesce(v_e->'data'->>'catalogVersionId', '');
        v_rem_str := coalesce(v_e->'data'->>'remainingSessions', '');
        v_hist_str := coalesce(v_e->'data'->>'historicalUsedCount', '0');
        v_exp_str := coalesce(v_e->'data'->>'expiresOn', '');
        IF length(v_cat_code) < 1 OR length(v_cat_code) > 64
           OR v_cat_ver_str !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
           OR v_rem_str !~ '^[1-9][0-9]{0,3}$'
           OR v_hist_str !~ '^[0-9]{1,4}$' THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
        END IF;
        v_cat_ver_id := lower(v_cat_ver_str)::uuid;
        v_exp_date := public._import_parse_iso_date(v_exp_str);
        v_rem_sessions := v_rem_str::int;
        v_hist_used := v_hist_str::int;
        IF v_rem_sessions < 1 OR v_rem_sessions > 1000 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
        END IF;
        v_tuple := 'v1|packages|' || v_row.branch_id::text || '|' || v_patient_hash || '|' || v_row.amount_idr::text || '|' || v_cat_code || '|' || v_cat_ver_id::text || '|' || v_rem_sessions::text || '|' || v_hist_used::text || '|' || v_exp_str;
      ELSE
        v_tuple := 'v1|' || v_row.entity || '|' || v_row.branch_id::text || '|' || v_patient_hash || '|' || v_row.amount_idr::text;
      END IF;
    END IF;

    v_computed_digest := encode(sha256(convert_to(v_tuple, 'UTF8')), 'hex');
    IF v_computed_digest IS DISTINCT FROM v_row.apply_digest THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: applied payload does not match approved staged digest' USING ERRCODE = '55000';
    END IF;

    SELECT * INTO v_existing FROM public.source_id_map
     WHERE tenant_id = a.tenant_id
       AND source_system = v_b.source_system
       AND entity = v_row.entity
       AND source_key_hash = v_row.source_key_hash
       AND state = 'active'
     FOR UPDATE;

    IF FOUND THEN
      IF v_existing.canonical_payload_sha256 IS DISTINCT FROM v_row.canonical_payload_sha256 THEN
        RAISE EXCEPTION 'ERR_SOURCE_CONFLICT: payload hash mismatch on replay' USING ERRCODE = '23505';
      END IF;
      UPDATE public.import_rows
         SET local_id = v_existing.local_id, applied_state = 'replayed'
       WHERE tenant_id = a.tenant_id AND id = v_row.id;
      v_replayed := v_replayed + 1;
      CONTINUE;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.source_id_map
       WHERE tenant_id = a.tenant_id
         AND source_system = v_b.source_system
         AND entity = v_row.entity
         AND source_key_hash = v_row.source_key_hash
         AND state = 'reversed'
    ) INTO v_had_reversed;

    SELECT b.timezone INTO v_branch_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_row.branch_id;
    IF v_branch_tz IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    v_cutover_ts := (v_b.cutover_date::timestamp + time '12:00:00') AT TIME ZONE v_branch_tz;

    IF v_row.entity = 'patients' THEN
      INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (a.tenant_id, 1)
      ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
      RETURNING last_seq INTO v_mrn_seq;

      BEGIN
        INSERT INTO public.patients (
          tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason,
          religion, occupation, education, marital_status, registered_branch_id,
          opening_batch_id, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id,
          'RM-' || lpad(v_mrn_seq::text, 6, '0'),
          v_full_name,
          v_birth_date,
          v_sex,
          'opening_import',
          'Impor data awal klinik, lengkapi identitas saat kunjungan',
          'belum_diisi', -- b-access-2: the old system's file does not carry these (N03)
          'Belum diisi',
          'belum_diisi',
          'belum_diisi',
          v_row.branch_id,
          p_batch_id,
          a.staff_id,
          'owner',
          v_cutover_ts
        ) RETURNING id INTO v_local_id;

        IF v_phone IS NOT NULL THEN
          INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary, created_at)
          VALUES (a.tenant_id, v_local_id, 'phone', v_phone, true, v_cutover_ts);
        END IF;
      EXCEPTION WHEN others THEN
        -- Catch internal write errors inside PL/pgSQL so PostgreSQL never logs or surfaces DETAIL ("Failing row contains (...)") with patient fields (r6 P2 #1).
        RAISE EXCEPTION 'ERR_INVALID_INPUT: patient write failed' USING ERRCODE = '22023', DETAIL = '', HINT = '';
      END;
      v_fact_kind := NULL;
    ELSE
      SELECT sm.local_id INTO v_patient_id
        FROM public.source_id_map sm
       WHERE sm.tenant_id = a.tenant_id
         AND sm.source_system = v_b.source_system
         AND sm.entity = 'patients'
         AND sm.source_key_hash = v_patient_hash
         AND sm.state = 'active';
      IF v_patient_id IS NULL THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: referenced patient not mapped' USING ERRCODE = 'P0002';
      END IF;
      v_patient_id := public.patient_canonical(a.tenant_id, v_patient_id);

      v_fact_id := public.uuid_generate_v7();
      IF v_row.entity = 'balances' THEN
        v_fact_kind := 'balance';
        INSERT INTO public.balance_accounts (tenant_id, patient_id)
        VALUES (a.tenant_id, v_patient_id)
        ON CONFLICT (tenant_id, patient_id) DO NOTHING;

        SELECT ba.id, ba.balance INTO v_acc_id, v_acc_bal
          FROM public.balance_accounts ba
         WHERE ba.tenant_id = a.tenant_id AND ba.patient_id = v_patient_id
         FOR UPDATE;

        INSERT INTO public.balance_entries (
          tenant_id, account_id, branch_id, kind, amount, balance_after,
          vat_settled, source_kind, source_id, command_key, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_acc_id, v_row.branch_id, 'opening_balance', v_row.amount_idr, v_acc_bal + v_row.amount_idr,
          false, 'import_opening_fact', v_fact_id, 'openbal:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

      ELSIF v_row.entity = 'packages' THEN
        v_fact_kind := 'package';
        -- Recheck that the approved (catalog_version_id, catalog_code) is still an active service version in this tenant (r5 P2 #1).
        SELECT ci.id INTO v_cat_item_id
          FROM public.catalog_versions cv
          JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
         WHERE cv.tenant_id = a.tenant_id
           AND cv.id = v_cat_ver_id
           AND upper(btrim(ci.code)) = v_cat_code
           AND cv.state = 'active'
           AND ci.kind = 'service';
        IF v_cat_item_id IS NULL THEN
          RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version not found for opening package' USING ERRCODE = 'P0002';
        END IF;

        INSERT INTO public.packages (
          tenant_id, sold_branch_id, patient_id, is_opening, opening_batch_id, opening_historical_used_count,
          item_id, catalog_version_id, price, min_dp, validity_end, state, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id, v_hist_used,
          v_cat_item_id, v_cat_ver_id, v_row.amount_idr, 1,
          (v_exp_date::timestamp + time '23:59:59') AT TIME ZONE v_branch_tz,
          'active', a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

        v_base_val := v_row.amount_idr / v_rem_sessions;
        v_rem_mod := v_row.amount_idr % v_rem_sessions;
        FOR v_i IN 1..v_rem_sessions LOOP
          v_sess_val := v_base_val + CASE WHEN v_i <= v_rem_mod THEN 1 ELSE 0 END;
          INSERT INTO public.package_sessions (
            tenant_id, package_id, seq, service_item_id, allocated_value,
            tax_category, tax_basis, vat_base, vat_amount, vat_recognised_amount, state, created_at
          ) VALUES (
            a.tenant_id, v_local_id, v_i::smallint, v_cat_item_id, v_sess_val,
            'non_object', 'opening_import', v_sess_val, 0, 0, 'available', v_cutover_ts
          );
        END LOOP;

      ELSIF v_row.entity = 'booking_dps' THEN
        v_fact_kind := 'booking_dp';
        INSERT INTO public.booking_deposits (
          tenant_id, branch_id, patient_id, is_opening, opening_batch_id,
          method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, vat_recognised_amount,
          cutoff_hours, state, command_key, received_by, received_as, received_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id,
          'transfer', v_row.amount_idr, 'non_object', false, v_row.amount_idr, 0, 0,
          24, 'held', 'opendp:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

      ELSIF v_row.entity = 'receivables' THEN
        v_fact_kind := 'receivable';
        INSERT INTO public.receivables (
          tenant_id, branch_id, patient_id, is_opening, opening_batch_id,
          amount, collected_amount, written_off_amount, state, command_key, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id,
          v_row.amount_idr, 0, 0, 'open', 'openar:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;
      ELSE
        RAISE EXCEPTION 'ERR_INVALID_INPUT: unsupported entity' USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.import_opening_facts (
        id, tenant_id, batch_id, fact_kind, entity_id, branch_id, effective_date, amount_idr, created_at
      ) VALUES (
        v_fact_id, a.tenant_id, p_batch_id, v_fact_kind, v_local_id, v_row.branch_id, v_b.cutover_date, v_row.amount_idr, v_now
      );

      INSERT INTO public.domain_events (
        tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload
      ) VALUES (
        a.tenant_id, v_row.branch_id, 'OpeningImportApplied', 'import_opening_fact', v_fact_id,
        a.staff_id, 'owner',
        jsonb_build_object('batch_id', p_batch_id, 'fact_id', v_fact_id, 'fact_kind', v_fact_kind)
      );
      v_facts := v_facts + 1;
    END IF;

    INSERT INTO public.source_id_map (
      tenant_id, source_system, entity, source_key_hash,
      canonical_payload_sha256, local_id, batch_id, state, created_at
    ) VALUES (
      a.tenant_id, v_b.source_system, v_row.entity, v_row.source_key_hash,
      v_row.canonical_payload_sha256, v_local_id, p_batch_id, 'active', v_now
    );

    UPDATE public.import_rows
       SET local_id = v_local_id, applied_state = 'applied'
     WHERE tenant_id = a.tenant_id AND id = v_row.id;
    v_applied := v_applied + 1;
    IF v_had_reversed THEN
      v_reimported := v_reimported + 1;
    END IF;
  END LOOP;

  SELECT count(*)::int INTO v_pending_left FROM public.import_rows
   WHERE tenant_id = a.tenant_id AND batch_id = p_batch_id AND applied_state = 'pending';
  IF v_pending_left <> 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unapplied rows remain in batch' USING ERRCODE = '22023';
  END IF;

  UPDATE public.import_batches
     SET state = 'applied', applied_by = a.staff_id, applied_at = v_now
   WHERE tenant_id = a.tenant_id AND id = p_batch_id;

  PERFORM public.audit_append('settings_change', 'import_batch', p_batch_id, 'success', 'import_batch_applied');
  RETURN jsonb_build_object(
    'batchId', p_batch_id,
    'state', 'applied',
    'appliedCount', v_applied,
    'replayedCount', v_replayed,
    'reimportedAfterReversalCount', v_reimported,
    'factCount', v_facts
  );
END
$function$;--> statement-breakpoint

-- 9. A follow-up of a clinic-wide number without a branch had no date (NULL in the message). outbound_params: 0243 body; the time zone is settled first.
CREATE OR REPLACE FUNCTION public.outbound_params(o public.outbound_messages) RETURNS text[]
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_name text;
  v_branch text;
  v_tz text;
  v_out bigint;
  v_numbers text;
  v_at timestamptz;
  v_clinic text;
  v_token text;
  v_now timestamptz;
  v_fields integer;
BEGIN
  SELECT pt.full_name INTO v_name FROM public.patients pt WHERE pt.tenant_id = o.tenant_id AND pt.id = o.patient_id;
  SELECT b.name, b.timezone INTO v_branch, v_tz FROM public.branches b
   WHERE b.tenant_id = o.tenant_id AND b.id = coalesce(o.branch_id, (SELECT n.branch_id FROM public.wa_numbers n WHERE n.tenant_id = o.tenant_id AND n.id = o.wa_number_id));
  v_branch := coalesce(v_branch, (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
  v_tz := coalesce(v_tz, 'Asia/Jakarta');
  IF o.purpose = 'bill' THEN
    SELECT string_agg(coalesce(i.number, 'tagihan'), ', ' ORDER BY i.issued_at), sum(public.kasir_outstanding(i.tenant_id, i.id))::bigint
      INTO v_numbers, v_out
      FROM public.invoices i WHERE i.tenant_id = o.tenant_id AND i.visit_id = o.source_id AND i.state = 'issued' AND public.kasir_outstanding(i.tenant_id, i.id) > 0;
    -- amount, reference, the clinic's payment channel and an authenticated link — never a treatment name (BILL-22)
    RETURN ARRAY[v_name, coalesce(v_numbers, '-'), 'Rp' || replace(to_char(coalesce(v_out, 0), 'FM999G999G999G999'), ',', '.'),
                 'kasir ' || v_branch, '/tagihan/' || o.source_id::text];
  ELSIF o.purpose = 'care_reminder' THEN
    -- T-095 (plan r1 P1-3, PRIV-15): an appointment reminder names the clinic, the branch, the date and the time — never the service
    SELECT ap.starts_at INTO v_at FROM public.appointments ap WHERE ap.tenant_id = o.tenant_id AND ap.id = o.source_id AND o.source_kind = 'appointment';
    IF v_at IS NULL THEN
      SELECT v.closed_at INTO v_at FROM public.visits v WHERE v.tenant_id = o.tenant_id AND v.id = o.source_id AND o.source_kind = 'followup' AND o.command_key LIKE 'auto:%';
      IF v_at IS NULL THEN
        RETURN ARRAY[v_name, v_branch];
      END IF;
      RETURN ARRAY[v_name, v_branch, extract(day FROM v_at AT TIME ZONE v_tz)::integer || ' '
        || (ARRAY['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'])[extract(month FROM v_at AT TIME ZONE v_tz)::integer]
        || ' ' || extract(year FROM v_at AT TIME ZONE v_tz)::integer];
    END IF;
    -- the clinic's display name (SET-1, read unbound: review r2 P3-2) else the legal name; dates without the server locale
    v_clinic := coalesce(nullif(btrim(public.followup_setting(o.tenant_id, 'SET-1', clock_timestamp()) ->> 'nama'), ''),
                         (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
    RETURN ARRAY[v_name, v_clinic || ' – ' || v_branch || ', '
      || (ARRAY['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'])[extract(dow FROM v_at AT TIME ZONE v_tz)::integer + 1] || ' '
      || extract(day FROM v_at AT TIME ZONE v_tz)::integer || ' '
      || (ARRAY['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'])[extract(month FROM v_at AT TIME ZONE v_tz)::integer] || ' '
      || extract(year FROM v_at AT TIME ZONE v_tz)::integer || ' pukul ' || to_char(v_at AT TIME ZONE v_tz, 'HH24:MI')];
  ELSIF o.purpose = 'aftercare' THEN
    -- T-096 (plan r1 §3, P1-1): the link token is minted here, at claim time, and only its hash is kept (7 days from the claim); the plain
    -- token exists only in these params, sent to Meta. A new claim (a resend) mints a new token and the old one stops working. The
    -- claim time is read from the row (outbound_claim updates it without refreshing its loop record — review r2 P3-1).
    v_token := translate(encode(public.gen_random_bytes(32), 'base64'), '+/=', '-_');
    v_now := coalesce((SELECT x.claimed_at FROM public.outbound_messages x WHERE x.tenant_id = o.tenant_id AND x.id = o.id), clock_timestamp());
    UPDATE public.aftercare_notices SET token_hash = public.aftercare_hash(v_token), expires_at = v_now + interval '7 days', outbound_id = o.id,
           otp_hash = NULL, otp_expires_at = NULL, otp_attempts = 0, otp_locked_until = NULL, session_hash = NULL, session_expires_at = NULL
     WHERE tenant_id = o.tenant_id AND visit_id = o.source_id;
    v_clinic := coalesce(nullif(btrim(public.followup_setting(o.tenant_id, 'SET-1', clock_timestamp()) ->> 'nama'), ''),
                         (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
    -- "perawatan Anda": the patient's name, the clinic and branch, the path — never a treatment (PRIV-15)
    RETURN ARRAY[v_name, v_clinic || ' – ' || v_branch, '/aftercare/' || v_token];
  END IF;
  SELECT t.param_count INTO v_fields FROM public.wa_templates t WHERE t.tenant_id = o.tenant_id AND t.id = o.template_id;
  RETURN CASE WHEN v_fields >= 2 THEN ARRAY[v_name, v_branch] ELSE ARRAY[v_branch] END;
END
$$;--> statement-breakpoint

-- 10. Two outside reports of one incident due on the same day gave one notice: the pharmacist was not told of the BPOM report when the other came first. Each report
-- counts for itself now (one that is late today is named once more). safety_reminder_scan_tenant: 0227 body.
CREATE OR REPLACE FUNCTION public.safety_reminder_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  b record;
  x record;
  k jsonb;
  v_today date;
  v_new uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'safety_reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR b IN SELECT y.id FROM public.branches y JOIN public.tenants_registry r ON r.id = y.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended') WHERE y.tenant_id = p_tenant ORDER BY y.id LOOP
    v_today := coalesce(p_today, public.safety_today(p_tenant, b.id));
    k := public.safety_kit_state(p_tenant, b.id, v_today);
    FOR x IN
      SELECT 'kit_due' AS kind, 'kit_problem' AS type, (k ->> 'check_id')::uuid AS subject, 'logbook_entry' AS subject_kind, (k ->> 'due_on')::date AS due, ARRAY['pharmacist','facility_head'] AS roles, (k ->> 'check_id')::uuid AS mark WHERE k -> 'problems' ? 'late'
      UNION ALL SELECT 'kit_expiry', 'kit_problem', (k ->> 'check_id')::uuid, 'logbook_entry', (k ->> 'nearest_expiry')::date, ARRAY['pharmacist','facility_head'], (k ->> 'check_id')::uuid WHERE k -> 'problems' ? 'expired'
      UNION ALL SELECT 'waste_near_limit', 'waste_near_limit', e.id, 'logbook_entry', e.store_until, ARRAY['manager','facility_head'], e.id FROM public.logbook_entries e
        WHERE e.tenant_id = p_tenant AND e.branch_id = b.id AND e.kind = 'waste_stored' AND e.store_until - CASE WHEN e.store_until - e.performed_on > 7 THEN 7 ELSE 1 END <= v_today AND public.waste_open(e.tenant_id, e.id)
      UNION ALL SELECT 'incident_report_due', 'incident_report_due', l.incident_id, 'clinical_incident', l.due_on, CASE WHEN l.channel IN ('bpom_obat','bpom_kosmetik','kemenkes_alat') THEN ARRAY['facility_head','pharmacist'] ELSE ARRAY['facility_head'] END, l.id
        FROM public.clinical_incident_reports l WHERE l.tenant_id = p_tenant AND l.branch_id = b.id AND l.sent_on IS NULL AND l.withdrawn_at IS NULL AND l.due_on <= v_today
    LOOP
      v_new := NULL;
      INSERT INTO public.safety_alerts (tenant_id, kind, subject_id, due_on, alerted_on) VALUES (p_tenant, x.kind, x.mark, x.due, v_today) ON CONFLICT (tenant_id, kind, subject_id, due_on) DO NOTHING RETURNING id INTO v_new;
      CONTINUE WHEN v_new IS NULL;
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) SELECT p_tenant, x.type, r, b.id, x.subject_kind, x.subject FROM unnest(x.roles) r;
      v_sent := v_sent + 1;
    END LOOP;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint

-- 11. Correcting an older "may we go on" decision of the day put it above the newer one. safety_kit_state: 0227 body; the order of its two other questions.
CREATE OR REPLACE FUNCTION public.safety_kit_state(p_tenant uuid, p_branch uuid, p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.logbook_entries;
  d public.logbook_entries;
  v text[] := '{}';
BEGIN
  SELECT * INTO c FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.kind = 'emergency_kit' AND e.kit_event = 'check'
     AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = e.tenant_id AND n.corrects = e.id) ORDER BY e.performed_on DESC, public.logbook_first_at(e.tenant_id, e.id) DESC, e.id DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('checked', false, 'problems', '[]'::jsonb);
  END IF;
  IF (c.performed_on + interval '1 month')::date < p_today THEN v := v || 'late'::text; END IF;
  IF NOT c.kit_complete THEN v := v || 'incomplete'::text; END IF;
  IF NOT c.kit_sealed THEN v := v || 'seal_broken'::text; END IF;
  IF c.nearest_expiry < p_today THEN v := v || 'expired'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.logbook_entries o WHERE o.tenant_id = p_tenant AND o.branch_id = p_branch AND o.kind = 'emergency_kit' AND o.kit_event = 'opened' AND o.performed_on >= c.performed_on
               AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = o.tenant_id AND n.corrects = o.id)
               AND (o.performed_on, public.logbook_first_at(o.tenant_id, o.id)) > (c.performed_on, public.logbook_first_at(c.tenant_id, c.id))) THEN v := v || 'opened'::text; END IF;
  SELECT * INTO d FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.kind = 'emergency_kit' AND e.kit_event = 'decision' AND e.performed_on = p_today
     AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = e.tenant_id AND n.corrects = e.id) ORDER BY public.logbook_first_at(e.tenant_id, e.id) DESC, e.id DESC LIMIT 1;
  RETURN jsonb_strip_nulls(jsonb_build_object('checked', true, 'check_id', c.id, 'checked_on', c.performed_on, 'due_on', (c.performed_on + interval '1 month')::date, 'nearest_expiry', c.nearest_expiry,
    'problems', to_jsonb(v), 'decision', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('continue', d.kit_continue, 'note', d.note,
      'name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.recorded_by)) END));
END
$$;--> statement-breakpoint

-- 12. The permits of someone who has left stayed on the facility head's start page for good; the scan already leaves them out (0300). Today and the month come from one
-- reading of the clock. dashboard_home: 0244 body.
CREATE OR REPLACE FUNCTION public.dashboard_home(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['facility_head','marketing','pharmacist','purchasing','auditor','owner'], p_branch);
  t uuid := a.tenant_id;
  bid uuid := a.branch_id;
  v_now timestamptz := clock_timestamp();
  v_today date := public.tax_local_date(a.tenant_id, v_now, a.branch_id);
  v_month date := date_trunc('month', v_today)::date;
  v_k13 jsonb;
  v_k14 jsonb;
BEGIN
  IF a.role = 'facility_head' THEN
    RETURN jsonb_build_object('home', 'klinis', 'branch_id', bid, 'today', v_today,
      'complaints_open', (SELECT count(*) FROM public.complaint_tasks c WHERE c.tenant_id = t AND c.branch_id = bid AND c.kind = 'klinis' AND c.state <> 'resolved'),
      'corrections_pending', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'requested_at', r.requested_at, 'requested_by', s.display_name) ORDER BY r.requested_at)
          FROM public.record_corrections r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.requested_by
         WHERE r.tenant_id = t AND r.branch_id = bid AND r.state = 'pending'), '[]'::jsonb),
      -- verified STR/SIP of staff of this branch expiring within 60 days (the 0068 alert thresholds 60/30/7)
      'credentials_expiring', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'staff', s.display_name, 'kind', c.kind, 'expires_on', c.expires_on) ORDER BY c.expires_on, c.id)
          FROM public.staff_credentials c JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.staff_id
         WHERE c.tenant_id = t AND c.state = 'verified' AND c.expires_on IS NOT NULL AND c.expires_on <= v_today + 60 AND public.credential_holder_ok(c.tenant_id, c.staff_id, c.branch_id)
           -- r3 (review 3ba1bf52 F1; 0068 credential_readable): a branch permit (SIP/SIPP/SIPA) of THIS branch only; a branch-independent STR when
           -- its holder holds a clinical role at this branch
           AND (c.branch_id = bid
                OR c.branch_id IS NULL AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = c.tenant_id AND sb.staff_id = c.staff_id AND sb.branch_id = bid
                                                     AND sb.role IN ('doctor','nurse','therapist','pharmacist','facility_head')))), '[]'::jsonb),
      'satusehat_rejected', (SELECT count(*) FROM public.satusehat_links l WHERE l.tenant_id = t AND l.branch_id = bid AND l.status IN ('failed','exception')),
      'incidents_open', (SELECT count(*) FROM public.clinical_incidents i WHERE i.tenant_id = t AND i.branch_id = bid AND i.state <> 'closed'));
  ELSIF a.role = 'marketing' THEN
    -- r3 (review 3ba1bf52 F5; 19 :40, UX-60): source (K13) and response (K14) for the stated month-to-date window, read through
    -- dashboard_kpi itself (same actor, same branch view) so the home never diverges from the KPI
    v_k13 := public.dashboard_kpi('k13', v_month, v_today, bid, false);
    v_k14 := public.dashboard_kpi('k14', v_month, v_today, bid, false);
    RETURN jsonb_build_object('home', 'marketing', 'branch_id', bid, 'today', v_today, 'month_from', v_month,
      'window', jsonb_build_object('from', v_month, 'to', v_today),
      'k13', jsonb_build_object('lead', coalesce((v_k13 -> 'by_dim' ->> 'lead')::bigint, 0), 'booked', coalesce((v_k13 -> 'by_dim' ->> 'booked')::bigint, 0),
                                'arrived', coalesce((v_k13 -> 'by_dim' ->> 'arrived')::bigint, 0), 'paid', coalesce((v_k13 -> 'by_dim' ->> 'paid')::bigint, 0),
                                'by_source', v_k13 -> 'by_grp1'),
      'k14', v_k14 -> 'extra',
      'leads_by_stage', coalesce((SELECT jsonb_object_agg(x.stage, x.n) FROM (SELECT l.stage, count(*) n FROM public.leads l
          WHERE l.tenant_id = t AND (bid IS NULL OR l.branch_id = bid) GROUP BY l.stage) x), '{}'::jsonb),
      -- promo code performance this month: uses and discount value per code (K25 itself is T-116)
      'promo_this_month', coalesce((SELECT jsonb_agg(jsonb_build_object('code', x.code, 'uses', x.n, 'discount', x.d) ORDER BY x.code) FROM (
          SELECT c.code, count(*) n, sum(u.discount)::bigint d FROM public.promo_usages u JOIN public.promo_codes c ON c.tenant_id = u.tenant_id AND c.id = u.promo_id
           WHERE u.tenant_id = t AND u.state = 'consumed' AND (bid IS NULL OR u.branch_id = bid)
             AND public.tax_local_date(t, u.consumed_at, u.branch_id) >= v_month GROUP BY c.code) x), '[]'::jsonb),
      -- dormant: canonical patients whose last visit is older than the SET-22 dormant days but within 12 months (K21's population)
      'dormant_patients', (SELECT count(*) FROM (SELECT public.patient_canonical(t, v.patient_id) cp, max(v.checked_in_at) last_at
          FROM public.visits v WHERE v.tenant_id = t AND (bid IS NULL OR v.branch_id = bid) GROUP BY 1) x
         WHERE x.last_at < v_now - make_interval(days => coalesce((public.setting_value_at('SET-22', NULL, v_now) ->> 'tidak_datang')::integer, 90))
           AND x.last_at >= v_now - interval '12 months'),
      'surveys_this_month', (SELECT jsonb_build_object('count', count(*), 'average', round(avg(s.score), 2), 'low', count(*) FILTER (WHERE s.score <= 2))
          FROM public.surveys s WHERE s.tenant_id = t AND (bid IS NULL OR s.branch_id = bid) AND public.tax_local_date(t, s.recorded_at, s.branch_id) >= v_month));
  ELSIF a.role = 'pharmacist' THEN
    RETURN jsonb_build_object('home', 'apotek', 'branch_id', bid, 'today', v_today,
      'to_prepare', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = t AND d.branch_id = bid AND d.state = 'queued'),
      'to_hand_over', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = t AND d.branch_id = bid AND d.state = 'prepared'),
      -- 0212: material returns waiting for the pharmacist: the rows of material_return_list (0199)
      'returns_waiting', (SELECT count(*) FROM public.material_returns m WHERE m.tenant_id = t AND m.branch_id = bid AND m.state = 'pending'),
      'near_expiry', (SELECT count(*) FROM public.stock_batches b WHERE b.tenant_id = t AND b.branch_id = bid AND b.quantity > 0
                        AND public.stock_unfit_reason(b, v_now) IS NULL
                        AND b.expiry <= v_today + public.stock_expiry_days(t, bid, v_now)),
      -- opened vials still open: lapsed (use-by passed) and due within 24 hours
      'vials_lapsed', (SELECT count(*) FROM public.opened_vials v WHERE v.tenant_id = t AND v.branch_id = bid AND v.state = 'open' AND v.use_by <= v_now),
      'vials_due_24h', (SELECT count(*) FROM public.opened_vials v WHERE v.tenant_id = t AND v.branch_id = bid AND v.state = 'open'
                          AND v.use_by > v_now AND v.use_by <= v_now + interval '24 hours'),
      'po_received_today', (SELECT count(*) FROM public.goods_receipts g WHERE g.tenant_id = t AND g.branch_id = bid AND public.tax_local_date(t, g.received_at, g.branch_id) = v_today
          AND NOT public.goods_receipt_reversed(g.tenant_id, 'goods_receipt', g.id)),
      'batches_held', (SELECT jsonb_build_object('quarantined', count(*) FILTER (WHERE b.state IN ('quarantined','temperature_excursion')), 'recalled', count(*) FILTER (WHERE b.state = 'recalled'))
          FROM public.stock_batches b WHERE b.tenant_id = t AND b.branch_id = bid AND b.quantity > 0 AND b.state <> 'active'));
  ELSIF a.role = 'purchasing' THEN
    RETURN jsonb_build_object('home', 'pembelian', 'branch_id', bid, 'today', v_today,
      'below_min_by_branch', coalesce((SELECT jsonb_object_agg(x.branch_id, x.n) FROM (
          SELECT l.branch_id, count(*) n FROM public.stock_levels l
           WHERE l.tenant_id = t AND (bid IS NULL OR l.branch_id = bid) AND l.min_qty IS NOT NULL
             AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                            WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
           GROUP BY l.branch_id) x), '{}'::jsonb),
      'po_open', (SELECT count(*) FROM public.purchase_orders p WHERE p.tenant_id = t AND (bid IS NULL OR p.branch_id = bid) AND p.state IN ('sent','partially_received')),
      -- open supplier invoices due within 7 days (or overdue): count and outstanding
      'payables_due', (SELECT jsonb_build_object('count', count(*), 'outstanding', coalesce(sum(i.total - i.paid_amount - i.credited_amount), 0)::bigint)
          FROM public.supplier_invoices i WHERE i.tenant_id = t AND (bid IS NULL OR i.branch_id = bid) AND i.state = 'open'
           AND public.payables_date(i.due_date) <= v_today + 7));
  ELSE -- auditor, owner: Ringkasan Audit for this month (Panel 2: existing facts only, no score or table)
    RETURN jsonb_build_object('home', 'audit', 'branch_id', bid, 'today', v_today, 'month_from', v_month,
      'manual_discounts', (SELECT jsonb_build_object('count', count(*), 'discount', coalesce(sum(l.discount), 0)::bigint)
          FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state IN ('issued','void')
         WHERE l.tenant_id = t AND l.discount_kind = 'manual' AND (bid IS NULL OR l.branch_id = bid) AND public.tax_local_date(t, i.issued_at, i.branch_id) >= v_month),
      'voids', (SELECT jsonb_build_object('count', count(*)) FROM public.invoices i
         WHERE i.tenant_id = t AND i.state = 'void' AND (bid IS NULL OR i.branch_id = bid) AND public.tax_local_date(t, i.voided_at, i.branch_id) >= v_month),
      -- the latest count of each shift counted this month with a difference
      'cash_variance', (SELECT jsonb_build_object('count', count(*), 'absolute', coalesce(sum(abs(x.counted_cash - x.expected_cash)), 0)::bigint) FROM (
          SELECT DISTINCT ON (c.shift_id) c.* FROM public.cash_shift_counts c WHERE c.tenant_id = t AND (bid IS NULL OR c.branch_id = bid)
             AND public.tax_local_date(t, c.counted_at, c.branch_id) >= v_month ORDER BY c.shift_id, c.seq DESC) x WHERE x.counted_cash <> x.expected_cash),
      'stock_variance', (SELECT jsonb_build_object('counts', count(DISTINCT c.id), 'lines', count(*)) FROM public.stock_count_lines x
          JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
         WHERE x.tenant_id = t AND (bid IS NULL OR x.branch_id = bid) AND c.state IN ('pending_approval','applied') AND x.counted_qty IS NOT NULL
           AND x.counted_qty <> x.system_qty AND public.tax_local_date(t, coalesce(c.closed_at, c.submitted_at), c.branch_id) >= v_month),
      'write_offs', (SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(w.amount), 0)::bigint) FROM public.write_offs w
         WHERE w.tenant_id = t AND (bid IS NULL OR w.branch_id = bid) AND public.tax_local_date(t, w.created_at, w.branch_id) >= v_month));
  END IF;
END
$$;--> statement-breakpoint

-- 13. A receivable of the opening file stood as a difference in the reconciliation, and for good after the file was taken back: its journal entry is an opening entry,
-- which this report leaves out. recon_report: 0270 body; opening receivables are left out on both sides (their own check is in the sub-ledgers, 0207).
CREATE OR REPLACE FUNCTION public.recon_report(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  t uuid := a.tenant_id;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = t AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';  -- 0186's coarse instants; the exact local day decides below
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  RETURN (
    WITH
    br AS (SELECT b.id, b.name FROM public.branches b WHERE b.tenant_id = t AND (p_branch IS NULL OR b.id = p_branch)),
    -- the payments of the window; their operational reference is the receipt number
    pay AS (SELECT y.id, y.branch_id, y.method, y.amount, y.is_simulated, public.tax_local_date(t, y.received_at, y.branch_id) AS day, r.number AS label
              FROM public.payments y JOIN public.receipts r ON r.tenant_id = y.tenant_id AND r.id = y.receipt_id
             WHERE y.tenant_id = t AND y.received_at >= v_lo AND y.received_at < v_hi),
    facts AS (
      -- K1 (dashboard_kpi k1 rows): payments received, not simulated, not balance usage; − cash refunds; − refunded booking DPs
      SELECT 'k1'::text AS metric, 'payment'::text AS kind, p.id, p.label, p.day, p.branch_id, p.amount
        FROM pay p WHERE NOT p.is_simulated AND p.method <> 'balance'
      UNION ALL
      SELECT 'k1', 'refund', r.id, r.id::text, public.tax_local_date(t, r.paid_at, r.branch_id), r.branch_id, b.amount
        FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
       WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi
      UNION ALL
      SELECT 'k1', 'booking_deposit', d.id, d.id::text, public.tax_local_date(t, d.decided_at, d.branch_id), d.branch_id, -d.amount
        FROM public.booking_deposits d WHERE d.tenant_id = t AND d.state = 'refunded' AND d.decided_at >= v_lo AND d.decided_at < v_hi
      UNION ALL
      -- K2 (dashboard_kpi k2 rows): delivered net value at performance + redeemed package sessions (executing branch)
      SELECT 'k2', f.source_kind, f.source_id, f.source_id::text, f.day, f.branch_id, f.amount FROM public.kpi_k2_facts(t, p_from, p_to) f
      UNION ALL
      -- receivables: created (+), collected (−, its payment), written off (−)
      SELECT 'receivables', 'receivable', rv.id, rv.id::text, public.tax_local_date(t, rv.created_at, rv.branch_id), rv.branch_id, rv.amount
        FROM public.receivables rv WHERE rv.tenant_id = t AND NOT rv.is_opening AND rv.created_at >= v_lo AND rv.created_at < v_hi
      UNION ALL
      SELECT 'receivables', 'payment', p.id, p.label, p.day, p.branch_id, -al.amount
        FROM public.payment_allocations al JOIN pay p ON p.id = al.payment_id
       WHERE al.tenant_id = t AND al.receivable_id IS NOT NULL AND NOT al.is_simulated
      UNION ALL
      SELECT 'receivables', 'write_off', w.id, w.id::text, public.tax_local_date(t, w.created_at, w.branch_id), w.branch_id, -w.amount
        FROM public.write_offs w WHERE w.tenant_id = t AND w.created_at >= v_lo AND w.created_at < v_hi),
    -- each journal line of the tenant with its account and the source document; a reversal (ledger_mirror) keeps the document of the
    -- entry it reverses, so a voided fact nets on its own reference instead of appearing as two unrelated orphans
    jl AS (
      SELECT e.id AS entry_id, coalesce(o.source_kind, e.source_kind) AS source_kind, coalesce(o.source_id, e.source_id) AS source_id,
             e.business_date, e.period, e.original_period, l.branch_id, c.key AS account, l.debit, l.credit
        FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
        JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
        LEFT JOIN public.journal_entries o ON o.tenant_id = e.tenant_id AND o.id = e.reverses_entry_id
       WHERE e.tenant_id = t AND e.business_date BETWEEN p_from AND p_to),
    -- the operational document behind a ledger source
    src AS (
      SELECT j.*,
             CASE WHEN j.source_kind = 'payment_allocation' THEN (SELECT al.payment_id FROM public.payment_allocations al WHERE al.tenant_id = t AND al.id = j.source_id)
                  WHEN j.source_kind = 'balance_entry' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                                ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                             WHERE b.tenant_id = t AND b.id = j.source_id AND b.kind = 'top_up')
                  WHEN j.source_kind = 'booking_deposit' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                               WHERE al.tenant_id = t AND al.booking_deposit_id = j.source_id)
             END AS payment_id
        FROM jl j),
    posts AS (
      -- K1 on the tender accounts (debit − credit): a received DP / top-up / allocation is its payment; a refunded DP is the deposit
      SELECT 'k1'::text AS metric,
             CASE WHEN s.source_kind = 'booking_deposit' AND s.credit > 0 THEN 'booking_deposit' WHEN s.payment_id IS NOT NULL THEN 'payment' ELSE s.source_kind END AS kind,
             CASE WHEN s.source_kind = 'booking_deposit' AND s.credit > 0 THEN s.source_id ELSE coalesce(s.payment_id, s.source_id) END AS id,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.debit - s.credit AS amount
        FROM src s WHERE s.account IN ('cash_shift','bank','gateway_clearing','petty_cash')
         -- patient money only (the K1 sources); expenses, supplier payments, commission payouts and gateway settlements move tender
         -- accounts too but are not K1 facts, so they are out of this reconciliation rather than false orphans
         AND s.source_kind IN ('payment_allocation','balance_entry','booking_deposit','refund')
      UNION ALL
      -- a consultation fee posts on its invoice line (ConsultationFeeCharged); the operational fact is the fee
      SELECT 'k2', CASE WHEN s.source_kind = 'invoice_line' THEN 'consultation_fee' ELSE s.source_kind END,
             CASE WHEN s.source_kind = 'invoice_line' THEN coalesce((SELECT f.id FROM public.consultation_fees f WHERE f.tenant_id = t AND f.fee_line_id = s.source_id), s.source_id)
                  ELSE s.source_id END,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.credit - s.debit
        FROM src s WHERE s.account IN ('revenue_treatment','revenue_product','revenue_consultation')
         -- the K2 sources (performance, redemption, hand-over, consultation fee); revenue from balance moves (a delivered refund) is not a K2 fact
         AND s.source_kind IN ('treatment_execution','package_session','dispensing','invoice_line')
      UNION ALL
      SELECT 'receivables', CASE WHEN s.payment_id IS NOT NULL THEN 'payment' ELSE s.source_kind END, coalesce(s.payment_id, s.source_id),
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.debit - s.credit
        FROM src s WHERE s.account = 'patient_receivable' AND s.source_kind IN ('receivable','payment_allocation','write_off')),
    -- one posting per (metric, document, entry, day, branch): a multi-allocation receipt is aggregated per payment before matching
    postg AS (SELECT p.metric, p.kind, p.id, p.entry_id, p.business_date, p.period, p.original_period, p.branch_id, sum(p.amount)::bigint AS amount
                FROM posts p GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 HAVING sum(p.amount) <> 0),
    -- open ledger.posting receipts, mapped to the same document reference
    pend AS (
      SELECT er.event_id, ev.type AS event,
             CASE ev.type WHEN 'PaymentAllocated' THEN 'payment' WHEN 'ReceivableCollected' THEN 'payment' WHEN 'BalanceToppedUp' THEN 'payment'
                          WHEN 'BookingDepositReceived' THEN 'payment' WHEN 'BookingDepositRefunded' THEN 'booking_deposit' WHEN 'RefundPaid' THEN 'refund'
                          WHEN 'TreatmentFinished' THEN 'treatment_execution' WHEN 'SessionRedeemed' THEN 'package_session' WHEN 'ProductHandedOver' THEN 'dispensing'
                          WHEN 'ConsultationFeeCharged' THEN 'consultation_fee' WHEN 'ReceivableCreated' THEN 'receivable' WHEN 'ReceivableWrittenOff' THEN 'write_off' END AS kind,
             CASE ev.type WHEN 'PaymentAllocated' THEN (ev.payload ->> 'payment_id')::uuid WHEN 'ReceivableCollected' THEN (ev.payload ->> 'payment_id')::uuid
                          WHEN 'BalanceToppedUp' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                         ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                      WHERE b.tenant_id = t AND b.id = (ev.payload ->> 'entry_id')::uuid)
                          WHEN 'BookingDepositReceived' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                              WHERE al.tenant_id = t AND al.booking_deposit_id = (ev.payload ->> 'deposit_id')::uuid)
                          WHEN 'BookingDepositRefunded' THEN (ev.payload ->> 'deposit_id')::uuid WHEN 'RefundPaid' THEN (ev.payload ->> 'refund_id')::uuid
                          WHEN 'TreatmentFinished' THEN (ev.payload ->> 'execution_id')::uuid WHEN 'SessionRedeemed' THEN (ev.payload ->> 'session_id')::uuid
                          WHEN 'ProductHandedOver' THEN (ev.payload ->> 'dispensing_id')::uuid WHEN 'ReceivableCreated' THEN (ev.payload ->> 'receivable_id')::uuid
                          WHEN 'ReceivableWrittenOff' THEN (ev.payload ->> 'write_off_id')::uuid
                          WHEN 'ConsultationFeeCharged' THEN (SELECT f.id FROM public.consultation_fees f
                                                              WHERE f.tenant_id = t AND f.fee_line_id = (ev.payload ->> 'invoice_line_id')::uuid) END AS id
        FROM public.event_receipts er JOIN public.domain_events ev ON ev.tenant_id = er.tenant_id AND ev.id = er.event_id
       WHERE er.tenant_id = t AND er.consumer = 'ledger.posting' AND er.done_at IS NULL)
    -- the label of a reference: a payment's receipt number (of any day); any other document its id
    SELECT jsonb_build_object(
      'from', p_from, 'to', p_to, 'branch_id', p_branch, 'as_of', clock_timestamp(),
      'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM br b), '[]'::jsonb),
      'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', f.metric, 'ref', jsonb_build_object('kind', f.kind, 'id', f.id, 'label', f.label),
                                                           'day', f.day, 'branch_id', f.branch_id, 'amount', f.amount) ORDER BY f.day, f.metric, f.kind, f.id)
                           FROM facts f WHERE f.day BETWEEN p_from AND p_to AND f.amount <> 0 AND f.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      'postings', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', p.metric,
                                                              'ref', jsonb_build_object('kind', p.kind, 'id', p.id, 'label', coalesce((SELECT n.number FROM public.payments y JOIN public.receipts n ON n.tenant_id = y.tenant_id AND n.id = y.receipt_id WHERE y.tenant_id = t AND y.id = p.id), p.id::text)),
                                                              'entry_id', p.entry_id, 'business_day', p.business_date, 'period', p.period,
                                                              'original_period', p.original_period, 'branch_id', p.branch_id, 'amount', p.amount)
                                             ORDER BY p.business_date, p.metric, p.kind, p.id, p.entry_id)
                              FROM postg p WHERE p.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', x.event_id, 'event', x.event,
                                                             'ref', jsonb_build_object('kind', x.kind, 'id', x.id, 'label', coalesce((SELECT n.number FROM public.payments y JOIN public.receipts n ON n.tenant_id = y.tenant_id AND n.id = y.receipt_id WHERE y.tenant_id = t AND y.id = x.id), x.id::text)))
                                            ORDER BY x.event_id)
                             FROM pend x WHERE x.kind IS NOT NULL AND x.id IS NOT NULL), '[]'::jsonb),
      -- inter-branch clearing: the legs of the selected branches only (no other branch's amount is exposed) ...
      'clearing', coalesce((SELECT jsonb_agg(jsonb_build_object('day', c.business_date, 'branch_id', c.branch_id, 'amount', c.amount) ORDER BY c.business_date, c.branch_id)
                              FROM (SELECT j.business_date, j.branch_id, sum(j.debit - j.credit)::bigint AS amount FROM jl j
                                     WHERE j.account = 'inter_branch_clearing' GROUP BY 1, 2) c
                             WHERE c.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      -- ... and the tenant-wide net per day, which is what must be zero (R3 7adf39f6 F1). Only for a day the selected branches have a leg
      -- on, or a day that does not net to zero (a tenant-wide difference): a balanced day of other branches adds nothing to show.
      'clearing_net', coalesce((SELECT jsonb_agg(jsonb_build_object('day', n.business_date, 'amount', n.amount) ORDER BY n.business_date)
                                  FROM (SELECT j.business_date, sum(j.debit - j.credit)::bigint AS amount,
                                               bool_or(j.branch_id IN (SELECT b.id FROM br b)) AS shown
                                          FROM jl j WHERE j.account = 'inter_branch_clearing' GROUP BY 1) n
                                 WHERE n.shown OR n.amount <> 0), '[]'::jsonb),
      -- G-Q4 U1–U4 exception counts per branch (the 0124 hand-over rule; never valued on either side)
      'handover', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', h.branch_id, 'fractional', h.fractional, 'unlinked', h.unlinked) ORDER BY h.branch_id)
                              FROM (SELECT d.branch_id, count(*) FILTER (WHERE si.quantity <> trunc(si.quantity)) AS fractional,
                                           count(*) FILTER (WHERE si.quantity = trunc(si.quantity)) AS unlinked
                                      FROM public.dispensings d JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
                                     WHERE d.tenant_id = t AND d.state = 'handed' AND d.handed_at >= v_lo AND d.handed_at < v_hi AND d.branch_id IN (SELECT b.id FROM br b)
                                       AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
                                       AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                        WHERE l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id AND i.state = 'issued')
                                       AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state = 'posted')
                                       AND public.handover_open(d.tenant_id, d.id) -- 0270: as ledger_handover_exceptions since 0256
                                     GROUP BY d.branch_id) h), '[]'::jsonb),
      'unavailable', '[]'::jsonb));
END
$$;
