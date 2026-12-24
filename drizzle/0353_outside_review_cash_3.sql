-- 0353_outside_review_cash_3: r-cash (second look)
-- Repairs of proven findings of the outside review (REVIEW-r-cash.md, "Second look"). The failing sequences are in tests/cashier/review-cash-2.test.ts.
-- - refund_request: a part of the price beside a waiting part was read as "the rest of an undelivered line" and paid without approval.
-- - refund_request, refund_exception_sync: a mere request failed an approved money refund of the same line; an approved one left it approved and unpayable.
-- - line_group_state: two lines of one service at different prices: with both done, front office alone gave the second price back as not delivered.
-- - free_care_mark: linked care was refused as billed because another treatment of the same service had been paid and done.
-- - deposit_claimable: a waiting pay-out of one DP was taken off a second DP twice, so its money could not be asked.
-- - deposit_refund_clinic: the reason was dropped when the appointment was already cancelled; an old-system DP without appointment got the wrong answer.
-- - cash_shift_base: a fill taken back after the cashier had opened by hand with a smaller float took the float away, too.
-- - cash_shift_get, cash_shift_cash: buttons and names for an auditor.
-- Bodies started from 0266, 0296, 0316, 0262, 0197, 0282. Expand only. REVIEW_REQUIRED (R3, money).
CREATE FUNCTION public.refund_absorbed(p_tenant uuid, p_line uuid, p_amount bigint) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- the waiting money refunds of a line that a refund to balance of p_amount would make the consultation fee take whole; never one the clinic or the doctor caused
  SELECT coalesce(array_agg(x.id ORDER BY x.id), '{}') FROM public.refunds x
   WHERE x.tenant_id = p_tenant AND x.invoice_line_id = p_line AND x.destination = 'cash' AND coalesce(x.cause, 'patient') = 'patient' AND x.state IN ('requested','approved')
     AND (public.consultation_recharge_due(p_tenant, p_line, p_amount + x.amount)).fee_amount >= x.amount
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_absorbed(uuid, uuid, bigint) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.refund_absorb(p_tenant uuid, p_refunds uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT x.id FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = ANY (p_refunds) AND x.state IN ('requested','approved') ORDER BY x.id FOR UPDATE LOOP
    UPDATE public.refunds SET state = 'failed', failure_code = 'absorbed_by_fee' WHERE tenant_id = p_tenant AND id = v_id;
    PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', 'refund_absorbed_by_fee');
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_absorb(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.line_group_state(p_tenant uuid, p_line uuid, p_ref uuid, p_qty numeric, p_at timestamp with time zone, OUT net bigint, OUT gross_left bigint, OUT units_left numeric, OUT units_taken numeric)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  g uuid[] := public.line_group(p_tenant, p_line);
  l public.invoice_lines;
  v_visit uuid;
  v_net numeric;
  v_gross numeric;
  v_units numeric;
  v_refunded boolean := false;
  x record;
BEGIN
  SELECT y.* INTO l FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = g[1];
  SELECT i.visit_id INTO v_visit FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  SELECT sum(y.line_total - y.vat_amount - y.cancelled_amount), sum(y.line_total - y.cancelled_amount) INTO v_net, v_gross
    FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = ANY (g);
  units_taken := 0;
  FOR x IN
    SELECT * FROM (
      SELECT 'delivery' AS kind, e.finished_at AS at, e.id, t.qty::numeric AS qty, public.treatment_item_units(p_tenant, e.visit_id, t.id) AS units, 0::bigint AS amount, 0::bigint AS vat
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
       WHERE e.tenant_id = p_tenant AND e.visit_id = v_visit AND e.state = 'finished' AND e.counted AND public.execution_billed_by(e, l)
      UNION ALL
      SELECT 'delivery', d.handed_at, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, ceil(d.quantity), 0, 0 FROM public.dispensings d
       WHERE d.tenant_id = p_tenant AND (d.invoice_line_id = l.id OR d.visit_id = v_visit) AND d.state = 'handed' AND public.dispensing_billed_by(d, l)
      UNION ALL
      SELECT 'refund', r.paid_at, r.id, 0, 0, r.amount, r.vat_reversed FROM public.refunds r
       WHERE r.tenant_id = p_tenant AND r.invoice_line_id = ANY (g) AND r.state = 'paid' AND NOT r.delivered
      UNION ALL
      SELECT 'moved', b.created_at, b.id, 0, public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id), b.amount,
             -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = e.id), 0)::bigint
        FROM public.treatment_executions e JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
       WHERE e.tenant_id = p_tenant AND e.visit_id = v_visit AND public.execution_billed_by(e, l)) y
     WHERE p_ref IS NULL OR y.id <> p_ref AND (y.at, y.id) < (p_at, p_ref)
     ORDER BY y.at, y.id
  LOOP
    IF x.kind = 'delivery' THEN
      IF v_refunded AND x.at >= public.refund_net_cutover() THEN
        v_units := public.line_units_left(p_tenant, g, units_taken, x.at, false);
        IF x.units >= v_units THEN
          v_net := 0; v_gross := 0;
        ELSE
          v_net := v_net - floor(v_net * x.units / v_units); v_gross := v_gross - floor(v_gross * x.units / v_units);
        END IF;
      ELSE
        v_net := greatest(0, v_net - floor((l.line_total - l.vat_amount) * x.qty / l.quantity)); v_gross := greatest(0, v_gross - floor(l.line_total * x.qty / l.quantity));
      END IF;
    ELSE
      v_refunded := v_refunded OR x.kind = 'refund';
      v_net := greatest(0, v_net - (x.amount - x.vat)); v_gross := greatest(0, v_gross - x.amount);
    END IF;
    units_taken := units_taken + x.units;
  END LOOP;
  gross_left := v_gross;
  units_left := greatest(0, public.line_units_left(p_tenant, g, units_taken, p_at, false));
  IF units_left <= 0 AND cardinality(g) > 1 THEN -- lines of one service at different prices: every delivery took the price of the first; with nothing left to deliver nothing is undelivered
    gross_left := 0;
  END IF;
  net := CASE WHEN p_qty IS NULL THEN NULL
              WHEN NOT v_refunded AND ceil(p_qty) >= units_left AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.invoice_line_id = l.id AND d.part > 1) THEN v_net
              WHEN NOT v_refunded OR p_at < public.refund_net_cutover() THEN floor(((l.line_total - l.vat_amount) * p_qty) / l.quantity)
              WHEN ceil(p_qty) >= units_left THEN v_net ELSE floor(v_net * ceil(p_qty) / units_left) END;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refund_request(p_key text, p_line uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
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
  v_cause text;
  v_kind text;
  v_complaint uuid;
  v_agreed boolean;
  v_units numeric;
  v_ask boolean;
  g record;
  v_abs uuid[] := '{}'; -- waiting money refunds the consultation fee takes whole once this refund to balance is paid
  v_abs_sum bigint := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'destination' - 'reason' - 'returned_quantity' - 'cause' - 'complaint_id' - 'patient_agreed' - 'goods_left' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR coalesce(p ->> 'destination', 'balance') NOT IN ('balance','cash') OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'returned_quantity' AND (jsonb_typeof(p -> 'returned_quantity') IS DISTINCT FROM 'number' OR (p ->> 'returned_quantity') !~ '^[1-9]\d{0,4}$')
     OR coalesce(p ->> 'cause', 'patient') NOT IN ('clinic','doctor','patient') OR p ? 'complaint_id' AND coalesce(p ->> 'complaint_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean' OR p ? 'goods_left' AND (jsonb_typeof(p -> 'goods_left') <> 'boolean' OR NOT p ? 'returned_quantity') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  v_dest := coalesce(p ->> 'destination', 'balance');
  v_amount := (p ->> 'amount')::bigint;
  v_qty := (p ->> 'returned_quantity')::integer;
  v_cause := coalesce(p ->> 'cause', 'patient'); -- P05 (rulebook 24): not said, then it is the patient's own choice, the strictest reading
  v_agreed := (p ->> 'patient_agreed')::boolean;
  -- Replay: the same key returns its refund.
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.invoice_line_id IS DISTINCT FROM p_line OR r.amount <> v_amount OR r.destination <> v_dest OR coalesce(r.cause, v_cause) <> v_cause THEN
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
  -- P05 (rulebook 28): what the clinic did not deliver goes to balance only when the patient said yes to that
  IF v_dest = 'balance' AND v_cause <> 'patient' AND v_agreed IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_agreed' USING ERRCODE = '22023';
  END IF;
  IF p ? 'complaint_id' THEN -- P05 (rulebook 30 C): a clinical complaint of this patient with a finding
    SELECT t.id INTO v_complaint FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.id = (p ->> 'complaint_id')::uuid AND public.complaint_found(t)
       AND t.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)));
    IF v_complaint IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  -- T-079 (r1 P2-3): a pending cash refund on this line that, with this balance refund, would complete the full refund and
  -- be absorbed whole by the re-charge gives its room to this one. It is failed when this one is paid (below, or at its approval), never by a request.
  IF v_dest = 'balance' AND v_cause = 'patient' THEN
    v_abs := public.refund_absorbed(l.tenant_id, l.id, v_amount);
    v_abs_sum := coalesce((SELECT sum(x.amount) FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.id = ANY (v_abs)), 0);
  END IF;
  v_room := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + v_abs_sum;
  IF v_amount > v_room THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF v_dest = 'cash' AND (SELECT x.money FROM public.refund_legs(l.tenant_id, i.patient_id, l.id, v_amount, v_cause) x) <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
  END IF;
  v_fee := NULL;
  IF v_dest = 'cash' AND v_cause = 'patient' THEN -- T-079 (plan §7.5): a cash refund the re-charge would absorb whole is a refund to balance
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
  -- A refund that still waits already holds the undelivered units it was asked for.
  v_delivered := v_qty IS NOT NULL OR v_amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                   - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id))
                         AND y.state IN ('requested','approved') AND NOT y.delivered AND y.id <> ALL (v_abs))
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
  -- P05 (rulebook 30): A = whole units that were not delivered, or goods that came back; B = part of a price, or work already done; C = harm, with its complaint
  v_units := CASE WHEN v_qty IS NOT NULL THEN v_qty ELSE round(v_amount::numeric * l.quantity / l.line_total) END;
  v_kind := CASE WHEN v_complaint IS NOT NULL THEN 'harm'
                 WHEN v_qty IS NOT NULL THEN CASE WHEN v_amount <= ceil(l.line_total::numeric * v_qty / l.quantity) THEN 'returned' ELSE 'goodwill' END
                 WHEN NOT v_delivered AND (v_amount = v_room AND public.refund_reserved(l.tenant_id, l.id) = v_abs_sum -- the rest of the line, with no other part waiting
                                              OR v_units >= 1 AND v_amount BETWEEN floor(l.line_total::numeric * v_units / l.quantity) AND ceil(l.line_total::numeric * v_units / l.quantity))
                 THEN 'undelivered' ELSE 'goodwill' END;
  v_ask := v_dest = 'cash' OR v_kind = 'harm' AND a.role <> 'owner'
           OR v_kind = 'goodwill' AND NOT coalesce((SELECT public.discount_within_limit(a.role, v.price, v.given + v_amount, clock_timestamp()) FROM public.line_left_value(l.tenant_id, l.id, v_abs[1]) v), false);
  IF NOT v_ask THEN
    PERFORM public.refund_absorb(l.tenant_id, v_abs);
  ELSIF v_amount > v_room - v_abs_sum THEN -- it only waits: the other refund keeps its room
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF p ? 'account' AND v_dest <> 'cash' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
  END IF;
  IF v_ask THEN
    v_approval := public.approval_request('refund_exception', 'refund', v_id, btrim(p ->> 'reason'), i.branch_id, v_amount);
  END IF;
  r := NULL;
  r.id := v_id; r.tenant_id := a.tenant_id; r.branch_id := i.branch_id; r.patient_id := public.patient_canonical(i.tenant_id, i.patient_id);
  r.invoice_id := i.id; r.invoice_line_id := l.id; r.amount := v_amount; r.destination := v_dest; r.state := 'requested'; r.delivered := v_delivered; r.vat_reversed := 0;
  r.returned_quantity := v_qty; r.reason := btrim(p ->> 'reason'); r.approval_id := v_approval; r.requested_by := a.staff_id; r.requested_as := a.role;
  r.requested_at := clock_timestamp(); r.command_key := p_key; r.cause := v_cause; r.kind := v_kind; r.complaint_id := v_complaint; r.patient_agreed := v_agreed;
  r.goods_left := CASE WHEN v_qty IS NOT NULL THEN coalesce((p ->> 'goods_left')::boolean, true) END;
  IF v_ask THEN
    SELECT 0::bigint AS o_vat, NULL::uuid AS o_credit, NULL::uuid AS o_cash, 0::bigint AS o_deducted INTO s;
  ELSE
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
    r.state := 'paid'; r.vat_reversed := s.o_vat; r.balance_entry_id := s.o_credit; r.paid_by := a.staff_id; r.paid_as := a.role; r.paid_at := clock_timestamp();
  END IF;
  INSERT INTO public.refunds SELECT (r).*;
  PERFORM public.refund_account_record(a.tenant_id, i.branch_id, v_id, p -> 'account', a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', CASE WHEN NOT v_ask THEN 'refund_to_balance' WHEN v_dest = 'cash' THEN 'refund_cash_requested' ELSE 'refund_requested' END);
  RETURN jsonb_build_object('refund_id', v_id, 'state', r.state, 'approval_id', v_approval, 'kind', v_kind, 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refund_exception_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  r public.refunds;
  s record;
  l public.invoice_lines;
BEGIN
  IF NEW.type <> 'refund_exception' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id FOR UPDATE;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager'
     AND NOT (CASE WHEN r.id IS NULL THEN public.refund_manager_may_decide(clock_timestamp()) ELSE public.refund_manager_may(r, clock_timestamp()) END) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this refund' USING ERRCODE = '42501';
  END IF;
  IF r.id IS NULL OR r.state <> 'requested' THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'approved' AND r.destination = 'balance' THEN -- P05: a goodwill or harm refund to balance needs no second step
    SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
    IF coalesce(r.cause, 'patient') = 'patient' THEN
      PERFORM public.refund_absorb(r.tenant_id, public.refund_absorbed(r.tenant_id, l.id, r.amount));
    END IF;
    r.delivered := r.delivered OR r.amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x) OR public.difference_delivered(l.tenant_id, l.id);
    SELECT * INTO s FROM public.refund_settle(r, NEW.decided_by, NEW.decided_as, NULL);
    UPDATE public.refunds SET state = 'paid', delivered = r.delivered, vat_reversed = s.o_vat, balance_entry_id = s.o_credit, paid_by = NEW.decided_by, paid_as = NEW.decided_as, paid_at = clock_timestamp()
     WHERE tenant_id = r.tenant_id AND id = r.id;
    PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', 'refund_to_balance');
  ELSIF NEW.state = 'approved' THEN
    UPDATE public.refunds SET state = 'approved' WHERE tenant_id = r.tenant_id AND id = r.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'RefundApproved', 'refund', r.id, NEW.decided_by, NEW.decided_as, jsonb_build_object('refund_id', r.id, 'approval_id', NEW.id));
  ELSE
    UPDATE public.refunds SET state = 'failed', failure_code = NEW.state WHERE tenant_id = r.tenant_id AND id = r.id;
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint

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
  IF EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = v.tenant_id AND NOT public.line_undone(l) AND l.id = (public.treatment_own_line(v.tenant_id, v.id, v_item)).id)
     -- the visit's lines of the service: only units no other treatment took yet
     OR NOT public.addition_of_visit(v.tenant_id, v.id, v_item)
        AND (SELECT public.line_units_left(v.tenant_id, u.lines, u.taken, 'infinity', false)
               FROM public.treatment_visit_units(v.tenant_id, v.id, ARRAY[public.treatment_billed_service(v.tenant_id, v_item)]) u) > 0 THEN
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
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.deposit_claimable(d booking_deposits)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE WHEN d.method = 'balance' OR d.is_opening THEN 0 WHEN d.state = 'held' THEN d.amount
    ELSE coalesce((SELECT greatest(0, least(d.amount, acc.balance - w.held,
             coalesce((SELECT min(e.balance_after) FROM public.balance_entries e WHERE e.tenant_id = acc.tenant_id AND e.account_id = acc.id AND e.seq >= t.seq), 0)))
           FROM public.balance_accounts acc
           JOIN LATERAL (SELECT max(e.seq) AS seq FROM public.balance_entries e WHERE e.tenant_id = acc.tenant_id AND e.account_id = acc.id AND e.kind = 'dp_transfer' AND e.source_id = d.id) t ON t.seq IS NOT NULL
           CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount), 0) AS held FROM public.refunds r WHERE r.tenant_id = acc.tenant_id AND r.patient_id = acc.patient_id AND r.kind = 'balance'
                                  AND r.state IN ('requested','approved')) w
          WHERE acc.tenant_id = d.tenant_id AND acc.patient_id = public.patient_canonical(d.tenant_id, d.patient_id)), 0) END::bigint
$function$;--> statement-breakpoint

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
  IF d.is_opening THEN -- before the appointment: it may have none yet
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: opening_to_balance' USING ERRCODE = '55000';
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
  PERFORM public.deposit_decide(d, 'refunded', 'clinic_refund', a.staff_id, a.role, p ->> 'method', p -> 'details', p ->> 'reason');
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'booking_deposit_refunded');
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause'); -- review M1: the cause, on the appointment (state_reason above when it cancels here)
  RETURN jsonb_build_object('deposit_id', d.id, 'state', 'refunded');
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_shift_get(p_shift uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  v_mask boolean := a.role = 'auditor';
  v_until timestamptz;
  v_out bigint;
  v_blind boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift
     AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  -- 0197: whoever may count this drawer reads no cash figure of it until a count is stored (state open = no count yet).
  v_blind := s.state = 'open' AND (s.cashier_id = a.staff_id OR a.role = 'manager');
  v_until := coalesce(s.closed_at, clock_timestamp());
  SELECT e.paid_out INTO v_out FROM public.cash_shift_expected(s.tenant_id, s.id) e WHERE e.method = 'cash';
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id,
    'shift', jsonb_build_object('id', s.id, 'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.branch_id),
      'cashier', (SELECT jsonb_build_object('id', st.id, 'name', st.display_name) FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.cashier_id),
      'state', s.state, 'auto_opened', s.auto_opened, 'opening_float', s.opening_float, 'opened_at', s.opened_at, 'closed_at', s.closed_at, 'settled_at', s.settled_at),
    'blind', v_blind,
    'can_count', s.state IN ('open','recount') AND (s.cashier_id = a.staff_id AND a.role NOT IN ('finance','auditor') OR a.role = 'manager'),
    'undecided', public.cash_shift_undecided(s.tenant_id, s.id),
    'manager_decides', NOT coalesce((SELECT coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold
                                      FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                                     WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1), false),
    'threshold', (public.setting_value_at('SET-13', s.branch_id, clock_timestamp()) #>> '{}')::bigint,
    'expected', CASE WHEN s.state IN ('open','recount') THEN
        coalesce((SELECT jsonb_agg(jsonb_build_object('method', e.method, 'payments', e.payments,
                                     'received', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.received END,
                                     'paid_out', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.paid_out END,
                                     'expected', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.expected END)
                                   ORDER BY e.method) FROM public.cash_shift_expected(s.tenant_id, s.id) e), '[]'::jsonb)
      ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('method', l.method, 'payments', l.payments, 'received', l.received, 'paid_out', l.paid_out,
                                   'expected', l.expected, 'counted', l.counted) ORDER BY l.method)
                      FROM public.cash_shift_count_lines l
                     WHERE l.tenant_id = s.tenant_id AND l.count_id = (SELECT c.id FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id
                                                                       ORDER BY c.seq DESC LIMIT 1)), '[]'::jsonb) END,
    'counts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'seq', c.seq, 'counted_cash', c.counted_cash, 'expected_cash', c.expected_cash,
                         'variance', c.counted_cash - c.expected_cash, 'threshold', c.threshold, 'escalated', coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold,
                         'reason', CASE WHEN v_mask THEN NULL ELSE c.reason END, 'counted_at', c.counted_at, 'counted_as', c.counted_as,
                         'counted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.counted_by),
                         'approval', CASE WHEN ap.id IS NULL THEN NULL ELSE jsonb_build_object('id', ap.id, 'state', ap.state, 'decided_as', ap.decided_as,
                                       'decided_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = ap.tenant_id AND st.id = ap.decided_by),
                                       'decision_reason', CASE WHEN v_mask THEN NULL ELSE ap.decision_reason END) END) ORDER BY c.seq)
                        FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                       WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'method', y.method, 'amount', CASE WHEN NOT (v_blind AND y.method = 'cash') THEN y.amount END, 'received_at', y.received_at,
                           'receipt_id', y.receipt_id, 'invoice_id', y.invoice_id, 'reference', coalesce(y.details ->> 'reference', y.details ->> 'trace', y.details ->> 'approval_code'),
                           'patient', public.kasir_patient_json(y.tenant_id, y.patient_id, v_mask)) ORDER BY y.received_at, y.id)
                          FROM public.payments y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id), '[]'::jsonb),
    -- money received and sales of the shift give the cash away by subtraction, so they wait for the count too
    'k23', CASE WHEN v_blind THEN jsonb_build_object('received', NULL, 'sales', NULL) ELSE jsonb_build_object(
      'received', coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id AND y.method <> 'balance'), 0) - coalesce(v_out, 0),
      -- r1 P2-2 (impl review r1 P2-1): the excl.-VAT value less the cancelled share; an auto-opened shift (opened by the payment of an
      -- invoice issued just before) also counts the invoices it took payment for, issued after that cashier's previous close.
      'sales', coalesce((SELECT sum(CASE WHEN l.cancelled_amount = 0 THEN l.vat_base
                                         ELSE (public.tax_vat_split(l.line_total - l.cancelled_amount, l.tax_category, i.is_pkp_at_issue)).base END)
                           FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                          WHERE i.tenant_id = s.tenant_id AND i.branch_id = s.branch_id AND i.issued_by = s.cashier_id AND i.state = 'issued'
                            AND i.issued_at <= v_until
                            AND (i.issued_at >= s.opened_at
                                 OR s.auto_opened
                                    AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.shift_id = s.id AND y.invoice_id = i.id)
                                    AND i.issued_at > coalesce((SELECT max(ps.closed_at) FROM public.cash_shifts ps
                                                                 WHERE ps.tenant_id = s.tenant_id AND ps.branch_id = s.branch_id AND ps.cashier_id = s.cashier_id
                                                                   AND ps.id <> s.id AND ps.closed_at <= s.opened_at), '-infinity'::timestamptz))), 0)) END,
    'open_tagihan', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(public.kasir_outstanding(i.tenant_id, i.id)), 0))
                       FROM public.invoices i WHERE i.tenant_id = s.tenant_id AND i.branch_id = s.branch_id AND i.state = 'issued'
                        AND public.kasir_outstanding(i.tenant_id, i.id) > 0));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_shift_cash(p_shift uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  c public.cash_shift_counts;
  f public.cash_shift_handovers;
  v_added bigint;
  v_since timestamptz;
  v_can boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  SELECT * INTO f FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.id = s.float_from;
  v_since := public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at);
  v_added := CASE WHEN f.id IS NOT NULL THEN public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, v_since, s.opened_at) ELSE 0 END;
  v_can := s.state IN ('closed','pending_approval') AND (public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')) IS TRUE AND (s.cashier_id = a.staff_id AND a.role NOT IN ('finance','auditor') OR a.role IN ('manager','owner'))
           AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id);
  RETURN jsonb_build_object('counted', CASE WHEN s.state IN ('closed','pending_approval') THEN c.counted_cash END, 'can_hand_over', v_can,
    'needs_second', coalesce(v_can AND greatest(abs(c.counted_cash - c.expected_cash), coalesce((SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id), 0)) > c.threshold, false), 'counted_by_me', coalesce(c.counted_by = a.staff_id, false),
    'explain_only', public.cash_shift_explain_only(s.tenant_id, s.id),
    'handover', (SELECT jsonb_build_object('float_left', h.float_left, 'to_bank', h.to_bank, 'to_petty', h.to_petty, 'note', CASE WHEN a.role = 'auditor' THEN NULL ELSE h.note END, 'handed_at', h.handed_at,
                          'handed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.handed_by),
                          'received_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.received_by))
                   FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id),
    'float', CASE WHEN f.id IS NOT NULL THEN jsonb_build_object('left', f.float_left, 'added', v_added, 'opening', s.opening_float, 'difference', s.opening_float - f.float_left - v_added,
                          'from_shift', CASE WHEN public.cash_shift_readable(s.tenant_id, s.branch_id, (SELECT x.cashier_id FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) THEN f.shift_id END,
                          'from_cashier', (SELECT st.display_name FROM public.cash_shifts x JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.cashier_id WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) END,
    'filled', public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, CASE WHEN s.auto_opened AND f.id IS NULL THEN v_since ELSE s.opened_at END, coalesce(s.closed_at, 'infinity')),
    'late_float', coalesce((SELECT h.float_left FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.into_shift_id = s.id), 0),
    'receivers', CASE WHEN v_can THEN (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id) FROM public.cash_receivers(s.tenant_id, s.branch_id) r) ELSE '[]'::jsonb END,
    'dp_tomorrow', CASE WHEN s.state = 'closed' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('patient', public.kasir_patient_json(d.tenant_id, d.patient_id, a.role = 'auditor'), 'starts_at', ap.starts_at, 'amount', d.amount) ORDER BY ap.starts_at, d.id)
        FROM public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
       WHERE d.tenant_id = s.tenant_id AND d.branch_id = s.branch_id AND d.state = 'held' AND ap.state IN ('booked','confirmed','no_show') AND ap.starts_at < clock_timestamp()
         AND ap.starts_at > clock_timestamp() - interval '2 days'
         AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.appointment_id = ap.id)), '[]'::jsonb) END);
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_shift_base(p_tenant uuid, p_shift uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE WHEN h.id IS NULL AND NOT s.auto_opened THEN (SELECT CASE WHEN s.opening_float >= x.f THEN s.opening_float ELSE greatest(s.opening_float, x.f - x.back) + x.back END -- a fill larger than the typed float was not counted in it: taken back during the shift, it leaves the typed float
                 FROM (SELECT public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, d.since, s.opened_at) AS f,
                              coalesce((SELECT sum(m.amount) FROM public.cash_moves m JOIN public.cash_moves o ON o.tenant_id = m.tenant_id AND o.id = m.reversal_of
                                         WHERE m.tenant_id = s.tenant_id AND m.branch_id = s.branch_id AND m.drawer_of = s.cashier_id AND m.from_place = 'drawer' AND o.to_place = 'drawer'
                                           AND m.recorded_at > s.opened_at AND m.recorded_at <= coalesce(s.closed_at, 'infinity') AND o.recorded_at > d.since AND o.recorded_at <= s.opened_at), 0)::bigint AS back
                         FROM (SELECT public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at) AS since) d) x)
              ELSE coalesce(h.float_left, 0) + public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at), s.opened_at) END
    FROM public.cash_shifts s LEFT JOIN public.cash_shift_handovers h ON h.tenant_id = s.tenant_id AND (h.id = s.float_from OR h.into_shift_id = s.id)
   WHERE s.tenant_id = p_tenant AND s.id = p_shift
$function$;
