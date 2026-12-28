-- 0660_vendor_review_close: the missing Keuangan is a matter of the page Tim; a billing review can be closed and opened again.
-- Expand-only; R3 (vendor rights), REVIEW_REQUIRED. Newest bodies before this file: vendor_home_queue 0606, vendor_console_billing 0604, vendor_billing_review 0119.
-- Closing is a word about the review: no bill, payment, credit or attempt changes. It is done by vendor finance alone (as the PPh 23 slip and the support note),
-- with a reason, and only when nothing in the data still says otherwise. The review row stays frozen; what happened to it is a line of its own, never changed or deleted.
ALTER TABLE public.vendor_billing_reviews ADD CONSTRAINT vendor_billing_reviews_tenant_id_id_key UNIQUE (tenant_id, id);
--> statement-breakpoint
-- step 1, 3, 5 close; 2, 4, 6 open again. Open = no line yet, or an even last step. by_staff is empty only when the matter itself came back (vendor_billing_review).
CREATE TABLE public.vendor_billing_review_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  review_id uuid NOT NULL,
  step integer NOT NULL,
  action text NOT NULL,
  reason text,
  by_staff uuid,
  at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT vendor_billing_review_events_step_key UNIQUE (review_id, step),
  CONSTRAINT vendor_billing_review_events_review_fk FOREIGN KEY (tenant_id, review_id) REFERENCES public.vendor_billing_reviews(tenant_id, id) ON DELETE restrict,
  CONSTRAINT vendor_billing_review_events_by_staff_fk FOREIGN KEY (by_staff) REFERENCES public.vendor_staff(id) ON DELETE restrict,
  CONSTRAINT vendor_billing_review_events_check CHECK (step > 0 and action = case when step % 2 = 1 then 'close' else 'reopen' end
    and (by_staff is not null or action = 'reopen') and (by_staff is null) = (reason is null) and (reason is null or length(btrim(reason)) between 10 and 500))
);
--> statement-breakpoint
ALTER TABLE public.vendor_billing_review_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.vendor_billing_review_events FROM PUBLIC;
--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.vendor_billing_review_events', 'platform', 'vendor', '{}', 'vendor_console_billing_review_set (vendor finance); vendor_billing_review (the matter came back); append-only', 'none');
--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.vendor_billing_review_events', 'never');
--> statement-breakpoint
-- vendor_billing_guard (0331) freezes every column of a table it does not name, and refuses a delete.
CREATE TRIGGER vendor_billing_review_events_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vendor_billing_review_events FOR EACH ROW EXECUTE FUNCTION public.vendor_billing_guard();
--> statement-breakpoint
ALTER TABLE public.vendor_billing_review_events ENABLE ALWAYS TRIGGER vendor_billing_review_events_guard;
--> statement-breakpoint
CREATE TRIGGER vendor_billing_review_events_no_truncate BEFORE TRUNCATE ON public.vendor_billing_review_events FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();
--> statement-breakpoint
ALTER TABLE public.vendor_billing_review_events ENABLE ALWAYS TRIGGER vendor_billing_review_events_no_truncate;
--> statement-breakpoint
CREATE FUNCTION public.vendor_billing_review_step(p_review uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(max(e.step), 0) FROM public.vendor_billing_review_events e WHERE e.review_id = p_review
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_review_step(uuid) FROM PUBLIC;
--> statement-breakpoint
-- Why a review cannot be closed yet, or NULL: the month is still held for the tax decision, or AutoLaris is still asked about the payment (the
-- window of vendor_billing_advice_due) and its next answer would only open the review again, or the attempt still holds its open bill: the states of
-- vendor_payment_attempts_one_open, whatever the age and with or without a provider id, keep the clinic from a new online payment. That ends when the
-- bill is settled another way or the attempt ends. A part that waits for its PPh 23 slip is still open: without the slip it is asked again.
CREATE FUNCTION public.vendor_billing_review_stands(p_review uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
      WHEN v.period IS NOT NULL AND EXISTS (SELECT 1 FROM public.vendor_billing_plan_tenant(v.tenant_id, now()) pl WHERE pl.period = v.period AND pl.vat IS NULL) THEN 'review_held'
      WHEN EXISTS (SELECT 1 FROM public.vendor_payment_attempts x WHERE x.id = v.subject_id AND x.tenant_id = v.tenant_id
                      AND (x.state = 'creating' OR x.provider_trx_id IS NOT NULL AND x.state IN ('pending','unknown','expired') AND now() <= x.expires_at + interval '24 hours')) THEN 'review_checking'
      WHEN EXISTS (SELECT 1 FROM public.vendor_payment_attempts x JOIN public.vendor_invoices i ON i.id = x.invoice_id AND i.tenant_id = x.tenant_id
                    WHERE x.id = v.subject_id AND x.tenant_id = v.tenant_id AND x.state IN ('creating','pending','unknown')
                      AND i.state = 'issued' AND public.vendor_invoice_outstanding(i.id) > 0) THEN 'review_holds_bill' END
    FROM public.vendor_billing_reviews v WHERE v.id = p_review
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_review_stands(uuid) FROM PUBLIC;
--> statement-breakpoint
-- A review item for vendor finance, once per tenant, kind and subject / period; one that was closed opens again when its matter comes back.
-- Every caller holds vendor_billing_lock(tenant).
CREATE OR REPLACE FUNCTION public.vendor_billing_review(p_tenant uuid, p_kind text, p_subject uuid, p_period text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  v_step integer;
BEGIN
  INSERT INTO public.vendor_billing_reviews (tenant_id, kind, subject_id, period) VALUES (p_tenant, p_kind, p_subject, p_period) ON CONFLICT DO NOTHING;
  IF FOUND THEN RETURN; END IF;
  SELECT v.id INTO v_id FROM public.vendor_billing_reviews v
   WHERE v.tenant_id = p_tenant AND v.kind = p_kind AND v.subject_id IS NOT DISTINCT FROM p_subject AND v.period IS NOT DISTINCT FROM p_period;
  v_step := public.vendor_billing_review_step(v_id);
  IF v_step % 2 = 1 THEN
    INSERT INTO public.vendor_billing_review_events (tenant_id, review_id, step, action) VALUES (p_tenant, v_id, v_step + 1, 'reopen');
    PERFORM public.vendor_log(NULL, NULL, NULL, 'billing_review_reopen', p_tenant, v_id, 'success', 'matter_returned', NULL, NULL, public.vendor_service_name('billing.review'));
  END IF;
END
$function$;
--> statement-breakpoint
-- Tutup Tinjauan / Buka Lagi (vendor finance). p_seen is the step the person saw: a review that changed since is refused, and so is a second press.
CREATE FUNCTION public.vendor_console_billing_review_set(p_token text, p_ip text, p_review uuid, p_close boolean, p_seen integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v public.vendor_billing_reviews;
  v_step integer;
  v_bad text;
  v_action text := CASE WHEN p_close IS FALSE THEN 'billing_review_reopen' ELSE 'billing_review_close' END;
  v_roles text[] := ARRAY['vendor_finance'];
BEGIN
  SELECT * INTO v FROM public.vendor_billing_reviews WHERE id = p_review;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, v.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF v.id IS NOT NULL THEN
    PERFORM public.vendor_billing_lock(v.tenant_id); -- the workers that open a review again hold the same lock
    v_step := public.vendor_billing_review_step(v.id);
  END IF;
  v_bad := CASE WHEN v.id IS NULL THEN 'not_found'
                WHEN p_close IS NULL OR p_seen IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 500 THEN 'invalid_input'
                WHEN p_seen <> v_step OR p_close <> (v_step % 2 = 0) THEN 'review_moved'
                WHEN p_close THEN public.vendor_billing_review_stands(v.id) END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, v.tenant_id, v.id, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  INSERT INTO public.vendor_billing_review_events (tenant_id, review_id, step, action, reason, by_staff)
  VALUES (v.tenant_id, v.id, v_step + 1, CASE WHEN p_close THEN 'close' ELSE 'reopen' END, btrim(p_reason), w.staff_id);
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, v.tenant_id, v.id, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'closed', p_close);
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_billing_review_set(text, text, uuid, boolean, integer, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_billing_review_set(text, text, uuid, boolean, integer, text) TO clinic_vendor;
--> statement-breakpoint
-- Body of 0604; changed: the count of open reviews, and what a review says.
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
--> statement-breakpoint
-- Body of 0606; added: finance_missing.
CREATE OR REPLACE FUNCTION public.vendor_home_queue(p_staff uuid, p_roles text[], p_now timestamp with time zone)
 RETURNS TABLE(kind text, object_id uuid, tenant_id uuid, since timestamp with time zone, due date, n integer, detail text, waits boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH me AS (SELECT 'platform_owner' = ANY (p_roles) AS po, 'onboarding' = ANY (p_roles) AS onb, 'vendor_finance' = ANY (p_roles) AS fin,
                     (p_now AT TIME ZONE 'Asia/Jakarta')::date AS today)
  SELECT 'lifecycle'::text, q.id, q.tenant_id, q.requested_at, NULL::date, 1, q.kind::text, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
  UNION ALL -- 0554: another name for a clinic that has had a bill, asked by one and approved by another
  SELECT 'clinic_name', c.id, c.tenant_id, c.requested_at, NULL, 1, NULL, c.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_name_changes c WHERE c.state = 'pending' AND (me.po OR c.requested_by = p_staff)
  UNION ALL -- approved, but the system could not apply it; gone once the same clinic has a newer request
  SELECT 'lifecycle_stuck', q.id, q.tenant_id, q.decided_at, NULL, 1, q.kind, false
    FROM me, public.vendor_requests q
   WHERE q.state = 'approved' AND q.consumed_at IS NULL AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
     AND q.decided_at > p_now - interval '60 days'
     AND coalesce(public.vendor_lifecycle_block(q.id, p_now), 'none') NOT IN ('none','superseded','not_a_step','not_lifecycle')
     AND NOT public.vendor_lifecycle_superseded(q.id) -- _block names an old refusal or a lapsed approval first
     AND NOT EXISTS (SELECT 1 FROM public.vendor_requests z WHERE z.tenant_id = q.tenant_id AND z.requested_at > q.requested_at
                        AND z.kind IN ('suspension','reactivation','exit','closure') AND z.state IN ('pending','approved'))
  UNION ALL
  SELECT 'owner_invite', i.id, i.tenant_id, i.requested_at, NULL, 1, NULL, i.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_owner_invitations i WHERE i.state = 'pending' AND (me.po OR me.onb AND i.requested_by = p_staff)
  UNION ALL -- the last invitation ran out and the clinic still has no Owner
  SELECT 'owner_invite_expired', i.id, i.tenant_id, i.expires_at, NULL, 1, NULL, false
    FROM me, public.tenants_registry r
    CROSS JOIN LATERAL (SELECT x.* FROM public.tenant_owner_invitations x WHERE x.tenant_id = r.id ORDER BY x.requested_at DESC, x.id DESC LIMIT 1) i
   WHERE (me.po OR me.onb) AND r.lifecycle_state IN ('provisioning','onboarding') AND i.state IN ('issued','expired') AND i.expires_at <= p_now
     AND NOT public.tenant_has_role(r.id, 'owner')
  UNION ALL
  SELECT 'billing_request', q.id, q.tenant_id, q.requested_at, NULL, 1, q.kind, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('server_fee_change','invoice_waiver') AND (me.po OR me.fin AND q.requested_by = p_staff)
  UNION ALL
  SELECT 'billing_value', d.id, NULL, d.requested_at, NULL, 1, d.kind, d.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_billing_decisions d WHERE d.state = 'pending' AND (me.po OR me.fin AND d.requested_by = p_staff)
  UNION ALL
  SELECT 'transfer', b.id, b.tenant_id, b.recorded_at, NULL, 1, NULL, b.recorded_by = p_staff OR NOT me.po
    FROM me, public.vendor_bank_transfers b WHERE b.state = 'recorded' AND (me.po OR me.fin AND b.recorded_by = p_staff)
  UNION ALL
  SELECT 'slip', b.id, b.tenant_id, b.submitted_at, NULL, 1, NULL, false
    FROM me, public.vendor_withholding_slips b WHERE b.state = 'submitted' AND me.fin
  UNION ALL -- a clinic that works and has never had a bill: a person issues the first one
  SELECT 'first_bill', NULL, r.id, (SELECT min(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live'), NULL, 1, NULL, false
    FROM me, public.tenants_registry r
   WHERE (me.fin OR me.po) AND r.lifecycle_state IN ('live','suspended')
     AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices v WHERE v.tenant_id = r.id)
     AND EXISTS (SELECT 1 FROM public.vendor_billing_plan_tenant(r.id, p_now))
  UNION ALL
  SELECT 'bill_overdue', NULL, v.tenant_id, NULL, min(v.due_date), count(*)::int, NULL, false
    FROM me, public.vendor_invoices v WHERE (me.fin OR me.po) AND v.state = 'issued' AND v.due_date < me.today AND public.vendor_invoice_payable(v.id, me.today) > 0 GROUP BY v.tenant_id
  UNION ALL
  SELECT 'demo_new', NULL, NULL, min(a.created_at), NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a WHERE (me.po OR me.onb) AND a.state = 'baru' AND a.cleared_at IS NULL HAVING count(*) > 0
  UNION ALL -- the applicant is told at least 3 x 24 hours before the data is cleared; a week is left for it (0334)
  SELECT 'demo_tell', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a
   WHERE (me.po OR me.onb) AND a.state <> 'jadi_tenant' AND a.cleared_at IS NULL AND (a.clearing_told_at IS NULL OR a.clearing_told_at < a.state_changed_at)
     AND a.state_changed_at <= p_now - make_interval(months => coalesce(public.data_clearing_months('demo_application', me.today), 12)) + interval '7 days'
  HAVING count(*) > 0
  UNION ALL -- clinics that need a look (the same rule as the list on Beranda, Kesehatan Sistem and Klinik), as one matter; lazy: reads every clinic for each page of the console, keep the tone on the clinic past a few hundred
  SELECT 'trouble', NULL, NULL, min(p_now - make_interval(secs => x.oldest)), NULL, count(*)::int, NULL, false
    FROM (SELECT (SELECT max((e.j ->> 'oldest_seconds')::numeric)::double precision FROM jsonb_array_elements(y.j) AS e(j) WHERE e.j ->> 'tone' IN ('alert','warning')) AS oldest
            FROM (SELECT public.vendor_tenant_health_reasons(r.id, p_now) AS j FROM public.tenants_registry r
                   WHERE r.lifecycle_state <> 'closed' AND p_roles && ARRAY['platform_owner','support']) y
           WHERE y.j @> '[{"tone":"alert"}]' OR y.j @> '[{"tone":"warning"}]') x
  HAVING count(*) > 0
  UNION ALL -- our own server: no sign of the worker for 5 minutes, no backup for 26 hours, or never one (OBS-4)
  SELECT 'server_watch', NULL, NULL, x.last, NULL, 1, x.what, false
    FROM (SELECT 'worker'::text AS what, (SELECT max(b.beat_at) FROM public.ops_worker_heartbeats b) AS last, interval '5 minutes' AS most
          UNION ALL SELECT 'backup', (SELECT max(b.finished_at) FROM public.ops_backup_runs b), interval '26 hours') x
   WHERE p_roles && ARRAY['platform_owner','support'] AND (x.last IS NULL OR x.last < p_now - x.most)
  UNION ALL -- after a week and after a month somebody asks the clinic how it goes; gone with a note written since, or two weeks later
  SELECT 'opened', NULL, x.id, x.at + make_interval(days => x.d), NULL, 1, x.d::text, false
    FROM me, (SELECT r.id, l.at, CASE WHEN l.at <= p_now - interval '30 days' THEN 30 ELSE 7 END AS d
                FROM public.tenants_registry r
               CROSS JOIN LATERAL (SELECT min(e.at) AS at FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live') l
               WHERE r.lifecycle_state = 'live' AND l.at <= p_now - interval '7 days') x
   WHERE (me.po OR me.onb) AND x.at > p_now - make_interval(days => x.d + 14)
     AND NOT EXISTS (SELECT 1 FROM public.vendor_clinic_notes c WHERE c.tenant_id = x.id AND c.withdrawn_at IS NULL AND c.at >= x.at + make_interval(days => x.d))
  UNION ALL -- a clinic that opened the app on fewer than 3 of the last 7 days, until a note of this week says why
  SELECT 'little_used', NULL, x.id, NULL, NULL, 1, x.used::text, false
    FROM me, (SELECT r.id, public.vendor_tenant_used_days(r.id, p_now) AS used FROM public.tenants_registry r
               WHERE r.lifecycle_state = 'live' AND p_roles && ARRAY['platform_owner','onboarding']
                 AND EXISTS (SELECT 1 FROM (SELECT min(e.at) AS at FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live') l
                              WHERE l.at <= p_now - interval '21 days' AND l.at NOT BETWEEN p_now - interval '44 days' AND p_now - interval '30 days') -- not beside 'opened'
                 AND NOT EXISTS (SELECT 1 FROM public.vendor_clinic_notes c WHERE c.tenant_id = r.id AND c.withdrawn_at IS NULL AND c.at > p_now - interval '7 days')) x
   WHERE (me.po OR me.onb) AND x.used < 3
  UNION ALL -- 7 days without a change is our own limit (VENDOR-PLAN 5)
  SELECT 'prep_still', NULL, NULL, min(x.at), NULL, count(*)::int, NULL, false
    FROM me, (SELECT (public.vendor_clinic_stage(r.id, p_now) ->> 'changed_at')::timestamptz AS at
                FROM public.tenants_registry r WHERE r.lifecycle_state IN ('provisioning','onboarding')) x
   WHERE (me.po OR me.onb) AND x.at < p_now - interval '7 days' HAVING count(*) > 0
  UNION ALL
  SELECT 'support', s.id, s.tenant_id, s.requested_at, NULL, 1, NULL, true
    FROM public.support_sessions s JOIN public.tenants_registry r ON r.id = s.tenant_id AND r.lifecycle_state <> 'closed'
   WHERE s.state = 'pending_approval' AND s.opened_by = p_staff AND p_roles && ARRAY['platform_owner','onboarding','support','vendor_auditor']
  UNION ALL
  SELECT 'evidence', NULL, NULL, e.updated_at, NULL, 1, e.obligation_key,
         (SELECT a.staff_id FROM public.vendor_actions a WHERE a.action = 'evidence_submit' AND a.outcome = 'success' AND a.reason_code = e.obligation_key
           ORDER BY a.seq DESC LIMIT 1) IS NOT DISTINCT FROM p_staff
    FROM me, public.vendor_evidence_items e WHERE me.po AND e.state = 'submitted'
  UNION ALL -- no clinic can start while KlinikMu's own profile is incomplete, or nobody holds Keuangan beside a Pemilik Platform (Profil says which)
  SELECT 'profile', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, unnest(public.vendor_go_live_blockers()) b(code) WHERE me.po HAVING count(*) > 0
  UNION ALL -- two people are needed for every approval
  SELECT 'approvers', NULL, NULL, NULL, NULL, 1, NULL, false
    FROM me, (SELECT count(*)::int AS n FROM public.vendor_staff s JOIN public.auth_user u ON u.id = s.account_id
               WHERE s.state = 'active' AND u.two_factor_enabled
                 AND EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = s.id AND r.role = 'platform_owner')) x
   WHERE me.po AND x.n < 2
  UNION ALL -- 0660: nobody can record a transfer or a tax invoice (the rule of the page Tim); who invites and gives roles acts
  SELECT 'finance_missing', NULL, NULL, NULL, NULL, 1, NULL, false
    FROM me WHERE me.po AND NOT EXISTS (SELECT 1 FROM public.vendor_staff s JOIN public.auth_user u ON u.id = s.account_id JOIN public.vendor_staff_roles r ON r.staff_id = s.id
                                         WHERE s.state = 'active' AND u.two_factor_enabled AND r.role = 'vendor_finance')
  UNION ALL -- an incident that is not over, and any notice whose planned end has passed while clinics still read it
  SELECT 'notice', p.id, NULL, coalesce(CASE WHEN p.ends_at < p_now THEN p.ends_at END, p.published_at), NULL, 1, CASE WHEN p.ends_at < p_now THEN 'late' ELSE p.kind END, false
    FROM me, public.platform_notices p
   WHERE (me.po OR 'support' = ANY (p_roles)) AND p.published_at IS NOT NULL AND p.closed_at IS NULL AND (p.kind = 'incident' OR p.ends_at < p_now)
  UNION ALL -- a notice to every clinic is published by a Pemilik Platform
  SELECT 'notice_draft', p.id, NULL, p.created_at, NULL, 1, NULL, false
    FROM me, public.platform_notices p WHERE me.po AND p.state = 'draft' AND p.audience = 'all'
  UNION ALL -- every 90 days (0400); nobody reviews himself
  SELECT 'access_review', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.vendor_staff v WHERE me.po AND v.id <> p_staff AND public.vendor_access_review_due(v.id) HAVING count(*) > 0
  UNION ALL -- 0415: account recovery through KlinikMu
  SELECT CASE q.state WHEN 'wanted' THEN 'recovery_wanted' WHEN 'used' THEN 'recovery_used' ELSE 'recovery' END, q.id, q.tenant_id,
         coalesce(CASE WHEN q.state = 'used' THEN q.closed_at END, q.asked_at, q.created_at), NULL, 1, NULL, q.state = 'checked' AND (NOT me.po OR q.asked_by = p_staff)
    FROM me, public.platform_recovery_requests q
   WHERE (q.state = 'wanted' AND q.expires_at > p_now AND (me.po OR me.onb OR 'support' = ANY (p_roles))
      OR q.state = 'checked' AND q.expires_at > p_now AND (me.po OR (me.onb OR 'support' = ANY (p_roles)) AND q.asked_by = p_staff)
      OR q.state = 'used' AND q.reviewed_at IS NULL AND me.po)
     AND q.account_id <> (SELECT v.account_id FROM public.vendor_staff v WHERE v.id = p_staff)
  UNION ALL -- own domains of clinics: a step at Cloudflare by one of us, the second person, a broken one
  SELECT x.kind, NULL, NULL, min(x.since), NULL, count(*)::int, NULL, x.kind = 'domain_confirm' AND bool_and(x.mine)
    FROM (SELECT CASE public.site_domain_step(h) WHEN 'look' THEN 'domain_look' WHEN 'confirm' THEN 'domain_confirm' WHEN 'record' THEN 'domain_step' WHEN 'clean' THEN 'domain_step' END AS kind,
                 CASE WHEN h.state = 'checking' THEN coalesce(h.hand_at, h.state_since) ELSE h.state_since END AS since, h.hand_by = p_staff AS mine FROM me, public.site_hostnames h
           WHERE h.kind = 'own' AND (me.po OR me.onb OR 'support' = ANY (p_roles))) x
   WHERE x.kind IS NOT NULL GROUP BY x.kind;
END
$function$;
