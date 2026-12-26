-- 0483_pay_at_another_branch: u-build-money (MW-11). Expand-only; R3 money and access, REVIEW_REQUIRED.
-- A patient pays an instalment of a package, or a debt, at a branch that did not sell it. One press, one transaction: the money comes in at the branch where she
-- stands as Isi Saldo (its receipt, drawer and method), and the bill or debt of the selling branch is paid from it (method balance). The payment therefore stays
-- with the branch of its bill (payments_invoice_fk) and ledger_rule_balance_crossed books what one branch owes the other. The two receipts carry one key:
-- the second one is <key>:cabang. The branch that takes the money sees what is owed and where, never the bill itself.
-- What a person at another branch settles this way opens no shift at the selling branch: nobody there could close it.
CREATE OR REPLACE FUNCTION public.payments_shift() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NEW.shift_id IS NOT NULL THEN
    RAISE EXCEPTION 'a payment''s shift is stamped, never supplied' USING ERRCODE = '42501';
  END IF;
  IF NEW.is_simulated OR NEW.method = 'balance' AND EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.command_key LIKE '%:cabang') THEN
    RETURN NEW;
  END IF;
  NEW.shift_id := public.cash_shift_for(NEW.tenant_id, NEW.branch_id, NEW.received_by, NEW.received_as, NEW.received_at, NEW.charge_id IS NULL);
  RETURN NEW;
END
$$;--> statement-breakpoint
-- the receipt at the other branch that belongs to this one (either way round), or none
CREATE FUNCTION public.receipt_elsewhere(p_tenant uuid, p_receipt uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT o.id FROM public.receipts r JOIN public.receipts o ON o.tenant_id = r.tenant_id
     AND o.command_key = CASE WHEN r.command_key LIKE '%:cabang' THEN left(r.command_key, -7) ELSE r.command_key || ':cabang' END
   WHERE r.tenant_id = p_tenant AND r.id = p_receipt
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receipt_elsewhere(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- the body of balance_top_up (0450); p_words: what the receipt says the money is for, instead of Isi Saldo
CREATE FUNCTION public.balance_top_up_do(p_key text, p_patient uuid, p_branch uuid, p jsonb, p_words text)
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
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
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
REVOKE ALL ON FUNCTION public.balance_top_up_do(text, uuid, uuid, jsonb, text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_top_up(p_key text, p_patient uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT public.balance_top_up_do(p_key, p_patient, p_branch, p, NULL) $$;--> statement-breakpoint
-- the body of receivable_collect (0450); p_elsewhere: paid from the balance at the branch of the debt, by a person of another branch
CREATE FUNCTION public.receivable_collect_do(p_key text, p_receivable uuid, p jsonb, p_elsewhere boolean)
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
REVOKE ALL ON FUNCTION public.receivable_collect_do(text, uuid, jsonb, boolean) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.receivable_collect(p_key text, p_receivable uuid, p jsonb) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT public.receivable_collect_do(p_key, p_receivable, p, false) $$;--> statement-breakpoint
-- What this patient owes at other branches than p_branch (else the active one): packages with a rest and open debts. No bill, no number of it, no items.
CREATE FUNCTION public.pay_elsewhere_list(p_patient uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_who uuid[];
BEGIN
  IF a.branch_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_who := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.at, x.id) FROM (
    SELECT pk.id, pk.created_at AS at, jsonb_build_object('kind', 'package', 'id', pk.id, 'name', cv.name, 'branch', b.name, 'owed', public.kasir_payable(i.tenant_id, i.id),
             'least', CASE WHEN public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) = 0 THEN least(pk.min_dp, public.kasir_payable(i.tenant_id, i.id)) ELSE 0 END, 'since', i.issued_at) AS j
      FROM public.packages pk JOIN public.invoices i ON i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id AND i.state = 'issued' AND i.branch_id <> a.branch_id
      JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
      JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
     WHERE pk.tenant_id = a.tenant_id AND pk.patient_id = ANY (v_who) AND pk.state = 'active' AND public.kasir_payable(i.tenant_id, i.id) > 0
    UNION ALL
    SELECT r.id, r.created_at, jsonb_build_object('kind', 'receivable', 'id', r.id, 'name', 'Piutang', 'branch', b.name, 'owed', r.amount - r.collected_amount - r.written_off_amount, 'least', 0, 'since', r.created_at)
      FROM public.receivables r JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
     WHERE r.tenant_id = a.tenant_id AND r.patient_id = ANY (v_who) AND r.state = 'open' AND r.branch_id <> a.branch_id) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_elsewhere_list(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_elsewhere_list(uuid, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.pay_elsewhere(p_key text, p_kind text, p_id uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  v_here uuid := coalesce(a.branch_id, p_branch);
  v_at timestamptz := clock_timestamp();
  i public.invoices;
  pk public.packages;
  r public.receivables;
  v_amount bigint;
  v_owed bigint;
  v_seen bigint;
  v_patient uuid;
  v_words text;
  v_top jsonb;
  v_pay jsonb;
  fmt CONSTANT text := 'FM999G999G999G999';
BEGIN
  IF p_key !~ '^[A-Za-z0-9_.:-]{8,120}$' OR p_key LIKE '%:cabang' OR v_here IS NULL OR coalesce(p_kind, '') NOT IN ('package','receivable')
     OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR jsonb_typeof(p -> 'owed') IS DISTINCT FROM 'number' OR (p ->> 'owed') !~ '^\d{1,13}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: elsewhere' USING ERRCODE = '22023';
  END IF;
  -- a paylater gives the money back through its provider only, and would lose that on the way through the balance
  IF coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','qris_manual') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: elsewhere_method' USING ERRCODE = '22023';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  v_seen := (p ->> 'owed')::bigint; -- what the form showed as owed: two people who take the same instalment do not both take it
  p := p - 'owed';
  IF p_kind = 'package' THEN
    SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = pk.invoice_id FOR UPDATE;
    IF i.id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
    ELSIF i.branch_id = v_here THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: same_branch' USING ERRCODE = '22023';
    ELSIF pk.state <> 'active' OR i.state <> 'issued' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_closed' USING ERRCODE = '55000';
    ELSIF EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: void_pending' USING ERRCODE = '55000';
    END IF;
    PERFORM 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id ORDER BY l.id FOR UPDATE;
    v_owed := public.kasir_payable(i.tenant_id, i.id);
    v_patient := i.patient_id;
    IF v_owed = 0 AND public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
    ELSIF v_amount > v_owed THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
    ELSIF public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) = 0 AND v_amount < pk.min_dp THEN
      RAISE EXCEPTION 'ERR_MIN_DP_NOT_MET: min_dp' USING ERRCODE = 'P0422';
    END IF;
    PERFORM public.promo_payment_check(i.tenant_id, i.id, jsonb_build_array(p)); -- a code that asks for its own way of paying looks at what the patient really pays with
    v_words := 'Bayar paket ' || (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id)
            || E'\nDijual di ' || (SELECT b.name FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id)
            || E'\nSisa yang belum dibayar Rp' || replace(to_char(v_owed - v_amount, fmt), ',', '.');
  ELSE
    SELECT * INTO r FROM public.receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF r.id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
    ELSIF r.branch_id = v_here THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: same_branch' USING ERRCODE = '22023';
    ELSIF r.state <> 'open' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receivable %', r.state USING ERRCODE = '55000';
    END IF;
    v_owed := r.amount - r.collected_amount - r.written_off_amount;
    v_patient := r.patient_id;
    IF v_amount > v_owed THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
    END IF;
    v_words := 'Pelunasan piutang di ' || (SELECT b.name FROM public.branches b WHERE b.tenant_id = r.tenant_id AND b.id = r.branch_id)
            || E'\nSisa piutang Rp' || replace(to_char(v_owed - v_amount, fmt), ',', '.');
  END IF;
  IF v_owed <> v_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: owed_changed' USING ERRCODE = '55000';
  END IF;
  v_top := public.balance_top_up_do(p_key, v_patient, v_here, p, v_words);
  IF p_kind = 'package' THEN
    v_pay := public.kasir_record_payment(i, p_key || ':cabang', jsonb_build_array(jsonb_build_object('method', 'balance', 'amount', v_amount)), NULL, a.staff_id, a.role, v_at);
    PERFORM public.audit_append('money_correction', 'receipt', (v_pay ->> 'receipt_id')::uuid, 'success', 'payment_received');
  ELSE
    v_pay := public.receivable_collect_do(p_key || ':cabang', r.id, jsonb_build_object('method', 'balance', 'amount', v_amount), true);
  END IF;
  RETURN jsonb_build_object('receipt_id', v_top -> 'receipt_id', 'number', v_top -> 'number', 'change', v_top -> 'change', 'owed', v_owed - v_amount);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_elsewhere(text, text, uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_elsewhere(text, text, uuid, uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- the promo of a bill paid at another branch asks for its way of paying after a method correction too
CREATE OR REPLACE FUNCTION public.payment_correction_blocker(p_tenant uuid, p_payment uuid, p_to text, p_details jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  y public.payments_now;
  v_at timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO y FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.id = p_payment;
  IF y.charge_id IS NOT NULL OR y.is_simulated THEN
    RETURN 'online';
  ELSIF y.method NOT IN ('cash','edc','transfer','qris_manual') THEN
    RETURN 'method_fixed';
  ELSIF NOT EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = y.tenant_id AND s.id = y.shift_id AND s.state = 'open') THEN
    RETURN 'shift_not_open';
  END IF;
  -- money of this payment went back, or is asked back, by the way it was recorded
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.refunds r ON r.tenant_id = al.tenant_id AND r.invoice_line_id = al.invoice_line_id AND r.state <> 'failed'
              WHERE al.tenant_id = y.tenant_id AND al.payment_id = y.id)
     OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = y.tenant_id AND d.receipt_id = y.receipt_id
                  AND (d.state = 'refunded' OR EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.invoice_line_id = d.applied_line_id AND r.state <> 'failed')
                    -- moved to the balance and asked back from there
                    OR d.state = 'moved_to_balance' AND EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.kind = 'balance' AND r.state <> 'failed' AND r.requested_at >= y.received_at
                         AND r.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, y.patient_id))))))
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.refunds r ON r.tenant_id = al.tenant_id AND r.kind = 'balance' AND r.state <> 'failed' AND r.requested_at >= y.received_at
                  AND r.patient_id = ANY (public.patient_cluster(y.tenant_id, public.patient_canonical(y.tenant_id, y.patient_id)))
                 WHERE al.tenant_id = y.tenant_id AND al.payment_id = y.id AND al.top_up_id IS NOT NULL) THEN
    RETURN 'refunded';
  END IF;
  -- a payout already took it (the terms of gateway_settlement_record)
  IF y.method IN ('edc','qris_manual') AND y.amount >
       coalesce((SELECT sum(x.amount) FROM public.payments_now x WHERE x.tenant_id = y.tenant_id AND x.branch_id = y.branch_id AND x.method = y.method AND NOT x.is_simulated), 0)
     - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = y.tenant_id AND d.branch_id = y.branch_id AND d.state = 'refunded' AND d.refund_method = y.method), 0)
     - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = y.tenant_id AND g.branch_id = y.branch_id AND g.method = y.method), 0) THEN
    RETURN 'settled';
  END IF;
  IF y.method = 'cash' AND y.amount > (SELECT e.expected FROM public.cash_shift_expected(y.tenant_id, y.shift_id) e WHERE e.method = 'cash') THEN
    RETURN 'drawer_short';
  END IF;
  IF p_to IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_to NOT IN ('cash','edc','transfer','qris_manual') OR p_to = y.method THEN
    RETURN 'method';
  ELSIF NOT public.kasir_method_enabled(p_to, v_at) THEN
    RETURN 'method_disabled';
  ELSIF p_details IS NOT NULL AND (p_to = 'cash' OR jsonb_typeof(p_details) <> 'object' OR p_details - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
          OR EXISTS (SELECT 1 FROM jsonb_each(p_details) d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RETURN 'details';
  ELSIF public.tender_refusal(p_to, p_details) IS NOT NULL THEN
    RETURN public.tender_refusal(p_to, p_details);
  END IF;
  IF p_to = 'qris_manual' THEN
    IF coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$' OR p_details - 'reference' <> '{}'::jsonb THEN
      RETURN 'qris_reference';
    ELSIF EXISTS (SELECT 1 FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.id <> y.id AND x.method = 'qris_manual' AND upper(x.details ->> 'reference') = upper(p_details ->> 'reference'))
       OR EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.payment_id <> y.id AND c.method_to = 'qris_manual' AND c.state IN ('pending','approved')
                     AND upper(c.details ->> 'reference') = upper(p_details ->> 'reference')) THEN
      RETURN 'qris_reference_used';
    END IF;
  END IF;
  -- a promo code given for one way of paying (0327) does not survive another way
  IF EXISTS (SELECT 1 FROM public.promo_usages u JOIN public.promo_code_versions v ON v.tenant_id = u.tenant_id AND v.id = u.version_id AND v.pay_method IS NOT NULL
              WHERE u.tenant_id = p_tenant AND u.invoice_id = coalesce(y.invoice_id, (SELECT o.invoice_id FROM public.receipts o WHERE o.tenant_id = p_tenant AND o.id = public.receipt_elsewhere(p_tenant, y.receipt_id))) AND u.state <> 'released'
                AND public.promo_pays_with(y.method, y.details, v.pay_method, v.pay_bank) AND NOT public.promo_pays_with(p_to, p_details, v.pay_method, v.pay_bank)) THEN
    RETURN 'promo_method';
  END IF;
  RETURN NULL;
END
$function$;
