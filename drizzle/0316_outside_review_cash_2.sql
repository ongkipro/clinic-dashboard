-- 0316_outside_review_cash_2: r-cash
-- Money: REVIEW_REQUIRED. Expand-only: functions only, no table, no row changed. Repairs of the outside review of the cashier (REVIEW-r-cash.md of the working notes).
-- An imported deposit is linked to a booked or confirmed appointment only (rulebook 14): a hold that runs out would keep the money out of every list. Newest body before this: 0262.
CREATE OR REPLACE FUNCTION public.import_opening_deposit_match(p_deposit_id uuid, p_appointment_id uuid, p_check jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record;
  v_dp public.booking_deposits%ROWTYPE;
  v_ap public.appointments%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner', 'manager', 'fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role cannot match opening deposit' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_dp FROM public.booking_deposits
   WHERE tenant_id = a.tenant_id AND id = p_deposit_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: booking deposit not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.branch_id IS NOT NULL AND v_dp.branch_id IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: branch scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF NOT v_dp.is_opening OR v_dp.state <> 'held' OR v_dp.appointment_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: opening deposit is already matched or decided' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_ap FROM public.appointments
   WHERE tenant_id = a.tenant_id AND id = p_appointment_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_ap.branch_id IS DISTINCT FROM v_dp.branch_id
     OR public.patient_canonical(v_ap.tenant_id, v_ap.patient_id) IS DISTINCT FROM public.patient_canonical(v_dp.tenant_id, v_dp.patient_id)
     OR v_ap.state NOT IN ('booked', 'confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment does not match opening deposit scope' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = a.tenant_id AND o.appointment_id = v_ap.id) THEN -- one DP per appointment
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the appointment already has a deposit' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.catalog_versions cv
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE cv.tenant_id = a.tenant_id AND cv.id = v_ap.catalog_version_id AND cv.state = 'active' AND ci.kind = 'service'
  ) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version required' USING ERRCODE = 'P0002';
  END IF;

  -- P07 (rulebook 14): front office links only what matches the old list in name, phone and amount; otherwise the owner or the branch manager
  IF a.role = 'fo_cashier' THEN
    IF jsonb_typeof(p_check) IS DISTINCT FROM 'object' OR p_check - 'name' - 'phone' - 'amount' <> '{}'::jsonb OR length(btrim(coalesce(p_check ->> 'name', ''))) < 2
       OR public.patient_phone_norm(p_check ->> 'phone') IS NULL OR coalesce(p_check ->> 'amount', '') !~ '^[1-9][0-9]{0,11}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: match_details' USING ERRCODE = '22023';
    END IF;
    IF (p_check ->> 'amount')::bigint <> v_dp.amount OR NOT EXISTS (
         SELECT 1 FROM public.patients pt JOIN public.contact_points cp ON cp.tenant_id = pt.tenant_id AND cp.patient_id = pt.id AND cp.kind = 'phone' AND cp.value = public.patient_phone_norm(p_check ->> 'phone')
          WHERE pt.tenant_id = v_dp.tenant_id AND pt.id = ANY (public.patient_cluster(v_dp.tenant_id, public.patient_canonical(v_dp.tenant_id, v_dp.patient_id)))
            AND lower(regexp_replace(btrim(pt.full_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_check ->> 'name'), '\s+', ' ', 'g'))) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: match_manager' USING ERRCODE = '42501';
    END IF;
  END IF;
  UPDATE public.booking_deposits
     SET appointment_id = v_ap.id,
         catalog_version_id = v_ap.catalog_version_id
   WHERE tenant_id = a.tenant_id AND id = v_dp.id;

  PERFORM public.audit_append('settings_change', 'booking_deposit', v_dp.id, 'success', 'opening_deposit_matched');
  RETURN jsonb_build_object(
    'depositId', v_dp.id,
    'appointmentId', v_ap.id,
    'catalogVersionId', v_ap.catalog_version_id
  );
END
$function$;--> statement-breakpoint
-- The page offers the appointments the link accepts. Newest body before this: 0188.
CREATE OR REPLACE FUNCTION public.import_opening_deposit_options(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role IS NULL OR a.role NOT IN ('owner','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role cannot match opening deposit' USING ERRCODE = '42501';
  END IF;
  IF a.role <> 'owner' AND a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an active branch is needed' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'amount', d.amount, 'received_at', d.received_at,
      'appointments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'service', cv.name) ORDER BY ap.starts_at, ap.id)
           FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
           JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
          WHERE ap.tenant_id = d.tenant_id AND ap.branch_id = d.branch_id AND ap.state IN ('booked','confirmed') AND cv.state = 'active'
            AND public.patient_canonical(ap.tenant_id, ap.patient_id) = public.patient_canonical(a.tenant_id, p_patient)
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = ap.tenant_id AND o.appointment_id = ap.id)), '[]'::jsonb)) ORDER BY d.received_at, d.id)
    FROM public.booking_deposits d
   WHERE d.tenant_id = a.tenant_id AND d.is_opening AND d.state = 'held' AND d.appointment_id IS NULL AND (a.branch_id IS NULL OR d.branch_id = a.branch_id)
     AND public.patient_canonical(d.tenant_id, d.patient_id) = public.patient_canonical(a.tenant_id, p_patient)), '[]'::jsonb);
END
$function$;--> statement-breakpoint
-- An imported deposit is not paid out by one person: it goes to the balance, and money follows the balance pay-out with its approval (rulebook 14). Newest body before this: 0262.
CREATE OR REPLACE FUNCTION public.deposit_refund_clinic(p_key text, p_deposit uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_actor();
  d public.booking_deposits;
  ap public.appointments;
BEGIN
  -- Roles: kasir_actor (owner, manager, FO/cashier, finance) and appointment_open below (no finance), narrowed by the
  -- clinic_cause check below to owner and manager (HYG-AUDIT-22 review M1, DEC-146).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'reason' - 'details' - 'cause' <> '{}'::jsonb OR coalesce(p ->> 'cause', 'clinic') NOT IN ('clinic','doctor') OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer')
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'bank' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') x WHERE jsonb_typeof(x.value) <> 'string' OR length(x.value #>> '{}') NOT BETWEEN 1 AND 60))
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-22 review M1 (DEC-146, revisable): a clinic-caused cash refund is the owner's or a branch manager's (before: also
  -- FO/cashier), checked before any row is read.
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit;
  IF d.id IS NULL OR a.branch_id IS NOT NULL AND d.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  -- A replay of the same key is answered by the command layer (runCommand) before this runs; a second refund is a conflict.
  ap := public.appointment_open(d.appointment_id);
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit FOR UPDATE;
  IF d.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_decided' USING ERRCODE = '55000';
  END IF;
  -- P05 (rulebook 28): back the way it came. A DP paid from the balance goes back there (Batalkan oleh klinik moves it).
  IF d.method = 'balance' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
  END IF;
  IF d.is_opening THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: opening_to_balance' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'method' = 'cash' AND d.method <> 'cash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_paid_in_cash' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'method' = 'edc' AND d.method <> 'edc' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_paid_by_card' USING ERRCODE = '55000';
  END IF;
  IF ap.state IN ('booked','confirmed') THEN
    PERFORM public.appointment_release(ap);
    UPDATE public.appointments SET state = 'cancelled', cancel_cause = coalesce(p ->> 'cause', 'clinic'), state_reason = btrim(p ->> 'reason'), state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
     WHERE tenant_id = ap.tenant_id AND id = ap.id;
    PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_cancelled_clinic', '{}'::jsonb);
  ELSIF ap.state <> 'cancelled' AND NOT EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN -- P07: or the patient still chooses (stopped, moved)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  PERFORM public.deposit_decide(d, 'refunded', 'clinic_refund', a.staff_id, a.role, p ->> 'method', p -> 'details');
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'booking_deposit_refunded');
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause'); -- review M1: the cause, on the appointment (state_reason above when it cancels here)
  RETURN jsonb_build_object('deposit_id', d.id, 'state', 'refunded');
END
$function$;--> statement-breakpoint
-- A treatment whose refund is waiting is not repeated for free by the manager alone. Newest body before this: 0259.
CREATE OR REPLACE FUNCTION public.touch_up_first(p_tenant uuid, p_line uuid, p_original uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.invoice_lines l JOIN public.invoice_lines o ON o.tenant_id = l.tenant_id AND o.id = p_original
      JOIN public.invoices oi ON oi.tenant_id = o.tenant_id AND oi.id = o.invoice_id AND oi.state = 'issued'
      JOIN public.catalog_items ci ON ci.tenant_id = o.tenant_id AND ci.id = o.item_id AND ci.kind = 'service'
     WHERE l.tenant_id = p_tenant AND l.id = p_line AND l.unit_price * l.quantity <= o.line_total - o.cancelled_amount - o.moved_to_balance
       AND public.kasir_line_paid(o.tenant_id, o.id) > 0)
   AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = p_original AND (r.kind = 'goodwill' AND r.state <> 'failed' OR r.state IN ('requested','approved')))
   AND NOT EXISTS (SELECT 1 FROM public.line_discount_reasons d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
                     JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                    WHERE d.tenant_id = p_tenant AND d.original_line_id = p_original AND d.invoice_line_id <> p_line AND l.discount > 0 AND i.state = 'issued')
$function$;--> statement-breakpoint
-- A treatment whose money went back in full may be marked as linked care: the check asked for that refund and then refused it. Newest body before this: 0259.
CREATE OR REPLACE FUNCTION public.free_care_mark(p_key text, p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  f public.visit_free_items;
  v_item uuid;
  v_complaint uuid;
  v_incident uuid;
  v_cluster uuid[];
  v_id uuid;
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
BEGIN
  IF a.role NOT IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor or a nurse marks free care' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'plan_item_id' - 'complaint_id' - 'incident_id' <> '{}'::jsonb OR coalesce(p ->> 'plan_item_id', '') !~ c_uuid
     OR (p ? 'complaint_id') = (p ? 'incident_id') OR coalesce(p ->> 'complaint_id', p ->> 'incident_id', '') !~ c_uuid OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: free_care' USING ERRCODE = '22023';
  END IF;
  v_item := (p ->> 'plan_item_id')::uuid;
  SELECT * INTO f FROM public.visit_free_items x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF f.id IS NOT NULL THEN
    IF f.visit_id <> v.id OR f.plan_item_id <> v_item THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: free care with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN f.id;
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans tp ON tp.tenant_id = t.tenant_id AND tp.id = t.plan_id
                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
                  WHERE t.tenant_id = v.tenant_id AND t.id = v_item AND t.removed_at IS NULL AND public.patient_canonical(tp.tenant_id, tp.patient_id) = public.patient_canonical(v.tenant_id, v.patient_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  v_cluster := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  SELECT c.id INTO v_complaint FROM public.complaint_tasks c WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.id = (p ->> 'complaint_id')::uuid
     AND c.kind = 'klinis' AND c.patient_id = ANY (v_cluster);
  SELECT c.id INTO v_incident FROM public.clinical_incidents c WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.id = (p ->> 'incident_id')::uuid
     AND c.patient_id = ANY (v_cluster);
  IF v_complaint IS NULL AND v_incident IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = v_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_started' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_free_items x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = v_item AND x.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_free' USING ERRCODE = '55000';
  END IF;
  -- billed on this visit, or paid earlier: the money goes back first, by a refund
  IF EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = v.tenant_id AND NOT public.line_undone(l)
               AND (l.id = (public.treatment_own_line(v.tenant_id, v.id, v_item)).id
                    OR NOT public.addition_of_visit(v.tenant_id, v.id, v_item)
                       AND l.id = ANY ((public.treatment_visit_units(v.tenant_id, v.id, ARRAY[public.treatment_billed_service(v.tenant_id, v_item)])).lines))) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_billed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_session_cover(v.tenant_id, v.id) c WHERE c.plan_item_id = v_item AND c.session_id IS NOT NULL)
     OR (public.package_covering_session(v.tenant_id, v.id, v_item)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_reserved' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.visit_free_items (tenant_id, branch_id, visit_id, plan_item_id, complaint_id, incident_id, value, command_key, marked_by, marked_as)
  VALUES (v.tenant_id, v.branch_id, v.id, v_item, v_complaint, v_incident,
          (public.catalog_branch_price(public.treatment_billed_service(v.tenant_id, v_item), v.branch_id, clock_timestamp()) * public.treatment_item_units(v.tenant_id, v.id, v_item))::bigint, p_key, a.staff_id, a.role)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'free_care_marked');
  RETURN v_id;
END
$function$;
