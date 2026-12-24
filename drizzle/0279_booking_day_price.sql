-- booking_day_price: b-cash-5 (P09, rulebook DEPOSIT-13 and BILLING-PRICE-CHANGE). REVIEW_REQUIRED (money).
-- A patient pays for the booked service the lower of the price on the day she booked and the price on the day of the visit, read from the price history: no
-- discount, no approval. A move by the clinic keeps the booking day; a move by the patient starts a new one (the day she agreed to the new date). An
-- appointment whose service has a newer version can be moved again and then uses the present version. Bills already made are never recalculated.

-- The price of an item at a branch at a moment, as it was in force then: the branch price, else the normal price of the version active then.
CREATE FUNCTION public.catalog_branch_price_then(p_tenant uuid, p_item uuid, p_branch uuid, p_at timestamptz) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT bp.price FROM public.branch_prices bp
                    WHERE bp.tenant_id = p_tenant AND bp.branch_id = p_branch AND bp.item_id = p_item AND bp.state = 'active' AND bp.effective_from <= p_at
                    ORDER BY bp.effective_from DESC LIMIT 1),
                  (SELECT v.normal_price FROM public.catalog_versions v
                    WHERE v.tenant_id = p_tenant AND v.item_id = p_item AND v.state IN ('active','superseded') AND coalesce(v.decided_at, v.created_at) <= p_at
                    ORDER BY coalesce(v.decided_at, v.created_at) DESC, v.version DESC LIMIT 1))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_branch_price_then(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- The day whose price an appointment keeps: when it was made, or when the first of a row of moves by the clinic was made (state_reason of a moved booking is
-- written only by appointment_reschedule_clinic). A move by the patient is a new booking day.
CREATE FUNCTION public.appointment_price_day(ap public.appointments) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE w AS (
    SELECT ap.id, ap.created_at
    UNION ALL
    SELECT o.id, o.created_at FROM w JOIN public.appointments o ON o.tenant_id = ap.tenant_id AND o.branch_id = ap.branch_id AND o.rescheduled_to = w.id AND o.state_reason IS NOT NULL
  )
  SELECT min(w.created_at) FROM w
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_price_day(public.appointments) FROM PUBLIC;--> statement-breakpoint
-- What the booked service of a visit costs: never more than on the booking day. Any other item, and a visit without a booking: the price given.
CREATE FUNCTION public.visit_item_price(p_tenant uuid, p_visit uuid, p_item uuid, p_now bigint) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT least(p_now, public.catalog_branch_price_then(ap.tenant_id, p_item, ap.branch_id, public.appointment_price_day(ap)))
                     FROM public.visits v JOIN public.appointments ap ON ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id
                     JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id AND cv.item_id = p_item
                    WHERE v.tenant_id = p_tenant AND v.id = p_visit AND p_now IS NOT NULL), p_now)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_item_price(uuid, uuid, uuid, bigint) FROM PUBLIC;--> statement-breakpoint
-- invoice_line_snapshot: 0259 body, the booked service at the lower of two days
CREATE OR REPLACE FUNCTION public.invoice_line_snapshot(p_invoice invoices, p_item uuid, p_quantity integer, p_discount bigint, p_at timestamp with time zone, p_plan_item uuid, p_substitution uuid, p_role text, p_promo promo_code_versions, p_why text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v public.catalog_versions;
  v_price bigint;
  v_total bigint;
  v_pkp boolean;
  v_split record;
  v_id uuid;
  u public.package_substitutions;
  v_kind text;
  v_approval uuid;
  v_disc bigint := p_discount;
BEGIN
  IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  SELECT x.* INTO v FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
   WHERE x.tenant_id = p_invoice.tenant_id AND x.item_id = p_item AND x.state = 'active' AND i.kind <> 'material';
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  v_price := public.visit_item_price(p_invoice.tenant_id, p_invoice.visit_id, p_item, public.catalog_branch_price(p_item, p_invoice.branch_id, p_at)); -- P09
  -- T-076 (r2 F3): a substitution difference line is priced at the approved difference (never from the request).
  IF p_substitution IS NOT NULL THEN
    SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = p_invoice.tenant_id AND x.id = p_substitution;
    IF u.id IS NULL OR u.state <> 'approved' OR u.difference <= 0 OR u.new_service_item_id <> p_item OR p_quantity <> 1 OR p_discount <> 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution_line' USING ERRCODE = '22023';
    END IF;
    v_price := u.difference;
  END IF;
  IF v_price IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_discount IS NULL OR p_discount < 0 OR p_discount > v_price * p_quantity THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
  END IF;
  -- T-081 (PR-77, BILL-28): a promo line is pre-approved — its version's discount, kind 'promo', no manual limit, no approval.
  -- One discount per line (r1 P2-7): at least 1, and below the gross on a package line (packages_check price ≥ 1).
  IF p_promo.id IS NOT NULL THEN
    IF p_discount <> 0 OR p_substitution IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_and_discount' USING ERRCODE = '22023';
    END IF;
    v_disc := public.promo_discount(p_promo, v_price * p_quantity);
    IF v_disc IS NULL OR v_disc < 1 OR v_disc >= v_price * p_quantity
       AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
    END IF;
    v_kind := 'promo';
  END IF;
  -- T-080 (PR-72): within the role's SET-12 limit the discount applies now; over it, the line waits at full price for an
  -- approval of the requested amount (the approval's subject is the line id generated here).
  IF p_discount > 0 THEN
    IF p_discount = v_price * p_quantity AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
    END IF;
    v_kind := 'manual';
    v_id := public.uuid_generate_v7();
    -- P06: the whole price is never given within a limit; only the owner gives it at once
    IF p_role <> 'owner' AND p_discount = v_price * p_quantity OR NOT public.discount_within_limit(p_role, v_price * p_quantity, p_discount, p_at) THEN
      v_disc := 0;  -- the approval is requested after every check and the VAT gate lock (r1 P2-5b)
    END IF;
  END IF;
  v_total := v_price * p_quantity - v_disc;
  v_pkp := public.tax_pkp_at(p_invoice.tenant_id, p_at, p_invoice.branch_id);
  IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
    PERFORM public.feature_gate_lock('vat_on_invoices');
    IF NOT public.feature_gate_open('vat_on_invoices') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF v_kind = 'manual' AND v_disc = 0 THEN
    v_approval := public.approval_request('manual_discount', 'invoice_line', v_id, p_why, p_invoice.branch_id, p_discount);
  END IF;
  SELECT * INTO v_split FROM public.tax_vat_split(v_total, v.tax_category, v_pkp);
  PERFORM public.catalog_version_reference(v.id);
  INSERT INTO public.invoice_lines (id, tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, discount, line_total,
                                    tax_category, tax_basis, vat_base, vat_amount, plan_item_id, substitution_id, discount_kind, discount_approval_id)
  VALUES (coalesce(v_id, public.uuid_generate_v7()), p_invoice.tenant_id, p_invoice.branch_id, p_invoice.id, p_item, v.id, p_quantity, v_price, v_disc, v_total,
          v.tax_category, v.tax_basis, v_split.base, v_split.vat, p_plan_item, p_substitution, v_kind, v_approval)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
-- kasir_visit_lines: 0259 body with the price of the bill, and that of today beside it
CREATE OR REPLACE FUNCTION public.kasir_visit_lines(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  -- each row's id for a product a line can link exactly (integer quantity), and whether a live line bills it, in the row order of 'lines'
  RETURN jsonb_build_object('visit_id', v.id, 'branch_id', v.branch_id, 'closed', v.closed_at IS NOT NULL,
      'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, a.role = 'auditor'),
      -- the live bill of the choice itself, however old; never the consultation fee, an addition or a substitution
      'issued', (SELECT public.kasir_invoice_row(i, a.role = 'auditor') FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                    AND public.invoice_is_choice(i.tenant_id, i.id) ORDER BY i.issued_at, i.id LIMIT 1),
      'later', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, a.role = 'auditor') ORDER BY i.issued_at, i.id)
                           FROM (SELECT x.*, row_number() OVER (PARTITION BY public.invoice_is_choice(x.tenant_id, x.id) ORDER BY x.issued_at, x.id) AS n, public.invoice_is_choice(x.tenant_id, x.id) AS choice
                                   FROM public.invoices x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.state = 'issued' AND public.invoice_is_ordinary(x.tenant_id, x.id)) y
                           JOIN public.invoices i ON i.tenant_id = y.tenant_id AND i.id = y.id
                          WHERE NOT y.choice OR y.n > 1), '[]'::jsonb),
      'products', public.visit_products_json(v.tenant_id, v.id),
      'rebill', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'units', x.n, 'price', public.visit_item_price(v.tenant_id, v.id, x.item_id, public.catalog_branch_price(x.item_id, v.branch_id, clock_timestamp())),
                                   'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = x.item_id
                                             ORDER BY (cv.state = 'active') DESC, cv.version DESC LIMIT 1)) ORDER BY x.item_id)
                            FROM (SELECT y.item_id, CASE y.kind WHEN 'product' THEN public.visit_rebill_product_units(v.tenant_id, v.id, y.item_id) ELSE public.visit_rebill_units(v.tenant_id, v.id, y.item_id) END AS n
                                    FROM (SELECT DISTINCT l.item_id, ci.kind FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind IN ('service','product')
                                           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND l.dispensing_id IS NULL AND public.line_undone(l)) y) x
                           WHERE x.n > 0), '[]'::jsonb),
      'stopped', coalesce((SELECT jsonb_agg(jsonb_build_object('invoice_id', l.invoice_id, 'name', public.pharmacy_item_name(d.tenant_id, d.stock_item_id) ->> 'name',
                                    'paid', public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance) ORDER BY d.cancelled_at, d.id)
                             FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id
                              AND l.id = public.dispensing_exact_line(d) AND l.line_total - l.cancelled_amount - l.moved_to_balance > 0
                            WHERE d.tenant_id = v.tenant_id AND d.visit_id = v.id AND d.state = 'cancelled'), '[]'::jsonb),
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', cv.item_id, 'name', cv.name, 'kind', si.kind, 'quantity', ceil(si.quantity)::integer,
                                   'price', public.visit_item_price(v.tenant_id, v.id, cv.item_id, public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp())),
                                   'price_today', public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp()),
                                   'selection_item_id', CASE WHEN si.kind = 'product' AND si.quantity = trunc(si.quantity) THEN si.id END,
                                   'billed', EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                                                      WHERE il.tenant_id = si.tenant_id AND il.selection_item_id = si.id AND x.state = 'issued'),
                                   'session', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id AND c.session_id IS NOT NULL),
                                   'free', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id AND c.session_id IS NULL),
                                   'dropped', public.selection_item_dropped(si)) ORDER BY si.id)
                           FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                          WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- appointment_reschedule: 0093 body with the present version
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
              AND public.appointment_live(o) AND o.starts_at < v_end AND p_start < o.ends_at) THEN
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
-- appointment_detail: 0277 body with the version a move would use and the price before and after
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
                                 WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active))), '[]'::jsonb),
             'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.label) ORDER BY x.label)
                                    FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active))), '[]'::jsonb),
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
$$;
