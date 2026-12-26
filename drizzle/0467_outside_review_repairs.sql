-- 0467_outside_review_repairs: f_check_review
-- Repairs of proven findings of the outside review of 25 December. Bodies only, no change of a table or a right.
-- payment_correction_blocker (on 0449): a deposit moved to the balance and asked back keeps its method; a QRIS reference taken off a wrong payment is free again.
-- balance_paylater_left (on 0450): two stopped treatments of one service on two lines are taken from the two lines, not twice from one.
-- vendor_billing_bayar_begin (on 0409): a key that paid one bill is refused for another bill.
-- commission_rule_decide (on 0322): ending the value in force leaves a planned later value alone.
-- visit_session_cover_at, package_covering_session, consent_item_in_package, consent_item_cost (on 0395; consent_item_cost on 0383): the paid units go to the items no session waits for; the session of a changed item is of its new service.
-- contact_clearing_last, contact_clearing_scope (on 0411): "keep my data", messages and waiting work in the chat a lead belongs to count for that lead.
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
              WHERE u.tenant_id = p_tenant AND u.invoice_id = y.invoice_id AND u.state <> 'released'
                AND public.promo_pays_with(y.method, y.details, v.pay_method, v.pay_bank) AND NOT public.promo_pays_with(p_to, p_details, v.pay_method, v.pay_bank)) THEN
    RETURN 'promo_method';
  END IF;
  RETURN NULL;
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
       ORDER BY (l.plan_item_id IS NOT NULL) DESC,
             greatest(0, public.line_paylater_open(p_tenant, l.id) - coalesce((v_moved ->> l.id::text)::bigint, 0)) DESC, -- the second stopped treatment came from the other line
             2 DESC, l.id LIMIT 1;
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
$function$;--> statement-breakpoint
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
    IF x.invoice_id IS DISTINCT FROM p_invoice THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key paid another bill' USING ERRCODE = '23505';
    END IF;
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
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_decide(p_version uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_rule_actor(ARRAY['owner']);
  v public.commission_rule_versions;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO v FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_version FOR UPDATE;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: rule version not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_action = 'end' THEN -- 0318: an activated value stops now; one that has not started never starts. What was earned before keeps its value.
    IF v.state <> 'active' AND NOT (v.state = 'superseded' AND v.effective_from <= v_now AND v.ended_at > v_now) THEN -- 0322: also the value that still runs until a planned one
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_active' USING ERRCODE = '55000';
    END IF;
    -- 0322: and with it any older value of the rule that would come back into force
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(v_now, effective_from)
     WHERE tenant_id = v.tenant_id AND rule_id = v.rule_id AND (id = v.id OR v.effective_from <= v_now AND effective_from <= v.effective_from AND state = 'superseded' AND ended_at > greatest(v_now, effective_from));
    PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_end');
    RETURN;
  END IF;
  IF v.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'cancel' THEN
    UPDATE public.commission_rule_versions SET state = 'cancelled', ended_at = clock_timestamp() WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSIF p_action = 'activate' THEN
    IF NOT public.commission_kind_pays((SELECT r.contribution_type FROM public.commission_rules r WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id), v.kind) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: kind_not_paid' USING ERRCODE = '22023';
    END IF;
    -- 0318: two rules for the same sale and the same priority would leave the choice to their version numbers, which nobody sees
    IF EXISTS (SELECT 1 FROM public.commission_rules r JOIN public.commission_rules o ON o.tenant_id = r.tenant_id AND o.id <> r.id
                 AND (o.contribution_type, o.role, o.staff_id, o.catalog_item_id, o.category, o.priority)
                     IS NOT DISTINCT FROM (r.contribution_type, r.role, r.staff_id, r.catalog_item_id, r.category, r.priority)
                 JOIN public.commission_rule_versions ov ON ov.tenant_id = o.tenant_id AND ov.rule_id = o.id
                  AND (ov.state = 'active' OR ov.state = 'superseded' AND ov.ended_at > greatest(v_now, v.effective_from, ov.effective_from)) -- 0322: or still runs
                WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: same_scope' USING ERRCODE = '55000';
    END IF;
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(v.effective_from, effective_from)
     WHERE tenant_id = v.tenant_id AND rule_id = v.rule_id
       AND (state = 'active' OR state = 'superseded' AND ended_at > greatest(v.effective_from, effective_from)); -- 0322: nothing older runs past the new start
    UPDATE public.commission_rule_versions SET state = 'active', activated_by = a.staff_id, activated_at = clock_timestamp()
     WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: action' USING ERRCODE = '22023';
  END IF;
  PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_' || p_action);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_session_cover_at(p_tenant uuid, p_visit uuid, p_start uuid)
 RETURNS TABLE(plan_item_id uuid, selection_item_id uuid, service_item_id uuid, session_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH f AS (SELECT x.plan_item_id FROM public.visit_free_items x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND x.withdrawn_at IS NULL),
  s AS (
    SELECT x.id, x.service_item_id, x.package_id, x.seq, public.package_session_settled(x) AS settled, e.plan_item_id AS bound
      FROM public.package_sessions x LEFT JOIN public.treatment_executions e ON e.tenant_id = x.tenant_id AND e.id = x.reserved_execution_id
     WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.state IN ('reserved','redeemed','reversed')),
  w AS (
    SELECT t.id AS item, si.id AS sel, cv.item_id AS service, 0 AS later,
           -- the bill has the service that was chosen, the session is of the one it was changed to
           CASE WHEN t.removed_by_request_id IS NULL THEN cv.item_id ELSE public.plan_item_service_now(p_tenant, t.id) END AS want
      FROM public.selection_items si
      JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
     WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND si.quantity = 1 AND EXISTS (SELECT 1 FROM s) AND NOT public.selection_item_dropped(si)
    UNION ALL
    SELECT t.id, NULL, cv.item_id, 1, cv.item_id
      FROM public.clinical_requests q
      JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND EXISTS (SELECT 1 FROM s) AND public.addition_of_visit(p_tenant, p_visit, t.id)
         -- refused in writing before it was given: takes no session, as a chosen one
         AND (NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = t.id))),
  -- (the chain: when the doctor changed the selected item after the choice, its successor was treated)
  b AS (SELECT DISTINCT ON (w.item) w.item, w.sel, w.service, s.id AS session FROM w JOIN s
           ON s.bound = w.item OR w.later = 0 AND s.bound IS NOT NULL AND w.item = ANY ((public.treatment_item_chain(p_tenant, s.bound)).items) ORDER BY w.item, s.id),
  fs AS (SELECT s.id, s.service_item_id, row_number() OVER (PARTITION BY s.service_item_id ORDER BY s.settled DESC, s.package_id, s.seq) AS n FROM s WHERE s.bound IS NULL),
  -- chosen, with a line of its own from an earlier visit that is not used up
  ol AS (SELECT w.item FROM w WHERE w.later = 0 AND EXISTS (SELECT 1 FROM fs) AND public.treatment_own_line_open(p_tenant, p_visit, w.item)),
  fw0 AS (SELECT w.*, row_number() OVER (PARTITION BY w.service, w.later
             ORDER BY EXISTS (SELECT 1 FROM fs WHERE fs.service_item_id = w.want) DESC, w.item) AS n, -- the paid units go to the items no session waits for
              count(*) OVER (PARTITION BY w.service, w.later) AS cnt FROM w
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item) AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = w.item)
            -- started on this visit, or its successor was, without a session: it cannot be started again; an addition already on a bill (not refunded in full) is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id IS DISTINCT FROM p_start
                              AND (e.plan_item_id = w.item OR w.later = 0 AND w.item = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items)))
            AND NOT EXISTS (SELECT 1 FROM ol WHERE ol.item = w.item)
            AND (w.later = 0 OR NOT EXISTS (SELECT 1 FROM public.addition_line(p_tenant, p_visit, w.item) l WHERE l.id IS NOT NULL AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0))),
  -- units of a chosen service the bill holds and no other item has used: the last items of that service are paid with them, not by a session
  pd AS (SELECT q.service, q.units - (SELECT coalesce(sum(ceil(si.quantity)), 0) FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                                       WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND cv.item_id = q.service AND NOT public.selection_item_dropped(si)
                                         AND NOT EXISTS (SELECT 1 FROM fw0 WHERE fw0.sel = si.id) AND NOT EXISTS (SELECT 1 FROM b WHERE b.sel = si.id)
                                         AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = si.plan_item_id) AND NOT EXISTS (SELECT 1 FROM ol WHERE ol.item = si.plan_item_id)) AS units
           FROM (SELECT l.item_id AS service, sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) AS units FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                  WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.substitution_id IS NULL AND l.plan_item_id IS NULL
                    AND EXISTS (SELECT 1 FROM fs) GROUP BY l.item_id) q),
  fw AS (SELECT x.item, x.sel, x.service, x.want, row_number() OVER (PARTITION BY x.want ORDER BY x.later, x.want <> x.service, x.item) AS n FROM fw0 x
          WHERE x.later = 1 OR x.n <= x.cnt - greatest(0, coalesce((SELECT pd.units FROM pd WHERE pd.service = x.service), 0)))
  SELECT b.item, b.sel, b.service, b.session FROM b
  UNION ALL
  SELECT fw.item, fw.sel, fw.service, fs.id FROM fw JOIN fs ON fs.service_item_id = fw.want AND fs.n = fw.n
  UNION ALL
  -- P06: linked care, one row per unit, without a session
  SELECT f.plan_item_id, (SELECT si.id FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.plan_item_id = f.plan_item_id ORDER BY si.id LIMIT 1),
         public.treatment_billed_service(p_tenant, f.plan_item_id), NULL
    FROM f CROSS JOIN LATERAL generate_series(1, public.treatment_item_units(p_tenant, p_visit, f.plan_item_id)::integer)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_item_in_package(t plan_items)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT t.qty = 1 AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
    AND (SELECT count(*) FROM public.plan_items o WHERE o.tenant_id = t.tenant_id AND o.plan_id = t.plan_id AND o.removed_at IS NULL AND o.qty = 1 AND ((o.stage, o.id) <= (t.stage, t.id)
                 -- a session set aside for a later item on an open visit is that item's
                 OR EXISTS (SELECT 1 FROM public.care_plans cp JOIN public.visits v ON v.tenant_id = cp.tenant_id AND v.closed_at IS NULL
                               AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                              CROSS JOIN LATERAL public.visit_session_cover(v.tenant_id, v.id) k
                             WHERE cp.tenant_id = o.tenant_id AND cp.id = o.plan_id AND (SELECT x.service_item_id FROM public.package_sessions x WHERE x.tenant_id = cp.tenant_id AND x.id = k.session_id) = public.package_plan_service(o.tenant_id, o.id) AND k.plan_item_id = ANY ((public.treatment_item_chain(o.tenant_id, o.id)).items)))
            AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id AND v.closed_at IS NULL
                             WHERE f.tenant_id = o.tenant_id AND f.plan_item_id = o.id AND f.withdrawn_at IS NULL)
            AND public.package_plan_service(o.tenant_id, o.id) = public.package_plan_service(t.tenant_id, t.id) AND NOT public.consent_refused(o.tenant_id, o.plan_id, o.id)
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = o.tenant_id AND e.plan_item_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void'
                             WHERE l.tenant_id = o.tenant_id AND l.plan_item_id = o.id AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0))
     <= (SELECT count(*) FROM public.care_plans c JOIN public.packages pk ON pk.tenant_id = c.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
                AND pk.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))
           JOIN public.package_sessions s ON s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved') AND s.reserved_execution_id IS NULL
                AND s.service_item_id = public.package_plan_service(t.tenant_id, t.id)
                -- set aside for the visit of somebody who shares the package: theirs
                AND (s.state = 'available' OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id
                                                         AND v.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))))
                -- set aside for an item of another plan: that item's
                AND NOT (s.state = 'reserved' AND EXISTS (SELECT 1 FROM public.visit_session_cover(s.tenant_id, s.reserved_visit_id) k JOIN public.plan_items o ON o.tenant_id = s.tenant_id AND o.id = k.plan_item_id
                                                           WHERE k.session_id = s.id AND o.plan_id <> t.plan_id))
          WHERE c.tenant_id = t.tenant_id AND c.id = t.plan_id)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_item_cost(p_tenant uuid, p_branch uuid, t plan_items, OUT cost bigint, OUT basis text)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN x.basis IN ('free','package') THEN 0 WHEN x.line IS NOT NULL THEN x.line WHEN x.held THEN 0 ELSE x.list END,
         CASE WHEN x.basis IS NOT NULL THEN x.basis WHEN x.line IS NOT NULL THEN 'billed' WHEN x.held THEN 'package' WHEN x.list IS NULL THEN 'unknown' ELSE 'price' END
    FROM (SELECT
      CASE WHEN EXISTS (SELECT 1 FROM public.visit_free_items f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
                         WHERE f.tenant_id = p_tenant AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL
                           AND (v.closed_at IS NULL OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = t.id))) THEN 'free'
           WHEN EXISTS (SELECT 1 FROM public.visit_package_choices c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id AND v.closed_at IS NULL
                         WHERE c.tenant_id = p_tenant AND c.plan_item_id = t.id AND c.withdrawn_at IS NULL)
             OR EXISTS (SELECT 1 FROM public.care_plans cp JOIN public.visits v ON v.tenant_id = cp.tenant_id AND v.closed_at IS NULL
                           AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                        CROSS JOIN LATERAL public.visit_session_cover(v.tenant_id, v.id) k
                         WHERE cp.tenant_id = p_tenant AND cp.id = t.plan_id AND (SELECT x.service_item_id FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.id = k.session_id) = public.package_plan_service(p_tenant, t.id) AND k.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, t.id)).items))
             OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.package_sessions s ON s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id
                         WHERE e.tenant_id = p_tenant AND e.plan_item_id = t.id) THEN 'package' END AS basis,
      public.consent_item_in_package(t) AS held,
      (SELECT ceil(l.unit_price * l.quantity)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void'
        WHERE l.tenant_id = p_tenant AND l.plan_item_id = t.id AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0 ORDER BY l.created_at DESC, l.id DESC LIMIT 1) AS line,
      (SELECT ceil(public.catalog_branch_price(cv.item_id, p_branch) * public.treatment_item_units(p_tenant, NULL, t.id))::bigint
         FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id) AS list) x
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_covering_session(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS package_sessions
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT s.* FROM public.package_sessions s
   WHERE s.tenant_id = p_tenant AND s.reserved_visit_id = p_visit AND s.state = 'reserved' AND s.reserved_execution_id IS NULL
     AND s.service_item_id = public.package_plan_service(p_tenant, p_item)
     AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item AND t.qty = 1)
     AND public.package_session_settled(s)
     AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL) -- P06
     -- a line of its own that is not used up pays it, on this visit or an earlier one
     AND NOT public.treatment_own_line_open(p_tenant, p_visit, p_item)
     AND (EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, p_item)).items))
       -- one chosen item (or its successor) may start with the session of another chosen one; an item that was not chosen, or a visit without a choice, only when
       -- nothing else pays the item: the paid unit goes first and the session stays for the chosen one
       OR NOT public.addition_of_visit(p_tenant, p_visit, p_item)
          AND (EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.selection_item_id IS NOT NULL)
               OR NOT EXISTS (SELECT 1 FROM public.selections c WHERE c.tenant_id = p_tenant AND c.visit_id = p_visit))
          AND (EXISTS (SELECT 1 FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.selection_items si ON si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.plan_item_id = ANY (k.items)
                         -- of that service already when it was chosen: changed from another service, it may have its own paid unit
                         JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id AND cv.item_id = s.service_item_id)
               OR NOT public.treatment_paid_apart(p_tenant, p_visit, p_item)))
   ORDER BY EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, p_item)).items)) DESC, s.package_id, s.seq LIMIT 1
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.contact_clearing_last(p_tenant uuid, p_leads uuid[], p_conversations uuid[]) RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- The last contact of this person. A message of the clinic counts, except the one that tells about the clearing: sent within the day before a recorded notice
  -- (or the hour after), or, while no notice of this round is recorded yet, in the last 7 days (so that the officer has the time to record it). "Keep my data" counts from its record.
  WITH n AS (SELECT x.outcome, x.told_at, x.created_at FROM public.contact_clearing_notices x WHERE x.tenant_id = p_tenant AND (x.lead_id = ANY (p_leads) OR x.conversation_id = ANY (p_conversations)
       OR x.conversation_id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))),
  c AS (SELECT k.* FROM public.conversations k WHERE k.tenant_id = p_tenant
       AND (k.id = ANY (p_conversations) OR k.id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))),
  o AS (SELECT c.last_outbound_at AS at FROM c UNION ALL SELECT m.created_at FROM public.messages m JOIN c ON m.conversation_id = c.id WHERE m.tenant_id = p_tenant AND m.direction = 'out')
  SELECT max(x.at) FROM (
    SELECT greatest(c.created_at, c.last_inbound_at, c.stop_requested_at) AS at FROM c
    UNION ALL SELECT o.at FROM o WHERE NOT EXISTS (SELECT 1 FROM n WHERE n.outcome <> 'keep' AND o.at BETWEEN n.told_at - interval '1 day' AND n.told_at + interval '1 hour')
       AND (o.at < clock_timestamp() - interval '7 days' OR EXISTS (SELECT 1 FROM n WHERE n.outcome <> 'keep'
          AND n.created_at > coalesce((SELECT max(k.created_at) FROM n k WHERE k.outcome = 'keep'), '-infinity') AND n.told_at >= coalesce((SELECT max(c.last_inbound_at) FROM c), '-infinity')))
    UNION ALL SELECT greatest(l.created_at, l.updated_at) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)
    UNION ALL SELECT e.created_at FROM public.lead_events e WHERE e.tenant_id = p_tenant AND e.lead_id = ANY (p_leads)
    UNION ALL SELECT n.created_at FROM n WHERE n.outcome = 'keep') x
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.contact_clearing_scope(p_tenant uuid, p_lead uuid, p_conversation uuid, OUT wa text, OUT leads uuid[], OUT conversations uuid[], OUT blocked text)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- Everything that carries this person's number: the asked lead or chat, and every lead and chat of the same number. `blocked` says why it may
-- not be cleared now: 'patient' (linked to a patient, or the number of a registered patient or guardian), 'complaint' (an open one from the chat),
-- 'processing' (a webhook of the chat still waits for its worker, or a reply queued in the last 10 minutes has no answer yet).
BEGIN
  SELECT coalesce(c.contact_wa_id, ltrim(l.contact_phone, '+')) INTO wa
    FROM (SELECT 1) one
    LEFT JOIN public.leads l ON l.tenant_id = p_tenant AND l.id = p_lead
    LEFT JOIN public.conversations c ON c.tenant_id = p_tenant AND c.id = coalesce(p_conversation, l.conversation_id);
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO conversations FROM public.conversations c
   WHERE c.tenant_id = p_tenant AND c.clearing_id IS NULL
     AND (c.id = p_conversation OR c.contact_wa_id = wa OR c.id = (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = p_lead));
  SELECT coalesce(array_agg(l.id ORDER BY l.id), '{}') INTO leads FROM public.leads l
   WHERE l.tenant_id = p_tenant AND l.clearing_id IS NULL
     AND (l.id = p_lead OR l.conversation_id = ANY (contact_clearing_scope.conversations) OR l.contact_phone = '+' || wa);
  blocked := CASE
    WHEN EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads) AND l.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.id = ANY (contact_clearing_scope.conversations) AND c.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.leads l JOIN public.conversations c ON c.tenant_id = l.tenant_id AND c.id = l.conversation_id WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads) AND c.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.outbound_messages o WHERE o.tenant_id = p_tenant
                   AND (o.conversation_id = ANY (contact_clearing_scope.conversations) OR o.conversation_id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads))))
      OR EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads)
                  AND (EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = l.contact_phone)
                    OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = l.contact_phone))) THEN 'patient'
    WHEN EXISTS (SELECT 1 FROM public.complaint_tasks t JOIN public.messages m ON m.tenant_id = t.tenant_id AND m.id = t.message_id
                  WHERE t.tenant_id = p_tenant AND t.state <> 'resolved' AND (m.conversation_id = ANY (contact_clearing_scope.conversations)
                    OR m.conversation_id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads)))) THEN 'complaint'
    WHEN EXISTS (SELECT 1 FROM public.meta_webhook_receipts r JOIN public.messages m ON m.provider_message_id IN (r.provider_event_id, r.target_message_id)
                  WHERE m.tenant_id = p_tenant AND (m.conversation_id = ANY (contact_clearing_scope.conversations) OR m.conversation_id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads))) AND r.tenant_id = p_tenant AND r.state = 'received')
      OR EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id = p_tenant AND (m.conversation_id = ANY (contact_clearing_scope.conversations) OR m.conversation_id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads)))
                  AND m.status = 'queued' AND m.created_at > clock_timestamp() - interval '10 minutes') THEN 'processing' END;
END $function$;
