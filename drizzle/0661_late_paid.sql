-- 0661_late_paid: a vendor-bill payment that AutoLaris reports as paid after the attempt ended is booked, or a person is told (DEC-383).
-- Expand-only; R3 (money), REVIEW_REQUIRED. Newest bodies before this file: vendor_billing_guard 0331, vendor_billing_advice_due, vendor_billing_advice_record and
-- vendor_billing_recover 0119, vendor_billing_review_stands and vendor_console_billing 0660. No row is changed; no port is switched on; no job runs Advice yet.
ALTER TABLE public.vendor_billing_reviews DROP CONSTRAINT vendor_billing_reviews_check;
--> statement-breakpoint
ALTER TABLE public.vendor_billing_reviews ADD CONSTRAINT vendor_billing_reviews_check CHECK (kind in ('advice_unconfirmed','amount_mismatch','attempt_unknown','tax_status_unknown','total_mismatch','attempt_overdue')
  and (subject_id is not null) <> (period is not null) and (period is null or period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'));
--> statement-breakpoint
DROP INDEX public.vendor_payment_attempts_advice_idx;
--> statement-breakpoint
CREATE INDEX vendor_payment_attempts_advice_idx ON public.vendor_payment_attempts USING btree (advice_next_at) WHERE provider_trx_id is not null and state in ('pending','unknown','expired','failed');
--> statement-breakpoint
-- How long AutoLaris is asked about an attempt, the one place for it: every hour until expiry + 24 hours, then once a day until expiry + 30 days, then NULL.
-- NULL also for a missing time, so a caller that reads NULL as "over" refuses a missing p_now itself (vendor_billing_recover); expires_at is NOT NULL.
-- 30 days is our proposal: AutoLaris has not said how long it answers. Every reader below follows this function.
CREATE FUNCTION public.vendor_billing_advice_step(p_expires timestamptz, p_now timestamptz) RETURNS interval
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_now <= p_expires + interval '24 hours' THEN interval '1 hour' WHEN p_now <= p_expires + interval '30 days' THEN interval '1 day' END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_advice_step(timestamptz, timestamptz) FROM PUBLIC;
--> statement-breakpoint
-- Body of 0331; changed: failed -> paid, as expired -> paid (a paid attempt has a provider id by vendor_payment_attempts_check).
CREATE OR REPLACE FUNCTION public.vendor_billing_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o jsonb;
  n jsonb;
  k text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: % rows are never deleted', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  n := to_jsonb(NEW);
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'vendor_invoices' AND n ->> 'state' <> 'issued'
       OR TG_TABLE_NAME = 'vendor_payment_attempts' AND n ->> 'state' <> 'creating'
       OR TG_TABLE_NAME = 'vendor_credit_notes' AND (n ->> 'remaining_rupiah')::integer <> (n ->> 'amount_rupiah')::integer
       OR TG_TABLE_NAME IN ('vendor_billing_decisions','vendor_bank_transfers','vendor_withholdings','vendor_withholding_slips')
          AND n ->> 'state' NOT IN ('pending','recorded','active','submitted') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: % starts in its initial state', TG_TABLE_NAME USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;
  o := to_jsonb(OLD);
  FOREACH k IN ARRAY CASE TG_TABLE_NAME
      WHEN 'vendor_invoices' THEN ARRAY['state','closed_at']
      WHEN 'vendor_payment_attempts' THEN ARRAY['state','generation','provider_trx_id','provider_admin','provider_total','instruction','rc','ket',
                                                'advice_next_at','advice_count','closed_by','updated_at']
      WHEN 'vendor_credit_notes' THEN ARRAY['remaining_rupiah']
      WHEN 'autolaris_settlement_rules' THEN ARRAY['confirmed','flag','evidence_ref','confirmed_by']
      WHEN 'vendor_billing_policy' THEN ARRAY['channel_fee_bearer','fee_bearer_ref','tax_treatment_ref']
      WHEN 'vendor_billing_decisions' THEN ARRAY['state','decided_by','decided_at','decision_reason']
      WHEN 'vendor_bank_transfers' THEN ARRAY['state','decided_by','decided_at','decision_reason']
      WHEN 'vendor_withholding_slips' THEN ARRAY['state','decided_by','decided_at','decision_reason']
      WHEN 'vendor_withholdings' THEN ARRAY['state','cancelled_at']
      ELSE ARRAY[]::text[] END LOOP
    o := o - k;
    n := n - k;
  END LOOP;
  IF o <> n THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: % is frozen', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  o := to_jsonb(OLD);
  n := to_jsonb(NEW);
  IF TG_TABLE_NAME = 'vendor_invoices' AND (o ->> 'state') IS DISTINCT FROM (n ->> 'state') AND NOT ((o ->> 'state') = 'issued') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice % -> %', (o ->> 'state'), (n ->> 'state') USING ERRCODE = '40001';
  ELSIF TG_TABLE_NAME = 'vendor_payment_attempts' THEN
    IF (o ->> 'state') IS DISTINCT FROM (n ->> 'state') AND NOT (
          (o ->> 'state') = 'creating' AND (n ->> 'state') IN ('pending','failed','unknown')
       OR (o ->> 'state') = 'unknown' AND (n ->> 'state') IN ('pending','paid','expired','failed')
       OR (o ->> 'state') = 'pending' AND (n ->> 'state') IN ('paid','expired','failed')
       OR (o ->> 'state') IN ('expired','failed') AND (n ->> 'state') = 'paid') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attempt % -> %', (o ->> 'state'), (n ->> 'state') USING ERRCODE = '40001';
    END IF;
    IF (o ->> 'provider_trx_id') IS NOT NULL AND (n ->> 'provider_trx_id') IS DISTINCT FROM (o ->> 'provider_trx_id') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: a provider transaction id is learnt once' USING ERRCODE = '42501';
    END IF;
    IF (n ->> 'generation')::integer < (o ->> 'generation')::integer THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: generations only move forward' USING ERRCODE = '40001';
    END IF;
  ELSIF TG_TABLE_NAME IN ('vendor_billing_decisions','vendor_bank_transfers','vendor_withholdings','vendor_withholding_slips')
        AND (o ->> 'state') NOT IN ('pending','recorded','active','submitted') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: % is decided once', TG_TABLE_NAME USING ERRCODE = '40001';
  ELSIF TG_TABLE_NAME = 'vendor_credit_notes' AND (n ->> 'remaining_rupiah')::integer > (o ->> 'remaining_rupiah')::integer THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a credit is only consumed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Body of 0119; changed: failed too (one closed by total_mismatch has no next read yet: from its creation), and how long.
CREATE OR REPLACE FUNCTION public.vendor_billing_advice_due(p_now timestamptz, p_limit integer) RETURNS TABLE (attempt_id uuid, trx_id text, generation integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id, x.provider_trx_id, x.generation FROM public.vendor_payment_attempts x
   WHERE x.provider_trx_id IS NOT NULL AND x.state IN ('pending','unknown','expired','failed') AND coalesce(x.advice_next_at, x.creating_since) <= p_now
     AND public.vendor_billing_advice_step(x.expires_at, p_now) IS NOT NULL
   ORDER BY coalesce(x.advice_next_at, x.creating_since), x.id LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)
$$;
--> statement-breakpoint
-- Body of 0119; changed: a failed attempt with a provider id takes the same confirmed "paid" as an expired one and is read again; "settled" is returned only when a
-- payment was recorded or the attempt is paid already; an answer already kept opens no closed review again; the next read follows vendor_billing_advice_step.
CREATE OR REPLACE FUNCTION public.vendor_billing_advice_record(p_attempt uuid, p_http integer, p jsonb, p_now timestamptz, p_service text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x public.vendor_payment_attempts;
  rl public.autolaris_settlement_rules;
  v_rc text := left(p ->> 'rc', 8);
  v_status text := upper(left(coalesce(p #>> '{data,status}', p ->> 'ket'), 40));
  v_amount integer;
  v_interp text;
  v_obs uuid;
  v_pay uuid;
  v_payable integer;
  v_alloc integer;
  v_next interval;
  v_known boolean;
  -- what is too long to keep whole ('amount', 'status', 'amount,status'), or NULL
  v_cut text := nullif(concat_ws(',', CASE WHEN length(p #>> '{data,amount}') > 64 THEN 'amount' END,
                                     CASE WHEN length(coalesce(p #>> '{data,status}', p ->> 'ket')) > 40 THEN 'status' END), '');
  v_amount_text text := CASE WHEN v_cut IS NULL THEN p #>> '{data,amount}' END;
BEGIN
  IF p_now IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p_service IS NULL OR p_service !~ '^[a-z][a-z_.-]{1,60}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: advice' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO x FROM public.vendor_payment_attempts WHERE id = p_attempt;
  IF x.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: attempt not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.vendor_billing_lock(x.tenant_id);
  PERFORM 1 FROM public.vendor_invoices WHERE id = x.invoice_id FOR UPDATE;
  SELECT * INTO x FROM public.vendor_payment_attempts WHERE id = p_attempt FOR UPDATE;
  BEGIN
    v_amount := CASE WHEN (p #>> '{data,amount}') ~ '^[0-9]{1,12}$' THEN (p #>> '{data,amount}')::integer END;
  EXCEPTION WHEN numeric_value_out_of_range THEN v_amount := NULL;
  END;
  IF p_http IS NULL THEN
    v_interp := 'transport_error';
  ELSIF p_http NOT BETWEEN 200 AND 299 OR v_rc IS DISTINCT FROM '00' THEN
    -- 02 / PENDING and any other non-success envelope: nothing in data is consumed
    v_interp := CASE WHEN v_rc = '02' THEN 'pending' ELSE 'envelope_error' END;
  ELSE
    -- a status too long to keep whole matches no rule: only its beginning is known
    SELECT * INTO rl FROM public.autolaris_settlement_rules WHERE status = v_status AND coalesce(v_cut, '') NOT LIKE '%status%' ORDER BY confirmed DESC LIMIT 1;
    v_interp := CASE
      WHEN rl.id IS NULL THEN 'unrecognized'
      WHEN rl.meaning = 'settled' AND rl.confirmed AND v_amount IS DISTINCT FROM x.amount_rupiah THEN 'amount_mismatch'
      WHEN rl.meaning = 'settled' AND rl.confirmed THEN 'settled'
      WHEN rl.meaning = 'settled' THEN 'settled_unconfirmed'
      WHEN rl.confirmed THEN rl.meaning
      ELSE rl.meaning || '_unconfirmed' END;
  END IF;
  -- The same answer as one already kept is not a new matter: it opens no closed review again (its first time did raise it). The amount is compared as AutoLaris
  -- wrote it, because one that is no whole rupiah has no number here. In doubt it is new: an observation without that text (before 0661), and a cut one on
  -- either side: this answer, or the kept one, of which nobody knows the rest.
  v_known := v_cut IS NULL
             AND EXISTS (SELECT 1 FROM public.vendor_advice_observations o WHERE o.attempt_id = x.id AND o.source = 'advice' AND o.interpreted = v_interp
                        AND o.status IS NOT DISTINCT FROM v_status AND o.raw ? 'amount_text' AND o.raw ->> 'cut' IS NULL
                        AND o.raw ->> 'amount_text' IS NOT DISTINCT FROM v_amount_text);
  INSERT INTO public.vendor_advice_observations (tenant_id, attempt_id, source, http_status, rc, status, amount_rupiah, interpreted, rule_id, raw)
  VALUES (x.tenant_id, x.id, 'advice', p_http, v_rc, v_status, v_amount, v_interp, rl.id,
          jsonb_build_object('rc', v_rc, 'ket', left(p ->> 'ket', 120), 'status', v_status, 'amount', v_amount, 'amount_text', v_amount_text, 'cut', v_cut))
  RETURNING id INTO v_obs;
  IF v_interp IN ('settled_unconfirmed','expired_unconfirmed','failed_unconfirmed','unrecognized') THEN
    IF NOT v_known THEN PERFORM public.vendor_billing_review(x.tenant_id, 'advice_unconfirmed', x.id, NULL); END IF;
  ELSIF v_interp = 'amount_mismatch' THEN
    IF NOT v_known THEN PERFORM public.vendor_billing_review(x.tenant_id, 'amount_mismatch', x.id, NULL); END IF;
    PERFORM public.vendor_log(NULL, NULL, NULL, 'vendor_advice_amount_mismatch', x.tenant_id, x.id, 'denied', 'amount_mismatch', NULL, NULL,
                              public.vendor_service_name(p_service));
  ELSIF v_interp = 'settled' AND x.state IN ('pending','unknown','expired','failed') AND x.provider_trx_id IS NOT NULL THEN
    UPDATE public.vendor_payment_attempts SET state = 'paid', closed_by = 'advice', advice_next_at = NULL, updated_at = clock_timestamp() WHERE id = x.id;
    INSERT INTO public.vendor_payments (tenant_id, attempt_id, invoice_id, settled_rupiah, settled_at, observation_id)
    VALUES (x.tenant_id, x.id, x.invoice_id, v_amount, p_now, v_obs) RETURNING id INTO v_pay;
    v_payable := CASE WHEN (SELECT state FROM public.vendor_invoices WHERE id = x.invoice_id) = 'issued'
                      THEN greatest(public.vendor_invoice_outstanding(x.invoice_id), 0) ELSE 0 END;
    v_alloc := least(v_payable, v_amount);
    IF v_alloc > 0 THEN
      INSERT INTO public.vendor_payment_allocations (tenant_id, payment_id, invoice_id, amount_rupiah) VALUES (x.tenant_id, v_pay, x.invoice_id, v_alloc);
    END IF;
    IF v_amount > v_alloc THEN
      INSERT INTO public.vendor_credit_notes (tenant_id, source_invoice_id, kind, amount_rupiah, remaining_rupiah, reason, payment_id, created_by)
      VALUES (x.tenant_id, x.invoice_id, 'overpayment', v_amount - v_alloc, v_amount - v_alloc, 'Pembayaran melebihi sisa tagihan', v_pay,
              public.vendor_service_name(p_service));
    END IF;
    PERFORM public.vendor_invoice_settle_state(x.invoice_id);
    PERFORM public.vendor_log(NULL, NULL, NULL, 'vendor_invoice_settled', x.tenant_id, x.invoice_id, 'success', NULL, NULL, NULL,
                              public.vendor_service_name(p_service));
    RETURN 'settled';
  ELSIF v_interp = 'settled' AND x.state <> 'paid' THEN
    -- no provider id, so nothing ties this money to the attempt (the worker never asks about one): a person looks, and nobody is told "settled"
    PERFORM public.vendor_billing_review(x.tenant_id, 'attempt_unknown', x.id, NULL);
    RETURN 'unbooked';
  ELSIF v_interp IN ('expired','failed') AND x.state IN ('pending','unknown') THEN
    UPDATE public.vendor_payment_attempts SET state = v_interp, closed_by = 'advice', updated_at = clock_timestamp(),
           advice_next_at = p_now + coalesce(public.vendor_billing_advice_step(x.expires_at, p_now), interval '1 day')
     WHERE id = x.id;
    RETURN v_interp;
  END IF;
  -- next read while it is open: 1, 5, 15, 60 min; then, and once it ended, the step of vendor_billing_advice_step (advice_due stops when it ends)
  v_next := coalesce(public.vendor_billing_advice_step(x.expires_at, p_now), interval '1 day');
  IF v_next = interval '1 hour' AND x.state IN ('pending','unknown') THEN
    v_next := CASE x.advice_count WHEN 0 THEN interval '4 minutes' WHEN 1 THEN interval '10 minutes' WHEN 2 THEN interval '45 minutes' ELSE v_next END;
  END IF;
  UPDATE public.vendor_payment_attempts SET advice_count = advice_count + 1, advice_next_at = p_now + v_next, updated_at = clock_timestamp()
   WHERE id = x.id AND state IN ('pending','unknown','expired','failed');
  RETURN v_interp;
END
$$;
--> statement-breakpoint
-- Body of 0119; added: the review of an attempt that is still open when the hourly reads end. The daily job runs it (runBillingDaily), with or without a port.
CREATE OR REPLACE FUNCTION public.vendor_billing_recover(p_now timestamptz, p_service text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record;
  n integer := 0;
BEGIN
  -- without a time every open attempt would look overdue
  IF p_now IS NULL THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: recover' USING ERRCODE = '22023'; END IF;
  -- tenant order, as the issuer: two workers never take two tenants' billing locks in opposite orders
  FOR x IN SELECT a.id, a.tenant_id, a.invoice_id, a.expires_at FROM public.vendor_payment_attempts a
            WHERE a.state = 'creating' AND a.creating_since < p_now - interval '2 minutes'
               OR a.state IN ('pending','unknown') AND public.vendor_billing_advice_step(a.expires_at, p_now) IS DISTINCT FROM interval '1 hour'
                  AND NOT EXISTS (SELECT 1 FROM public.vendor_billing_reviews v WHERE v.tenant_id = a.tenant_id AND v.kind = 'attempt_overdue' AND v.subject_id = a.id)
            ORDER BY a.tenant_id, a.id LOOP
    PERFORM public.vendor_billing_lock(x.tenant_id);
    PERFORM 1 FROM public.vendor_invoices WHERE id = x.invoice_id FOR UPDATE;
    UPDATE public.vendor_payment_attempts SET state = 'unknown', generation = generation + 1, updated_at = clock_timestamp()
     WHERE id = x.id AND state = 'creating';
    IF FOUND THEN
      PERFORM public.vendor_billing_review(x.tenant_id, 'attempt_unknown', x.id, NULL);
      n := n + 1;
    END IF;
    -- 0661: still open when the hourly reads end: one review for a person, once for the attempt; one that was closed is not raised again by the calendar.
    -- Read again under the lock: the answer may have come, or another worker was first.
    IF public.vendor_billing_advice_step(x.expires_at, p_now) IS DISTINCT FROM interval '1 hour'
       AND EXISTS (SELECT 1 FROM public.vendor_payment_attempts a WHERE a.id = x.id AND a.state IN ('pending','unknown'))
       AND NOT EXISTS (SELECT 1 FROM public.vendor_billing_reviews v WHERE v.tenant_id = x.tenant_id AND v.kind = 'attempt_overdue' AND v.subject_id = x.id) THEN
      PERFORM public.vendor_billing_review(x.tenant_id, 'attempt_overdue', x.id, NULL);
    END IF;
  END LOOP;
  RETURN n;
END
$$;
--> statement-breakpoint
-- Body of 0660; changed: the hourly reads of vendor_billing_advice_step, failed included. The daily reads after them do not hold a review: an answer that says something
-- new opens it again by itself. An open bill is held as before (review_holds_bill), until it is settled another way or the attempt ends.
CREATE OR REPLACE FUNCTION public.vendor_billing_review_stands(p_review uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
      WHEN v.period IS NOT NULL AND EXISTS (SELECT 1 FROM public.vendor_billing_plan_tenant(v.tenant_id, now()) pl WHERE pl.period = v.period AND pl.vat IS NULL) THEN 'review_held'
      WHEN EXISTS (SELECT 1 FROM public.vendor_payment_attempts x WHERE x.id = v.subject_id AND x.tenant_id = v.tenant_id
                      AND (x.state = 'creating' OR x.provider_trx_id IS NOT NULL AND x.state IN ('pending','unknown','expired','failed')
                           AND public.vendor_billing_advice_step(x.expires_at, now()) = interval '1 hour')) THEN 'review_checking'
      WHEN EXISTS (SELECT 1 FROM public.vendor_payment_attempts x JOIN public.vendor_invoices i ON i.id = x.invoice_id AND i.tenant_id = x.tenant_id
                    WHERE x.id = v.subject_id AND x.tenant_id = v.tenant_id AND x.state IN ('creating','pending','unknown')
                      AND i.state = 'issued' AND public.vendor_invoice_outstanding(i.id) > 0) THEN 'review_holds_bill' END
    FROM public.vendor_billing_reviews v WHERE v.id = p_review
$function$;
--> statement-breakpoint
-- Body of 0660; added: the amount of each answer, as AutoLaris wrote it only when it was kept whole and looks like an amount.
CREATE OR REPLACE FUNCTION public.vendor_console_billing(p_token text, p_ip text, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  r jsonb;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_roles text[] := ARRAY['vendor_finance','platform_owner','vendor_auditor'];
BEGIN
  SELECT * INTO w FROM public.vendor_console_reader(p_token, p_ip, v_roles, 'billing_read', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_tenant IS NULL THEN
    r := jsonb_build_object('ok', true, 'role', w.role,
      'gates', jsonb_build_object(
        'settlement_confirmed', EXISTS (SELECT 1 FROM public.autolaris_settlement_rules WHERE meaning = 'settled' AND confirmed),
        'fee_bearer', (SELECT channel_fee_bearer FROM public.vendor_billing_policy WHERE id = 1),
        'bank_account_set', EXISTS (SELECT 1 FROM public.vendor_billing_decisions d WHERE d.kind = 'bank_account' AND d.state = 'approved'),
        'income_tax_set', EXISTS (SELECT 1 FROM public.vendor_income_tax_on(v_today) t WHERE t.rate_bp IS NOT NULL),
        'pending_decisions', (SELECT count(*) FROM public.vendor_billing_decisions d WHERE d.state = 'pending'),
        'tax_treatment_set', (SELECT tax_treatment_ref IS NOT NULL FROM public.vendor_billing_policy WHERE id = 1),
        -- review r1 P2: the vendor's own tax status is a separate blocker (PKP with effective date + evidence, or non-PKP with evidence);
        -- a boolean only — no evidence reference leaves the reader
        'vendor_tax_status_set', coalesce((SELECT (v.is_pkp AND v.pkp_effective_from IS NOT NULL AND v.tax_evidence_ref IS NOT NULL)
                                                  OR (NOT v.is_pkp AND v.tax_evidence_ref IS NOT NULL) FROM public.vendor_profile v WHERE v.id = 1), false)),
      'tenants', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', t.legal_name, 'state', g.lifecycle_state,
          -- V1: a live clinic without any bill waits for vendor finance; what the button would make, with the fee used and whether it is the default
          'first_bill', CASE WHEN g.lifecycle_state IN ('live','suspended') AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = g.id)
                             THEN (SELECT jsonb_build_object('since', min(pl.service_from), 'bills', count(*), 'fee', (array_agg(pl.fee_amount ORDER BY pl.period))[1],
                                            'fee_default', bool_or(pl.fee_version_id IS NULL), 'held', bool_or(pl.vat IS NULL))
                                     FROM public.vendor_billing_plan_tenant(g.id, now()) pl HAVING count(*) > 0) END,
          -- the oldest open bill (with something to pay now) and the person to write to
          'oldest', (SELECT jsonb_build_object('id', i.id, 'number', i.number, 'period', i.period, 'due_date', i.due_date, 'payable', public.vendor_invoice_payable(i.id, v_today),
                                               'late_days', greatest(v_today - i.due_date, 0))
                       FROM public.vendor_invoices i WHERE i.tenant_id = g.id AND i.state = 'issued' AND public.vendor_invoice_payable(i.id, v_today) > 0
                      ORDER BY i.due_date, i.period LIMIT 1),
          'late_bills', (SELECT count(*) FROM public.vendor_invoices i WHERE i.tenant_id = g.id AND i.state = 'issued' AND i.due_date < v_today AND public.vendor_invoice_payable(i.id, v_today) > 0),
          'contact', (SELECT jsonb_build_object('name', k.name, 'whatsapp', k.whatsapp, 'email', k.email) FROM public.vendor_clinic_contacts k WHERE k.tenant_id = g.id),
          'transfers_waiting', (SELECT count(*) FROM public.vendor_bank_transfers b WHERE b.tenant_id = g.id AND b.state = 'recorded'),
          'slips_waiting', (SELECT count(*) FROM public.vendor_withholding_slips b WHERE b.tenant_id = g.id AND b.state = 'submitted'),
          'issued', (SELECT count(*) FROM public.vendor_invoices i WHERE i.tenant_id = g.id AND i.state = 'issued'),
          'outstanding', (SELECT coalesce(sum(public.vendor_invoice_outstanding(i.id)), 0) FROM public.vendor_invoices i WHERE i.tenant_id = g.id AND i.state = 'issued'),
          'reviews', (SELECT count(*) FROM public.vendor_billing_reviews v WHERE v.tenant_id = g.id AND public.vendor_billing_review_step(v.id) % 2 = 0), -- 0660: open ones only
          'pending_requests', (SELECT count(*) FROM public.vendor_requests q WHERE q.tenant_id = g.id AND q.state = 'pending'
                                  AND q.kind IN ('server_fee_change','invoice_waiver')))
          ORDER BY t.legal_name, g.id)
        FROM public.tenants_registry g LEFT JOIN public.tenants t ON t.id = g.id
       WHERE g.lifecycle_state IN ('live','suspended','exit') OR EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = g.id)), '[]'::jsonb),
      -- V4: what this app billed in the calendar year, without VAT (the vendor's other income is not known here)
      'billed_this_year', (SELECT coalesce(sum(i.amount_rupiah), 0) FROM public.vendor_invoices i WHERE date_part('year', i.issue_date) = date_part('year', v_today)),
      'is_pkp', (SELECT v.is_pkp FROM public.vendor_profile v WHERE v.id = 1));
    -- review r1 P2: a successful list read is an authenticated outcome — logged like the detail read
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_read', NULL, NULL, 'success', 'list', p_ip);
  ELSIF NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_read', NULL, NULL, 'denied', 'not_found', p_ip);
    r := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  ELSE
    r := jsonb_build_object('ok', true, 'role', w.role, 'tenant', jsonb_build_object('id', p_tenant,
        'name', (SELECT legal_name FROM public.tenants WHERE id = p_tenant),
        'state', (SELECT lifecycle_state FROM public.tenants_registry WHERE id = p_tenant)),
      -- V1: the bills the button would make now (nothing is written by reading)
      'plan', coalesce((SELECT jsonb_agg(jsonb_build_object('period', pl.period, 'kind', pl.kind, 'service_from', pl.service_from, 'service_to', pl.service_to,
          'issue_date', pl.issue_date, 'due_date', pl.due_date, 'fee_amount', pl.fee_amount, 'fee_default', pl.fee_version_id IS NULL, 'days', pl.days,
          'days_in_month', pl.days_in_month, 'amount', pl.amount, 'vat', pl.vat) ORDER BY pl.period) FROM public.vendor_billing_plan_tenant(p_tenant, now()) pl), '[]'::jsonb),
      'fee_versions', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', f.amount_rupiah, 'effective_month', f.effective_month, 'reason', f.reason,
          'created_at', f.created_at) ORDER BY f.effective_month) FROM public.server_fee_versions f WHERE f.tenant_id = p_tenant), '[]'::jsonb),
      'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'kind', i.kind, 'period', i.period,
          'service_from', i.service_from, 'service_to', i.service_to, 'issue_date', i.issue_date, 'due_date', i.due_date, 'fee_amount', i.fee_amount,
          'fee_source', i.fee_source, 'proration', i.proration, 'amount', i.amount_rupiah, 'vat', i.vat_rupiah, 'total', i.total_rupiah,
          'state', i.state, 'outstanding', public.vendor_invoice_outstanding(i.id),
          'payable', public.vendor_invoice_payable(i.id, v_today), 'vat_status', i.tax_basis ->> 'status', 'tax_invoice', public.vendor_tax_invoice_of(i.id),
          'withholding', public.vendor_withholding_view(i.id, v_today),
          'transfers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'received_on', b.received_on, 'amount', b.amount_rupiah, 'sender', b.sender_name,
              'reference', b.bank_reference, 'state', b.state, 'mine', b.recorded_by = w.staff_id, 'decision_reason', b.decision_reason,
              'recorded_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = b.recorded_by),
              'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = b.decided_by)) ORDER BY b.recorded_at)
              FROM public.vendor_bank_transfers b WHERE b.invoice_id = i.id), '[]'::jsonb),
          'attempts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'reff_id', x.reff_id, 'channel', x.channel_code, 'amount', x.amount_rupiah,
              'state', x.state, 'rc', x.rc, 'closed_by', x.closed_by, 'expires_at', x.expires_at, 'advice_count', x.advice_count, 'channel_cost', x.provider_admin,
              'observations', coalesce((SELECT jsonb_agg(jsonb_build_object('at', o.at, 'interpreted', o.interpreted, 'rc', o.rc, 'status', o.status,
                                            'amount', CASE WHEN o.raw ->> 'cut' IS NULL AND coalesce(o.raw ->> 'amount_text', o.amount_rupiah::text) ~ '^[-+0-9.,]{1,64}$' THEN coalesce(o.raw ->> 'amount_text', o.amount_rupiah::text) END)
                                          ORDER BY o.at) FROM public.vendor_advice_observations o WHERE o.attempt_id = x.id), '[]'::jsonb),
              'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('at', n.at, 'evidence_ref', n.evidence_ref, 'reason', n.reason) ORDER BY n.at)
                                   FROM public.vendor_attempt_notes n WHERE n.attempt_id = x.id), '[]'::jsonb))
              ORDER BY x.seq) FROM public.vendor_payment_attempts x WHERE x.invoice_id = i.id), '[]'::jsonb),
          -- UX-43 "reminders" (17 :82): the reminders sent for this invoice (kind and time only)
          'reminders', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', m.kind, 'sent_at', m.sent_at) ORDER BY m.sent_at)
                                   FROM public.vendor_reminders m WHERE m.invoice_id = i.id), '[]'::jsonb))
          ORDER BY i.period DESC) FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant), '[]'::jsonb),
      'credits', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'amount', c.amount_rupiah, 'remaining', c.remaining_rupiah,
          'reason', c.reason, 'created_at', c.created_at) ORDER BY c.created_at) FROM public.vendor_credit_notes c WHERE c.tenant_id = p_tenant), '[]'::jsonb),
      'reviews', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'kind', v.kind, 'subject_id', v.subject_id, 'period', v.period, 'created_at', v.created_at,
          'step', public.vendor_billing_review_step(v.id), 'stands', public.vendor_billing_review_stands(v.id),
          'events', coalesce((SELECT jsonb_agg(jsonb_build_object('action', e.action, 'reason', e.reason, 'at', e.at,
                                'by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = e.by_staff)) ORDER BY e.step)
                                FROM public.vendor_billing_review_events e WHERE e.review_id = v.id), '[]'::jsonb))
          ORDER BY v.created_at) FROM public.vendor_billing_reviews v WHERE v.tenant_id = p_tenant), '[]'::jsonb),
      'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'payload', q.payload, 'reason', q.reason, 'state', q.state,
          'requested_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = q.requested_by), 'requested_at', q.requested_at,
          'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = q.decided_by), 'decided_at', q.decided_at,
          'consumed', q.consumed_at IS NOT NULL, 'mine', q.requested_by = w.staff_id) ORDER BY q.requested_at DESC)
        FROM public.vendor_requests q WHERE q.tenant_id = p_tenant AND q.kind IN ('server_fee_change','invoice_waiver')), '[]'::jsonb));
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_read', p_tenant, p_tenant, 'success', NULL, p_ip);
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN r;
END
$function$;
