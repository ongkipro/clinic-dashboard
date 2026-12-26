-- 0593_one_clinic_name: rsettings (AU-people-settings-8).
-- One clinic name for people: the name of Pengaturan > Klinik (SET-1), else the name on the site, else the PT. Patients read it on receipts, letters, plan sheets, routines, labels
-- and in messages; the PT stands small below it. On a receipt that is also a tax invoice (PKP), and on agreements, orders and staff slips, the PT stays the first name.
-- Bodies below are the newest ones with that one source; receipts already written keep their text.
CREATE FUNCTION public.clinic_brand(p_tenant uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(nullif(btrim(public.followup_setting(p_tenant, 'SET-1', clock_timestamp()) ->> 'nama'), ''),
    (SELECT nullif(btrim(s.brand_name), '') FROM public.public_sites s WHERE s.tenant_id = p_tenant), (SELECT t.legal_name FROM public.tenants t WHERE t.id = p_tenant))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_brand(uuid) FROM PUBLIC;--> statement-breakpoint
-- The PT, where it reads differently from the name above it. Internal.
CREATE FUNCTION public.clinic_legal_below(p_tenant uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif((SELECT t.legal_name FROM public.tenants t WHERE t.id = p_tenant), public.clinic_brand(p_tenant))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_legal_below(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.clinic_names() RETURNS TABLE (brand text, legal text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.clinic_brand(t.id), t.legal_name FROM public.tenants t WHERE t.id = public.app_tenant_id() AND public.app_staff_id() IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_names() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinic_names() TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_top_up_do(p_key text, p_patient uuid, p_branch uuid, p jsonb, p_words text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  -- The branch: a branch role's own; else the named one, the active one, or the tenant's first by name (r-impl F1).
  v_branch uuid := coalesce(a.branch_id, p_branch, NULLIF(current_setting('app.active_branch_id', true), '')::uuid,
                            (SELECT x.id FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.name, x.id LIMIT 1));
  v_patient uuid;
  v_at timestamptz := clock_timestamp();
  v_amount bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_id uuid;
  b public.branches;
  v_body text;
  v_con text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','qris_manual','paylater') OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                   OR (p ->> 'cash_tendered')::bigint < (p ->> 'amount')::bigint)
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer','qris_manual','paylater') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' - 'provider' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: top_up' USING ERRCODE = '22023';
  END IF;
  IF public.tender_refusal(p ->> 'method', p -> 'details') IS NOT NULL THEN -- q-market-3
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_refusal(p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  IF public.tender_reference_refusal(a.tenant_id, p ->> 'method', p -> 'details') IS NOT NULL THEN -- u-close-money
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_reference_refusal(a.tenant_id, p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  IF NOT public.kasir_method_enabled(p ->> 'method', v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = v_branch;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT public.patient_canonical(x.tenant_id, x.id) INTO v_patient FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  v_number := public.kasir_next_number(a.tenant_id, b.id, 'KW');
  v_body := public.clinic_brand(a.tenant_id) || coalesce(E'\n' || public.clinic_legal_below(a.tenant_id), '') || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || E'\n\n' || coalesce(p_words, 'Isi Saldo  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.'))
            || E'\n\nSubtotal Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', p -> 'details') WHEN 'qris_manual' THEN 'QRIS (Ref ' || (p #>> '{details,reference}') || ')' WHEN 'paylater' THEN public.tender_words('paylater', p -> 'details') ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (a.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.balance_top_ups (tenant_id, branch_id, patient_id, receipt_id, amount, command_key, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_patient, v_receipt, v_amount, p_key, a.staff_id, a.role, v_at)
  RETURNING id INTO v_id;
  BEGIN
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_receipt, 1, NULL, v_patient, p ->> 'method', v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  EXCEPTION WHEN unique_violation THEN -- a race on the reference
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    ELSIF v_con = 'payments_paylater_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, top_up_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (a.tenant_id, b.id, v_pay, v_id, v_amount, 0, p ->> 'method', 'production', false);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'top_up_id', v_id));
  PERFORM public.balance_post(a.tenant_id, v_patient, b.id, 'top_up', v_amount, jsonb_build_object('source_kind', 'balance_top_up', 'source_id', v_id),
                              'top_up:' || v_id::text, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'receipt', v_receipt, 'success', 'balance_topped_up');
  RETURN jsonb_build_object('receipt_id', v_receipt, 'number', v_number, 'top_up_id', v_id, 'change',
                            CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.deposit_receive(p_key text, p_appointment uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  ap public.appointments;
  v public.catalog_versions;
  b public.branches;
  s record;
  v_at timestamptz;
  v_pkp boolean;
  v_split record;
  v_amount bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_id uuid;
  v_patient uuid;
  v_body text;
  tb public.appointment_deposit_terms;
  v_cutoff smallint;
  v_forfeits boolean;
  v_terms text;
  v_con text;
BEGIN
  -- Roles: kasir_actor admits owner, manager, FO/cashier and finance only (mutation run 1: a second check here was redundant).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','qris_manual','balance')
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$')
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer','qris_manual') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: deposit' USING ERRCODE = '22023';
  END IF;
  IF public.tender_refusal(p ->> 'method', p -> 'details') IS NOT NULL THEN -- q-market-3
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_refusal(p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  -- DEPOSIT-21: a manual QRIS carries its reference and nothing else, as in payment_receive (0161).
  IF p ->> 'method' = 'qris_manual' AND (jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object' OR (p -> 'details') - 'reference' <> '{}'::jsonb
                                         OR coalesce(p #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference' USING ERRCODE = '22023';
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_appointment FOR UPDATE;
  IF ap.id IS NULL OR a.branch_id IS NOT NULL AND ap.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  -- Idempotent replay: the same key on the same appointment returns the deposit.
  SELECT x.id INTO v_id FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = v_id AND x.appointment_id = ap.id) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a deposit with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN (SELECT jsonb_build_object('deposit_id', x.id, 'receipt_id', x.receipt_id, 'number', r.number, 'amount', x.amount, 'change', 0, 'replayed', true)
              FROM public.booking_deposits x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id WHERE x.tenant_id = a.tenant_id AND x.id = v_id);
  END IF;
  IF ap.state NOT IN ('held','booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF ap.state = 'held' AND ap.hold_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: hold_expired' USING ERRCODE = '55000';
  END IF;
  IF ap.state = 'held' AND NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new bookings now' USING ERRCODE = '42501';
  END IF;
  -- T-120 ARCH-10 >>
  IF ap.state = 'held' AND ap.channel = 'online' THEN
    PERFORM public.real_patient_gate_assert(a.tenant_id);
  END IF;
  -- T-120 ARCH-10 <<
  IF EXISTS (SELECT 1 FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.appointment_id = ap.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_exists' USING ERRCODE = '55000';
  END IF;
  v_at := clock_timestamp();
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = a.tenant_id AND x.id = ap.catalog_version_id;
  SELECT * INTO s FROM public.deposit_setting(ap.branch_id, v_at);
  IF NOT s.enabled OR NOT v.booking_dp_enabled THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_off' USING ERRCODE = '55000';
  END IF;
  IF NOT public.deposit_covered(a.tenant_id, v.booking_dp_amount) THEN -- DEPOSIT-15: more than the lawyer's answer covers
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_over_limit' USING ERRCODE = '55000';
  END IF;
  IF NOT public.appointment_deposit_asked(ap, v) THEN -- DEPOSIT-10
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_not_asked' USING ERRCODE = '55000';
  END IF;
  -- DEPOSIT-18: the terms at the booking and the terms now; the milder binds and is printed.
  SELECT * INTO tb FROM public.appointment_deposit_terms t WHERE t.tenant_id = a.tenant_id AND t.appointment_id = ap.id AND t.stage = 'booking';
  v_cutoff := least(s.cutoff_hours, coalesce(tb.cutoff_hours, s.cutoff_hours));
  v_forfeits := v_cutoff > 0 AND public.deposit_may_forfeit(a.tenant_id) AND coalesce(tb.forfeits, true);
  IF NOT public.kasir_method_enabled(p ->> 'method', v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  v_amount := v.booking_dp_amount;
  IF p ->> 'method' = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = a.tenant_id AND y.method = 'qris_manual'
                                                    AND upper(y.details ->> 'reference') = upper(p #>> '{details,reference}')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
  END IF;
  IF p ? 'cash_tendered' AND (p ->> 'cash_tendered')::bigint < v_amount THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cash_tendered' USING ERRCODE = '22023';
  END IF;
  v_pkp := public.tax_pkp_at(a.tenant_id, v_at, ap.branch_id);
  IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
    PERFORM public.feature_gate_lock('vat_on_invoices');
    IF NOT public.feature_gate_open('vat_on_invoices') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
    END IF;
  END IF;
  SELECT * INTO v_split FROM public.tax_vat_split(v_amount, v.tax_category, v_pkp);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = ap.branch_id;
  v_patient := public.patient_canonical(a.tenant_id, ap.patient_id);
  IF ap.state = 'held' THEN
    UPDATE public.appointments SET state = 'booked', hold_until = NULL WHERE tenant_id = ap.tenant_id AND id = ap.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (a.tenant_id, ap.branch_id, 'AppointmentBooked', 'appointment', ap.id, a.staff_id, a.role, jsonb_build_object('appointment_id', ap.id, 'branch_id', ap.branch_id,
            'patient_id', ap.patient_id, 'catalog_version_id', ap.catalog_version_id, 'performer_staff_id', ap.performer_staff_id, 'channel', ap.channel));
  END IF;
  v_number := public.kasir_next_number(a.tenant_id, b.id, 'KW');
  v_terms := public.deposit_terms_text(replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.'), v_cutoff, v_forfeits, public.deposit_contact(b));
  v_body := public.clinic_brand(a.tenant_id) || coalesce(E'\n' || public.clinic_legal_below(a.tenant_id), '') || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || CASE WHEN v_pkp THEN public.receipt_tax_head(a.tenant_id) || E'\n\nPembayaran di muka untuk ' ELSE E'\n\nDP booking ' END || v.name || '  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nJadwal ' || to_char((ap.starts_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nSubtotal Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || CASE WHEN v_split.vat > 0 THEN E'\nHarga termasuk PPN Rp' || replace(to_char(v_split.vat, 'FM999G999G999G999'), ',', '.') WHEN v_pkp AND v.tax_category = 'exempt_medical' THEN E'\nPPN dibebaskan (PP 49/2022)' ELSE '' END
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', p -> 'details') WHEN 'balance' THEN 'Saldo pasien' WHEN 'qris_manual' THEN 'QRIS ' || (p #>> '{details,reference}') ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n\n' || v_terms;
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (a.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.booking_deposits (tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category,
                                       is_pkp_at_receipt, vat_base, vat_amount, vat_recognised_amount, cutoff_hours, forfeits, command_key, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, ap.id, v_patient, v.id, v_receipt, p ->> 'method', v_amount, v.tax_category, v_pkp, v_split.base, v_split.vat, v_split.vat,
          v_cutoff, v_forfeits, p_key, a.staff_id, a.role, v_at)
  RETURNING id INTO v_id;
  INSERT INTO public.appointment_deposit_terms (tenant_id, branch_id, appointment_id, stage, required, amount, cutoff_hours, forfeits, terms_version, body, recorded_at)
  VALUES (a.tenant_id, b.id, ap.id, 'receipt', true, v_amount, v_cutoff, v_forfeits, public.deposit_terms_version(), v_terms, v_at);
  BEGIN
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_receipt, 1, NULL, v_patient, p ->> 'method', v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  IF p ->> 'method' = 'balance' THEN -- P02: from the patient's balance, never below zero
    PERFORM public.balance_post(a.tenant_id, v_patient, b.id, 'use', -v_amount, jsonb_build_object('payment_id', v_pay), 'use:' || v_pay::text, a.staff_id, a.role);
  END IF;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, booking_deposit_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (a.tenant_id, b.id, v_pay, v_id, v_amount, v_split.vat, p ->> 'method', 'production', false);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'deposit_id', v_id)),
         (a.tenant_id, b.id, 'BookingDepositReceived', 'booking_deposit', v_id, a.staff_id, a.role, jsonb_build_object('deposit_id', v_id, 'appointment_id', ap.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'booking_deposit', v_id, 'success', 'booking_deposit_received');
  RETURN jsonb_build_object('deposit_id', v_id, 'receipt_id', v_receipt, 'number', v_number, 'amount', v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END, 'replayed', false);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.receivable_collect_do(p_key text, p_receivable uuid, p jsonb, p_elsewhere boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  r public.receivables;
  b public.branches;
  v_at timestamptz := clock_timestamp();
  v_amount bigint;
  v_open bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_body text;
  v_con text;
  v_method text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','balance','qris_manual','paylater') OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                   OR (p ->> 'cash_tendered')::bigint < (p ->> 'amount')::bigint)
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer','qris_manual','paylater') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' - 'provider' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: collect' USING ERRCODE = '22023';
  END IF;
  IF public.tender_refusal(p ->> 'method', p -> 'details') IS NOT NULL THEN -- q-market-3
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_refusal(p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  IF public.tender_reference_refusal(a.tenant_id, p ->> 'method', p -> 'details') IS NOT NULL THEN -- u-close-money
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_reference_refusal(a.tenant_id, p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  v_method := p ->> 'method';
  v_amount := (p ->> 'amount')::bigint;
  SELECT * INTO r FROM public.receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_receivable FOR UPDATE;
  IF r.id IS NULL OR NOT p_elsewhere AND a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receivable %', r.state USING ERRCODE = '55000';
  END IF;
  v_open := r.amount - r.collected_amount - r.written_off_amount;
  IF v_amount > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  IF NOT p_elsewhere AND NOT public.kasir_method_enabled(v_method, v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = r.tenant_id AND x.id = CASE WHEN p_elsewhere THEN r.branch_id ELSE coalesce(a.branch_id, r.branch_id) END;
  v_number := public.kasir_next_number(r.tenant_id, b.id, 'KW');
  v_body := public.clinic_brand(r.tenant_id) || coalesce(E'\n' || public.clinic_legal_below(r.tenant_id), '') || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nPelunasan piutang pasien ' || (SELECT pt.mrn FROM public.patients pt WHERE pt.tenant_id = r.tenant_id AND pt.id = r.patient_id)
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nSisa piutang Rp' || replace(to_char(v_open - v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE v_method WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', p -> 'details') WHEN 'transfer' THEN 'Transfer' WHEN 'qris_manual' THEN 'QRIS (Ref ' || (p #>> '{details,reference}') || ')' WHEN 'paylater' THEN public.tender_words('paylater', p -> 'details') ELSE 'Saldo' END
            || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (r.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.receivable_collections (tenant_id, branch_id, receivable_id, receipt_id, method, amount, command_key, received_by, received_as, received_at)
  VALUES (r.tenant_id, b.id, r.id, v_receipt, v_method, v_amount, p_key, a.staff_id, a.role, v_at);
  BEGIN
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (r.tenant_id, b.id, v_receipt, 1, NULL, r.patient_id, v_method, v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  EXCEPTION WHEN unique_violation THEN -- a race on the reference
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    ELSIF v_con = 'payments_paylater_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  IF v_method = 'balance' THEN
    PERFORM public.balance_post(r.tenant_id, r.patient_id, b.id, 'use', -v_amount, jsonb_build_object('payment_id', v_pay), 'use:' || v_pay::text, a.staff_id, a.role);
  END IF;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, receivable_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (r.tenant_id, b.id, v_pay, r.id, v_amount, 0, v_method, 'production', false);
  -- 0188, 0215: the open amount changed, so the pending request is withdrawn (write_off_sync clears the link) before the state changes.
  IF r.write_off_approval_id IS NOT NULL THEN
    UPDATE public.approvals SET state = 'cancelled', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(), decision_reason = CASE WHEN v_amount = v_open THEN 'Piutang lunas dibayar pasien' ELSE 'Sebagian piutang sudah dibayar pasien. Ajukan lagi untuk sisanya bila perlu' END
     WHERE tenant_id = r.tenant_id AND id = r.write_off_approval_id AND state = 'pending';
    IF FOUND THEN
      PERFORM public.audit_append('approval', 'approval', r.write_off_approval_id, 'success', 'approval_cancelled');
      INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
      VALUES (r.tenant_id, r.branch_id, 'ApprovalDecided', 'approval', r.write_off_approval_id, a.staff_id, a.role,
              jsonb_build_object('approval_type', 'write_off', 'outcome', 'cancelled', 'subject_kind', 'receivable', 'subject_id', r.id));
    END IF;
  END IF;
  UPDATE public.receivables SET collected_amount = collected_amount + v_amount,
         state = CASE WHEN collected_amount + v_amount = amount THEN 'collected' ELSE 'open' END
   WHERE tenant_id = r.tenant_id AND id = r.id;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'receivable_id', r.id)),
         (r.tenant_id, b.id, 'ReceivableCollected', 'receivable', r.id, a.staff_id, a.role, jsonb_build_object('receivable_id', r.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'receivable', r.id, 'success', 'receivable_collected');
  RETURN jsonb_build_object('receipt_id', v_receipt, 'number', v_number, 'open', v_open - v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_receipt_body(i invoices, p_number text, p_at timestamp with time zone, p_tenders jsonb, OUT body text, OUT paper text, OUT template_version_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b public.branches;
  tv public.document_template_versions;
  vi jsonb := public.vendor_identity();
  v_lines text;
  v_methods text;
  v_vals jsonb;
  rp text;
  v_subtotal bigint;
  v_discount bigint;
  v_total bigint;
  v_vat bigint;
  v_cashier text;
  v_patient public.patients;
  v_now bigint;
  v_before bigint;
  v_left bigint;
  v_part boolean;
  v_off bigint; -- 0357: cancelled or taken off this bill
  v_off_paid bigint; -- the part of it that had been paid and left the bill
  v_debt bigint;
  v_pkp boolean := coalesce(i.is_pkp_at_issue, false);
  v_address text := (SELECT t.tax_address FROM public.tenants t WHERE t.id = i.tenant_id);
  v_npwp text := (SELECT t.npwp FROM public.tenants t WHERE t.id = i.tenant_id);
  fmt CONSTANT text := 'FM999G999G999G999';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = i.tenant_id AND x.id = i.branch_id;
  -- 0352 (T6, PER-11/PJ/2025 Pasal 52): the receipt of a PKP is also its tax invoice for a consumer; a package is an advance payment, an exempt line says so
  SELECT string_agg(CASE WHEN v_pkp AND ci.kind = 'package' THEN 'Pembayaran di muka untuk ' ELSE '' END || cv.name || ' × ' || l.quantity || '  Rp' || replace(to_char(l.line_total, fmt), ',', '.')
                    || CASE WHEN v_pkp AND l.tax_category = 'exempt_medical' THEN E'\nPPN dibebaskan (PP 49/2022)' ELSE '' END, E'\n' ORDER BY l.created_at, l.id)
    INTO v_lines FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
    JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT coalesce(sum(l.unit_price * l.quantity), 0), coalesce(sum(l.discount), 0), coalesce(sum(l.line_total - l.cancelled_amount - o.moved), 0), coalesce(sum(l.vat_amount - round(l.vat_amount::numeric * (l.cancelled_amount + o.moved) / greatest(1, l.line_total))), 0),
         coalesce(sum(l.cancelled_amount + o.moved), 0), coalesce(sum(o.moved), 0), coalesce(sum(l.receivable_amount), 0)
    INTO v_subtotal, v_discount, v_total, v_vat, v_off, v_off_paid, v_debt FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount), 0)::bigint AS moved FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.command_key LIKE 'take\_off:%') o -- the refund of a take-off, there before the money covers the other items
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT string_agg(CASE t ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', t -> 'details') WHEN 'paylater' THEN public.tender_words('paylater', t -> 'details') WHEN 'voucher' THEN public.tender_words('voucher', t -> 'details') WHEN 'transfer' THEN 'Transfer' WHEN 'qris' THEN 'QRIS' WHEN 'qris_manual' THEN 'QRIS (Ref ' || (t #>> '{details,reference}') || ')' WHEN 'va' THEN 'Virtual Account' WHEN 'payment_link' THEN 'Link Bayar' WHEN 'balance' THEN 'Saldo' ELSE t ->> 'method' END
                    || ' Rp' || replace(to_char((t ->> 'amount')::bigint, fmt), ',', '.'), ', ')
    INTO v_methods FROM jsonb_array_elements(p_tenders) t;
  SELECT coalesce(sum((t ->> 'amount')::bigint), 0) INTO v_now FROM jsonb_array_elements(p_tenders) t;
  rp := 'Rp' || to_char(v_now, fmt);
  SELECT coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0) INTO v_before FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  v_left := greatest(0, public.kasir_outstanding(i.tenant_id, i.id) - v_now);
  v_before := greatest(0, v_before - v_off_paid);
  v_part := v_before > 0 OR v_left > 0;
  SELECT pt.* INTO v_patient FROM public.patients pt WHERE pt.tenant_id = i.tenant_id AND pt.id = public.patient_canonical(i.tenant_id, i.patient_id);
  v_cashier := coalesce((SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = public.app_staff_id()), 'Pembayaran online');
  v_vals := jsonb_build_object(
    'klinik.nama', CASE WHEN v_pkp THEN (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id) ELSE public.clinic_brand(i.tenant_id) END,
    'klinik.npwp', v_npwp, 'klinik.alamat_pajak', v_address,
    'cabang.nama', b.name, 'cabang.alamat', b.address,
    'tanggal', to_char((p_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI'),
    'struk.nomor', p_number, 'struk.baris', v_lines, 'struk.total', replace(rp, ',', '.'), 'struk.metode_bayar', v_methods,
    'struk.subtotal', replace('Rp' || to_char(v_subtotal, fmt), ',', '.'),
    'struk.diskon', replace('Rp' || to_char(v_discount, fmt), ',', '.'),
    'struk.total_tagihan', replace('Rp' || to_char(v_total, fmt), ',', '.'),
    'struk.ppn', CASE WHEN v_vat > 0 THEN replace('Harga termasuk PPN Rp' || to_char(v_vat, fmt), ',', '.') END,
    'struk.dibatalkan', replace('Rp' || to_char(v_off, fmt), ',', '.'),
    'struk.piutang', replace('Rp' || to_char(v_debt, fmt), ',', '.'),
    'struk.dibayar_sebelumnya', replace('Rp' || to_char(v_before, fmt), ',', '.'),
    'struk.sisa_tagihan', replace('Rp' || to_char(v_left, fmt), ',', '.'),
    'kasir.nama', v_cashier,
    'pasien.nama', v_patient.full_name,
    'pasien.no_rm', v_patient.mrn,
    'vendor.nama', coalesce(vi ->> 'legal_name', '') || CASE WHEN vi -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END);
  SELECT v.* INTO tv FROM public.document_template_versions v JOIN public.document_templates t ON t.tenant_id = v.tenant_id AND t.id = v.template_id
   WHERE v.tenant_id = i.tenant_id AND v.kind = 'receipt' AND v.state = 'active' AND t.state = 'active'
   ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF tv.id IS NOT NULL THEN
    body := tv.body || CASE WHEN v_part AND (position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 OR position('{{struk.sisa_tagihan}}' IN tv.body) = 0) THEN E'\n' ELSE '' END
                    || CASE WHEN v_part AND position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 THEN E'\nSudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}' ELSE '' END
                    || CASE WHEN v_part AND position('{{struk.sisa_tagihan}}' IN tv.body) = 0 THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END;
    paper := tv.paper;
    template_version_id := tv.id;
    UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  ELSE
    body := E'{{klinik.nama}}\n' || CASE WHEN v_pkp THEN '' ELSE coalesce(public.clinic_legal_below(i.tenant_id) || E'\n', '') END || E'{{cabang.nama}} · {{cabang.alamat}}\nNPWP {{klinik.npwp}}\n\nStruk {{struk.nomor}}\n{{tanggal}}\n'
              || CASE WHEN v_patient.id IS NOT NULL THEN E'Pasien {{pasien.nama}} · {{pasien.no_rm}}\n' ELSE '' END
              || E'Kasir {{kasir.nama}}\n\n{{struk.baris}}\n\nSubtotal {{struk.subtotal}}\n'
              || CASE WHEN v_discount > 0 THEN E'Diskon {{struk.diskon}}\n' ELSE '' END
              || E'Total tagihan {{struk.total_tagihan}}\n{{struk.ppn}}\n\n'
              || CASE WHEN v_part THEN E'Sudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\n' ELSE '' END
              || CASE WHEN v_part THEN 'Dibayar sekarang' ELSE 'Total dibayar' END || E' {{struk.total}}\n{{struk.metode_bayar}}'
              || CASE WHEN v_part THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END;
    paper := '80mm';
  END IF;
  IF v_off > 0 THEN -- above the total, in the clinic's own text, too
    body := CASE WHEN position('{{struk.total_tagihan}}' IN body) = 0 THEN body || E'\nItem dibatalkan {{struk.dibatalkan}}'
                 ELSE regexp_replace(body, '(^|\n)([^\n]*\{\{struk\.total_tagihan\}\})', E'\\1Item dibatalkan {{struk.dibatalkan}}\n\\2') END;
  END IF;
  IF v_debt > 0 THEN
    body := body || E'\nDicatat sebagai piutang {{struk.piutang}}';
  END IF;
  IF NOT v_pkp OR v_address IS NULL THEN
    body := public.receipt_drop_field(body, 'klinik.alamat_pajak');
  ELSIF position('{{klinik.alamat_pajak}}' IN body) = 0 THEN -- a text written before 0352: the address goes under the line with the NPWP
    body := regexp_replace(body, '(^|\n)([^\n]*\{\{klinik\.npwp\}\}[^\n]*)', E'\\1\\2\nAlamat PT {{klinik.alamat_pajak}}');
  END IF;
  IF v_vat = 0 THEN
    body := public.receipt_drop_field(body, 'struk.ppn');
  ELSIF position('{{struk.ppn}}' IN body) = 0 THEN
    body := body || E'\n\n{{struk.ppn}}';
  END IF;
  body := public.template_fill(body, v_vals);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.letter_values(p_tenant uuid, p_visit uuid, p_doctor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v public.visits;
  b public.branches;
  pt public.patients;
  e public.examinations;
  c jsonb;
  today date;
BEGIN
  SELECT * INTO v FROM public.visits WHERE tenant_id = p_tenant AND id = p_visit;
  SELECT * INTO b FROM public.branches WHERE tenant_id = p_tenant AND id = v.branch_id;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = p_tenant AND id = public.patient_canonical(p_tenant, v.patient_id);
  SELECT * INTO e FROM public.examinations WHERE tenant_id = p_tenant AND visit_id = p_visit;
  IF FOUND THEN
    c := CASE WHEN e.state = 'signed' THEN (public.record_current(e.tenant_id, e.id)).content ELSE public.record_content(e) END;
  END IF;
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'klinik.nama', public.clinic_brand(p_tenant),
    'tanggal', to_char(today, 'DD-MM-YYYY'),
    'cabang.nama', b.name,
    'cabang.alamat', b.address,
    'pasien.nama', pt.full_name,
    'pasien.no_rm', pt.mrn,
    'pasien.tanggal_lahir', to_char(pt.birth_date, 'DD-MM-YYYY'),
    'pasien.jenis_kelamin', CASE pt.sex WHEN 'female' THEN 'Perempuan' WHEN 'male' THEN 'Laki-laki' END,
    'kunjungan.tanggal', to_char((v.checked_in_at AT TIME ZONE b.timezone)::date, 'DD-MM-YYYY'),
    'dokter.nama', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = p_doctor),
    'dokter.sip', (SELECT k.number FROM public.staff_credentials k
                    WHERE k.tenant_id = p_tenant AND k.staff_id = p_doctor AND k.kind = 'sip' AND k.branch_id = v.branch_id AND k.state = 'verified'
                      AND k.valid_from <= today AND (k.expires_on IS NULL OR k.expires_on >= today)
                      -- Not superseded, by credential_valid's rule (0068).
                      AND NOT EXISTS (SELECT 1 FROM public.staff_credentials r WHERE r.tenant_id = k.tenant_id AND r.replaces = k.id
                                       AND (r.state IN ('suspended','revoked') OR r.state = 'verified' AND r.valid_from <= today))
                    ORDER BY k.valid_from DESC, k.id DESC LIMIT 1),
    'pemeriksaan.keluhan', c ->> 'subjective',
    'pemeriksaan.objektif', c ->> 'objective',
    'pemeriksaan.asesmen', c ->> 'assessment',
    'pemeriksaan.rencana', c ->> 'plan_note',
    'pemeriksaan.icd10', (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(c -> 'icd10_codes') x));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.template_get(p_template uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.template_reader();
  t public.document_templates;
  ph record;
  vi jsonb := public.vendor_identity();
  sample jsonb;
  f text;
  k text;
BEGIN
  SELECT * INTO t FROM public.document_templates x WHERE x.tenant_id = a.tenant_id AND x.id = p_template;
  IF NOT FOUND OR NOT public.template_readable(t.tenant_id, t.kind) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
  END IF;
  ph := public.template_placeholders(t.kind);
  sample := jsonb_build_object(
    'klinik.nama', public.clinic_brand(t.tenant_id),
    'klinik.npwp', (SELECT x.npwp FROM public.tenants x WHERE x.id = t.tenant_id),
    'klinik.alamat_pajak', coalesce((SELECT x.tax_address FROM public.tenants x WHERE x.id = t.tenant_id), 'Jl. Kantor Pusat No. 1'),
    'tanggal', to_char((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, 'DD-MM-YYYY'),
    'cabang.nama', 'Cabang Contoh', 'cabang.alamat', 'Jl. Contoh No. 1',
    'pasien.nama', 'Pasien Contoh', 'pasien.no_rm', 'RM-CONTOH', 'pasien.tanggal_lahir', '01-01-1990', 'pasien.jenis_kelamin', 'Perempuan',
    'kunjungan.tanggal', to_char((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, 'DD-MM-YYYY'),
    'dokter.nama', 'dr. Contoh', 'dokter.sip', 'SIP-CONTOH',
    'pemeriksaan.keluhan', 'Keluhan contoh', 'pemeriksaan.objektif', 'Temuan contoh', 'pemeriksaan.asesmen', 'Asesmen contoh',
    'pemeriksaan.rencana', 'Rencana contoh', 'pemeriksaan.icd10', 'L70.0',
    'struk.nomor', 'INV-CONTOH', 'struk.baris', 'Layanan contoh × 1  Rp100.000', 'struk.total', 'Rp100.000', 'struk.metode_bayar', 'Tunai',
    'struk.subtotal', 'Rp100.000', 'struk.diskon', 'Rp0', 'struk.total_tagihan', 'Rp100.000', 'struk.ppn', 'Harga termasuk PPN Rp9.910', 'struk.dibayar_sebelumnya', 'Rp0', 'struk.sisa_tagihan', 'Rp0', 'kasir.nama', 'Kasir Contoh',
    'tindakan.daftar', 'Tindakan contoh', 'tindakan.risiko', 'Risiko contoh', 'tanda_tangan', '(tanda tangan)');
  -- vendor_identity() keys (0017) under the template's names.
  FOR f, k IN SELECT * FROM (VALUES ('nama','legal_name'), ('nib','nib'), ('pse','pse_number'), ('npwp','npwp'), ('situs','website'),
                                     ('url_privasi','privacy_url'), ('email_dukungan','support_email'), ('telepon_dukungan','support_phone')) m(a, b) LOOP
    sample := sample || jsonb_build_object('vendor.' || f, coalesce(vi ->> k, '')
      || CASE WHEN vi -> 'placeholders' ? k THEN ' (contoh, belum diisi)' ELSE '' END);
  END LOOP;
  RETURN jsonb_build_object('id', t.id, 'kind', t.kind, 'letter_type', t.letter_type, 'name', t.name, 'state', t.state,
    'writable', a.role IN ('owner','admin_pusat') OR a.role = 'facility_head' AND t.kind IN ('consent','letter'),
    'required', to_jsonb(ph.required), 'allowed', to_jsonb(ph.allowed),
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'state', v.state, 'paper', v.paper, 'body', v.body,
                 'used', v.used_at IS NOT NULL, 'created_at', v.created_at,
                 'created_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = v.created_by),
                 'preview', public.template_fill(CASE WHEN t.kind = 'receipt' AND NOT public.tax_pkp_at(t.tenant_id, clock_timestamp(), NULL)
                   THEN public.receipt_drop_field(public.receipt_drop_field(v.body, 'struk.ppn'), 'klinik.alamat_pajak') ELSE v.body END, sample)) /* 0407: as the receipt of this clinic comes out */ ORDER BY v.version DESC)
               FROM public.document_template_versions v WHERE v.tenant_id = t.tenant_id AND v.template_id = t.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.before_care(p_version uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('name', n.name, 'text', btrim(n.before_text), 'days', n.before_days, 'clinic', public.clinic_brand(n.tenant_id))
    FROM public.catalog_versions v JOIN public.catalog_versions n ON n.tenant_id = v.tenant_id AND n.item_id = v.item_id AND n.state = 'active'
   WHERE v.tenant_id = public.app_tenant_id() AND v.id = p_version AND nullif(btrim(n.before_text), '') IS NOT NULL
     AND public.app_staff_id() IS NOT NULL AND public.app_role_in(ARRAY['owner','admin_pusat','manager','facility_head','fo_cashier','central_cs','bc','doctor','nurse','therapist'])
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_plans(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  x record := public.plan_people(p_patient);
  a record := x.a;
  v_today date;
  v_visit uuid;
BEGIN
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  SELECT v.id INTO v_visit FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (x.people) ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1;
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'patient_plans_viewed');
  RETURN jsonb_build_object('today', v_today, 'patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'clinic', public.clinic_brand(a.tenant_id), 'legal', public.clinic_legal_below(a.tenant_id), 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'plans', public.exam_plans_json(a.tenant_id, p_patient, a.branch_id, a.role = 'doctor'),
    'states', CASE WHEN v_visit IS NULL THEN '{}'::jsonb ELSE public.plan_item_states(a.tenant_id, v_visit) END,
    'extras', coalesce((SELECT jsonb_object_agg(c.id, jsonb_strip_nulls(jsonb_build_object('from', (c.created_at AT TIME ZONE b.timezone)::date, 'branch', b.name, 'stage_weeks', d.stage_weeks,
          'expected_result', CASE WHEN a.role <> 'fo_cashier' THEN d.expected_result END,
          'think_until', (SELECT n.until_on FROM public.plan_choice_notes n WHERE n.tenant_id = c.tenant_id AND n.plan_id = c.id AND n.kind = 'think' ORDER BY n.recorded_at DESC, n.id DESC LIMIT 1),
          'silent', (SELECT jsonb_agg(t.id) FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND public.plan_item_silent(t.tenant_id, t.id)),
          'min_days', (SELECT jsonb_object_agg(q.id, q.min_days) FROM (SELECT t.id, (public.interval_rule_at(t.tenant_id, cv.item_id, v_today)).min_days FROM public.plan_items t
              JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL) q WHERE q.min_days IS NOT NULL))))
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        LEFT JOIN LATERAL (SELECT pd.expected_result, pd.stage_weeks FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = a.tenant_id AND c.state = 'active' AND c.patient_id = ANY (x.people)), '{}'::jsonb),
    'next', (SELECT jsonb_build_object('starts_at', ap.starts_at, 'branch', b.name) FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
              WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (x.people) AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1),
    'goals', CASE WHEN a.role <> 'fo_cashier' THEN (SELECT jsonb_strip_nulls(jsonb_build_object('hope', i.hope, 'event_name', i.event_name, 'event_on', i.event_on, 'budget_month', i.budget_month, 'said_on', i.created_at))
        FROM public.intakes i WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (x.people) AND num_nonnulls(i.hope, i.event_on, i.budget_month) > 0 AND (i.state = 'sent' OR i.author_id = a.staff_id)
       ORDER BY i.created_at DESC, i.id DESC LIMIT 1) END);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_routine(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  x record := public.routine_people(p_patient);
  a record := x.a;
  r public.patient_routines := public.routine_now(a.tenant_id, x.people);
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
BEGIN
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'patient_routine_viewed');
  RETURN jsonb_build_object('today', v_today, 'role', a.role, 'patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'clinic', public.clinic_brand(a.tenant_id), 'legal', public.clinic_legal_below(a.tenant_id), 'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'version', coalesce(r.version, 0), 'lines', CASE WHEN r.id IS NULL THEN '[]'::jsonb ELSE public.routine_lines(a.tenant_id, x.people, r.lines, v_today) END,
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('version', q.version, 'at', q.recorded_at, 'by', s.display_name, 'as', q.recorded_as, 'note', q.note, 'lines', q.lines) ORDER BY q.recorded_at DESC, q.version DESC)
        FROM public.patient_routines q JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.recorded_by WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (x.people)), '[]'::jsonb),
    -- what was handed over in the last half year or stands on a signed prescription, and is not in the routine yet
    'sources', coalesce((SELECT jsonb_agg(p.j ORDER BY p.j ->> 'name') FROM (SELECT DISTINCT q.item FROM (
          SELECT d.stock_item_id AS item FROM public.dispensings d WHERE d.tenant_id = a.tenant_id AND d.patient_id = ANY (x.people) AND d.state = 'handed' AND d.handed_at > clock_timestamp() - interval '180 days'
          UNION SELECT i.stock_item_id FROM public.prescription_items i JOIN public.prescriptions rx ON rx.tenant_id = i.tenant_id AND rx.id = i.prescription_id
                 WHERE rx.tenant_id = a.tenant_id AND rx.patient_id = ANY (x.people) AND rx.state = 'signed' AND i.removed_at IS NULL AND rx.signed_at > clock_timestamp() - interval '30 days') q
         WHERE r.id IS NULL OR NOT r.lines @> jsonb_build_array(jsonb_build_object('stock_item_id', q.item))) z
        CROSS JOIN LATERAL (SELECT jsonb_strip_nulls(jsonb_build_object('use', (SELECT i.signa FROM public.prescription_items i JOIN public.prescriptions rx ON rx.tenant_id = i.tenant_id AND rx.id = i.prescription_id
              WHERE rx.tenant_id = a.tenant_id AND rx.patient_id = ANY (x.people) AND rx.state = 'signed' AND i.stock_item_id = z.item AND i.removed_at IS NULL ORDER BY rx.signed_at DESC LIMIT 1))) || public.routine_product(a.tenant_id, x.people, z.item, v_today) AS j) p
       WHERE NOT p.j ? 'stopped'), '[]'::jsonb),
    'next', (SELECT jsonb_build_object('starts_at', ap.starts_at, 'on', (ap.starts_at AT TIME ZONE b.timezone)::date) FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
              WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (x.people) AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1),
    'checked', (SELECT jsonb_build_object('at', c.recorded_at, 'by', s.display_name, 'visit_id', c.visit_id, 'version', q.version, 'answers', c.answers) FROM public.routine_checks c JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.recorded_by
                  JOIN public.patient_routines q ON q.tenant_id = c.tenant_id AND q.id = c.routine_id WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (x.people) ORDER BY c.recorded_at DESC, c.id DESC LIMIT 1));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_record(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  pt public.patients;
  b public.branches;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_record_viewed');
  RETURN jsonb_build_object('today', public.safety_today(v.tenant_id, v.branch_id), 'timezone', b.timezone, 'branch', b.name, 'address', b.address,
    'clinic', public.clinic_brand(v.tenant_id), 'legal', public.clinic_legal_below(v.tenant_id), 'patient', pt.full_name, 'mrn', pt.mrn,
    'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'items', coalesce((SELECT jsonb_agg(public.treatment_record_json(e) || jsonb_build_object('notes', public.treatment_notes_json(e.tenant_id, e.id), 'asked', e.finished_at >= public.treatment_notes_from(),
        'may', CASE WHEN a.staff_id = public.treatment_performer_of(e.tenant_id, e.id) THEN CASE WHEN n.id IS NULL THEN 'sign' WHEN public.treatment_note_open(e.tenant_id, e.id) THEN 'correct' ELSE 'add' END
                    WHEN n.id IS NULL AND a.staff_id IN (public.treatment_assistant_of(e.tenant_id, e.id), e.finished_by) THEN 'write' END,
        'aftercare', CASE WHEN e.counted THEN nullif(btrim(coalesce(cv.aftercare_text, '')), '') END,
        'control', (SELECT jsonb_build_object('id', c.id, 'wanted_on', c.wanted_on, 'outcome', c.outcome, 'by_room', c.closed_as IN ('doctor','nurse','therapist'), 'starts_at', (
                        WITH RECURSIVE moved(id, state, starts_at, rescheduled_to) AS ( -- the booked appointment and the ones it was moved to
                          SELECT ap.id, ap.state, ap.starts_at, ap.rescheduled_to FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.appointment_id
                          UNION
                          SELECT ap.id, ap.state, ap.starts_at, ap.rescheduled_to FROM moved JOIN public.appointments ap ON ap.tenant_id = c.tenant_id AND ap.id = moved.rescheduled_to)
                        SELECT moved.starts_at FROM moved WHERE moved.state IN ('booked','confirmed') LIMIT 1)) FROM public.control_visit_requests c
                     WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.asked_at DESC, c.id DESC LIMIT 1)) ORDER BY e.finished_at, e.id)
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        LEFT JOIN public.treatment_notes n ON n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1 AND n.signed_at IS NOT NULL
       WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished'), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_copy(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor']);
  rx public.prescriptions;
  b public.branches;
  v_today date;
BEGIN
  SELECT r.* INTO rx FROM public.dispensings d
    JOIN public.prescription_items i ON i.tenant_id = d.tenant_id AND i.id = d.prescription_item_id
    JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id
   WHERE d.tenant_id = a.tenant_id AND d.id = p_dispensing AND d.branch_id = a.branch_id;
  IF NOT FOUND OR rx.branch_id <> a.branch_id OR a.role = 'doctor' AND rx.prescriber_staff_id <> a.staff_id OR rx.signed_at IS NULL OR NOT public.pharmacy_readable(rx.tenant_id, rx.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = rx.tenant_id AND x.id = rx.branch_id;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  PERFORM public.audit_append('clinical_read', 'prescription', rx.id, 'success', 'prescription_copied');
  RETURN jsonb_build_object('id', rx.id, 'state', rx.state, 'signed_at', rx.signed_at, 'printed_at', clock_timestamp(),
    'clinic', public.clinic_brand(rx.tenant_id), 'legal', public.clinic_legal_below(rx.tenant_id), 'branch', b.name, 'address', b.address, 'licence_number', b.licence_number, 'phone', b.whatsapp_number, 'role', a.role,
    'weight_kg', rx.weight_kg, 'age', (SELECT extract(year FROM age(public.stock_local_date(rx.tenant_id, rx.branch_id, coalesce(rx.signed_at, clock_timestamp())), pt.birth_date))::integer FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'sex', (SELECT pt.sex FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'patient_address', (SELECT pt.address FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
    'birth_date', (SELECT pt.birth_date FROM public.visits v JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = v.patient_id
                    WHERE v.tenant_id = rx.tenant_id AND v.id = rx.visit_id),
    'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
    'prescriber_sip', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = rx.tenant_id AND c.staff_id = rx.prescriber_staff_id AND c.kind = 'sip'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'pharmacist', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'pharmacist_sipa', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = a.tenant_id AND a.role = 'pharmacist' AND c.staff_id = a.staff_id AND c.kind = 'sipa'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' AND c.valid_from <= v_today AND (c.expires_on IS NULL OR c.expires_on >= v_today)
                          ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'copies', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', c.purpose, 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by)) ORDER BY c.at DESC, c.id DESC)
                          FROM public.prescription_copies c WHERE c.tenant_id = rx.tenant_id AND c.prescription_id = rx.id), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item', public.pharmacy_item_name(i.tenant_id, i.stock_item_id), 'signa', i.signa,
                                 'quantity', i.quantity, 'external_use', i.external_use, 'cosmetic', public.stock_item_cosmetic(i.tenant_id, i.stock_item_id), 'repeats', i.repeats, 'supply_days', i.supply_days,
                                 'handed_quantity', (SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'),
                                 'handed', EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'))
                                 ORDER BY i.added_at, i.id)
                         FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.clinic_message_facts(p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- For the ready messages staff copy: public facts of their own clinic only. `contact`: the branch's number, else the first branch that has one.
DECLARE
  t uuid := public.app_tenant_id();
BEGIN
  IF t IS NULL OR public.app_staff_id() IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic staff only' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'clinic', public.clinic_brand(t),
    'contact', (SELECT b.whatsapp_number FROM public.branches b WHERE b.tenant_id = t AND b.whatsapp_number IS NOT NULL ORDER BY (b.id = p_branch) DESC NULLS LAST, b.created_at, b.id LIMIT 1),
    'site_slug', (SELECT s.slug FROM public.public_sites s WHERE s.tenant_id = t AND s.state = 'published'),
    'vendor', nullif(btrim(coalesce(public.vendor_identity() ->> 'legal_name', '')), ''),
    'officer', (SELECT s.display_name FROM public.staff_duties d JOIN public.staff s ON s.tenant_id = d.tenant_id AND s.id = d.staff_id
                 WHERE d.tenant_id = t AND d.duty = 'data_protection' AND d.ended_at IS NULL ORDER BY s.display_name LIMIT 1));
END $function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.staff_left_work(p_staff uuid, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  b public.branches;
  v_wide boolean;
  v_branch uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  v_wide := a.role IN ('owner','admin_pusat');
  v_branch := public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = v_branch;
  RETURN (
    WITH w AS MATERIALIZED (SELECT * FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL)),
         mine AS (SELECT * FROM w WHERE w.branch_id = b.id OR v_wide AND w.branch_id IS NULL)
    SELECT jsonb_build_object('staff_id', s.id, 'name', s.display_name,
      'clinic', public.clinic_brand(a.tenant_id), 'last_at', m.effective_to, 'now', clock_timestamp(),
      'branch', jsonb_build_object('id', b.id, 'name', b.name, 'timezone', b.timezone), 'today', to_char(clock_timestamp() AT TIME ZONE b.timezone, 'YYYY-MM-DD'),
      'branches', CASE WHEN v_wide THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) ORDER BY o.name)
                    FROM public.branches o WHERE o.tenant_id = a.tenant_id AND (o.id = b.id OR EXISTS (SELECT 1 FROM w WHERE w.branch_id = o.id))), '[]'::jsonb) ELSE '[]'::jsonb END,
      'counts', coalesce((SELECT jsonb_object_agg(k.kind, k.n) FROM (SELECT mine.kind, count(*)::int AS n FROM mine GROUP BY mine.kind) k), '{}'::jsonb),
      'appointments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'state', x.state, 'patient_id', x.patient_id,
                        'patient_name', x.full_name, 'patient_mrn', x.mrn, 'service', x.name, 'soon', x.soon) ORDER BY x.starts_at, x.id)
          FROM (SELECT ap.id, ap.starts_at, ap.ends_at, ap.state, pt.id AS patient_id, pt.full_name, pt.mrn, cv.name,
                       (ap.starts_at AT TIME ZONE b.timezone)::date <= (clock_timestamp() AT TIME ZONE b.timezone)::date + 2 AS soon
                  FROM mine JOIN public.appointments ap ON ap.tenant_id = a.tenant_id AND ap.id = mine.id
                  JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, ap.patient_id)
                  JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.id = ap.catalog_version_id
                 WHERE mine.kind = 'appointment' ORDER BY ap.starts_at, ap.id LIMIT 200) x), '[]'::jsonb),
      'waiting', coalesce((SELECT jsonb_agg(jsonb_build_object('id', mine.id, 'at', mine.starts_at, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn) ORDER BY mine.starts_at, mine.id)
          FROM mine JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, mine.patient_id) WHERE mine.kind = 'waiting'), '[]'::jsonb),
      'cash', coalesce((SELECT jsonb_agg(jsonb_build_object('id', mine.id, 'at', mine.starts_at) ORDER BY mine.starts_at, mine.id) FROM mine WHERE mine.kind = 'cash'), '[]'::jsonb),
      'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', x.id, 'patient_name', x.full_name, 'patient_mrn', x.mrn, 'plans', x.n) ORDER BY x.full_name, x.id)
          FROM (SELECT pt.id, pt.full_name, pt.mrn, count(*)::int AS n FROM mine
                  JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, mine.patient_id)
                 WHERE mine.kind = 'plan' GROUP BY pt.id, pt.full_name, pt.mrn ORDER BY pt.full_name, pt.id LIMIT 200) x), '[]'::jsonb))
      FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
     WHERE s.tenant_id = a.tenant_id AND s.id = p_staff);
END
$function$
