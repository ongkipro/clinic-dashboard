-- 0632_outside_review_f: latervisit. Expand-only; R3 money, REVIEW_REQUIRED. The money side of a treatment without a named bill, and what held of the outside review of 0626 to 0631
-- (REVIEW-batch-1225-f.md in the working notes).
-- A treatment whose bill nobody could name (0622: two units bought one by one, or given before the bill was written down and two bills fit) used up a paid unit that
-- still reads as not delivered, so the front desk could give its price back at once. Is there such a treatment of this patient on a later visit,
-- of the service of this line? Then a refund of the line waits for an approval. A line of its own (an addition) names its treatment itself.
CREATE FUNCTION public.line_unit_in_doubt(p_tenant uuid, p_line uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id JOIN public.visits b ON b.tenant_id = i.tenant_id AND b.id = i.visit_id
      JOIN public.visits v ON v.tenant_id = b.tenant_id AND v.checked_in_at > b.checked_in_at
       AND v.patient_id = ANY ((SELECT public.patient_cluster(b.tenant_id, public.patient_canonical(b.tenant_id, b.patient_id)))::uuid[])
      JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.bill_visit_id IS NULL AND e.unit_item_id IS NULL
       AND coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id)) = l.item_id
     WHERE l.tenant_id = p_tenant AND l.id = p_line AND l.plan_item_id IS NULL AND l.substitution_id IS NULL AND public.treatment_without_bill(e))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_unit_in_doubt(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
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
  IF p_key LIKE 'take\_off%' THEN -- the keys of Batalkan Item, which refunds_paylater trusts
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
  -- how this item was paid is being corrected: the decision comes first, a refund would block it for good (payment_correction_blocker)
  IF EXISTS (SELECT 1 FROM public.payment_method_corrections mc WHERE mc.tenant_id = l.tenant_id AND mc.state = 'pending'
                AND (EXISTS (SELECT 1 FROM public.payment_allocations al WHERE al.tenant_id = mc.tenant_id AND al.payment_id = mc.payment_id AND al.invoice_line_id = l.id)
                     OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = mc.tenant_id AND d.receipt_id = mc.receipt_id AND d.applied_line_id = l.id)))
     -- or how the balance it was paid with came in, when money goes out for it
     OR v_dest = 'cash' AND v_cause <> 'patient' AND public.balance_correction_pending(l.tenant_id, i.patient_id, public.line_balance_paid_at(l.tenant_id, l.id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_pending' USING ERRCODE = '55000';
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
  IF v_dest = 'cash' AND public.line_paylater_left(l.tenant_id, l.id) = 0 AND (SELECT x.money FROM public.refund_legs(l.tenant_id, i.patient_id, l.id, v_amount, v_cause) x) <= 0 THEN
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
  -- 0357: goodwill was measured against more units than stay after this one
  IF NOT v_ask AND a.role <> 'owner' AND v_kind IN ('undelivered','returned') THEN
    v_ask := public.goodwill_outgrown(l.tenant_id, l.id, v_amount, v_units, v_abs, clock_timestamp());
  END IF;
  -- 0622: a treatment of this service without a bill may have used this unit: somebody looks first
  IF NOT v_ask AND a.role <> 'owner' AND v_kind = 'undelivered' THEN
    v_ask := public.line_unit_in_doubt(l.tenant_id, l.id);
  END IF;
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
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_get(p_refund uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  r public.refunds;
  g record;
  f public.consultation_fees;
  v_open boolean;
  ap public.approvals;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  v_open := r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL;
  IF v_open THEN
    SELECT * INTO g FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause);
    IF r.by_paylater THEN
      g.money := r.amount; g.cash := 0;
    END IF;
    IF r.invoice_line_id IS NOT NULL AND r.cause = 'patient' THEN
      f := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
    END IF;
    g.money := greatest(0, least(g.money, r.amount - least(coalesce(f.fee_amount, 0), r.amount)));
    g.cash := least(g.cash, g.money);
  ELSE
    SELECT -b.amount AS money, r.paid_cash AS cash INTO g FROM public.balance_entries b WHERE b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id;
  END IF;
  SELECT * INTO ap FROM public.approvals x WHERE x.tenant_id = r.tenant_id AND x.id = r.approval_id;
  RETURN jsonb_build_object('id', r.id, 'branch_id', r.branch_id, 'patient', public.kasir_patient_json(r.tenant_id, r.patient_id, a.role = 'auditor'),
    'invoice_id', r.invoice_id, 'invoice', (SELECT i.number FROM public.invoices i WHERE i.tenant_id = r.tenant_id AND i.id = r.invoice_id),
    'item', (SELECT cv.name FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id WHERE l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id),
    'amount', r.amount, 'destination', r.destination, 'state', r.state, 'cause', r.cause, 'kind', r.kind, 'returned_quantity', r.returned_quantity, 'goods_left', r.goods_left,
    'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.reason END, 'approval_id', r.approval_id, 'requested_at', r.requested_at, 'paid_at', r.paid_at, 'failure_code', r.failure_code,
    'paid_method', r.paid_method, 'by_paylater', coalesce(r.by_paylater, false), 'provider_method', CASE WHEN r.by_paylater THEN public.provider_method(r.tenant_id, r.invoice_line_id, r.patient_id) END, 'money', g.money, 'cash', g.cash, 'fee', CASE WHEN v_open THEN least(coalesce(f.fee_amount, 0), r.amount) END,
    -- 0573: who did each step; the auditor reads the names, not the words
    'requested_by', public.staff_as(r.tenant_id, r.requested_by, r.requested_as),
    'decision', CASE WHEN ap.state IN ('approved','rejected','cancelled') THEN jsonb_build_object('by', public.staff_as(ap.tenant_id, ap.decided_by, ap.decided_as), 'at', ap.decided_at, 'state', ap.state,
                                                                               'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE ap.decision_reason END) END,
    'paid_by', public.staff_as(r.tenant_id, r.paid_by, r.paid_as), 'withdrawn_by', public.staff_as(r.tenant_id, r.withdrawn_by, r.withdrawn_as), 'withdrawn_at', r.withdrawn_at,
    'paid_reference', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.paid_details ->> 'reference' END,
    'in_doubt', r.state = 'requested' AND r.kind = 'undelivered' AND public.line_unit_in_doubt(r.tenant_id, r.invoice_line_id), -- why it waits, in words on the page
    'covered', coalesce((SELECT o.covered_amount FROM public.invoice_line_take_offs o WHERE o.tenant_id = r.tenant_id AND o.refund_id = r.id), 0),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = r.tenant_id AND b.id = r.branch_id),
    'account', (SELECT jsonb_build_object('bank', c.bank, 'last4', c.last4) || CASE WHEN a.role IN ('owner','manager','finance') THEN jsonb_build_object('holder', c.holder, 'number', c.number) ELSE '{}'::jsonb END
                  FROM public.refund_accounts c WHERE c.tenant_id = r.tenant_id AND c.refund_id = r.id AND a.role <> 'auditor'));
END
$$;
--> statement-breakpoint
-- 0630 counted an earlier refund off the newest treatment of today: with a treatment given between two refunds one branch gave back twice and the other nothing. And the
-- oldest treatment gave back all that was left, more than its branch had earned. What no treatment earned stays with the branch of the refund, as before 0622.
CREATE OR REPLACE FUNCTION public.refund_worked_branches(p_tenant uuid, p_refund uuid) RETURNS TABLE(branch_id uuid, amount bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  r public.refunds;
  l public.invoice_lines;
  g uuid[];
  e record;
  v_visit uuid;
  x record;
  v_used jsonb := '{}'; -- what the refunds so far took of each treatment
  v_left bigint;
  v_take bigint;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = p_refund;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = r.invoice_line_id;
  v_visit := (SELECT i.visit_id FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id);
  IF NOT EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.bill_visit_id = v_visit AND x.branch_id <> l.branch_id) THEN
    RETURN; -- nothing of that visit's bills was given at another branch
  END IF;
  g := public.line_group(p_tenant, l.id);
  -- the refunds of the line and of its other lines of the same service one after the other, each on the treatments given by its own day, the newest first
  FOR x IN SELECT y.id, y.paid_at, y.amount - y.vat_reversed AS net FROM public.refunds y
            WHERE y.tenant_id = p_tenant AND y.invoice_line_id = ANY (g) AND y.state = 'paid' AND y.delivered AND (y.paid_at, y.id) <= (r.paid_at, r.id) ORDER BY y.paid_at, y.id LOOP
    v_left := x.net;
    FOR e IN SELECT d.id, d.branch_id, (public.line_group_state(p_tenant, l.id, d.id, t.qty, d.finished_at)).net - coalesce((v_used ->> d.id::text)::bigint, 0) AS open
               FROM public.treatment_executions d JOIN public.plan_items t ON t.tenant_id = d.tenant_id AND t.id = d.plan_item_id
              WHERE d.tenant_id = p_tenant AND coalesce(d.bill_visit_id, d.visit_id) = v_visit AND d.state = 'finished' AND d.counted AND d.finished_at <= x.paid_at AND public.execution_billed_by(d, l)
              ORDER BY d.finished_at DESC, d.id DESC LOOP
      v_take := least(v_left, greatest(0, e.open));
      v_left := v_left - v_take;
      v_used := jsonb_set(v_used, ARRAY[e.id::text], to_jsonb(coalesce((v_used ->> e.id::text)::bigint, 0) + v_take));
      IF x.id = r.id AND v_take > 0 AND e.branch_id <> l.branch_id THEN
        branch_id := e.branch_id;
        amount := v_take;
        RETURN NEXT;
      END IF;
    END LOOP;
  END LOOP;
END
$$;
--> statement-breakpoint
-- 0630 left out only the choices made after the treatment had started. A later visit open at another branch may choose the item in another number before this one starts.
CREATE OR REPLACE FUNCTION public.treatment_item_units(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT coalesce((SELECT ceil(s.quantity) FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.plan_item_id = p_item
                      -- a choice on a later visit, open at another branch or not, says nothing about what this visit takes
                      AND (s.visit_id = p_visit OR EXISTS (SELECT 1 FROM public.visits w JOIN public.visits v ON v.tenant_id = w.tenant_id AND v.id = p_visit
                                                            WHERE w.tenant_id = p_tenant AND w.id = s.visit_id AND w.checked_in_at < v.checked_in_at))
                    ORDER BY (s.visit_id = p_visit) DESC, s.id DESC LIMIT 1),
                  (SELECT t.qty FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item))
  );
END
$function$;
