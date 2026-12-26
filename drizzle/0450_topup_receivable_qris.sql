-- 0450_topup_receivable_qris: u-close-money (MW-2). Expand-only; R3 money, REVIEW_REQUIRED.
-- Isi Saldo and the payment of a Piutang take QRIS Manual and Paylater as a bill does: the reference is required and pays once in the clinic. The payout,
-- the closing and the method correction read the payment and follow by themselves. What a paylater put on the balance goes back through its provider
-- (balance_paylater_left), as with a package paid by paylater.
ALTER TABLE public.receivable_collections DROP CONSTRAINT receivable_collections_check, ADD CONSTRAINT receivable_collections_check CHECK ("receivable_collections"."amount" between 1 and 1000000000000
      and "receivable_collections"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "receivable_collections"."method" in ('cash','edc','transfer','balance','qris_manual','paylater')
      and "receivable_collections"."received_as" in ('owner','manager','fo_cashier','finance'));--> statement-breakpoint
-- the reference of a QRIS Manual or paylater tender: well formed, alone, and never used before in the clinic (the rules of payment_receive)
CREATE FUNCTION public.tender_reference_refusal(p_tenant uuid, p_method text, p_details jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_method = 'qris_manual' AND (jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR p_details - 'reference' <> '{}'::jsonb
                                       OR coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$') THEN 'qris_reference'
    WHEN p_method = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'qris_manual' AND upper(y.details ->> 'reference') = upper(p_details ->> 'reference'))
      THEN 'qris_reference_used'
    WHEN p_method = 'paylater' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'paylater' AND upper(y.details ->> 'provider') = upper(p_details ->> 'provider')
                                             AND upper(y.details ->> 'reference') = upper(p_details ->> 'reference')) THEN 'paylater_reference_used' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_reference_refusal(uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_top_up(p_key text, p_patient uuid, p_branch uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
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
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || E'\n\nIsi Saldo  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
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
CREATE OR REPLACE FUNCTION public.receivable_collect(p_key text, p_receivable uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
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
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receivable %', r.state USING ERRCODE = '55000';
  END IF;
  v_open := r.amount - r.collected_amount - r.written_off_amount;
  IF v_amount > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  IF NOT public.kasir_method_enabled(v_method, v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = r.tenant_id AND x.id = coalesce(a.branch_id, r.branch_id);
  v_number := public.kasir_next_number(r.tenant_id, b.id, 'KW');
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = r.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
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
CREATE OR REPLACE FUNCTION public.payments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  c public.payment_charges;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF (NEW.method IN ('qris','va','payment_link')) <> (NEW.charge_id IS NOT NULL) OR NEW.webhook_event_id IS NOT NULL AND NEW.charge_id IS NULL THEN
    RAISE EXCEPTION 'a port payment names its charge; no other does' USING ERRCODE = '42501';
  END IF;
  -- 0356: a QRIS reference that a method correction holds pays once too; same constraint name, so the callers say the same thing
  IF NEW.method = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payment_method_corrections mc WHERE mc.tenant_id = NEW.tenant_id AND mc.method_to = 'qris_manual' AND mc.state IN ('pending','approved')
       AND upper(mc.details ->> 'reference') = upper(NEW.details ->> 'reference')) THEN
    RAISE EXCEPTION 'QRIS reference held by a method correction' USING ERRCODE = '23505', CONSTRAINT = 'payments_qris_manual_reference_key';
  END IF;
  IF NEW.method = 'balance' AND (NEW.patient_id IS NULL OR NEW.is_simulated) THEN
    RAISE EXCEPTION 'a balance payment has a patient and is never simulated' USING ERRCODE = '42501';
  END IF;
  IF NEW.charge_id IS NOT NULL THEN
    SELECT * INTO c FROM public.payment_charges x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.charge_id;
    IF c.id IS NULL OR c.invoice_id <> NEW.invoice_id OR c.channel <> NEW.method
       OR (c.provider, c.provider_account, c.environment, c.is_simulated) IS DISTINCT FROM (NEW.provider, NEW.provider_account, NEW.environment, NEW.is_simulated) THEN
      RAISE EXCEPTION 'a port payment copies its charge' USING ERRCODE = '42501';
    END IF;
  END IF;
  -- T-076 (r3 3), T-077 (P1-3): a payment with no invoice is an Isi Saldo or a booking DP: cash, EDC or transfer, a patient, real, no
  -- charge, exactly one of its top-up or its deposit.
  IF NEW.invoice_id IS NULL THEN
    -- T-078 (r1 #3): exactly one of a top-up, a held deposit or a receivable collection (balance only for a collection).
    IF NEW.patient_id IS NULL OR NEW.is_simulated OR NEW.charge_id IS NOT NULL
       OR (NEW.method IN ('cash','edc','transfer','qris_manual','paylater') AND EXISTS (SELECT 1 FROM public.balance_top_ups u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount))::int
        + (NEW.method IN ('cash','edc','transfer','qris_manual','balance') AND EXISTS (SELECT 1 FROM public.booking_deposits u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount AND u.method = NEW.method AND u.state = 'held'))::int
        + (NEW.method IN ('cash','edc','transfer','balance','qris_manual','paylater') AND EXISTS (SELECT 1 FROM public.receivable_collections u JOIN public.receivables rc ON rc.tenant_id = u.tenant_id
                        AND rc.id = u.receivable_id WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id AND u.branch_id = NEW.branch_id
                        AND public.patient_canonical(rc.tenant_id, rc.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)
                        AND u.amount = NEW.amount AND u.method = NEW.method))::int <> 1
       OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NULL AND r.branch_id = NEW.branch_id
                        AND NOT r.is_simulated) THEN
      RAISE EXCEPTION 'a payment with no invoice is a balance top-up, a booking deposit or a receivable collection' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id
                   AND (i.state = 'issued' OR i.state = 'void' AND NEW.charge_id IS NOT NULL)
                   AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id)
     OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NOT DISTINCT FROM NEW.invoice_id AND r.branch_id = NEW.branch_id
                      AND r.is_simulated = NEW.is_simulated) THEN
    RAISE EXCEPTION 'a payment is for an issued invoice, its patient and its receipt' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_paylater_left(p_tenant uuid, p_patient uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
  e record;
  v_left bigint := 0;
  v_moved jsonb := '{}'; -- per package or line: what already came in from it
  v_from uuid;
  v_cap bigint;
  v_in bigint;
BEGIN
  -- most patients never paid with a paylater
  IF NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'paylater' AND NOT y.is_simulated) THEN
    RETURN 0;
  END IF;
  FOR e IN SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
            WHERE b.tenant_id = p_tenant AND a.patient_id = v_patient ORDER BY b.seq LOOP
    v_from := NULL;
    v_cap := 0;
    IF e.source_kind IN ('package','package_substitution','package_session') THEN
      v_from := CASE e.source_kind WHEN 'package' THEN e.source_id WHEN 'package_session' THEN (SELECT s.package_id FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.id = e.source_id)
                                  ELSE (SELECT u.package_id FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.id = e.source_id) END;
      -- a package the clinic brought back was paid with the money of the one before it
      v_from := coalesce((SELECT pk.restored_from_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from), v_from);
      v_cap := coalesce((SELECT sum(public.line_paylater_open(p_tenant, x.id)) FROM (
                 SELECT pk.invoice_line_id AS id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from AND pk.invoice_line_id IS NOT NULL
                 UNION SELECT l.id FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                        WHERE u.tenant_id = p_tenant AND u.package_id IN (SELECT pk.id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND v_from IN (pk.id, pk.restored_from_id))) x), 0);
    ELSIF e.source_kind = 'treatment_execution' THEN -- the line that interrupted_to_balance took it from
      SELECT l.id, public.line_paylater_open(p_tenant, l.id) INTO v_from, v_cap
        FROM public.treatment_executions t JOIN public.invoices i ON i.tenant_id = t.tenant_id AND i.visit_id = t.visit_id AND i.state = 'issued'
        JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE t.tenant_id = p_tenant AND t.id = e.source_id AND l.moved_to_balance > (SELECT coalesce(sum(r.amount), 0) FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid')
         AND (l.plan_item_id = t.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(p_tenant, t.plan_item_id))
       ORDER BY (l.plan_item_id IS NOT NULL) DESC, 2 DESC, l.id LIMIT 1;
    END IF;
    IF v_from IS NOT NULL THEN
      v_in := coalesce((v_moved ->> v_from::text)::bigint, 0);
      v_cap := CASE WHEN e.amount > 0 THEN least(e.amount, greatest(0, coalesce(v_cap, 0) - v_in)) ELSE -least(-e.amount, v_in) END; -- below nothing: the package was restored
      v_moved := v_moved || jsonb_build_object(v_from::text, v_in + v_cap);
      v_left := v_left + v_cap;
    ELSIF e.kind = 'top_up' THEN -- u-close-money: Isi Saldo by paylater
      v_left := v_left + coalesce((SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.top_up_id = e.source_id AND al.method = 'paylater'), 0);
    ELSIF e.kind = 'cash_refund' AND EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.cash_entry_id = e.id AND r.kind = 'balance' AND r.by_paylater) THEN
      v_left := v_left + e.amount;
    END IF;
    v_left := least(greatest(0, v_left), e.balance_after);
  END LOOP;
  RETURN greatest(0, v_left - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.patient_id = v_patient AND r.kind = 'balance'
                                           AND r.by_paylater AND r.state IN ('requested','approved')), 0));
END
$function$;
