-- 0390_clinic_cause_repairs: q-day
-- Repairs of the outside review of 0325 and 0347 (REVIEW-q-day.md). Money: REVIEW_REQUIRED (R3).
-- 1. The clinic is the cause (0325): also when the performer lost the branch or the role before the appointment and left the clinic after it; the DP waits for
--    the patient's choice too when the booking is closed as came and not served; "no time left today" does not close such a booking.
-- 2. Assistant (0347): who the record names as performer keeps the amount of the assistant until the performer's commission really moves; the simulator pays
--    one person once.
-- Expand only: five replaced bodies.
-- appointment_clinic_cause: 0325_clinic_cause_rules.sql body; who left the clinic after the appointment had to have the role and the branch until then
CREATE OR REPLACE FUNCTION public.appointment_clinic_cause(ap public.appointments, p_no_show boolean, p_paid_at timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN NOT public.appointment_staffed(ap, NULL, NULL)
         AND NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                                    JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id JOIN public.staff_branches sb ON sb.tenant_id = r.tenant_id AND sb.staff_role_id = r.id AND sb.branch_id = ap.branch_id
                          WHERE s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id AND m.effective_from <= clock_timestamp() AND m.effective_to <= clock_timestamp()
                            -- the roles appointment_staffed asks for
                            AND r.role = ANY (coalesce((SELECT array_agg(DISTINCT x.role) FROM public.service_staff_eligibility e
                                  CROSS JOIN LATERAL unnest(CASE WHEN e.role IS NOT NULL THEN ARRAY[e.role] WHEN e.staff_id = ap.performer_staff_id THEN ARRAY['doctor','nurse','therapist'] ELSE '{}' END) x(role)
                                 WHERE e.tenant_id = ap.tenant_id AND e.version_id = ap.catalog_version_id AND e.mode IN ('performs','supervised')), ARRAY['doctor','nurse','therapist']))
                            AND m.effective_to >= public.appointment_expected(ap) + (ap.ends_at - ap.starts_at)) THEN 'left'
    WHEN EXISTS (SELECT 1 FROM public.staff_leave l JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
                  WHERE l.tenant_id = ap.tenant_id AND l.staff_id = ap.performer_staff_id AND l.cancelled_at IS NULL AND (l.branch_id = ap.branch_id OR l.kind = 'sick')
                    AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN l.from_date AND l.to_date) THEN 'away'
    WHEN NOT p_no_show AND EXISTS (SELECT 1 FROM public.domain_events e WHERE e.tenant_id = ap.tenant_id AND e.aggregate_id = ap.id AND e.type = 'AppointmentStaffReplaced'
                                      AND e.occurred_at > coalesce(p_paid_at, '-infinity')) THEN 'replaced' END
$$;--> statement-breakpoint
-- deposit_visited: 0325_clinic_cause_rules.sql body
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
  v_cause text;
  v_wait boolean;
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
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  v_cause := CASE WHEN d.id IS NOT NULL THEN public.appointment_clinic_cause(ap, false, d.received_at) END;
  v_wait := v_cause IS NOT NULL AND NOT d.is_opening AND d.method <> 'balance'; -- question 52: the patient chooses, balance or money; no no-show of hers
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = CASE WHEN v_keep OR v_wait THEN 'cancelled' ELSE 'no_show' END, cancel_cause = CASE WHEN v_wait THEN 'clinic' END, state_reason = CASE WHEN v_keep OR v_wait THEN 'Pasien datang, layanan tidak dilakukan' END,
         state_changed_at = clock_timestamp(), state_changed_by = v_staff
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  IF v_wait THEN
    PERFORM public.deposit_clinic_cause(d, 'clinic', left(concat_ws('. ', public.appointment_cause_text(v_cause), v_note), 500), NULL, v_staff, v_role);
    PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause');
  ELSIF d.id IS NOT NULL THEN
    v_keep := v_keep OR d.is_opening OR NOT d.forfeits OR v_cause IS NOT NULL; -- question 52
    PERFORM public.deposit_decide(d, CASE WHEN v_keep THEN 'moved_to_balance' ELSE 'forfeited' END, CASE WHEN v_keep THEN 'visited_not_served' ELSE 'no_show' END, v_staff, v_role, NULL, NULL, v_note);
    PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', CASE WHEN v_keep THEN 'deposit_to_balance' ELSE 'deposit_forfeited_by_manager' END);
  END IF;
  IF p ->> 'outcome' = 'balance' OR v_wait THEN
    PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_visited_not_served', '{}'::jsonb);
  ELSE
    PERFORM public.appointment_changed(ap, 'AppointmentNoShow', 'appointment_no_show', '{}'::jsonb);
  END IF;
  RETURN jsonb_build_object('appointment_id', ap.id, 'deposit', CASE WHEN d.id IS NULL THEN 'none' WHEN v_wait THEN 'waiting' WHEN v_keep THEN 'moved_to_balance' ELSE 'forfeited' END);
END
$$;--> statement-breakpoint
-- appointment_no_room: 0325_clinic_cause_rules.sql body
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
  -- the performer is not there, so no time is found for that reason: not her lateness. Batalkan and Ubah Jadwal let the DP wait for her choice (0325)
  IF NOT d.is_opening AND d.method <> 'balance' AND public.appointment_clinic_cause(ap, false, d.received_at) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: clinic_cause' USING ERRCODE = '55000';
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
-- commission_assistant_of: 0347_assistant_commission.sql body; only who earns as the performer. A correction of the record alone moves no money: until the
-- performer's commission is moved (or when that is refused) the assistant keeps the amount, so another entry of the same treatment changes nothing.
CREATE OR REPLACE FUNCTION public.commission_assistant_of(p_tenant uuid, p_execution uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id FROM (SELECT public.treatment_assistant_of(p_tenant, p_execution) AS id) x
   WHERE x.id IS DISTINCT FROM public.commission_performer_of(p_tenant, p_execution)
$$;--> statement-breakpoint
-- commission_rule_simulate: 0347_assistant_commission.sql body
CREATE OR REPLACE FUNCTION public.commission_rule_simulate(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_reader();
  v_item uuid;
  v_version uuid;
  v_price bigint;
  v_qty integer;
  v_at timestamptz;
  v_base bigint;
  v_cat text;
  v_tax text;
  v_out jsonb := '[]'::jsonb;
  t record;
  v_rule uuid;
  rv public.commission_rule_versions;
  v_asked bigint := 0;
  v_ask bigint;
  v_sales bigint := 0;
  v_amount bigint;
BEGIN
  IF a.role NOT IN ('owner','finance','manager','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not simulate commission' USING ERRCODE = '42501';
  END IF;
  BEGIN
    v_item := (p ->> 'item_id')::uuid;
    v_price := (p ->> 'price')::bigint;
    v_qty := coalesce((p ->> 'quantity')::integer, 1);
    v_at := coalesce((p ->> 'at')::timestamptz, clock_timestamp());
  EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: simulation' USING ERRCODE = '22023';
  END;
  IF v_item IS NULL OR v_price IS NULL OR v_price NOT BETWEEN 1 AND 1000000000000 OR v_qty NOT BETWEEN 1 AND 10000 OR v_price * v_qty > 1000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: simulation' USING ERRCODE = '22023';
  END IF;
  SELECT cv.id, cv.category, cv.tax_category INTO v_version, v_cat, v_tax FROM public.catalog_versions cv
   WHERE cv.tenant_id = a.tenant_id AND cv.item_id = v_item AND cv.state = 'active' ORDER BY cv.version DESC LIMIT 1;
  IF v_version IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  v_base := (public.tax_vat_split(v_price * v_qty, v_tax, coalesce(public.tax_pkp_at(a.tenant_id, v_at, NULL), false))).base;
  FOR t IN SELECT x.type, (p ->> x.k)::uuid AS staff FROM (VALUES (1, 'closing_bc', 'closing_bc_staff_id'), (2, 'guiding_bc', 'guiding_bc_staff_id'),
                                                              (3, 'new_patient', 'registrar_staff_id'), (4, 'performer', 'performer_staff_id'), (5, 'assistant', 'assistant_staff_id')) x(n, type, k)
            WHERE p ? x.k ORDER BY x.n LOOP
    IF a.role = 'manager' AND t.staff IS NOT NULL AND NOT public.staff_manager_visible(t.staff) THEN -- 0304
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
    CONTINUE WHEN t.type = 'assistant' AND t.staff = (p ->> 'performer_staff_id')::uuid; -- nobody earns twice for one treatment (commission_assistant_of)
    CONTINUE WHEN NOT t.type = ANY (public.commission_item_scopes(a.tenant_id, v_version));
    v_rule := public.commission_rule_at(a.tenant_id, t.type, t.staff, public.commission_staff_role(a.tenant_id, t.staff, t.type), v_item, v_cat, v_cat IS NOT DISTINCT FROM 'consultation', v_at); -- 0304
    SELECT * INTO rv FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = v_rule;
    IF t.type = 'guiding_bc' AND public.commission_left_at(a.tenant_id, t.staff, v_at) THEN -- 0304: as commission_invoice_issued
      rv := NULL; v_rule := NULL;
    END IF;
    IF rv.id IS NULL OR public.commission_staff_role(a.tenant_id, t.staff, t.type) IS NULL THEN
      v_ask := 0; v_amount := 0;
    ELSIF t.type = 'performer' THEN
      v_ask := CASE rv.kind WHEN 'fixed' THEN rv.fixed_amount ELSE (round(v_base::numeric / v_qty)::bigint * rv.basis_points + 5000) / 10000 END;
      v_amount := public.commission_performer_amount(a.tenant_id, rv.id, round(v_base::numeric / v_qty)::bigint, v_sales, v_base);
      v_asked := v_asked + v_ask * v_qty;
    ELSIF t.type = 'assistant' THEN
      v_ask := rv.fixed_amount;
      v_amount := least(v_ask, round(v_base::numeric / v_qty)::bigint);
      v_asked := v_asked + v_ask * v_qty;
    ELSE
      v_ask := CASE rv.kind WHEN 'fixed' THEN rv.fixed_amount * v_qty ELSE (v_base * rv.basis_points + 5000) / 10000 END;
      v_amount := least(v_ask, v_base);
      v_sales := v_sales + v_amount;
      v_asked := v_asked + v_ask;
    END IF;
    v_out := v_out || jsonb_build_object('type', t.type, 'staff_id', t.staff, 'rule_version_id', v_rule,
      'kind', rv.kind, 'basis_points', rv.basis_points, 'fixed_amount', rv.fixed_amount, 'pays', rv.id IS NOT NULL AND public.commission_staff_role(a.tenant_id, t.staff, t.type) IS NOT NULL AND public.commission_kind_pays(t.type, rv.kind), 'amount', v_amount);
  END LOOP;
  RETURN jsonb_build_object('basis', v_base, 'quantity', v_qty, 'contributions', v_out, 'over', v_asked > v_base);
END
$function$;
