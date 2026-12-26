-- 0604_vendor_bill_paper_and_reads: rvendor
-- AU-growth-vendor-14, 18, 19 and the lock of 0554.
-- 1. A name change and a first KlinikMu bill of one clinic wait for each other: both take tenant_name:<clinic> first.
-- 2. The three billing readers ask for the code of the day (12 hours), as every other console reader does; a change still asks for a code of the last 10 minutes.
-- 3. One bill as one paper: seller, buyer with the name the bill was issued to, period, amounts, account. Read by the console and by the clinic itself.
-- 4. The billing list says which bill is oldest, since when it is late, and whom to write to.

CREATE FUNCTION public.vendor_console_reader(p_token text, p_ip text, p_roles text[], p_action text, p_tenant uuid, OUT account_id uuid, OUT staff_id uuid, OUT role text, OUT refusal text)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    refusal := 'no_session'; -- nobody to attribute it to: not logged (vendor_console_writer)
    RETURN;
  END IF;
  -- A page drawn twice leaves one refusal in ten minutes (0458).
  IF v.second_factor_at < clock_timestamp() - interval '12 hours' AND EXISTS (SELECT 1 FROM public.vendor_staff s WHERE s.account_id = v.account_id AND s.state = 'active') THEN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('vendor_read_refused:' || v.account_id::text || p_action || coalesce(p_tenant::text, ''), 0)) OR EXISTS (SELECT 1 FROM public.vendor_actions a
                WHERE a.account_id = v.account_id AND a.action = p_action AND a.outcome = 'denied' AND a.reason_code = 'totp_not_verified'
                  AND a.tenant_id IS NOT DISTINCT FROM p_tenant AND a.client_ip IS NOT DISTINCT FROM left(p_ip, 64) AND a.at > clock_timestamp() - interval '10 minutes') THEN
      account_id := v.account_id;
      refusal := 'totp_not_verified';
      RETURN;
    END IF;
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, p_roles, p_action, p_tenant, p_tenant, v.second_factor_at, interval '12 hours');
  account_id := v.account_id;
  staff_id := g.staff_id;
  role := g.role;
  refusal := g.refusal;
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_reader(text, text, text[], text, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_billing_issue_tenant(p_tenant uuid, p_now timestamp with time zone, p_service text, OUT issued integer, OUT held integer)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  -- the name first: a bill is issued to a name that no longer moves (0554)
  PERFORM pg_advisory_xact_lock(hashtextextended('tenant_name:' || p_tenant::text, 0));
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
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_billing_issue(p_token text, p_ip text, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  x record;
  v_roles text[] := ARRAY['vendor_finance','platform_owner'];
BEGIN
  -- the same first lock as a change of the clinic's name (0554), before the writer holds the staff row
  IF public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant_name:' || coalesce(p_tenant::text, ''), 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_issue', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_issue', NULL, NULL, 'denied', 'tenant_not_found', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  END IF;
  SELECT * INTO x FROM public.vendor_billing_issue_tenant(p_tenant, clock_timestamp(), 'billing.console');
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_issue', p_tenant, p_tenant, 'success',
                            CASE WHEN x.issued > 0 AND x.held > 0 THEN 'issued_partly_held' WHEN x.issued > 0 THEN 'issued' WHEN x.held > 0 THEN 'held_tax_status'
                                 ELSE 'nothing_due' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'issued', x.issued, 'held', x.held);
END
$function$;
--> statement-breakpoint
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
          'reviews', (SELECT count(*) FROM public.vendor_billing_reviews v WHERE v.tenant_id = g.id),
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
              'observations', coalesce((SELECT jsonb_agg(jsonb_build_object('at', o.at, 'interpreted', o.interpreted, 'rc', o.rc, 'status', o.status)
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
      'reviews', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', v.kind, 'subject_id', v.subject_id, 'period', v.period, 'created_at', v.created_at)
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_billing_settings(p_token text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  r jsonb;
  tx record;
  v_roles text[] := ARRAY['vendor_finance','platform_owner','vendor_auditor'];
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO w FROM public.vendor_console_reader(p_token, p_ip, v_roles, 'billing_settings_read', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO tx FROM public.vendor_income_tax_on(v_today);
  r := jsonb_build_object('ok', true, 'role', w.role,
    'current', jsonb_build_object(
      'tax_status', (SELECT CASE WHEN v.tax_evidence_ref IS NOT NULL THEN jsonb_build_object('is_pkp', v.is_pkp, 'from', v.pkp_effective_from) END FROM public.vendor_profile v WHERE v.id = 1),
      'tax_treatment', (SELECT tax_treatment_ref FROM public.vendor_billing_policy WHERE id = 1),
      'income_tax_bp', tx.rate_bp,
      'bank_account', (SELECT d.payload FROM public.vendor_billing_decisions d WHERE d.kind = 'bank_account' AND d.state = 'approved' ORDER BY d.decided_at DESC LIMIT 1),
      'fee_bearer', (SELECT channel_fee_bearer FROM public.vendor_billing_policy WHERE id = 1),
      'settlement_rules', coalesce((SELECT jsonb_agg(jsonb_build_object('meaning', s.meaning, 'status', s.status) ORDER BY s.meaning, s.status)
                                      FROM public.autolaris_settlement_rules s WHERE s.confirmed), '[]'::jsonb)),
    'billed_this_year', (SELECT coalesce(sum(i.amount_rupiah), 0) FROM public.vendor_invoices i WHERE date_part('year', i.issue_date) = date_part('year', v_today)),
    'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'payload', d.payload, 'evidence_ref', d.evidence_ref,
        'responsible_name', d.responsible_name, 'responsible_on', d.responsible_on, 'effective_from', d.effective_from, 'reason', d.reason, 'state', d.state,
        'requested_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = d.requested_by), 'requested_at', d.requested_at,
        'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = d.decided_by), 'decided_at', d.decided_at,
        'decision_reason', d.decision_reason, 'mine', d.requested_by = w.staff_id) ORDER BY d.requested_at DESC)
      FROM (SELECT * FROM public.vendor_billing_decisions ORDER BY requested_at DESC LIMIT 200) d), '[]'::jsonb));
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_settings_read', NULL, NULL, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN r;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_slip_file(p_token text, p_ip text, p_slip uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  s public.vendor_withholding_slips;
  v_roles text[] := ARRAY['vendor_finance','platform_owner','vendor_auditor'];
BEGIN
  SELECT * INTO s FROM public.vendor_withholding_slips WHERE id = p_slip;
  SELECT * INTO w FROM public.vendor_console_reader(p_token, p_ip, v_roles, 'billing_slip_file', s.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_slip_file', s.tenant_id, s.id, CASE WHEN s.id IS NULL THEN 'denied' ELSE 'success' END,
                            CASE WHEN s.id IS NULL THEN 'not_found' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  IF s.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND'); END IF;
  RETURN jsonb_build_object('ok', true, 'file_name', s.file_name, 'media_type', s.media_type, 'content', encode(s.content, 'base64'));
END
$function$;
--> statement-breakpoint
CREATE FUNCTION public.vendor_bill_paper(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('id', i.id, 'number', i.number, 'kind', i.kind, 'period', i.period, 'service_from', i.service_from, 'service_to', i.service_to,
      'issue_date', i.issue_date, 'due_date', i.due_date, 'fee_amount', i.fee_amount, 'proration', i.proration, 'amount', i.amount_rupiah, 'dpp', (i.tax_basis ->> 'dpp')::integer,
      'vat', i.vat_rupiah, 'total', i.total_rupiah, 'vat_status', i.tax_basis ->> 'status', 'state', i.state, 'outstanding', public.vendor_invoice_outstanding(i.id),
      'payable', public.vendor_invoice_payable(i.id, (now() AT TIME ZONE 'Asia/Jakarta')::date),
      'credits', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'amount', ca.amount_rupiah) ORDER BY ca.created_at)
                             FROM public.vendor_credit_allocations ca JOIN public.vendor_credit_notes c ON c.id = ca.credit_id WHERE ca.invoice_id = i.id), '[]'::jsonb),
      'paid', coalesce((SELECT sum(pa.amount_rupiah) FROM public.vendor_payment_allocations pa WHERE pa.invoice_id = i.id), 0),
      'tax_invoice', public.vendor_tax_invoice_of(i.id),
      'seller', (SELECT jsonb_build_object('name', CASE WHEN NOT 'legal_name' = ANY (f.open) THEN v.legal_name END, 'npwp', CASE WHEN NOT 'npwp' = ANY (f.open) THEN v.npwp END,
                          'email', CASE WHEN NOT 'support_email' = ANY (f.open) THEN v.support_email END, 'phone', CASE WHEN NOT 'support_phone' = ANY (f.open) THEN v.support_phone END)
                   FROM public.vendor_profile v CROSS JOIN LATERAL (SELECT ARRAY(SELECT unnest(public.vendor_placeholder_fields())) AS open) f WHERE v.id = 1) /* a value nobody filled in yet is left out */,
      'buyer', (SELECT jsonb_build_object('name', coalesce(public.tenant_bill_names(i.tenant_id) ->> i.id::text, t.legal_name), 'npwp', t.npwp, 'address', t.tax_address)
                  FROM public.tenants t WHERE t.id = i.tenant_id),
      'bank_account', (SELECT d.payload FROM public.vendor_billing_decisions d WHERE d.kind = 'bank_account' AND d.state = 'approved' ORDER BY d.decided_at DESC LIMIT 1))
    FROM public.vendor_invoices i WHERE i.id = p_invoice
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_bill_paper(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.vendor_console_bill_paper(p_token text, p_ip text, p_tenant uuid, p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  r jsonb;
  v_roles text[] := ARRAY['vendor_finance','platform_owner','vendor_auditor'];
BEGIN
  SELECT * INTO w FROM public.vendor_console_reader(p_token, p_ip, v_roles, 'billing_read', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.id = p_invoice AND i.tenant_id = p_tenant) THEN
    r := jsonb_build_object('ok', true, 'by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = w.staff_id), 'bill', public.vendor_bill_paper(p_invoice));
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_read', p_tenant, p_invoice, 'success', 'paper', p_ip);
  ELSE
    r := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_read', NULL, NULL, 'denied', 'not_found', p_ip);
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN r;
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_bill_paper(text, text, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_bill_paper(text, text, uuid, uuid) TO clinic_vendor;
--> statement-breakpoint
-- The clinic's own bill, for the roles of vendor_billing_tenant_view; the bill of another clinic is not found.
CREATE FUNCTION public.vendor_billing_tenant_paper(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance','admin_pusat','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the server-fee invoices' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.id = p_invoice AND i.tenant_id = a.tenant_id) THEN
    RETURN NULL;
  END IF;
  RETURN public.vendor_bill_paper(p_invoice);
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_tenant_paper(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_billing_tenant_paper(uuid) TO clinic_app;
