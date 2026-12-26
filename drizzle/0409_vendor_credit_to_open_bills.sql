-- 0409_vendor_credit_to_open_bills: q-vendor
-- Repairs of 0331 after its outside review: credits reach every open bill, the date of a PPh 23 slip does not move, a wrong tax invoice number or
-- provider status can be corrected. Bodies from 0331, vendor_billing_exit_credit from 0119. Issued bills never change.
-- One credit may pay the same bill twice: first what is asked now, later the part whose PPh 23 slip never came. The amounts stay guarded by
-- remaining_rupiah, which only goes down under the clinic's billing lock.
ALTER TABLE public.vendor_credit_allocations DROP CONSTRAINT vendor_credit_allocations_key;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_withholding_now(p_invoice uuid, p_today date, OUT withholding_id uuid, OUT rate_bp integer, OUT amount integer, OUT held integer,
                                              OUT slip_state text, OUT expected_by date, OUT ends_on date, OUT lapsed boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  h public.vendor_withholdings;
  v_open integer;
  v_paid date;
BEGIN
  held := 0;
  lapsed := false;
  SELECT * INTO h FROM public.vendor_withholdings WHERE invoice_id = p_invoice AND state = 'active';
  IF h.id IS NULL THEN RETURN; END IF;
  withholding_id := h.id; rate_bp := h.rate_bp; amount := h.amount_rupiah;
  slip_state := (SELECT s.state FROM public.vendor_withholding_slips s WHERE s.withholding_id = h.id ORDER BY s.submitted_at DESC, s.id DESC LIMIT 1);
  v_open := public.vendor_invoice_outstanding(p_invoice);
  IF v_open <= h.amount_rupiah THEN
    -- the day the rest was paid: the first day on which all but the withheld part had come in; money after that day never moves the slip's date
    SELECT coalesce(min(y.d), (h.chosen_at AT TIME ZONE 'Asia/Jakarta')::date) INTO v_paid FROM (
      SELECT (x.at AT TIME ZONE 'Asia/Jakarta')::date AS d, sum(x.amount) OVER (ORDER BY x.at, x.id) AS paid FROM (
        SELECT p.settled_at AS at, a.id, a.amount_rupiah AS amount FROM public.vendor_payment_allocations a JOIN public.vendor_payments p ON p.id = a.payment_id WHERE a.invoice_id = p_invoice
        UNION ALL SELECT c.created_at, c.id, c.amount_rupiah FROM public.vendor_credit_allocations c WHERE c.invoice_id = p_invoice) x) y
     WHERE y.paid >= (SELECT i.total_rupiah FROM public.vendor_invoices i WHERE i.id = p_invoice) - h.amount_rupiah;
    expected_by := (date_trunc('month', v_paid) + interval '1 month 19 days')::date;
    ends_on := (date_trunc('month', v_paid) + interval '2 months - 1 day')::date;
  END IF;
  IF slip_state = 'accepted' OR v_open <= 0 THEN RETURN; END IF;
  lapsed := slip_state IS DISTINCT FROM 'submitted' AND coalesce(ends_on < p_today, false);
  IF NOT lapsed THEN held := least(h.amount_rupiah, v_open); END IF;
END
$$;--> statement-breakpoint
-- Credits left over go to the clinic's open bills, oldest first, each up to what is asked from the clinic now: a part withheld as PPh 23 waits for
-- its slip and takes no credit (0331 left such a bill out altogether, so it stayed open and was reminded beside an unused credit).
CREATE FUNCTION public.vendor_billing_spread(p_tenant uuid, p_today date) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i record;
  c record;
  v_left integer;
  v_take integer;
  v_total integer := 0;
BEGIN
  PERFORM public.vendor_billing_lock(p_tenant);
  FOR i IN SELECT v.id FROM public.vendor_invoices v WHERE v.tenant_id = p_tenant AND v.state = 'issued' ORDER BY v.period, v.id FOR UPDATE LOOP
    FOR c IN SELECT n.id, n.remaining_rupiah FROM public.vendor_credit_notes n WHERE n.tenant_id = p_tenant AND n.remaining_rupiah > 0
              ORDER BY n.created_at, n.id FOR UPDATE LOOP
      v_left := public.vendor_invoice_payable(i.id, p_today);
      EXIT WHEN v_left <= 0;
      v_take := least(v_left, c.remaining_rupiah);
      INSERT INTO public.vendor_credit_allocations (tenant_id, credit_id, invoice_id, amount_rupiah) VALUES (p_tenant, c.id, i.id, v_take);
      UPDATE public.vendor_credit_notes SET remaining_rupiah = remaining_rupiah - v_take WHERE id = c.id;
      v_total := v_total + v_take;
    END LOOP;
    PERFORM public.vendor_invoice_settle_state(i.id);
  END LOOP;
  RETURN v_total;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_spread(uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_billing_exit_credit(p_tenant uuid, p_exit date, p_service text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i public.vendor_invoices;
  v_unused integer;
  v_credit integer;
  v_cap integer;
BEGIN
  SELECT * INTO i FROM public.vendor_invoices WHERE tenant_id = p_tenant AND period = to_char(p_exit, 'YYYY-MM') FOR UPDATE;
  IF i.id IS NULL OR p_exit >= i.service_to OR EXISTS (SELECT 1 FROM public.vendor_credit_notes c WHERE c.source_invoice_id = i.id AND c.kind = 'exit_remainder') THEN
    RETURN;
  END IF;
  v_unused := i.service_to - greatest(p_exit, i.service_from - 1);
  v_credit := floor(i.fee_amount::numeric * v_unused / (i.proration ->> 'days_in_month')::integer);
  v_cap := i.amount_rupiah - coalesce((SELECT sum(c.amount_rupiah) FROM public.vendor_credit_notes c WHERE c.source_invoice_id = i.id
                                                                     AND c.kind IN ('waiver','credit','exit_remainder')), 0)::integer;
  v_credit := least(v_credit, v_cap);
  IF v_credit <= 0 THEN RETURN; END IF;
  INSERT INTO public.vendor_credit_notes (tenant_id, source_invoice_id, kind, amount_rupiah, remaining_rupiah, reason, created_by)
  VALUES (p_tenant, i.id, 'exit_remainder', v_credit, v_credit, 'Sisa periode setelah tanggal keluar', public.vendor_service_name(p_service));
  PERFORM public.vendor_billing_spread(p_tenant, (now() AT TIME ZONE 'Asia/Jakarta')::date);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_billing_issue_tenant(p_tenant uuid, p_now timestamptz, p_service text, OUT issued integer, OUT held integer)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q record;
  v_exit date;
  v_seq bigint;
  v_id uuid;
BEGIN
  issued := 0;
  held := 0;
  IF p_service IS NULL OR p_service !~ '^[a-z][a-z_.-]{1,60}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a named executing service issues invoices' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry t WHERE t.id = p_tenant) THEN RETURN; END IF;
  PERFORM public.vendor_billing_lock(p_tenant);
  -- older open bills before a new one: a credit left from a payment never waits beside a bill that is reminded
  PERFORM public.vendor_billing_spread(p_tenant, (p_now AT TIME ZONE 'Asia/Jakarta')::date);
  FOR q IN SELECT * FROM public.vendor_billing_plan_tenant(p_tenant, p_now) ORDER BY period LOOP
    IF q.vat IS NULL THEN
      PERFORM public.vendor_billing_review(p_tenant, 'tax_status_unknown', NULL, q.period);
      held := held + 1;
      CONTINUE;
    END IF;
    -- the internal number from a sequence: never blocks, so the issuer holds only per-tenant locks (0120)
    v_seq := nextval('public.vendor_invoice_number_seq');
    INSERT INTO public.vendor_invoices (tenant_id, number, kind, period, service_from, service_to, issue_date, due_date, fee_version_id,
                                        fee_source, fee_amount, proration, amount_rupiah, vat_rupiah, total_rupiah, tax_basis, created_by)
    VALUES (p_tenant, 'VND-' || to_char(q.issue_date, 'YYYYMM') || '-' || CASE WHEN v_seq < 10000 THEN lpad(v_seq::text, 4, '0') ELSE v_seq::text END, q.kind, q.period,
            q.service_from, q.service_to, q.issue_date, q.due_date, q.fee_version_id, CASE WHEN q.fee_version_id IS NULL THEN 'default' ELSE 'version' END, q.fee_amount,
            jsonb_build_object('days', q.days, 'days_in_month', q.days_in_month, 'formula', 'floor(fee * days / days_in_month)'),
            q.amount, q.vat, q.amount + q.vat, q.basis, public.vendor_service_name(p_service))
    RETURNING id INTO v_id;
    PERFORM public.vendor_billing_allocate(p_tenant, v_id);
    PERFORM public.vendor_log(NULL, NULL, NULL, 'vendor_invoice_issue', p_tenant, v_id, 'success', NULL, NULL, NULL, public.vendor_service_name(p_service));
    issued := issued + 1;
  END LOOP;
  -- exit: the advance-billed remainder of the exit month, per day from the frozen monthly fee, capped (§2 exit)
  SELECT (min(e.at) AT TIME ZONE 'Asia/Jakarta')::date INTO v_exit FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant AND e.to_state = 'exit';
  IF v_exit IS NOT NULL THEN
    PERFORM public.vendor_billing_exit_credit(p_tenant, v_exit, p_service);
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_transfer_record(p_token text, p_ip text, p_invoice uuid, p_key text, p_received_on date, p_amount integer, p_sender text, p_reference text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  i public.vendor_invoices;
  t public.vendor_bank_transfers;
  v_ref text := upper(regexp_replace(coalesce(p_reference, ''), '[^A-Za-z0-9]', '', 'g'));
  v_bad text;
  v_id uuid;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_roles text[] := ARRAY['vendor_finance'];
BEGIN
  SELECT * INTO i FROM public.vendor_invoices WHERE id = p_invoice;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_transfer_record', i.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF i.id IS NULL THEN v_bad := 'not_found';
  ELSIF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_received_on IS NULL OR p_received_on > v_today OR p_received_on < v_today - 366
     OR p_amount IS NULL OR p_amount <= 0 OR length(btrim(coalesce(p_sender, ''))) NOT BETWEEN 2 AND 120
     OR length(btrim(coalesce(p_reference, ''))) NOT BETWEEN 4 AND 80 OR length(v_ref) < 4 THEN v_bad := 'invalid_input';
  ELSE
    -- one lock for the reference and the key: two people typing the same line of the statement
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_bank_transfer', 0));
    SELECT * INTO t FROM public.vendor_bank_transfers WHERE command_key = p_key;
    IF t.id IS NOT NULL THEN
      IF t.invoice_id = i.id AND t.amount_rupiah = p_amount AND t.reference_key = v_ref AND t.received_on = p_received_on
         AND t.sender_name = btrim(p_sender) AND t.recorded_by = w.staff_id THEN
        PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
        RETURN jsonb_build_object('ok', true, 'id', t.id, 'replayed', true);
      END IF;
      v_bad := 'key_reused';
    ELSIF EXISTS (SELECT 1 FROM public.vendor_bank_transfers b WHERE b.reference_key = v_ref AND b.state <> 'rejected') THEN v_bad := 'reference_used';
    END IF;
  END IF;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_transfer_record', i.tenant_id, i.id, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_IDEMPOTENCY_CONFLICT' END, 'reason', v_bad);
  END IF;
  INSERT INTO public.vendor_bank_transfers (tenant_id, invoice_id, command_key, received_on, amount_rupiah, sender_name, bank_reference, reference_key, recorded_by, recorded_as)
  VALUES (i.tenant_id, i.id, p_key, p_received_on, p_amount, btrim(p_sender), btrim(p_reference), v_ref, w.staff_id, w.role) RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_transfer_record', i.tenant_id, v_id, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'replayed', false);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_transfer_decide(p_token text, p_ip text, p_transfer uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  t public.vendor_bank_transfers;
  i public.vendor_invoices;
  v_bad text;
  v_pay uuid;
  v_alloc integer;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_roles text[] := ARRAY['platform_owner'];
BEGIN
  SELECT * INTO t FROM public.vendor_bank_transfers WHERE id = p_transfer;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_transfer_decide', t.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF t.id IS NOT NULL THEN
    PERFORM public.vendor_billing_lock(t.tenant_id);
    SELECT * INTO i FROM public.vendor_invoices WHERE id = t.invoice_id FOR UPDATE;
    SELECT * INTO t FROM public.vendor_bank_transfers WHERE id = p_transfer FOR UPDATE;
  END IF;
  v_bad := CASE WHEN t.id IS NULL THEN 'not_found' WHEN t.recorded_by = w.staff_id THEN 'approver_is_requester' WHEN t.state <> 'recorded' THEN 'already_decided'
                WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_transfer_decide', t.tenant_id, p_transfer, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'approver_is_requester' THEN 'ERR_APPROVER_IS_REQUESTER'
                                                             WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.vendor_bank_transfers SET state = CASE WHEN p_approve THEN 'confirmed' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = clock_timestamp(),
         decision_reason = nullif(btrim(p_reason), '') WHERE id = t.id;
  IF p_approve THEN
    INSERT INTO public.vendor_payments (tenant_id, transfer_id, invoice_id, settled_rupiah, settled_at)
    VALUES (t.tenant_id, t.id, t.invoice_id, t.amount_rupiah, t.received_on::timestamp AT TIME ZONE 'Asia/Jakarta') RETURNING id INTO v_pay;
    -- the part the clinic withholds as PPh 23 waits for its slip: money above the rest is for its other bills, then a credit
    v_alloc := least(CASE WHEN i.state = 'issued' THEN greatest(public.vendor_invoice_payable(i.id, v_today), 0) ELSE 0 END, t.amount_rupiah);
    IF v_alloc > 0 THEN
      INSERT INTO public.vendor_payment_allocations (tenant_id, payment_id, invoice_id, amount_rupiah) VALUES (t.tenant_id, v_pay, i.id, v_alloc);
      PERFORM public.vendor_invoice_settle_state(i.id);
    END IF;
    IF t.amount_rupiah > v_alloc THEN
      INSERT INTO public.vendor_credit_notes (tenant_id, source_invoice_id, kind, amount_rupiah, remaining_rupiah, reason, payment_id, created_by)
      VALUES (t.tenant_id, i.id, 'overpayment', t.amount_rupiah - v_alloc, t.amount_rupiah - v_alloc, 'Transfer melebihi sisa tagihan', v_pay, 'billing.transfer');
      PERFORM public.vendor_billing_spread(t.tenant_id, v_today);
    END IF;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_transfer_decide', t.tenant_id, t.id, 'success', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'confirmed' ELSE 'rejected' END);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_slip_decide(p_token text, p_ip text, p_slip uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  s record;
  v_bad text;
  v_roles text[] := ARRAY['vendor_finance'];
BEGIN
  SELECT x.id, x.tenant_id, x.state, x.amount_rupiah, h.invoice_id INTO s FROM public.vendor_withholding_slips x JOIN public.vendor_withholdings h ON h.id = x.withholding_id WHERE x.id = p_slip;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_slip_decide', s.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF s.id IS NOT NULL THEN
    PERFORM public.vendor_billing_lock(s.tenant_id);
    PERFORM 1 FROM public.vendor_invoices WHERE id = s.invoice_id FOR UPDATE;
    s.state := (SELECT x.state FROM public.vendor_withholding_slips x WHERE x.id = p_slip FOR UPDATE);
  END IF;
  v_bad := CASE WHEN s.id IS NULL THEN 'not_found' WHEN s.state <> 'submitted' THEN 'already_decided'
                WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input'
                -- waived after the slip was sent: nothing was paid, so nothing was withheld; the slip can only be refused
                WHEN p_approve AND EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.id = s.invoice_id AND i.state = 'waived') THEN 'invoice_closed' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_slip_decide', s.tenant_id, p_slip, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.vendor_withholding_slips SET state = CASE WHEN p_approve THEN 'accepted' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = clock_timestamp(),
         decision_reason = nullif(btrim(p_reason), '') WHERE id = s.id;
  IF p_approve AND s.amount_rupiah > 0 THEN
    INSERT INTO public.vendor_credit_notes (tenant_id, source_invoice_id, kind, amount_rupiah, remaining_rupiah, reason, slip_id, created_by)
    VALUES (s.tenant_id, s.invoice_id, 'withholding', s.amount_rupiah, s.amount_rupiah, 'Bukti potong PPh 23 diterima', s.id, 'billing.slip');
    PERFORM public.vendor_billing_allocate(s.tenant_id, s.invoice_id);
    -- the bill was paid in full before: the credit goes to the clinic's other open bills first
    PERFORM public.vendor_billing_spread(s.tenant_id, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_slip_decide', s.tenant_id, s.id, 'success', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'accepted' ELSE 'rejected' END);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_tax_invoice_record(p_token text, p_ip text, p_invoice uuid, p_number text, p_issued_on date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  i public.vendor_invoices;
  v_no text := regexp_replace(coalesce(p_number, ''), '[ .-]', '', 'g');
  v_bad text;
  v_roles text[] := ARRAY['vendor_finance'];
BEGIN
  SELECT * INTO i FROM public.vendor_invoices WHERE id = p_invoice;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_tax_invoice', i.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF i.id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('vendor_tax_invoice', 0)); END IF;
  v_bad := CASE WHEN i.id IS NULL THEN 'not_found' WHEN i.tax_basis ->> 'status' IS DISTINCT FROM 'pkp' THEN 'bill_without_vat'
                WHEN v_no !~ '^[0-9]{16,17}$' OR p_issued_on IS NULL OR p_issued_on > (now() AT TIME ZONE 'Asia/Jakarta')::date OR p_issued_on < i.issue_date - 31 THEN 'invalid_input'
                -- only the number a bill carries now: one typed on the wrong bill and corrected there is free for the right bill
                WHEN EXISTS (SELECT 1 FROM public.vendor_tax_invoices t WHERE t.number = v_no AND t.invoice_id <> i.id
                               AND public.vendor_tax_invoice_of(t.invoice_id) ->> 'number' = v_no) THEN 'number_used' END;
  IF v_bad IS NULL AND public.vendor_tax_invoice_of(i.id) IS DISTINCT FROM jsonb_build_object('number', v_no, 'date', p_issued_on) THEN
    INSERT INTO public.vendor_tax_invoices (tenant_id, invoice_id, number, issued_on, recorded_by, recorded_as) VALUES (i.tenant_id, i.id, v_no, p_issued_on, w.staff_id, w.role);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_tax_invoice', i.tenant_id, i.id, CASE WHEN v_bad IS NULL THEN 'success' ELSE 'denied' END, v_bad, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN CASE WHEN v_bad IS NULL THEN jsonb_build_object('ok', true) ELSE jsonb_build_object('ok', false, 'code',
    CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad) END;
END
$$;--> statement-breakpoint
-- Dates are written as dates ('tomorrow' and 'infinity' are words PostgreSQL also reads). settlement_rule 'none': the status has no meaning any more.
CREATE OR REPLACE FUNCTION public.vendor_billing_decision_ok(p_kind text, p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  RETURN coalesce(CASE p_kind
    WHEN 'tax_status' THEN jsonb_typeof(p -> 'is_pkp') = 'boolean' AND CASE WHEN (p ->> 'is_pkp')::boolean THEN p ->> 'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND (p ->> 'from')::date >= '2000-01-01' ELSE p ->> 'from' IS NULL END
    WHEN 'tax_treatment' THEN p = '{}'::jsonb
    WHEN 'income_tax' THEN p ->> 'rate_bp' IN ('200','50','0') AND jsonb_typeof(p -> 'rate_bp') = 'number'
                           AND CASE WHEN p ->> 'rate_bp' = '200' THEN p ->> 'valid_until' IS NULL ELSE p ->> 'valid_until' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND (p ->> 'valid_until')::date >= '2000-01-01' END
    WHEN 'bank_account' THEN length(btrim(p ->> 'bank')) BETWEEN 2 AND 60 AND p ->> 'number' ~ '^[0-9]{6,20}$' AND length(btrim(p ->> 'holder')) BETWEEN 3 AND 120
    WHEN 'fee_bearer' THEN p ->> 'bearer' IN ('vendor','none')
    WHEN 'settlement_rule' THEN p ->> 'meaning' IN ('settled','expired','failed','none') AND p ->> 'status' ~ '^[A-Z0-9_]{2,40}$'
  END, false);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_decision_request(p_token text, p_ip text, p_kind text, p_payload jsonb, p_evidence text, p_responsible text, p_responsible_on date,
                                                       p_effective date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_id uuid;
  v_bad text;
  v_tax boolean := coalesce(p_kind IN ('tax_status','tax_treatment','income_tax'), false);
  v_roles text[] := ARRAY['vendor_finance','platform_owner'];
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_decision_request', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF NOT public.vendor_billing_decision_ok(p_kind, p_payload) OR length(btrim(coalesce(p_evidence, ''))) NOT BETWEEN 3 AND 200
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500
     OR v_tax AND (length(btrim(coalesce(p_responsible, ''))) NOT BETWEEN 3 AND 120 OR p_responsible_on IS NULL OR p_responsible_on > v_today OR NOT isfinite(p_responsible_on))
     OR p_kind = 'income_tax' AND (NOT isfinite(coalesce(p_effective, v_today)) OR (p_payload ->> 'valid_until')::date < coalesce(p_effective, v_today)) THEN
    v_bad := 'invalid_input';
  END IF;
  IF v_bad IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_billing_decision:' || p_kind, 0));
    IF EXISTS (SELECT 1 FROM public.vendor_billing_decisions d WHERE d.kind = p_kind AND d.state = 'pending') THEN v_bad := 'already_pending'; END IF;
  END IF;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_request', NULL, NULL, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_IDEMPOTENCY_CONFLICT' END, 'reason', v_bad);
  END IF;
  INSERT INTO public.vendor_billing_decisions (kind, payload, evidence_ref, responsible_name, responsible_on, effective_from, reason, requested_by, requested_as)
  VALUES (p_kind, p_payload, btrim(p_evidence), CASE WHEN v_tax THEN btrim(p_responsible) END, CASE WHEN v_tax THEN p_responsible_on END,
          coalesce(CASE p_kind WHEN 'tax_status' THEN (p_payload ->> 'from')::date WHEN 'income_tax' THEN p_effective END, v_today), btrim(p_reason), w.staff_id, w.role)
  RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_request', NULL, v_id, 'success', p_kind, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_decision_decide(p_token text, p_ip text, p_decision uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  d public.vendor_billing_decisions;
  v public.vendor_profile;
  v_bad text;
  v_roles text[] := ARRAY['platform_owner'];
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_decision_decide', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO d FROM public.vendor_billing_decisions WHERE id = p_decision FOR UPDATE;
  IF d.id IS NOT NULL AND p_approve THEN
    SELECT * INTO v FROM public.vendor_profile WHERE id = 1 FOR UPDATE;
    PERFORM 1 FROM public.vendor_billing_policy WHERE id = 1 FOR UPDATE;
  END IF;
  v_bad := CASE
    WHEN d.id IS NULL THEN 'not_found'
    WHEN d.requested_by = w.staff_id THEN 'approver_is_requester'
    WHEN d.state <> 'pending' THEN 'already_decided'
    WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input'
    WHEN NOT p_approve THEN NULL
    WHEN NOT EXISTS (SELECT 1 FROM public.vendor_staff s JOIN public.vendor_staff_roles r ON r.staff_id = s.id AND r.role = d.requested_as
                      WHERE s.id = d.requested_by AND s.state = 'active') THEN 'requester_inactive'
    WHEN d.kind = 'tax_status' AND v.id IS NULL THEN 'profile_missing'
    -- a clinic must not pay through a provider whose "settled" status nobody confirmed
    WHEN d.kind = 'fee_bearer' AND d.payload ->> 'bearer' = 'vendor'
         AND NOT EXISTS (SELECT 1 FROM public.autolaris_settlement_rules s WHERE s.meaning = 'settled' AND s.confirmed) THEN 'settlement_rule_first'
    -- a wrong meaning can be corrected, but never the last "settled" status while clinics can pay through the provider
    WHEN d.kind = 'settlement_rule' AND d.payload ->> 'meaning' <> 'settled' AND EXISTS (SELECT 1 FROM public.vendor_billing_policy p WHERE p.id = 1 AND p.channel_fee_bearer = 'vendor')
         AND NOT EXISTS (SELECT 1 FROM public.autolaris_settlement_rules s WHERE s.meaning = 'settled' AND s.confirmed AND s.status <> d.payload ->> 'status') THEN 'close_payments_first' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_decide', NULL, p_decision, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'approver_is_requester' THEN 'ERR_APPROVER_IS_REQUESTER'
                                                             WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.vendor_billing_decisions SET state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = clock_timestamp(),
         decision_reason = nullif(btrim(p_reason), '') WHERE id = d.id;
  IF p_approve THEN
    CASE d.kind
      WHEN 'tax_status' THEN
        UPDATE public.vendor_profile SET is_pkp = (d.payload ->> 'is_pkp')::boolean, pkp_effective_from = (d.payload ->> 'from')::date, tax_evidence_ref = d.evidence_ref,
               updated_at = now() WHERE id = 1;
        INSERT INTO public.vendor_profile_changes (actor_account_id, actor_role, field, old_value, new_value, reason)
        SELECT w.account_id, w.role, k, to_jsonb(v) -> k, to_jsonb(p) -> k, d.reason FROM public.vendor_profile p, unnest(ARRAY['is_pkp','pkp_effective_from','tax_evidence_ref']) k
         WHERE p.id = 1 AND to_jsonb(v) -> k IS DISTINCT FROM to_jsonb(p) -> k;
      WHEN 'tax_treatment' THEN UPDATE public.vendor_billing_policy SET tax_treatment_ref = d.evidence_ref WHERE id = 1;
      WHEN 'fee_bearer' THEN UPDATE public.vendor_billing_policy SET channel_fee_bearer = nullif(d.payload ->> 'bearer', 'none'),
             fee_bearer_ref = CASE WHEN d.payload ->> 'bearer' = 'vendor' THEN d.evidence_ref END WHERE id = 1;
      WHEN 'settlement_rule' THEN
        UPDATE public.autolaris_settlement_rules SET confirmed = false WHERE status = d.payload ->> 'status' AND confirmed AND meaning <> d.payload ->> 'meaning';
        INSERT INTO public.autolaris_settlement_rules AS s (meaning, status, confirmed, evidence_ref, confirmed_by)
        SELECT d.payload ->> 'meaning', d.payload ->> 'status', true, d.evidence_ref, w.staff_id WHERE d.payload ->> 'meaning' <> 'none'
        ON CONFLICT ON CONSTRAINT autolaris_settlement_rules_key DO UPDATE SET confirmed = true, flag = NULL, evidence_ref = excluded.evidence_ref, confirmed_by = excluded.confirmed_by;
      ELSE NULL; -- income_tax and bank_account are read from the approved decision itself
    END CASE;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_decide', NULL, d.id, 'success', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_withholding_choose(p_key text, p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  i public.vendor_invoices;
  h public.vendor_withholdings;
  tx record;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance withholds tax on the server fee' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: key' USING ERRCODE = '22023'; END IF;
  PERFORM public.vendor_billing_lock(a.tenant_id);
  SELECT * INTO i FROM public.vendor_invoices WHERE tenant_id = a.tenant_id AND id = p_invoice FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO h FROM public.vendor_withholdings WHERE tenant_id = a.tenant_id AND command_key = p_key;
  IF h.id IS NOT NULL THEN
    IF h.invoice_id <> i.id THEN RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: key_reused' USING ERRCODE = '40001'; END IF;
    RETURN jsonb_build_object('id', h.id, 'amount', h.amount_rupiah, 'replayed', true);
  END IF;
  IF i.state NOT IN ('issued','paid') THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_closed' USING ERRCODE = '40001'; END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_withholdings x WHERE x.invoice_id = i.id AND x.state = 'active') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: withholding_active' USING ERRCODE = '40001';
  END IF;
  -- an open VA or QRIS asks the full amount: it must end first
  IF EXISTS (SELECT 1 FROM public.vendor_payment_attempts x WHERE x.invoice_id = i.id AND x.state IN ('creating','pending','unknown')) AND i.state = 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attempt_open' USING ERRCODE = '40001';
  END IF;
  -- the rate of the day the bill was paid, not of the day the choice is made afterwards
  SELECT * INTO tx FROM public.vendor_income_tax_on(coalesce(
    (SELECT min((p.settled_at AT TIME ZONE 'Asia/Jakarta')::date) FROM public.vendor_payment_allocations x JOIN public.vendor_payments p ON p.id = x.payment_id WHERE x.invoice_id = i.id),
    (now() AT TIME ZONE 'Asia/Jakarta')::date));
  IF tx.rate_bp IS NULL THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: income_tax_pending' USING ERRCODE = '40001'; END IF;
  -- the full fee without VAT, not the 11/12 base; half a rupiah and more goes up (PMK 141/2015 Pasal 1; PER-11/PJ/2025 Pasal 129)
  INSERT INTO public.vendor_withholdings (tenant_id, invoice_id, command_key, decision_id, rate_bp, basis_rupiah, amount_rupiah, source_text, chosen_by, chosen_as)
  VALUES (a.tenant_id, i.id, p_key, tx.decision_id, tx.rate_bp, i.amount_rupiah, round(i.amount_rupiah::numeric * tx.rate_bp / 10000), tx.source_text, a.staff_id, a.role)
  RETURNING * INTO h;
  PERFORM public.audit_append('money_correction', 'vendor_withholding', h.id, 'success', 'vendor_withholding_choose');
  RETURN jsonb_build_object('id', h.id, 'amount', h.amount_rupiah, 'replayed', false);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_withholding_cancel(p_invoice uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  h public.vendor_withholdings;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance withholds tax on the server fee' USING ERRCODE = '42501';
  END IF;
  PERFORM public.vendor_billing_lock(a.tenant_id);
  PERFORM 1 FROM public.vendor_invoices WHERE tenant_id = a.tenant_id AND id = p_invoice FOR UPDATE;
  SELECT * INTO h FROM public.vendor_withholdings WHERE tenant_id = a.tenant_id AND invoice_id = p_invoice AND state = 'active' FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: no active withholding' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_withholding_slips s WHERE s.withholding_id = h.id AND s.state <> 'rejected') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slip_sent' USING ERRCODE = '40001';
  END IF;
  -- an open VA or QRIS asks the lower amount: it must end first
  IF EXISTS (SELECT 1 FROM public.vendor_payment_attempts x WHERE x.invoice_id = p_invoice AND x.state IN ('creating','pending','unknown'))
     AND EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.id = p_invoice AND i.state = 'issued') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attempt_open' USING ERRCODE = '40001';
  END IF;
  UPDATE public.vendor_withholdings SET state = 'cancelled', cancelled_at = clock_timestamp() WHERE id = h.id;
  -- the part is asked again: a credit that waits pays it now
  PERFORM public.vendor_billing_spread(a.tenant_id, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  PERFORM public.audit_append('money_correction', 'vendor_withholding', h.id, 'success', 'vendor_withholding_cancel');
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_withholding_slip(p_key text, p_invoice uuid, p_number text, p_date date, p_amount integer, p_file_name text, p_content bytea, p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  i public.vendor_invoices;
  h public.vendor_withholdings;
  s public.vendor_withholding_slips;
  v_no text := upper(btrim(coalesce(p_number, '')));
  v_type text;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance sends a withholding slip' USING ERRCODE = '42501';
  END IF;
  -- the type comes from the bytes and the checksum is recomputed here, never the caller's
  v_type := public.media_sniff(p_content);
  IF p_content IS NULL OR octet_length(p_content) NOT BETWEEN 1 AND 5242880 OR v_type IS NULL OR p_sha256 IS DISTINCT FROM encode(sha256(p_content), 'hex') THEN
    RAISE EXCEPTION 'ERR_INVALID_FILE: PDF, PNG or JPEG up to 5 MB' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR v_no !~ '^[A-Z0-9./-]{4,60}$' OR p_amount IS NULL OR p_amount < 0
     OR length(btrim(coalesce(p_file_name, ''))) NOT BETWEEN 1 AND 200 OR p_file_name ~ '[/\\]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: slip' USING ERRCODE = '22023';
  END IF;
  PERFORM public.vendor_billing_lock(a.tenant_id);
  SELECT * INTO i FROM public.vendor_invoices WHERE tenant_id = a.tenant_id AND id = p_invoice FOR UPDATE;
  SELECT * INTO h FROM public.vendor_withholdings WHERE tenant_id = a.tenant_id AND invoice_id = p_invoice AND state = 'active' FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: no active withholding' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO s FROM public.vendor_withholding_slips WHERE tenant_id = a.tenant_id AND command_key = p_key;
  IF s.id IS NOT NULL THEN
    IF s.withholding_id <> h.id OR s.sha256 <> p_sha256 OR s.slip_number <> v_no OR s.amount_rupiah <> p_amount OR s.slip_date IS DISTINCT FROM p_date THEN RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: key_reused' USING ERRCODE = '40001'; END IF;
    RETURN jsonb_build_object('id', s.id, 'replayed', true);
  END IF;
  -- a waived bill was never paid: nothing was withheld on it
  IF i.state = 'waived' THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_closed' USING ERRCODE = '40001'; END IF;
  IF p_date IS NULL OR p_date > (now() AT TIME ZONE 'Asia/Jakarta')::date OR p_date < i.issue_date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: slip_date' USING ERRCODE = '22023';
  END IF;
  IF p_amount > h.amount_rupiah OR p_amount = 0 AND h.amount_rupiah > 0 THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: slip_amount' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_withholding_slips x WHERE x.withholding_id = h.id AND x.state <> 'rejected') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slip_sent' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_withholding_slips x WHERE x.tenant_id = a.tenant_id AND x.slip_number = v_no AND x.state <> 'rejected') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slip_number_used' USING ERRCODE = '40001';
  END IF;
  INSERT INTO public.vendor_withholding_slips (tenant_id, withholding_id, command_key, slip_number, slip_date, amount_rupiah, file_name, media_type, sha256, content, submitted_by, submitted_as)
  VALUES (a.tenant_id, h.id, p_key, v_no, p_date, p_amount, btrim(p_file_name), v_type, p_sha256, p_content, a.staff_id, a.role) RETURNING id INTO s.id;
  PERFORM public.audit_append('money_correction', 'vendor_withholding_slip', s.id, 'success', 'vendor_withholding_slip');
  RETURN jsonb_build_object('id', s.id, 'replayed', false);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_billing_bayar_begin(p_key text, p_invoice uuid, p_channel text, p_channels text[], p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  i public.vendor_invoices;
  x public.vendor_payment_attempts;
  p public.vendor_billing_policy;
  v_out integer;
  v_seq integer;
  v_id uuid;
  v_reff text;
  v_token text;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance pays the server fee' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_channel IS NULL OR p_channel !~ '^[A-Z0-9_]{2,20}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: bayar' USING ERRCODE = '22023';
  END IF;
  -- the lock before the key: the second click of a double click waits and then reads the first attempt
  PERFORM public.vendor_billing_lock(a.tenant_id);
  SELECT * INTO x FROM public.vendor_payment_attempts WHERE tenant_id = a.tenant_id AND command_key = p_key;
  IF x.id IS NOT NULL THEN
    -- a replay never receives the finish token (a2-1): the first caller finishes, or recovery + Advice resolve it
    RETURN jsonb_build_object('attempt_id', x.id, 'reff_id', x.reff_id, 'amount', x.amount_rupiah, 'channel', x.channel_code,
                              'expires_at', x.expires_at, 'generation', x.generation, 'state', x.state, 'replayed', true);
  END IF;
  IF p_channels IS NULL OR NOT p_channel = ANY (p_channels) OR p_channel = 'COD' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: channel_unavailable' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.vendor_invoices WHERE tenant_id = a.tenant_id AND id = p_invoice FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO p FROM public.vendor_billing_policy WHERE id = 1;
  IF p.channel_fee_bearer IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: fee_policy_pending' USING ERRCODE = '40001';
  ELSIF p.channel_fee_bearer <> 'vendor' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: fee_policy_unsupported' USING ERRCODE = '40001';
  END IF;
  IF i.state <> 'issued' THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_closed' USING ERRCODE = '40001'; END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_payment_attempts WHERE invoice_id = i.id AND state IN ('creating','pending','unknown')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attempt_open' USING ERRCODE = '40001';
  END IF;
  -- the part the clinic withholds as PPh 23 is not asked again (V3)
  v_out := public.vendor_invoice_payable(i.id, (p_now AT TIME ZONE 'Asia/Jakarta')::date);
  IF v_out <= 0 THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_payable' USING ERRCODE = '40001'; END IF;
  SELECT coalesce(max(seq), 0) + 1 INTO v_seq FROM public.vendor_payment_attempts WHERE invoice_id = i.id;
  v_reff := 'SF' || replace(substring(i.number FROM 5), '-', '') || 'A' || v_seq::text;
  v_token := translate(encode(public.gen_random_bytes(32), 'base64'), '+/=', '-_');
  INSERT INTO public.vendor_payment_attempts (tenant_id, invoice_id, seq, reff_id, command_key, channel_code, amount_rupiah, expires_at,
                                              created_by, created_as, finish_token_hash)
  VALUES (a.tenant_id, i.id, v_seq, v_reff, p_key, p_channel, v_out, p_now + interval '24 hours', a.staff_id, a.role,
          encode(public.digest(v_token, 'sha256'), 'hex'))
  RETURNING id INTO v_id;
  PERFORM public.audit_append('money_correction', 'vendor_payment_attempt', v_id, 'success', 'vendor_bayar_begin');
  RETURN jsonb_build_object('attempt_id', v_id, 'reff_id', v_reff, 'amount', v_out, 'channel', p_channel, 'expires_at', p_now + interval '24 hours',
                            'generation', 1, 'state', 'creating', 'replayed', false, 'finish_token', v_token);
END
$$;
