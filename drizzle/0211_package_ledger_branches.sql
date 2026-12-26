-- 0211 (R3, money; PR-25, PR-26; spec 11 posting matrix, Reversal, Inter-branch): three places where a package difference, the VAT of a package or a
-- session of another branch left the journal and the sub-ledger apart, per tenant or per branch. Functions only, and the VAT entries that were
-- never posted: no table, column, constraint or grant changes, and no posted entry is changed. Every entry stays a draft of the preview books
-- (RULEBOOK rule 77).
--
-- (A) A dearer difference refunded after its session kept its revenue and took the money out of paid-not-delivered, which the session had already
--     emptied. A difference line never matches a treatment by itself (execution_billed_by), so it was never read as delivered. refund_request and
--     refund_pay now read it from its session: a refund after the session is a refund of something delivered, also when it was asked before the
--     session and is paid after it. Its revenue is reversed at the branch that performed the session.
-- (B) VAT that package_sync_vat reverses when a package holds more than its open sessions need posted nothing. At a later payment no rule read it;
--     at the swap itself the rule compared two clock readings (decided_at and the VAT event) that are never equal. The swap now uses one instant, and
--     every other reversal posts by itself: Dr VAT payable / Cr package liability at the selling branch, once per VAT event, on its own day.
--     The same for the rupiah of VAT that a later payment or session gives to (or takes from) a session already performed (rounding of a part paid
--     package): SessionRedeemed took it only when it was posted late, so the two books stayed a rupiah apart for good.
-- (C) A difference billed at one branch and performed at another left paid-not-delivered of the wrong branch. The money now crosses through
--     inter-branch clearing in the same entry, as SessionRedeemed does; so does a cheaper swap decided at another branch than the seller. In
--     subledger_movements a difference line sits at the branch that billed it, and the VAT of a session stays at the branch that recognised it.
-- PROVISIONAL (accountant, posting map A-02): the VAT of a package session performed at another branch stays with the selling branch, where the
--     payment recognised it (spec 11 Inter-branch moves no VAT). To move it to the performing branch: credit VAT payable there through clearing in
--     ledger_rule_session_redeemed, and take the branch of the event again in subledger_movements (arm vatm).
-- Entries posted before this migration stay (journals are immutable); a correction is a new journal in an open month.
-- Newest bodies: refund_request, refund_pay 0188; package_substitution_decide 0091; ledger_rule_payment_allocated 0123; ledger_rule_balance_moved
-- 0189; ledger_rule_treatment_finished 0207; ledger_rule_session_redeemed 0123; subledger_movements 0187.

-- ── (A) the difference of a performed session is delivered ──
CREATE FUNCTION public.difference_delivered(p_tenant uuid, p_line uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.invoice_lines l
                   JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
                   JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
                  WHERE l.tenant_id = p_tenant AND l.id = p_line AND s.state = 'redeemed')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.difference_delivered(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_request(p_key text, p_line uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  r public.refunds;
  v_dest text;
  v_amount bigint;
  v_room bigint;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_delivered boolean;
  v_qty integer;
  v_handed numeric;
  s record;
  v_fee public.consultation_fees;
  c public.refunds;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'destination' - 'reason' - 'returned_quantity' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR coalesce(p ->> 'destination', 'balance') NOT IN ('balance','cash') OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'returned_quantity' AND (jsonb_typeof(p -> 'returned_quantity') IS DISTINCT FROM 'number' OR (p ->> 'returned_quantity') !~ '^[1-9]\d{0,4}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  v_dest := coalesce(p ->> 'destination', 'balance');
  v_amount := (p ->> 'amount')::bigint;
  v_qty := (p ->> 'returned_quantity')::integer;
  -- Replay: the same key returns its refund.
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.invoice_line_id <> p_line OR r.amount <> v_amount OR r.destination <> v_dest THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id;
  IF l.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF i.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_without_patient' USING ERRCODE = '55000';
  END IF;
  IF i.consultation THEN -- T-079 (r1 P1-3): a consultation fee is never refunded
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_line' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_line' USING ERRCODE = '55000';
  END IF;
  -- Before line_unpaid: a converted remainder is never paid on the line, so that check would always answer first.
  IF l.receivable_amount > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_on_receivable' USING ERRCODE = '55000';
  END IF;
  IF l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_unpaid' USING ERRCODE = '55000';
  END IF;
  -- T-079 (r1 P2-3): a pending cash refund on this line that, with this balance refund, would complete the full refund and
  -- be absorbed whole by the re-charge is failed, releasing its room (else it stays approved and refund_pay refuses it).
  IF v_dest = 'balance' THEN
    FOR c IN SELECT x.* FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id AND x.destination = 'cash'
               AND x.state IN ('requested','approved') ORDER BY x.id FOR UPDATE LOOP
      v_fee := public.consultation_recharge_due(c.tenant_id, l.id, v_amount + c.amount);
      IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= c.amount THEN
        UPDATE public.refunds SET state = 'failed', failure_code = 'absorbed_by_fee' WHERE tenant_id = c.tenant_id AND id = c.id;
        PERFORM public.audit_append('money_correction', 'refund', c.id, 'success', 'refund_absorbed_by_fee');
      END IF;
    END LOOP;
  END IF;
  v_room := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id);
  IF v_amount > v_room THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF v_dest = 'cash' THEN -- T-079 (plan §7.5): a cash refund the re-charge would absorb whole is a refund to balance
    v_fee := public.consultation_recharge_due(l.tenant_id, l.id, v_amount);
    IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= v_amount THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_dest = 'cash' AND a.role = 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an owner refunds to balance; a cash refund is requested by staff' USING ERRCODE = '42501';
  END IF;
  -- 0188: per unit. Goods that come back were delivered; other money comes out of the undelivered units first, and only what they cannot hold is
  -- a refund of something delivered (it reverses revenue).
  v_delivered := v_qty IS NOT NULL OR v_amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  IF v_qty IS NOT NULL THEN
    -- not more than was handed over and not returned yet, nor than this line sold (unlinked lines of one product share their hand-overs)
    v_handed := least((SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
                        WHERE d.tenant_id = l.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l))
                      - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id
                          AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id)) AND y.state IN ('requested','approved','paid')),
                      l.quantity - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = l.id
                                     AND y.state IN ('requested','approved','paid')));
    IF v_qty > v_handed THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: returned_quantity' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_dest = 'cash' THEN
    v_approval := public.approval_request('refund_exception', 'refund', v_id, btrim(p ->> 'reason'), i.branch_id, v_amount);
  END IF;
  r := ROW(v_id, a.tenant_id, i.branch_id, public.patient_canonical(i.tenant_id, i.patient_id), i.id, l.id, v_amount, v_dest, 'requested', v_delivered, 0, v_qty,
           btrim(p ->> 'reason'), v_approval, NULL, NULL, NULL, NULL, NULL, a.staff_id, a.role, clock_timestamp(), NULL, NULL, NULL, p_key, NULL, NULL)::public.refunds; -- T-085: + shift_id (stamped at payment)
  IF v_dest = 'balance' THEN
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
  ELSE
    SELECT 0::bigint AS o_vat, NULL::uuid AS o_credit, NULL::uuid AS o_cash, 0::bigint AS o_deducted INTO s;
  END IF;
  INSERT INTO public.refunds (id, tenant_id, branch_id, patient_id, invoice_id, invoice_line_id, amount, destination, state, delivered, vat_reversed, returned_quantity,
                              reason, approval_id, balance_entry_id, paid_by, paid_as, paid_at, requested_by, requested_as, command_key)
  VALUES (v_id, a.tenant_id, i.branch_id, r.patient_id, i.id, l.id, v_amount, v_dest, CASE WHEN v_dest = 'balance' THEN 'paid' ELSE 'requested' END,
          v_delivered, coalesce(s.o_vat, 0), v_qty, btrim(p ->> 'reason'), v_approval, s.o_credit,
          CASE WHEN v_dest = 'balance' THEN a.staff_id END, CASE WHEN v_dest = 'balance' THEN a.role END, CASE WHEN v_dest = 'balance' THEN clock_timestamp() END,
          a.staff_id, a.role, p_key);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', CASE WHEN v_dest = 'balance' THEN 'refund_to_balance' ELSE 'refund_cash_requested' END);
  RETURN jsonb_build_object('refund_id', v_id, 'state', CASE WHEN v_dest = 'balance' THEN 'paid' ELSE 'requested' END, 'approval_id', v_approval,
                            'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_pay(p_key text, p_refund uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  i public.invoices;
  s record;
  v_fee public.consultation_fees;
  l public.invoice_lines;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'details' <> '{}'::jsonb OR coalesce(p ->> 'method', '') NOT IN ('cash','transfer')
     OR p ? 'details' AND (p ->> 'method' <> 'transfer' OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'bank' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') x WHERE jsonb_typeof(x.value) <> 'string' OR length(x.value #>> '{}') NOT BETWEEN 1 AND 60))
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund_pay' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state = 'paid' AND r.pay_key = p_key THEN
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund FOR UPDATE;
  IF r.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund %', r.state USING ERRCODE = '55000';
  END IF;
  -- T-079 (plan §7.5): a sibling refund to balance may since have made this one absorb the whole re-charge.
  v_fee := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
  IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= r.amount THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
  END IF;
  IF NOT public.kasir_method_enabled(p ->> 'method', clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  -- 0188: the treatment may have been performed since the request; what the refund reverses (liability or revenue) follows the delivery now.
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  r.delivered := r.delivered OR r.amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, p ->> 'method');
  UPDATE public.refunds SET state = 'paid', delivered = r.delivered, vat_reversed = s.o_vat, balance_entry_id = s.o_credit, cash_entry_id = s.o_cash, paid_method = p ->> 'method',
         paid_details = p -> 'details', paid_by = a.staff_id, paid_as = a.role, paid_at = clock_timestamp(), pay_key = p_key
   WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', 'refund_cash_paid');
  RETURN jsonb_build_object('refund_id', r.id, 'state', 'paid', 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint

-- ── (B) the swap: the decision and the VAT it reverses are one instant (0091 body) ──
CREATE OR REPLACE FUNCTION public.package_substitution_decide(p_substitution uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['doctor','facility_head']);
  u public.package_substitutions;
  pk public.packages;
  s public.package_sessions;
  sv public.catalog_versions;
  v_split record;
  v_pkp boolean;
  v_now timestamptz; -- 0211: the ledger finds the VAT of this swap by it
BEGIN
  SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = a.tenant_id AND x.id = p_substitution AND x.branch_id = a.branch_id;
  IF u.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: substitution not found' USING ERRCODE = 'P0002';
  END IF;
  IF u.requested_by = a.staff_id THEN
    RAISE EXCEPTION 'ERR_APPROVER_IS_REQUESTER: substitution' USING ERRCODE = 'P0422';
  END IF;
  pk := public.package_locked(a.tenant_id, u.package_id);
  SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = a.tenant_id AND x.id = p_substitution FOR UPDATE;
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = u.session_id FOR UPDATE;
  IF u.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: substitution_decided' USING ERRCODE = '55000';
  END IF;
  IF NOT p_approve THEN
    IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    UPDATE public.package_substitutions SET state = 'declined', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(), decision_reason = btrim(p_reason)
     WHERE tenant_id = u.tenant_id AND id = u.id;
    PERFORM public.audit_append('approval', 'package_substitution', u.id, 'success', 'substitution_declined');
    RETURN jsonb_build_object('state', 'declined');
  END IF;
  IF s.state NOT IN ('available','reserved') OR s.reserved_execution_id IS NOT NULL OR s.service_item_id <> u.old_service_item_id OR s.allocated_value <> u.old_value THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_changed' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  UPDATE public.package_substitutions SET state = 'approved', decided_by = a.staff_id, decided_as = a.role, decided_at = v_now, decision_reason = NULLIF(btrim(coalesce(p_reason, '')), '')
   WHERE tenant_id = u.tenant_id AND id = u.id;
  SELECT x.* INTO sv FROM public.catalog_versions x WHERE x.tenant_id = u.tenant_id AND x.item_id = u.new_service_item_id AND x.state = 'active';
  v_pkp := EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id AND i.is_pkp_at_issue);
  IF u.difference < 0 THEN
    SELECT * INTO v_split FROM public.tax_vat_split(u.new_price, sv.tax_category, v_pkp);
    UPDATE public.package_sessions SET service_item_id = u.new_service_item_id, allocated_value = u.new_price, tax_category = sv.tax_category, tax_basis = sv.tax_basis,
           vat_base = v_split.base, vat_amount = v_split.vat, vat_recognised_amount = least(vat_recognised_amount, v_split.vat),
           vat_recognised_at = CASE WHEN least(vat_recognised_amount, v_split.vat) > 0 THEN vat_recognised_at END, version = version + 1
     WHERE tenant_id = s.tenant_id AND id = s.id;
    UPDATE public.packages SET moved_to_balance = moved_to_balance - u.difference WHERE tenant_id = pk.tenant_id AND id = pk.id;
    PERFORM public.balance_post(pk.tenant_id, pk.patient_id, a.branch_id, 'from_substitution', -u.difference,
                                jsonb_build_object('source_kind', 'package_substitution', 'source_id', u.id), 'substitution:' || u.id::text, a.staff_id, a.role);
    PERFORM public.package_sync_vat(pk.tenant_id, pk.id, v_now);
  ELSE
    UPDATE public.package_sessions SET service_item_id = u.new_service_item_id, tax_category = sv.tax_category, tax_basis = sv.tax_basis, version = version + 1
     WHERE tenant_id = s.tenant_id AND id = s.id;
  END IF;
  PERFORM public.audit_append('approval', 'package_substitution', u.id, 'success', 'substitution_approved');
  RETURN jsonb_build_object('state', 'approved', 'difference', u.difference);
END
$$;--> statement-breakpoint

-- The VAT a package gave back outside its swap entry, one entry per VAT event: at a later payment, or at a swap from before 0211. And the VAT a
-- performed session got or lost after its day: its revenue is its value less its VAT, so the difference goes between revenue (at the branch that
-- performed it) and package liability (at the seller), through clearing when they differ, on the day it happened.
CREATE FUNCTION public.ledger_rule_package_vat(p_tenant uuid, p_package uuid, p_event uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  v_sold uuid;
BEGIN
  -- the payments of one receipt post side by side and meet here: the lock every entry takes (journal_entries_guard), before the look-up
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  FOR v IN SELECT x.id, x.branch_id, x.delta, x.effective_at,
                  EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = x.tenant_id AND y.received_at = x.effective_at) AS paid
             FROM public.vat_events x
            WHERE x.tenant_id = p_tenant AND x.object_kind = 'package' AND x.object_id = p_package AND x.cause = 'package_sync_reversal'
              -- the reversal of a swap is part of that swap's entry (ledger_rule_balance_moved)
              AND NOT EXISTS (SELECT 1 FROM public.package_substitutions u WHERE u.tenant_id = x.tenant_id AND u.package_id = x.object_id
                                 AND u.state = 'approved' AND u.difference < 0 AND u.decided_at = x.effective_at)
            ORDER BY x.effective_at, x.id LOOP
    PERFORM public.ledger_post(p_tenant, 'auto', 'package_vat:' || v.id,
      coalesce((SELECT e.type FROM public.domain_events e WHERE e.tenant_id = p_tenant AND e.id = p_event), CASE WHEN v.paid THEN 'PaymentAllocated' ELSE 'BalanceMoved' END),
      'vat_event', v.id, p_event, public.tax_local_date(p_tenant, v.effective_at, v.branch_id),
      jsonb_build_array(public.jl('vat_payable', v.branch_id, -v.delta, 0), public.jl('liability_packages', v.branch_id, 0, -v.delta)),
      'PPN paket dikoreksi setelah ganti layanan', NULL, NULL);
  END LOOP;
  SELECT pk.sold_branch_id INTO v_sold FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = p_package;
  FOR v IN SELECT x.id, x.delta, x.effective_at, coalesce(s.redeemed_branch_id, v_sold) AS branch_id
             FROM public.package_sessions s
             JOIN public.vat_events x ON x.tenant_id = s.tenant_id AND x.object_kind = 'session' AND x.object_id = s.id AND x.cause = 'session_attribution'
                                     AND x.effective_at > s.redeemed_at
            WHERE s.tenant_id = p_tenant AND s.package_id = p_package AND s.state = 'redeemed'
              -- an entry the rule of before 0211 posted late already holds what had happened by then: its revenue is not the value less the VAT of
              -- the session's own day
              AND NOT EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'session_redeemed:' || s.id AND e.posted_at >= x.effective_at
                                 AND (SELECT sum(l.credit - l.debit) FROM public.journal_lines l JOIN public.ledger_accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
                                       WHERE l.tenant_id = e.tenant_id AND l.entry_id = e.id AND a.key = 'revenue_treatment')
                                     <> s.allocated_value - (SELECT coalesce(sum(o.delta), 0) FROM public.vat_events o WHERE o.tenant_id = p_tenant AND o.object_kind = 'session'
                                                                AND o.object_id = s.id AND (o.cause = 'session_delivery' OR o.cause = 'session_attribution' AND o.effective_at <= s.redeemed_at)))
            ORDER BY x.effective_at, x.id LOOP
    PERFORM public.ledger_post(p_tenant, 'auto', 'package_vat:' || v.id,
      coalesce((SELECT e.type FROM public.domain_events e WHERE e.tenant_id = p_tenant AND e.id = p_event), 'SessionRedeemed'),
      'vat_event', v.id, p_event, public.tax_local_date(p_tenant, v.effective_at, v.branch_id),
      jsonb_build_array(public.jl('revenue_treatment', v.branch_id, greatest(v.delta, 0), greatest(-v.delta, 0)),
                        public.jl('liability_packages', v_sold, greatest(-v.delta, 0), greatest(v.delta, 0)))
      || CASE WHEN v.branch_id <> v_sold THEN
           jsonb_build_array(public.jl('inter_branch_clearing', v.branch_id, greatest(-v.delta, 0), greatest(v.delta, 0)),
                             public.jl('inter_branch_clearing', v_sold, greatest(v.delta, 0), greatest(-v.delta, 0))) ELSE '[]'::jsonb END,
      'Pembulatan PPN sesi paket', NULL, NULL);
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_package_vat(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_payment_allocated(p_tenant uuid, p_alloc uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a public.payment_allocations;
  y public.payments;
  v_pkg uuid;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.payment_allocations x WHERE x.tenant_id = p_tenant AND x.id = p_alloc;
  IF a.id IS NULL OR a.is_simulated OR a.invoice_line_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO y FROM public.payments x WHERE x.tenant_id = p_tenant AND x.id = a.payment_id;
  SELECT pk.id INTO v_pkg FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.invoice_line_id = a.invoice_line_id;
  v_id := public.ledger_post(p_tenant, 'auto', 'payment_allocated:' || a.id, 'PaymentAllocated', 'payment_allocation', a.id, p_event,
    public.tax_local_date(p_tenant, a.created_at, a.branch_id),
    jsonb_build_array(public.jl(public.ledger_tender(y.method), a.branch_id, a.amount, 0),
                      public.jl(CASE WHEN v_pkg IS NOT NULL THEN 'liability_packages' ELSE 'liability_paid_not_delivered' END, a.branch_id, 0, a.amount - a.vat_portion),
                      public.jl('vat_payable', a.branch_id, 0, a.vat_portion)), NULL, NULL, NULL);
  -- 0211: a payment of a package can give VAT back at once (package_sync_vat)
  IF v_pkg IS NOT NULL THEN
    PERFORM public.ledger_rule_package_vat(p_tenant, v_pkg, p_event);
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_payment_allocated(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- the session itself: from 0123
CREATE OR REPLACE FUNCTION public.ledger_rule_session_redeemed(p_tenant uuid, p_session uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.package_sessions;
  pk public.packages;
  v_vat_now bigint;
  v_vat_before bigint;
  v_net bigint;
  v_lines jsonb;
  v_id uuid;
BEGIN
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.id = p_session;
  IF s.id IS NULL OR s.state <> 'redeemed' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = p_tenant AND x.id = s.package_id;
  v_vat_now := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'session' AND v.object_id = s.id
                           AND v.cause = 'session_delivery'), 0);
  v_vat_before := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'session' AND v.object_id = s.id
                              AND v.cause = 'session_attribution' AND v.effective_at <= s.redeemed_at), 0); -- 0211: up to the session, whenever it is posted
  v_net := s.allocated_value - v_vat_now - v_vat_before;
  IF coalesce(s.redeemed_branch_id, pk.sold_branch_id) = pk.sold_branch_id THEN
    v_lines := jsonb_build_array(public.jl('liability_packages', pk.sold_branch_id, v_net + v_vat_now, 0),
                                 public.jl('revenue_treatment', pk.sold_branch_id, 0, v_net), public.jl('vat_payable', pk.sold_branch_id, 0, v_vat_now));
  ELSE
    v_lines := jsonb_build_array(public.jl('liability_packages', pk.sold_branch_id, v_net + v_vat_now, 0),
                                 public.jl('inter_branch_clearing', pk.sold_branch_id, 0, v_net + v_vat_now),
                                 public.jl('inter_branch_clearing', s.redeemed_branch_id, v_net + v_vat_now, 0),
                                 public.jl('revenue_treatment', s.redeemed_branch_id, 0, v_net), public.jl('vat_payable', s.redeemed_branch_id, 0, v_vat_now));
  END IF;
  v_id := public.ledger_post(p_tenant, 'auto', 'session_redeemed:' || s.id, 'SessionRedeemed', 'package_session', s.id, p_event,
    public.tax_local_date(p_tenant, s.redeemed_at, coalesce(s.redeemed_branch_id, pk.sold_branch_id)), v_lines, NULL, NULL, NULL);
  PERFORM public.ledger_rule_package_vat(p_tenant, pk.id, p_event); -- 0211: the rupiah this session took from one performed before it
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_session_redeemed(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── (A, B, C) money moved to the balance: from 0189 ──
CREATE OR REPLACE FUNCTION public.ledger_rule_balance_moved(p_tenant uuid, p_entry uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.balance_entries;
  v_src text;
  v_vat bigint := 0;
  v_rev text;
  r public.refunds;
  v_lines jsonb := '[]'::jsonb;
  v_diff bigint := 0;
  v_net bigint;
  dl record;
  -- 0211: the branch of the source account and of the VAT when it is not the balance's, and what crosses through clearing
  v_src_branch uuid;
  v_vat_branch uuid;
  v_cross bigint;
  v_pkg uuid;
BEGIN
  SELECT * INTO b FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.id = p_entry;
  IF b.id IS NULL OR b.kind NOT IN ('from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer') THEN
    RETURN NULL;
  END IF;
  v_src_branch := b.branch_id;
  v_vat_branch := b.branch_id;
  IF b.kind IN ('from_expiry','from_cancel') THEN
    v_src := 'liability_packages';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.source_id = b.source_id
                          AND v.cause IN ('package_close_line','package_close_package')), 0);
    -- The paid difference lines of its unredeemed dearer substitutions were credited to paid-not-delivered (PaymentAllocated, S12a-J2), so
    -- what the close moved of them leaves that account, at the line's branch. What the close moved = everything moved off the line less
    -- its own refunds (a refund posts by itself, before or after the close); the line's reversed VAT is its package_close_line event.
    FOR dl IN SELECT l.branch_id, sum(l.moved_to_balance - f.refunded + e.delta)::bigint AS net
               FROM public.package_substitutions u
               JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id AND s.state = 'closed'
               JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
              CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0) AS refunded FROM public.refunds x
                                   WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id AND x.state = 'paid') f
              CROSS JOIN LATERAL (SELECT coalesce(sum(v.delta), 0) AS delta FROM public.vat_events v
                                   WHERE v.tenant_id = l.tenant_id AND v.object_kind = 'line' AND v.object_id = l.id
                                     AND v.cause = 'package_close_line' AND v.source_id = u.package_id) e
              WHERE u.tenant_id = p_tenant AND u.package_id = b.source_id
              GROUP BY l.branch_id HAVING sum(l.moved_to_balance - f.refunded + e.delta) > 0 ORDER BY l.branch_id LOOP
      v_diff := v_diff + dl.net;
      v_lines := v_lines || public.jl('liability_paid_not_delivered', dl.branch_id, dl.net, 0);
      IF dl.branch_id <> b.branch_id THEN
        -- billed at another branch than the one that sold the package: balanced clearing in the same entry, as SessionRedeemed
        v_lines := v_lines || public.jl('inter_branch_clearing', dl.branch_id, 0, dl.net) || public.jl('inter_branch_clearing', b.branch_id, dl.net, 0);
      END IF;
    END LOOP;
  ELSIF b.kind = 'from_substitution' THEN
    v_src := 'liability_packages';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v JOIN public.package_substitutions u ON u.tenant_id = v.tenant_id AND u.id = b.source_id
                         WHERE v.tenant_id = p_tenant AND v.object_kind = 'package' AND v.object_id = u.package_id AND v.cause = 'package_sync_reversal'
                           AND v.effective_at = u.decided_at), 0);
    -- 0211: the package's money and its VAT sit at the branch that sold it, the balance at the branch that decided the swap
    SELECT pk.id, pk.sold_branch_id, pk.sold_branch_id INTO v_pkg, v_src_branch, v_vat_branch FROM public.package_substitutions u
      JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id WHERE u.tenant_id = p_tenant AND u.id = b.source_id;
  ELSIF b.kind = 'from_interrupted_treatment' THEN
    v_src := 'liability_paid_not_delivered';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = b.source_id), 0);
  ELSIF b.kind = 'dp_transfer' THEN
    v_src := 'liability_booking_dp';
    v_vat := coalesce((SELECT d.vat_amount FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.id = b.source_id), 0);
  ELSE
    SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = b.source_id;
    v_vat := r.vat_reversed;
    IF r.delivered THEN
      v_src := public.ledger_revenue(p_tenant, (SELECT l.item_id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = r.invoice_line_id), false);
      -- 0211: the difference of a package session was earned by the branch that performed it, not by the one that billed it
      v_src_branch := coalesce((SELECT s.redeemed_branch_id FROM public.invoice_lines l
                                  JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
                                  JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
                                 WHERE l.tenant_id = p_tenant AND l.id = r.invoice_line_id), b.branch_id);
    ELSE
      v_src := 'liability_paid_not_delivered';
    END IF;
  END IF;
  -- Below zero when the close reverses more VAT than the money left in the package itself (a session swapped to a cheaper service keeps its
  -- VAT in the pool until the close): redemptions took more net than payments put in, so package liability is credited back to zero.
  v_net := b.amount - v_vat - v_diff;
  v_cross := CASE WHEN v_src_branch <> b.branch_id THEN v_net ELSE 0 END + CASE WHEN v_vat_branch <> b.branch_id THEN v_vat ELSE 0 END;
  IF v_cross <> 0 THEN
    v_lines := v_lines || public.jl('inter_branch_clearing', v_src_branch, 0, v_cross) || public.jl('inter_branch_clearing', b.branch_id, v_cross, 0);
  END IF;
  IF v_pkg IS NOT NULL THEN -- a swap from before 0211 has its VAT on another instant than its decision
    PERFORM public.ledger_rule_package_vat(p_tenant, v_pkg, p_event);
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event,
    public.tax_local_date(p_tenant, b.created_at, b.branch_id),
    v_lines || jsonb_build_array(public.jl(v_src, v_src_branch, greatest(v_net, 0), greatest(-v_net, 0)), public.jl('vat_payable', v_vat_branch, v_vat, 0),
                      public.jl('liability_patient_balance', b.branch_id, 0, b.amount)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_balance_moved(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── (C) a difference performed at another branch than the one that billed it: from 0207 ──
CREATE OR REPLACE FUNCTION public.ledger_rule_treatment_finished(p_tenant uuid, p_execution uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  l record;
  d record;
  v_net bigint := 0;
  v_lines jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  IF e.id IS NULL OR e.state <> 'finished' OR NOT e.counted THEN
    RETURN NULL;
  END IF;
  IF public.package_execution_covered(p_tenant, e.id) THEN
    -- A package session's performance is SessionRedeemed's. Scenario 12a's dearer substitution (fixture S12a-J3, PENDING A-02 — the split is
    -- the fixture's draft proposal): the difference line paid up to the delivery moves from paid-not-delivered to revenue here, so the
    -- session value plus the difference is recognised once. Draft only (G-PENDING).
    -- 0207: less what was refunded of that line up to the delivery, net of the VAT each refund reversed (as subledger_movements reads the
    -- redemption, and line_group_state an ordinary line). A later refund is not part of this delivery.
    -- 0211: the money sits at the branch that billed the difference; performed elsewhere, it crosses through clearing, as SessionRedeemed does.
    FOR d IN SELECT il.branch_id, sum(p.net - f.net)::bigint AS net
               FROM public.package_sessions s
               JOIN public.package_substitutions u ON u.tenant_id = s.tenant_id AND u.session_id = s.id
               JOIN public.invoice_lines il ON il.tenant_id = u.tenant_id AND il.substitution_id = u.id
              CROSS JOIN LATERAL (SELECT coalesce(sum(a.amount - a.vat_portion), 0) AS net FROM public.payment_allocations a
                                   WHERE a.tenant_id = il.tenant_id AND a.invoice_line_id = il.id AND NOT a.is_simulated AND a.created_at <= e.finished_at) p
              CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount - r.vat_reversed), 0) AS net FROM public.refunds r
                                   WHERE r.tenant_id = il.tenant_id AND r.invoice_line_id = il.id AND r.state = 'paid' AND r.paid_at <= e.finished_at) f
              WHERE s.tenant_id = p_tenant AND s.reserved_execution_id = e.id AND s.state = 'redeemed'
              GROUP BY il.branch_id HAVING sum(p.net - f.net) <> 0 ORDER BY il.branch_id LOOP
      v_net := v_net + d.net;
      -- below zero only by the rupiah that VAT rounding of part refunds leaves payable
      v_lines := v_lines || public.jl('liability_paid_not_delivered', d.branch_id, greatest(d.net, 0), greatest(-d.net, 0));
      IF d.branch_id <> e.branch_id THEN
        v_lines := v_lines || public.jl('inter_branch_clearing', d.branch_id, greatest(-d.net, 0), greatest(d.net, 0))
                           || public.jl('inter_branch_clearing', e.branch_id, greatest(d.net, 0), greatest(-d.net, 0));
      END IF;
    END LOOP;
    RETURN public.ledger_post(p_tenant, 'auto', 'treatment_finished:' || e.id, 'TreatmentFinished', 'treatment_execution', e.id, p_event,
      public.tax_local_date(p_tenant, e.finished_at, e.branch_id),
      v_lines || public.jl('revenue_treatment', e.branch_id, greatest(-v_net, 0), greatest(v_net, 0)),
      'PENDING A-02 (12a difference line, draft)', NULL, NULL);
  END IF;
  SELECT o.id, o.item_id, o.line_total, o.vat_amount, o.quantity, t.qty INTO l
    FROM public.plan_items t CROSS JOIN LATERAL (
      SELECT il.* FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id
       WHERE il.tenant_id = p_tenant AND i.visit_id = e.visit_id AND i.state = 'issued' AND il.substitution_id IS NULL AND NOT i.consultation
         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = il.tenant_id AND pk.invoice_line_id = il.id)
         AND (il.plan_item_id = e.plan_item_id OR il.plan_item_id IS NULL AND il.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id)
                                                 AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id))
       ORDER BY (il.plan_item_id IS NOT NULL) DESC, il.created_at, il.id LIMIT 1) o
   WHERE t.tenant_id = p_tenant AND t.id = e.plan_item_id;
  IF l.id IS NULL THEN
    -- not final yet: an addition performed before its line is issued (a visit cannot close with an unbilled performed addition, PR-15); a
    -- line whose manual discount waits for its decision waits in ledger_rule_treatment_line. Woken by InvoiceIssued / ApprovalDecided.
    RETURN NULL;
  END IF;
  RETURN public.ledger_rule_treatment_line(p_tenant, e.id, l.id, p_event);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_treatment_finished(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── (C) the sub-ledger puts the same money at the same branch and day: from 0187 ──
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid, p_ledgers text[] DEFAULT NULL)
RETURNS TABLE (ledger text, term text, day date, at timestamptz, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid,
               object_kind text, object_id uuid, incomplete boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp SET jit = off SET plan_cache_mode = force_custom_plan AS $$
#variable_conflict use_column
DECLARE
  -- which ledgers to read: a constant to the plan (force_custom_plan), so an arm that is not asked for is not planned or run
  g_cash boolean := p_ledgers IS NULL OR p_ledgers && ARRAY['cash_bank','gateway_clearing'];
  g_pnd boolean := p_ledgers IS NULL OR 'paid_not_delivered' = ANY (p_ledgers);
  g_rcv boolean := p_ledgers IS NULL OR 'receivables' = ANY (p_ledgers);
  g_bal boolean := p_ledgers IS NULL OR 'patient_balance' = ANY (p_ledgers);
  g_pkg boolean := p_ledgers IS NULL OR 'package_liability' = ANY (p_ledgers);
  g_ib boolean := p_ledgers IS NULL OR 'inter_branch' = ANY (p_ledgers);
  g_dp boolean := p_ledgers IS NULL OR 'booking_dp' = ANY (p_ledgers);
  g_com boolean := p_ledgers IS NULL OR 'commission_payable' = ANY (p_ledgers);
  g_vat boolean := p_ledgers IS NULL OR 'vat' = ANY (p_ledgers);
BEGIN
RETURN QUERY
WITH
cut AS (SELECT coalesce((SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = p_tenant), '-infinity'::timestamptz) AS at),
-- Include opening packages (invoice_id IS NULL, is_pkp_at_issue = false) so redemption/substitution/close
-- lifecycle movements reduce package_liability without synthesizing an invoice settlement (r3 P1 #4).
pkl AS (SELECT pk.*, coalesce(i.is_pkp_at_issue, false) AS is_pkp_at_issue FROM public.packages pk LEFT JOIN public.invoices i ON i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id WHERE pk.tenant_id = p_tenant),
-- an invoice line's owner: the package of its own line, the package of its substitution (difference line), or none (ordinary)
own AS (
  SELECT l.id AS line_id, l.branch_id, l.line_total, l.vat_amount, l.quantity, l.item_id, l.plan_item_id, l.substitution_id, l.invoice_id,
         coalesce(p1.id, p2.id) AS package_id, p1.id IS NOT NULL AS package_line, u.session_id AS diff_session, l.created_at
    FROM public.invoice_lines l
    LEFT JOIN pkl p1 ON p1.invoice_line_id = l.id
    LEFT JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
    LEFT JOIN pkl p2 ON p2.id = u.package_id
   WHERE l.tenant_id = p_tenant),
-- the difference lines alone (few): a redeemed session reads these, not every invoice line
dl AS MATERIALIZED (SELECT o.* FROM own o WHERE o.diff_session IS NOT NULL),
alloc AS (SELECT a.* FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated),
-- seam events from the tenant's cutover on (an event inside the cutover transaction itself is in that object's residue)
ev AS (SELECT e.* FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.effective_at >= (SELECT at FROM cut)),
res AS (SELECT o.object_kind, o.object_id FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- a pre-cutover interrupted move (S3 unrecorded) reconstructed only where provable FROM THE PRE-CUTOVER SNAPSHOT (Sol r2 #1: never from later
-- facts, so a later interruption or deposit decision cannot change it): the only interruption of that line before the cutover, the line
-- carrying no deposit applied before the cutover, by the writer's formula over the dated recognition (vat_portion) and reversals (paid
-- refunds) up to it (Sol r1 P1-3); otherwise its VAT stays in the line's residue. A move from the cutover on is S3 (never reconstructed).
intr AS (
  SELECT b.id AS entry_id, b.source_id AS execution_id, b.created_at, b.branch_id, b.amount, x.line_id, x.line_total,
         CASE WHEN b.created_at >= (SELECT at FROM cut) OR x.line_id IS NULL OR x.line_total = 0 OR x.n_moves <> 1 OR x.dp THEN NULL
              ELSE least(x.rec - x.rev, (x.rec * b.amount) / x.line_total) END AS vat_rev
    FROM public.balance_entries b
    LEFT JOIN LATERAL (
      SELECT o.line_id, o.line_total,
             coalesce((SELECT sum(a.vat_portion) FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.invoice_line_id = o.line_id AND a.created_at <= b.created_at), 0) AS rec,
             coalesce((SELECT sum(r.vat_reversed) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= b.created_at), 0) AS rev,
             -- interruptions moved from THIS line before the cutover (the same line resolution for each execution)
             (SELECT count(*) FROM public.balance_entries b2 JOIN public.treatment_executions e2 ON e2.tenant_id = b2.tenant_id AND e2.id = b2.source_id
                JOIN public.plan_items t2 ON t2.tenant_id = e2.tenant_id AND t2.id = e2.plan_item_id
               WHERE b2.tenant_id = p_tenant AND b2.kind = 'from_interrupted_treatment' AND b2.created_at < (SELECT at FROM cut)
                 AND EXISTS (SELECT 1 FROM public.invoices i2 WHERE i2.tenant_id = p_tenant AND i2.id = o.invoice_id AND i2.visit_id = e2.visit_id)
                 AND (o.plan_item_id = e2.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e2.tenant_id, e2.plan_item_id))) AS n_moves,
             EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = o.line_id AND d.state = 'applied'
                       AND d.decided_at < (SELECT at FROM cut)) AS dp
        FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = p_tenant AND i.visit_id = e.visit_id AND i.state = 'issued'
        JOIN LATERAL (SELECT l.id AS line_id, l.line_total, l.invoice_id, l.plan_item_id, l.item_id, l.created_at FROM public.invoice_lines l
                       WHERE l.tenant_id = p_tenant AND l.invoice_id = i.id AND l.substitution_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)) o ON true
       WHERE e.tenant_id = p_tenant AND e.id = b.source_id
         AND (o.plan_item_id = e.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id))
       ORDER BY (o.plan_item_id IS NOT NULL) DESC, o.created_at, o.line_id LIMIT 1) x ON true
   WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment'),
-- VAT movements of every canonical object (the VAT ledger and the liabilities' VAT components)
vatm AS (
  SELECT CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'dp_vat' ELSE 'payment_vat' END AS term, a.created_at AS at, a.branch_id, a.vat_portion AS amount,
         'payment_allocation'::text AS sk, a.id AS sid,
         CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'deposit' WHEN o.package_line THEN 'package' ELSE 'line' END AS ok,
         coalesce(a.booking_deposit_id, CASE WHEN o.package_line THEN o.package_id ELSE o.line_id END) AS oid, NULL::uuid AS src, NULL::uuid AS dbr
    FROM alloc a LEFT JOIN own o ON o.line_id = a.invoice_line_id WHERE a.vat_portion > 0
  UNION ALL
  SELECT 'dp_reversal', d.decided_at, d.branch_id, -d.vat_amount, 'booking_deposit', d.id, 'deposit', d.id, NULL, NULL
    FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state IN ('moved_to_balance','refunded') AND d.vat_amount > 0
  UNION ALL
  SELECT CASE WHEN r.delivered THEN 'refund_reversal_delivered' ELSE 'refund_reversal' END, r.paid_at, r.branch_id, -r.vat_reversed, 'refund', r.id, 'line', r.invoice_line_id, NULL, NULL
    FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.vat_reversed > 0
  UNION ALL
  SELECT 'interrupted', x.created_at, x.branch_id, -x.vat_rev, 'balance_entry', x.entry_id, 'line', x.line_id, NULL, NULL
    FROM intr x WHERE x.created_at < (SELECT at FROM cut) AND x.vat_rev > 0
  UNION ALL
  -- 0211: the VAT of a session stays at the branch that recognised it (the seller), as in the journal; dbr: the branch whose day an attribution
  -- (the performing one) and the reversal of a swap (the deciding one) fall on
  SELECT e.cause, e.effective_at, CASE WHEN e.object_kind = 'session' THEN coalesce(p.sold_branch_id, e.branch_id) ELSE e.branch_id END, e.delta, 'vat_event', e.id,
         e.object_kind, e.object_id, e.source_id, coalesce(s.redeemed_branch_id, u.branch_id)
    FROM ev e
    LEFT JOIN public.package_sessions s ON e.cause = 'session_attribution' AND s.tenant_id = p_tenant AND s.id = e.source_id
    LEFT JOIN pkl p ON p.id = s.package_id
    LEFT JOIN public.package_substitutions u ON e.cause = 'package_sync_reversal' AND u.tenant_id = p_tenant AND u.package_id = e.object_id
                                            AND u.state = 'approved' AND u.difference < 0 AND u.decided_at = e.effective_at
  UNION ALL
  SELECT 'cutover_residue', o.cutover_at, o.branch_id, o.amount, 'vat_cutover_opening', o.id, o.object_kind, o.object_id, NULL, NULL
    FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- which liability a VAT object's movement belongs to: an ordinary line → paid-not-delivered; the package object and a difference line of a
-- package → package liability; a session's VAT is delivered VAT (out of any liability); a deposit is carried net already (vat_base)
vobj AS (
  SELECT v.*, CASE WHEN v.ok IN ('deposit','session') OR v.term = 'refund_reversal_delivered' THEN NULL
                   WHEN v.ok = 'package' OR o.package_id IS NOT NULL THEN 'package_liability'
                   ELSE 'paid_not_delivered' END AS liab,
         -- 0211: a difference line's component sits with its money, at the branch that billed it (a close reverses its VAT at the seller)
         CASE WHEN v.ok = 'line' AND o.package_id IS NOT NULL THEN o.branch_id ELSE v.branch_id END AS lbr,
         CASE v.ok WHEN 'package' THEN v.oid WHEN 'session' THEN s.package_id WHEN 'line' THEN o.package_id END AS pkg,
         v.at < (SELECT at FROM cut) AND v.sk <> 'vat_cutover_opening' AND r.object_id IS NOT NULL AS inc
    FROM vatm v LEFT JOIN own o ON o.line_id = v.oid
    LEFT JOIN public.package_sessions s ON v.ok = 'session' AND s.tenant_id = p_tenant AND s.id = v.oid
    LEFT JOIN res r ON r.object_kind = v.ok AND r.object_id = v.oid),
-- patient balance: FIFO consumption of credits by debits per account (owner D-B2): overlap of cumulative intervals over seq.
-- opening_reversal matches its original opening credit's branch directly outside ordinary FIFO, and reversed opening credits
-- are excluded from the ordinary FIFO credit pool so later debits never consume them (r3 P1 #3).
be_all_cr AS (SELECT b.* FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.amount > 0),
be AS (SELECT b.*, sum(abs(b.amount)) FILTER (WHERE b.amount > 0) OVER w AS c_hi, sum(abs(b.amount)) FILTER (WHERE b.amount < 0) OVER w AS d_hi
         FROM public.balance_entries b
        WHERE b.tenant_id = p_tenant
          AND b.kind <> 'opening_reversal'
          AND NOT (
            b.kind = 'opening_balance'
            AND EXISTS (
              SELECT 1 FROM public.balance_entries rev
               WHERE rev.tenant_id = b.tenant_id
                 AND rev.account_id = b.account_id
                 AND rev.kind = 'opening_reversal'
                 AND rev.source_kind = 'import_opening_fact'
                 AND rev.source_id = b.source_id
            )
          )
       WINDOW w AS (PARTITION BY b.account_id ORDER BY b.seq ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)),
cr AS (SELECT be.*, be.c_hi - be.amount AS c_lo FROM be WHERE be.amount > 0),
db AS (SELECT be.*, be.d_hi + be.amount AS d_lo FROM be WHERE be.amount < 0),
fifo AS (SELECT db.id AS debit_id, db.kind, db.created_at, cr.branch_id AS origin_branch, cr.id AS credit_id, db.account_id,
                least(cr.c_hi, db.d_hi) - greatest(cr.c_lo, db.d_lo) AS amt
           FROM db JOIN cr ON cr.account_id = db.account_id AND cr.c_lo < db.d_hi AND db.d_lo < cr.c_hi),
-- package liability, money (its VAT component comes from vobj: the package object — payment VAT, S1b/S5b attribution to a delivered session,
-- S4/S5 reversals, residue — and difference lines): settlements of the own line and difference lines (gross); a redemption takes the
-- session's allocated value (a PKP-at-issue package's session VAT leaves through the attribution; a non-PKP-at-issue session's VAT is first
-- due at delivery, S1, inside that value) plus the dearer difference line's remaining net of its VAT position; a cheaper substitution moves
-- its gross difference to balance (its VAT reversal is S5, now or later); a difference line refunded (undelivered); the close moves the gross
-- 0211: every row at the branch where the money sits (the selling branch; a difference line's own branch) and dated by the branch whose fact it is
-- (day_branch), as the journal posts it.
-- what a performed session takes of its difference lines, per branch that billed them: paid less refunded up to the delivery, net of the line's
-- VAT position, which leaves with the delivery (its VAT movements stay subtracted in the VAT component)
dv AS (
  SELECT o.diff_session AS session_id, o.branch_id,
         sum(coalesce((SELECT sum(a.amount) FROM alloc a WHERE a.invoice_line_id = o.line_id AND a.created_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(v.amount) FROM vobj v WHERE v.ok = 'line' AND v.oid = o.line_id AND v.at <= s.redeemed_at), 0)) AS amount
    FROM dl o JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session WHERE s.state = 'redeemed' GROUP BY o.diff_session, o.branch_id),
-- what a close moved of the unused difference lines billed at another branch than the seller: gross, and the VAT it reversed of them
dc AS (
  SELECT p.id AS package_id, p.sold_branch_id, p.closed_at, o.branch_id,
         sum(l.moved_to_balance - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = l.id AND r.state = 'paid'), 0)) AS gross,
         -sum(coalesce((SELECT sum(e.delta) FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.object_kind = 'line' AND e.object_id = l.id
                           AND e.cause = 'package_close_line' AND e.source_id = p.id), 0)) AS vat
    FROM dl o JOIN pkl p ON p.id = o.package_id AND p.closed_at IS NOT NULL AND p.sold_branch_id <> o.branch_id
    JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session AND s.state = 'closed'
    JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = o.line_id GROUP BY p.id, p.sold_branch_id, p.closed_at, o.branch_id),
pkg_gross AS (
  SELECT o.package_id, 'settlement'::text AS term, a.created_at AS at, a.branch_id, a.branch_id AS day_branch, a.amount AS amount, 'payment_allocation'::text AS sk, a.id AS sid
    FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE o.package_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, p.sold_branch_id, s.redeemed_branch_id,
         -(s.allocated_value + coalesce((SELECT sum(d.amount) FROM dv d WHERE d.session_id = s.id AND d.branch_id = p.sold_branch_id), 0)), 'package_session', s.id
    FROM public.package_sessions s JOIN pkl p ON p.id = s.package_id WHERE s.tenant_id = p_tenant AND s.state = 'redeemed'
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, d.branch_id, s.redeemed_branch_id, -d.amount, 'package_session', s.id
    FROM dv d JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = d.session_id JOIN pkl p ON p.id = s.package_id AND p.sold_branch_id <> d.branch_id
  UNION ALL
  SELECT u.package_id, 'substitution', u.decided_at, p.sold_branch_id, u.branch_id, u.difference, 'package_substitution', u.id
    FROM public.package_substitutions u JOIN pkl p ON p.id = u.package_id WHERE u.tenant_id = p_tenant AND u.state = 'approved' AND u.difference < 0
  UNION ALL
  SELECT o.package_id, 'refund', r.paid_at, r.branch_id, r.branch_id, -r.amount, 'refund', r.id
    FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
   WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NOT NULL
  UNION ALL
  SELECT p.id, 'close', p.closed_at, p.sold_branch_id, p.sold_branch_id,
         -coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'package' AND b.source_id = p.id
                     AND b.kind IN ('from_expiry','from_cancel')), 0)
         + coalesce((SELECT sum(c.gross) FROM dc c WHERE c.package_id = p.id), 0),
         'package', p.id
    FROM pkl p WHERE p.closed_at IS NOT NULL
  UNION ALL
  SELECT c.package_id, 'close', c.closed_at, c.branch_id, c.sold_branch_id, -c.gross, 'package', c.package_id FROM dc c),
-- every row (day NULL = the local day of (at, branch_id), filled in below) (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete)
m (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete) AS (
-- ── cash / bank (dim: cash, petty_cash, bank) and gateway clearing (dim: the method) ──
SELECT CASE WHEN y.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'receipt',
       NULL::date, y.received_at, y.branch_id,
       CASE y.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE y.method END, y.amount, 'payment', y.id, NULL::text, NULL::uuid, false
  FROM public.payments y WHERE g_cash AND y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method <> 'balance'
UNION ALL
SELECT CASE WHEN d.refund_method = 'edc' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund_dp', NULL,
       d.decided_at, d.branch_id, CASE d.refund_method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE d.refund_method END, -d.amount,
       'booking_deposit', d.id, NULL, NULL, false
  FROM public.booking_deposits d WHERE g_cash AND d.tenant_id = p_tenant AND d.state = 'refunded'
UNION ALL
SELECT 'cash_bank', 'refund', NULL, r.paid_at, r.branch_id,
       CASE r.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, b.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 WHERE g_cash AND r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', NULL, pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_cash AND pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', NULL, x.reversed_at, x.branch_id,
       CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', NULL, x.reversed_at, x.branch_id,
       CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- 0174 (HYG-AUDIT-37): a Setoran QRIS/EDC clears its gross from Kliring gateway (dim = method) and puts what was received in the bank
UNION ALL
SELECT 'gateway_clearing', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, g.method, -g.gross, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, 'bank', g.received, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
-- ── paid-not-delivered (ordinary lines): money in gross, delivery at the contractual net (line total − its VAT, frozen at issue; plan r5
-- §2.1), and the VAT component of the line objects (vobj) ──
UNION ALL
SELECT 'paid_not_delivered', 'settlement', NULL, a.created_at, a.branch_id, NULL, a.amount, 'payment_allocation', a.id, 'line', o.line_id, false
  FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE g_pnd AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'dp_applied', NULL, d.decided_at, d.branch_id, NULL, d.amount, 'booking_deposit', d.id, 'line', d.applied_line_id, false
  FROM public.booking_deposits d WHERE g_pnd AND d.tenant_id = p_tenant AND d.state = 'applied'
UNION ALL
SELECT 'paid_not_delivered', 'receivable_convert', NULL, rv.created_at, rv.branch_id, NULL, rl.amount, 'receivable', rv.id, 'line', rl.invoice_line_id, false
  FROM public.receivables rv JOIN public.receivable_lines rl ON rl.tenant_id = rv.tenant_id AND rl.receivable_id = rv.id WHERE g_pnd AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'performance', NULL, x.at, x.branch_id, NULL, x.amount, x.source_kind, x.source_id, 'line', x.line_id, false
  FROM public.subledger_performance(p_tenant) x WHERE g_pnd
UNION ALL
SELECT 'paid_not_delivered', 'refund', NULL, r.paid_at, r.branch_id, NULL, -r.amount, 'refund', r.id, 'line', r.invoice_line_id, false
  FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
 WHERE g_pnd AND r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'interrupted', NULL, x.created_at, x.branch_id, NULL, -x.amount, 'balance_entry', x.entry_id, 'line', x.line_id, false
  FROM intr x WHERE g_pnd
-- the VAT component of both net liabilities: every VAT-object movement, with the opposite sign, in its owning liability
UNION ALL
SELECT v.liab, 'vat_' || v.term, CASE WHEN coalesce(v.dbr, v.branch_id) <> v.lbr THEN public.tax_local_date(p_tenant, v.at, coalesce(v.dbr, v.branch_id)) END,
       v.at, v.lbr, NULL, -v.amount, v.sk, v.sid,
       CASE WHEN v.liab = 'package_liability' THEN 'package' ELSE v.ok END, CASE WHEN v.liab = 'package_liability' THEN v.pkg ELSE v.oid END, v.inc
  FROM vobj v WHERE (g_pnd OR g_pkg) AND v.liab IS NOT NULL
-- ── receivables (gross) ──
UNION ALL
SELECT 'receivables', 'created', NULL, rv.created_at, rv.branch_id, NULL, rv.amount, 'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'collected', NULL, c.received_at, c.branch_id, NULL, -c.amount, 'receivable_collection', c.id, 'receivable', c.receivable_id, false
  FROM public.receivable_collections c WHERE g_rcv AND c.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'written_off', NULL, w.created_at, w.branch_id, NULL, -w.amount, 'write_off', w.id, 'receivable', w.receivable_id, false
  FROM public.write_offs w WHERE g_rcv AND w.tenant_id = p_tenant
-- ── patient balance (gross): credits at their own branch; ordinary debits FIFO against live credits (D-B2);
-- opening_reversal debits matched directly to their original opening credit branch (r3 P1 #3) ──
UNION ALL
SELECT 'patient_balance', b.kind, NULL, b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM be_all_cr b WHERE g_bal
UNION ALL
SELECT 'patient_balance', f.kind, NULL, f.created_at, f.origin_branch, f.credit_id::text, -f.amt,
       'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f WHERE g_bal AND f.amt > 0
UNION ALL
SELECT 'patient_balance', b.kind, NULL, b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM public.balance_entries b WHERE g_bal AND b.tenant_id = p_tenant AND b.kind = 'opening_reversal'

-- ── package liability (gross money; its VAT component above) and inter-branch clearing ──
UNION ALL
SELECT 'package_liability', x.term, CASE WHEN x.day_branch <> x.branch_id THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, x.branch_id, NULL, x.amount, x.sk, x.sid, 'package', p.id, false
  FROM pkg_gross x JOIN pkl p ON p.id = x.package_id WHERE g_pkg
UNION ALL
-- inter-branch: value that leaves the branch where it sits (f, credit) for the branch that earns it or holds it next (t). A redemption takes the
-- session's value from the seller and its difference from the branch that billed it to the performing branch, with each attribution of
-- package-object VAT to that session (S1b at the redemption, S5b later) at its own time. 0211: a cheaper swap decided at another branch, the
-- unused difference of another branch at a close, and a difference refunded after its session cross the same way.
SELECT 'inter_branch', x.term, CASE WHEN x.day_branch <> z.br THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, z.br, NULL, z.sign * x.amount, x.sk, x.sid,
       'package', x.package_id, false
  FROM (SELECT g.term, g.package_id, g.branch_id AS f, g.day_branch AS t, g.day_branch, g.at, -g.amount AS amount, g.sk, g.sid
          FROM pkg_gross g WHERE g.term IN ('redemption','substitution')
        UNION ALL
        SELECT 'redemption', v.pkg, v.branch_id, v.dbr, v.dbr, v.at, v.amount, v.sk, v.sid FROM vobj v WHERE v.ok = 'package' AND v.term = 'session_attribution'
        UNION ALL
        SELECT 'close', c.package_id, c.branch_id, c.sold_branch_id, c.sold_branch_id, c.closed_at, c.gross - c.vat, 'package', c.package_id FROM dc c
        UNION ALL
        SELECT 'refund', o.package_id, s.redeemed_branch_id, r.branch_id, r.branch_id, r.paid_at, r.amount - r.vat_reversed, 'refund', r.id
          FROM public.refunds r JOIN dl o ON o.line_id = r.invoice_line_id JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session
         WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.delivered) x
 CROSS JOIN LATERAL (VALUES (x.f, 1), (x.t, -1)) z(br, sign)
 WHERE g_ib AND x.f <> x.t
-- ── booking DP (net) ──
UNION ALL
SELECT 'booking_dp', 'received', NULL, d.received_at, d.branch_id, NULL, d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant
UNION ALL
SELECT 'booking_dp', CASE d.state WHEN 'moved_to_balance' THEN 'moved' ELSE d.state END, NULL, d.decided_at,
       d.branch_id, NULL, -d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant AND d.state <> 'held'
-- ── commission payable (per recipient, dim = staff id) ──
UNION ALL
SELECT 'commission_payable', 'accrued', NULL, e.accrued_at, e.branch_id, e.staff_id::text, e.amount,
       'commission_entitlement', e.id, 'staff', e.staff_id, false
  FROM public.commission_entitlements e WHERE g_com AND e.tenant_id = p_tenant AND e.amount <> 0
UNION ALL
SELECT 'commission_payable', 'adjusted', NULL, x.adjusted_at, x.branch_id, x.staff_id::text, x.amount,
       'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE g_com AND x.tenant_id = p_tenant
UNION ALL
SELECT 'commission_payable', 'paid', NULL, pb.paid_at, NULL, l.staff_id::text, -l.net_payable,
       'payout_batch', pb.id, 'staff', l.staff_id, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_com AND pb.tenant_id = p_tenant AND pb.state = 'paid' AND l.net_payable > 0

-- ── VAT payable: the signed position of the canonical objects, plus the finance facts (D-A1) ──
UNION ALL
SELECT 'vat', v.term, CASE WHEN v.dbr <> v.branch_id THEN public.tax_local_date(p_tenant, v.at, v.dbr) END, v.at, v.branch_id, NULL, v.amount, v.sk, v.sid, v.ok, v.oid, v.inc FROM vobj v WHERE g_vat
UNION ALL
SELECT 'vat', 'input_credited', c.effective_on, c.recorded_at, NULL, c.tax_period, -c.amount, 'vat_input_credit', c.id, NULL, NULL, false
  FROM public.vat_input_credits c WHERE g_vat AND c.tenant_id = p_tenant
UNION ALL
SELECT 'vat', 'paid', p.paid_on, p.recorded_at, NULL, p.tax_period, -p.amount, 'vat_payment', p.id, NULL, NULL, false
  FROM public.vat_payments p WHERE g_vat AND p.tenant_id = p_tenant
-- ── opening-data import adjustments (T-128, PR-85, DATA-58, DEC-133) ──
UNION ALL
SELECT 'package_liability', 'opening_import', f.effective_date, f.created_at, f.branch_id, NULL, f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE g_pkg AND f.tenant_id = p_tenant AND f.fact_kind = 'package'
UNION ALL
SELECT 'package_liability', 'opening_import_reversed', f.effective_date, f.reversed_at, f.branch_id, NULL, -f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE g_pkg AND f.tenant_id = p_tenant AND f.fact_kind = 'package' AND f.reversed_at IS NOT NULL
UNION ALL
SELECT 'receivables', 'opening_import_reversed', NULL, rv.created_at, rv.branch_id, NULL, -rv.amount,
       'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant AND rv.is_opening AND rv.state = 'opening_reversed'
)
-- the local day of (at, branch_id) unless the row has its own date: tax_local_date's rule (0086), joined once instead of called per row
SELECT m.ledger, m.term::text, coalesce(m.day, (m.at AT TIME ZONE coalesce(b.timezone, z.tz))::date), m.at, m.branch_id, m.dim, m.amount::bigint, m.source_kind, m.source_id,
       m.object_kind, m.object_id, m.incomplete
  FROM m LEFT JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = m.branch_id
 CROSS JOIN (SELECT coalesce((SELECT f.timezone FROM public.branches f WHERE f.tenant_id = p_tenant ORDER BY f.created_at, f.id LIMIT 1), 'Asia/Jakarta') AS tz) z
 WHERE m.amount <> 0 AND (p_ledgers IS NULL OR m.ledger = ANY (p_ledgers));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.subledger_movements(uuid, text[]) FROM PUBLIC;--> statement-breakpoint

-- ── (B) VAT from before this migration, once: a package whose payment or swap is in the journal gets the VAT that never followed, on its own
-- day or in the next open month. A receipt still waiting posts it by itself; a re-run posts nothing (posting key). ──
DO $$
DECLARE
  k record;
BEGIN
  FOR k IN SELECT DISTINCT v.tenant_id, v.object_id AS package_id FROM public.vat_events v
             JOIN public.packages pk ON pk.tenant_id = v.tenant_id AND pk.id = v.object_id
            WHERE v.object_kind = 'package' AND (v.cause = 'package_sync_reversal' OR v.cause = 'session_attribution' AND EXISTS (
                    SELECT 1 FROM public.package_sessions s JOIN public.journal_entries e ON e.tenant_id = s.tenant_id AND e.posting_key = 'session_redeemed:' || s.id
                     WHERE s.tenant_id = v.tenant_id AND s.id = v.source_id AND s.redeemed_at < v.effective_at))
              AND (EXISTS (SELECT 1 FROM public.payment_allocations a JOIN public.journal_entries e ON e.tenant_id = a.tenant_id AND e.source_kind = 'payment_allocation' AND e.source_id = a.id
                            WHERE a.tenant_id = pk.tenant_id AND a.invoice_line_id = pk.invoice_line_id)
                OR EXISTS (SELECT 1 FROM public.package_substitutions u JOIN public.balance_entries b ON b.tenant_id = u.tenant_id AND b.kind = 'from_substitution' AND b.source_id = u.id
                             JOIN public.journal_entries e ON e.tenant_id = b.tenant_id AND e.source_kind = 'balance_entry' AND e.source_id = b.id
                            WHERE u.tenant_id = pk.tenant_id AND u.package_id = pk.id))
            ORDER BY 1, 2 LOOP
    PERFORM public.ledger_rule_package_vat(k.tenant_id, k.package_id, NULL);
  END LOOP;
END
$$;
