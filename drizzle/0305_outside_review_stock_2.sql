-- 0305_outside_review_stock_2: r-stock. Expand-only: replaced functions only, no row changes, no new rights. Second part of the outside review of stock and purchasing; belongs with 0295.
-- Without a kind nothing is reversed: the plain refusal instead of an unknown error. An invoice with a credit note on it may still be reversed, as before 0295.
CREATE OR REPLACE FUNCTION public.supplier_payable_reverse(p_kind text, p_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  -- the actor lock first, before any row is read (review 2665ab81 P1-1)
  a record := public.stock_actor(CASE WHEN p_kind = 'invoice' THEN ARRAY['purchasing','finance'] ELSE ARRAY['finance'] END, 'operations', NULL);
  inv public.supplier_invoices;
  pm public.supplier_payments;
  c public.supplier_credit_notes;
  v_x record;
  rf public.supplier_credit_refunds;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('invoice','payment','credit_note','credit_refund') OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reversal' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'invoice' THEN
    SELECT * INTO inv FROM public.supplier_invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
    END IF;
    IF inv.kind = 'expense' THEN -- T-084: an expense owns its payable; reverse the expense (expense_reverse)
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: expense_invoice' USING ERRCODE = '55000';
    END IF;
    IF inv.state <> 'open' OR inv.paid_amount <> 0 OR inv.credited_amount <> 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_settled' USING ERRCODE = '55000';
    END IF;
    UPDATE public.supplier_invoices SET state = 'reversed', reversed_at = clock_timestamp(), reversed_by = a.staff_id, reverse_reason = btrim(p_reason)
     WHERE tenant_id = inv.tenant_id AND id = inv.id;
    UPDATE public.supplier_invoice_lines SET reversed = true WHERE tenant_id = inv.tenant_id AND invoice_id = inv.id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (inv.branch_id, 'SupplierInvoiceReversed', 'supplier_invoice', inv.id, jsonb_build_object('invoice_id', inv.id));
  ELSIF p_kind = 'payment' THEN
    SELECT * INTO pm FROM public.supplier_payments x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: payment not found' USING ERRCODE = 'P0002';
    END IF;
    IF pm.state <> 'live' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: payment reversed' USING ERRCODE = '55000';
    END IF;
    PERFORM 1 FROM public.supplier_invoices i WHERE i.tenant_id = pm.tenant_id
       AND i.id IN (SELECT x.invoice_id FROM public.supplier_payment_allocations x WHERE x.tenant_id = pm.tenant_id AND x.payment_id = pm.id AND NOT x.reversed) ORDER BY i.id FOR UPDATE;
    FOR v_x IN SELECT x.id, x.invoice_id, x.amount FROM public.supplier_payment_allocations x WHERE x.tenant_id = pm.tenant_id AND x.payment_id = pm.id AND NOT x.reversed ORDER BY x.invoice_id, x.id LOOP
      UPDATE public.supplier_payment_allocations SET reversed = true WHERE tenant_id = pm.tenant_id AND id = v_x.id;
      UPDATE public.supplier_invoices SET paid_amount = paid_amount - v_x.amount, state = 'open' WHERE tenant_id = pm.tenant_id AND id = v_x.invoice_id;
    END LOOP;
    UPDATE public.supplier_payments SET state = 'reversed', allocated_amount = 0, reversed_at = clock_timestamp(), reversed_by = a.staff_id, reverse_reason = btrim(p_reason)
     WHERE tenant_id = pm.tenant_id AND id = pm.id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (pm.branch_id, 'SupplierPaymentReversed', 'supplier_payment', pm.id, jsonb_build_object('payment_id', pm.id));
  ELSIF p_kind = 'credit_refund' THEN -- 0256
    SELECT x.credit_note_id INTO v_x FROM public.supplier_credit_refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM 1 FROM public.supplier_credit_notes x WHERE x.tenant_id = a.tenant_id AND x.id = v_x.credit_note_id FOR UPDATE; -- the note first, as the receipt of a refund does
    SELECT * INTO rf FROM public.supplier_credit_refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF rf.state <> 'live' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund reversed' USING ERRCODE = '55000';
    END IF;
    UPDATE public.supplier_credit_refunds SET state = 'reversed', reversed_at = clock_timestamp(), reversed_by = a.staff_id, reverse_reason = btrim(p_reason)
     WHERE tenant_id = rf.tenant_id AND id = rf.id;
    UPDATE public.supplier_credit_notes SET available_amount = available_amount + rf.amount WHERE tenant_id = rf.tenant_id AND id = rf.credit_note_id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (rf.branch_id, 'SupplierCreditRefundReversed', 'supplier_credit_note', rf.credit_note_id, jsonb_build_object('refund_id', rf.id));
  ELSE
    SELECT * INTO c FROM public.supplier_credit_notes x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: credit note not found' USING ERRCODE = 'P0002';
    END IF;
    IF c.state <> 'live' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: credit note reversed' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.supplier_credit_refunds x WHERE x.tenant_id = c.tenant_id AND x.credit_note_id = c.id AND x.state = 'live') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: credit_refunded' USING ERRCODE = '55000'; -- 0256: the money received is taken back first
    END IF;
    PERFORM 1 FROM public.supplier_invoices i WHERE i.tenant_id = c.tenant_id
       AND i.id IN (SELECT x.invoice_id FROM public.supplier_credit_applications x WHERE x.tenant_id = c.tenant_id AND x.credit_note_id = c.id AND NOT x.reversed) ORDER BY i.id FOR UPDATE;
    FOR v_x IN SELECT x.id, x.invoice_id, x.amount FROM public.supplier_credit_applications x WHERE x.tenant_id = c.tenant_id AND x.credit_note_id = c.id AND NOT x.reversed ORDER BY x.invoice_id, x.id LOOP
      UPDATE public.supplier_credit_applications SET reversed = true WHERE tenant_id = c.tenant_id AND id = v_x.id;
      UPDATE public.supplier_invoices SET credited_amount = credited_amount - v_x.amount, state = 'open' WHERE tenant_id = c.tenant_id AND id = v_x.invoice_id;
    END LOOP;
    UPDATE public.supplier_credit_notes SET state = 'reversed', available_amount = 0, reversed_at = clock_timestamp(), reversed_by = a.staff_id, reverse_reason = btrim(p_reason)
     WHERE tenant_id = c.tenant_id AND id = c.id;
    -- 0256: its return waits for the right note again
    UPDATE public.supplier_credit_expectations SET state = 'expected', credit_note_id = NULL, closed_by = NULL, closed_as = NULL, closed_at = NULL
     WHERE tenant_id = c.tenant_id AND return_id = c.return_id AND state = 'received' AND credit_note_id = c.id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (c.branch_id, 'SupplierCreditReversed', 'supplier_credit_note', c.id, jsonb_build_object('credit_note_id', c.id));
  END IF;
  PERFORM public.audit_append('money_correction', 'supplier_' || p_kind, p_id, 'success', 'supplier_' || p_kind || '_reversed');
END
$function$;
--> statement-breakpoint

-- A batch is not released while its disposal waits for a decision: the approval would destroy goods that are fit again.
CREATE OR REPLACE FUNCTION public.stock_batch_state_set(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_batch uuid, p_state text, p_reason text, p_evidence boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b public.stock_batches;
  v_hold uuid;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> p_branch THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_state IS NULL OR p_state NOT IN ('quarantined','temperature_excursion','recalled','active') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: state or reason' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'recalled' OR b.state = p_state OR b.state <> 'active' AND p_state NOT IN ('active','recalled') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch already %', b.state USING ERRCODE = '55000';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: state or reason' USING ERRCODE = '22023';
  END IF;
  IF p_state = 'active' AND NOT p_evidence THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release_evidence' USING ERRCODE = '22023';
  END IF;
  IF p_state = 'active' AND EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.vial_id IS NULL AND x.state = 'pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
  VALUES (b.tenant_id, b.branch_id, b.id, b.state, p_state, btrim(p_reason), p_staff, p_role) RETURNING id INTO v_hold;
  UPDATE public.stock_batches
     SET state = p_state,
         hold_reason = CASE WHEN p_state = 'active' THEN NULL ELSE btrim(p_reason) END,
         held_by = CASE WHEN p_state = 'active' THEN NULL ELSE p_staff END,
         held_at = CASE WHEN p_state = 'active' THEN NULL ELSE clock_timestamp() END
   WHERE tenant_id = b.tenant_id AND id = b.id;
  PERFORM public.audit_append('settings_change', 'stock_batch', b.id, 'success', 'stock_batch_' || p_state);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.branch_id, 'StockBatchHeld', 'stock_batch', b.id, jsonb_build_object('batch_id', b.id, 'state', p_state));
  RETURN v_hold;
END
$function$;
--> statement-breakpoint

-- The witness still works here after the wait for the lock, not when the command began.
CREATE OR REPLACE FUNCTION public.stock_dispose(p_key text, p_batch uuid, p_quantity numeric, p_witness uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  b public.stock_batches;
  d public.stock_disposals;
  t jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  v_cause text;
  v_value bigint;
  v_month bigint;
  v_vial boolean;
  v_level text;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_today date;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 1000000000 AND scale(p_quantity) <= 4)
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  v_cause := public.stock_unfit_reason(b);
  IF v_cause IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the batch is fit' USING ERRCODE = '22023';
  END IF;
  IF p_quantity > b.quantity THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than the batch holds' USING ERRCODE = 'P0422';
  END IF;
  IF public.stock_disposal_blocks(a.tenant_id, b.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
  IF p_witness IS NULL OR p_witness = a.staff_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness is the requester' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
        WHERE s.tenant_id = a.tenant_id AND s.id = p_witness
          AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
          AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id)
               OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: witness not found' USING ERRCODE = 'P0002';
  END IF;
  -- Review m3: disposals of one branch serialize here, so the monthly SET-43 sum below sees every earlier one.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_value := coalesce((SELECT round(p_quantity * c.last_unit_cost)::bigint FROM public.stock_costs c
                        WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id), 0);
  v_today := public.stock_local_date(a.tenant_id, b.branch_id, clock_timestamp());
  v_month := coalesce((SELECT sum(x.value_rupiah) FROM public.stock_disposals x
                        WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.branch_id AND x.state IN ('posted','pending_approval')
                          AND date_trunc('month', public.stock_local_date(a.tenant_id, b.branch_id, x.requested_at)) = date_trunc('month', v_today)), 0);
  v_vial := EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = b.item_id
                          AND (i.vial_size IS NOT NULL OR i.high_value OR i.toxin -- 0217 (STOCK-19): both marks count as injectable
                               OR (SELECT x.injectable FROM public.stock_item_profiles x WHERE x.tenant_id = i.tenant_id AND x.item_id = i.id ORDER BY x.at DESC, x.id DESC LIMIT 1))); -- 0253: so does the pharmacist's own mark
  v_level := CASE WHEN v_value >= (t ->> 'musnah_owner')::bigint THEN 'owner'
                  -- Review m1: an uncosted item (no last_unit_cost) has an unknown value, never "below the threshold".
                  WHEN v_vial OR v_cause <> 'expired' OR v_value >= (t ->> 'musnah_kedua_kejadian')::bigint
                       OR NOT EXISTS (SELECT 1 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id
                                         AND c.item_id = b.item_id AND c.last_unit_cost IS NOT NULL)
                       OR v_month + v_value >= (t ->> 'musnah_kedua_bulan')::bigint THEN 'second'
                  ELSE 'none' END;
  -- Review m2: the witness never approves, so an owner-level disposal cannot be witnessed by an owner (with one owner it
  -- could never be approved).
  IF v_level = 'owner' AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_witness AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness cannot approve this disposal' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'none' THEN
    v_approval := public.approval_request('disposal', 'stock_disposal', v_id, btrim(p_reason), b.branch_id, v_value);
  END IF;
  BEGIN
    INSERT INTO public.stock_disposals (id, tenant_id, branch_id, item_id, batch_id, quantity, value_rupiah, cause, reason, witness_id, level, state,
                                       approval_id, command_key, requested_by, requested_as, closed_at)
    VALUES (v_id, a.tenant_id, b.branch_id, b.item_id, b.id, p_quantity, v_value, v_cause, btrim(p_reason), p_witness, v_level,
            CASE WHEN v_level = 'none' THEN 'posted' ELSE 'pending_approval' END, v_approval, p_key, a.staff_id, a.role,
            CASE WHEN v_level = 'none' THEN clock_timestamp() END)
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a disposal with this key exists' USING ERRCODE = '23505';
  END;
  IF v_level = 'none' THEN
    PERFORM public.stock_disposal_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_requested');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$function$;
--> statement-breakpoint

-- As stock_dispose.
CREATE OR REPLACE FUNCTION public.stock_vial_dispose(p_key text, p_vial uuid, p_witness uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  v public.opened_vials;
  b public.stock_batches;
  d public.stock_disposals;
  t jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  v_batch uuid;
  v_cause text;
  v_value bigint;
  v_month bigint;
  v_level text;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_today date;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal' USING ERRCODE = '22023';
  END IF;
  SELECT x.batch_id INTO v_batch FROM public.opened_vials x WHERE x.tenant_id = a.tenant_id AND x.id = p_vial AND x.branch_id = a.branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: vial not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = v_batch FOR UPDATE;
  SELECT * INTO v FROM public.opened_vials x WHERE x.tenant_id = a.tenant_id AND x.id = p_vial FOR UPDATE;
  IF v.state <> 'open' OR v.remaining <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the vial is closed' USING ERRCODE = '55000';
  END IF;
  IF public.stock_disposal_blocks(a.tenant_id, b.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
  -- The witness under the stock_dispose rules (0147).
  IF p_witness IS NULL OR p_witness = a.staff_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness is the requester' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
        WHERE s.tenant_id = a.tenant_id AND s.id = p_witness
          AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
          AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id)
               OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: witness not found' USING ERRCODE = 'P0002';
  END IF;
  -- As stock_dispose (review m3): disposals of one branch serialize here, so the month sum below sees every earlier one.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_cause := coalesce(public.stock_unfit_reason(b), public.stock_vial_unfit(v), 'vial_unwanted');
  v_value := coalesce((SELECT round(v.remaining * c.last_unit_cost)::bigint FROM public.stock_costs c
                        WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id), 0);
  v_today := public.stock_local_date(a.tenant_id, b.branch_id, clock_timestamp());
  v_month := coalesce((SELECT sum(x.value_rupiah) FROM public.stock_disposals x
                        WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.branch_id AND x.state IN ('posted','pending_approval')
                          AND date_trunc('month', public.stock_local_date(a.tenant_id, b.branch_id, x.requested_at)) = date_trunc('month', v_today)), 0);
  -- DEC-157 (CD-21 vial-leftover tier): a lapsed, costed, small leftover within the month posts at once; else second / owner.
  v_level := CASE WHEN v_value >= (t ->> 'musnah_owner')::bigint THEN 'owner'
                  WHEN v_cause IN ('vial_lapsed','expired') AND v.use_by <= clock_timestamp()
                       AND EXISTS (SELECT 1 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id
                                      AND c.item_id = b.item_id AND c.last_unit_cost IS NOT NULL)
                       AND v_value < (t ->> 'musnah_kedua_kejadian')::bigint
                       AND v_month + v_value < (t ->> 'musnah_kedua_bulan')::bigint THEN 'none'
                  ELSE 'second' END;
  IF v_level = 'owner' AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_witness AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness cannot approve this disposal' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'none' THEN
    v_approval := public.approval_request('disposal', 'stock_disposal', v_id, btrim(p_reason), b.branch_id, v_value);
  END IF;
  BEGIN
    INSERT INTO public.stock_disposals (id, tenant_id, branch_id, item_id, batch_id, quantity, value_rupiah, cause, reason, witness_id, level, state,
                                       approval_id, command_key, requested_by, requested_as, closed_at, vial_id, depot_id)
    VALUES (v_id, a.tenant_id, b.branch_id, b.item_id, b.id, v.remaining, v_value, v_cause, btrim(p_reason), p_witness, v_level,
            CASE WHEN v_level = 'none' THEN 'posted' ELSE 'pending_approval' END, v_approval, p_key, a.staff_id, a.role,
            CASE WHEN v_level = 'none' THEN clock_timestamp() END, v.id, v.depot_id)
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a disposal with this key exists' USING ERRCODE = '23505';
  END;
  IF v_level = 'none' THEN
    -- stock_disposal_post (0165): closes the vial (lapsed) and moves its remainder out of the vial's depot once; audit + StockDisposed.
    PERFORM public.stock_disposal_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_requested');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$function$;
--> statement-breakpoint

-- As stock_dispose.
CREATE OR REPLACE FUNCTION public.stock_witness_ok(p_tenant uuid, p_branch uuid, p_staff uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
    WHERE s.tenant_id = p_tenant AND s.id = p_staff AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
      AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch)
           OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat'))))
$function$;
--> statement-breakpoint

-- A precise line of several batches names its batch only when something of it is left: used up, the batches are known.
CREATE OR REPLACE FUNCTION public.material_consume(p_key text, p_request uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  v_id uuid;
  v_l record;
  v_x record;
  v_al record;
  v_qty numeric;
  v_batch uuid;
  v_found boolean;
  v_at timestamptz;
  v_use text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consumption' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  IF p ? 'lines' THEN
    PERFORM 1 FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', true);
  END IF;
  BEGIN
    INSERT INTO public.material_consumptions (tenant_id, branch_id, request_id, command_key, consumed_by, consumed_as)
    VALUES (a.tenant_id, r.branch_id, r.id, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = a.tenant_id AND c.request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the request was already consumed' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a consumption with this key exists' USING ERRCODE = '23505';
  END;
  FOR v_l IN SELECT * FROM public.material_request_lines y WHERE y.tenant_id = r.tenant_id AND y.request_id = r.id ORDER BY y.id LOOP
    v_found := false;
    IF p ? 'lines' THEN
      SELECT * INTO v_x FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', true) z WHERE z.request_line_id = v_l.id;
      v_found := FOUND;
    END IF;
    -- T-063 fix: never read a field of an unassigned record (a CASE evaluates it on a fresh connection: "record v_x is not
    -- assigned yet" when lines are omitted).
    IF v_found THEN
      v_batch := v_x.batch_id;
      v_qty := v_x.quantity;
    ELSE
      v_batch := NULL;
      v_qty := (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id);
    END IF;
    IF v_l.material_class = 'bulk' THEN
      IF v_batch IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a bulk line names no batch' USING ERRCODE = '22023';
      END IF;
      -- Impl review ce8d7903 P1: a bulk line handed to the room count must still hold its whole issue (no return or
      -- waste on it, pending or decided), and the estimate cannot exceed what is open on the line.
      IF v_qty > 0 AND (EXISTS (SELECT 1 FROM public.material_return_lines r0 WHERE r0.tenant_id = a.tenant_id AND r0.request_line_id = v_l.id)
                        OR EXISTS (SELECT 1 FROM public.material_waste_lines w0 WHERE w0.tenant_id = a.tenant_id AND w0.request_line_id = v_l.id)) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a returned or wasted bulk line cannot be consumed' USING ERRCODE = '55000';
      END IF;
      IF v_qty > (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than was issued and is still open on the line' USING ERRCODE = 'P0422';
      END IF;
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, v_qty, 'bulk', true);
    ELSIF v_qty = 0 THEN
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, 0, v_l.material_class, false);
    ELSE
      IF v_l.material_class = 'precise' AND v_batch IS NULL AND (SELECT count(*) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id AND g.free > 0) > 1
         AND v_qty <> (SELECT sum(g.free) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a precise line names its batch' USING ERRCODE = '22023';
      END IF;
      FOR v_al IN SELECT * FROM public.material_allocate(a.tenant_id, r.id, v_l.id, v_batch, v_qty) LOOP
        INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
        VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, v_al.batch_id, v_al.take, v_l.material_class, false);
      END LOOP;
    END IF;
  END LOOP;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id
     AND b.id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id = r.room_depot_id
     AND h.batch_id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY h.id FOR UPDATE;
  -- 0190: what is used beyond the sealed stock came from the open vial, which must have been within its use-by when the treatment started.
  -- A vial whose disposal waits is refused by material_vial_take; its decision cannot commit in between (tenant_actor_lock: one command per
  -- tenant at a time).
  v_at := coalesce((SELECT max(x.started_at) FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.visit_id = r.visit_id
                       AND (x.material_request_id = r.id OR x.plan_item_id = r.plan_item_id)), clock_timestamp());
  IF EXISTS (SELECT 1 FROM (SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
                             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id) c
               JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.batch_id = c.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open'
               JOIN public.batch_holdings h ON h.tenant_id = v.tenant_id AND h.batch_id = v.batch_id AND h.depot_id = v.depot_id
              WHERE v.use_by <= v_at AND h.quantity >= c.q AND h.quantity - v.remaining < c.q
                AND NOT EXISTS (SELECT 1 FROM public.stock_disposals d WHERE d.tenant_id = v.tenant_id AND d.vial_id = v.id AND d.state = 'pending_approval')) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_lapsed' USING ERRCODE = 'P0422';
  END IF;
  -- 0217 (STOCK-07): this use takes from an opened vial (material_vial_take empties the open vial first) that another patient already had.
  v_use := (SELECT max(s.patient_use) FROM public.material_vial_shared(a.tenant_id, r.id) s
             WHERE NOT (s.patient_use = 'one' AND s.reason)
               AND EXISTS (SELECT 1 FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id = s.batch_id AND c.quantity > 0));
  IF v_use IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', CASE v_use WHEN 'tool' THEN 'tool_second_patient' ELSE 'vial_second_patient' END USING ERRCODE = 'P0422';
  END IF;
  FOR v_al IN SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id ORDER BY c.batch_id LOOP
    PERFORM public.material_vial_take(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q);
    PERFORM public.stock_move_depot(a.tenant_id, v_al.batch_id, r.room_depot_id, 'consume', -v_al.q, NULL, 'material_consumption', v_id, a.staff_id, a.role, NULL);
  END LOOP;
  PERFORM public.material_request_settle(a.tenant_id, r.id);
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_consumed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'StockConsumed', 'material_request', r.id, jsonb_build_object('request_id', r.id, 'consumption_id', v_id));
  RETURN v_id;
END
$function$;
--> statement-breakpoint

-- Who handed the material back does not decide what happens to it, also not in another role.
CREATE OR REPLACE FUNCTION public.material_return_decide(p_return uuid, p_outcome text, p_to uuid, p_cold boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.material_actor(ARRAY['pharmacist']);
  m public.material_returns;
  r public.material_requests;
  t public.depots;
  v_l record;
  b public.stock_batches;
BEGIN
  SELECT * INTO m FROM public.material_returns x WHERE x.tenant_id = a.tenant_id AND x.id = p_return;
  IF NOT FOUND OR m.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: return not found' USING ERRCODE = 'P0002';
  END IF;
  r := public.material_request_locked(a.tenant_id, a.branch_id, m.request_id);
  SELECT * INTO m FROM public.material_returns x WHERE x.tenant_id = a.tenant_id AND x.id = p_return FOR UPDATE;
  IF m.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: return %', m.state USING ERRCODE = '55000';
  END IF;
  IF m.proposed_by = a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: own_return' USING ERRCODE = '42501';
  END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('usable','waste') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: outcome' USING ERRCODE = '22023';
  END IF;
  IF p_outcome = 'usable' THEN
    IF m.condition = 'damaged' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: damaged material is not usable' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO t FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = r.branch_id AND d.id = p_to;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
    END IF;
    IF t.id = r.room_depot_id OR NOT t.active THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: destination depot' USING ERRCODE = '22023';
    END IF;
    IF p_cold IS NOT TRUE AND EXISTS (SELECT 1 FROM public.material_return_lines rl JOIN public.stock_items i ON i.tenant_id = rl.tenant_id AND i.id = rl.item_id
                                       WHERE rl.tenant_id = a.tenant_id AND rl.return_id = m.id AND i.storage IN ('sejuk','dingin')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: cold_unconfirmed' USING ERRCODE = '22023';
    END IF;
  ELSIF p_to IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a wasted return names no depot' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id
     AND x.id IN (SELECT rl.batch_id FROM public.material_return_lines rl WHERE rl.tenant_id = a.tenant_id AND rl.return_id = m.id) ORDER BY x.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id IN (r.room_depot_id, coalesce(t.id, r.room_depot_id))
     AND h.batch_id IN (SELECT rl.batch_id FROM public.material_return_lines rl WHERE rl.tenant_id = a.tenant_id AND rl.return_id = m.id) ORDER BY h.id FOR UPDATE;
  FOR v_l IN SELECT rl.batch_id, sum(rl.quantity) q FROM public.material_return_lines rl
            WHERE rl.tenant_id = a.tenant_id AND rl.return_id = m.id GROUP BY rl.batch_id ORDER BY rl.batch_id LOOP
    IF p_outcome = 'usable' THEN
      SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = v_l.batch_id;
      IF public.stock_unfit_reason(b) IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', public.stock_unfit_reason(b) USING ERRCODE = 'P0422';
      END IF;
      IF coalesce((SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id = r.room_depot_id AND h.batch_id = v_l.batch_id), 0)
         - coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.depot_id = r.room_depot_id AND v.batch_id = v_l.batch_id AND v.state = 'open'), 0) < v_l.q THEN
        RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: not enough sealed stock in the room depot' USING ERRCODE = 'P0422';
      END IF;
      PERFORM public.stock_move_depot(a.tenant_id, v_l.batch_id, r.room_depot_id, 'return', -v_l.q, NULL, 'material_return', m.id, a.staff_id, a.role, 'out');
      PERFORM public.stock_move_depot(a.tenant_id, v_l.batch_id, t.id, 'return', v_l.q, NULL, 'material_return', m.id, a.staff_id, a.role, 'in');
    ELSE
      PERFORM public.material_vial_take(a.tenant_id, v_l.batch_id, r.room_depot_id, v_l.q);
      PERFORM public.stock_move_depot(a.tenant_id, v_l.batch_id, r.room_depot_id, 'waste', -v_l.q, NULL, 'material_return', m.id, a.staff_id, a.role, NULL);
    END IF;
  END LOOP;
  UPDATE public.material_returns SET state = p_outcome, cold_confirmed = CASE WHEN p_outcome = 'usable' THEN p_cold END, to_depot_id = CASE WHEN p_outcome = 'usable' THEN t.id END,
         decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp()
   WHERE tenant_id = m.tenant_id AND id = m.id;
  PERFORM public.material_request_settle(a.tenant_id, r.id);
  PERFORM public.audit_append('settings_change', 'material_return', m.id, 'success', 'material_return_' || p_outcome);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, CASE WHEN p_outcome = 'usable' THEN 'StockReturned' ELSE 'StockWasted' END, 'material_request', r.id,
          jsonb_build_object('request_id', r.id, 'return_id', m.id));
END
$function$;
--> statement-breakpoint

-- Material in a treatment room was handed out already and may wait for the decision on its return: it is no source of a new issue.
CREATE OR REPLACE FUNCTION public.material_issue(p_key text, p_request uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.material_actor(ARRAY['pharmacist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  s public.depots;
  v_id uuid;
  v_l record;
  v_pk record;
  v_qty numeric;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR (p ? 'lines' AND jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: issue' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  SELECT * INTO s FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = r.branch_id AND d.id = NULLIF(p ->> 'from_depot_id', '')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  IF s.kind = 'ruang' OR NOT s.active THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: source depot' USING ERRCODE = '22023';
  END IF;
  IF p ? 'lines' AND (SELECT count(DISTINCT x ->> 'item_id') <> count(*) FROM jsonb_array_elements(p -> 'lines') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  IF p ? 'lines' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(p -> 'lines') x
        WHERE NOT EXISTS (SELECT 1 FROM public.material_request_lines rq WHERE rq.tenant_id = r.tenant_id AND rq.request_id = r.id AND rq.item_id::text = x ->> 'item_id')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.material_issues (tenant_id, branch_id, request_id, from_depot_id, command_key, issued_by, issued_as)
    VALUES (a.tenant_id, r.branch_id, r.id, s.id, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an issue with this key exists' USING ERRCODE = '23505';
  END;
  FOR v_l IN SELECT * FROM public.material_request_lines x WHERE x.tenant_id = r.tenant_id AND x.request_id = r.id ORDER BY x.id LOOP
    BEGIN
      v_qty := coalesce((SELECT (x ->> 'quantity')::numeric FROM jsonb_array_elements(p -> 'lines') x WHERE x ->> 'item_id' = v_l.item_id::text LIMIT 1), v_l.requested_qty);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END;
    IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= v_l.requested_qty AND scale(v_qty) <= 4) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: an issued quantity is above zero and at most the requested' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.material_issue_lines (tenant_id, branch_id, request_id, issue_id, request_line_id, item_id, batch_id, quantity)
    SELECT a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, f.batch_id, sum(f.take)
      FROM public.stock_fefo_depot(a.tenant_id, s.id, v_l.item_id, v_qty) f GROUP BY f.batch_id;
  END LOOP;
  -- Lock the batches then the source and room holdings in id order before the legs (lock order).
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id
     AND b.id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = a.tenant_id AND il.issue_id = v_id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id IN (s.id, r.room_depot_id)
     AND h.batch_id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = a.tenant_id AND il.issue_id = v_id) ORDER BY h.id FOR UPDATE;
  FOR v_pk IN SELECT * FROM public.material_issue_lines il WHERE il.tenant_id = a.tenant_id AND il.issue_id = v_id ORDER BY il.batch_id LOOP
    -- The fit open vial of the source depot is taken first by FEFO (tier 1): run it down by what it gave.
    PERFORM public.material_vial_take(a.tenant_id, v_pk.batch_id, s.id,
      least(v_pk.quantity, coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.batch_id = v_pk.batch_id AND v.depot_id = s.id
                                     AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL), 0)));
    PERFORM public.stock_move_depot(a.tenant_id, v_pk.batch_id, s.id, 'issue', -v_pk.quantity, NULL, 'material_issue', v_id, a.staff_id, a.role, 'out');
    PERFORM public.stock_move_depot(a.tenant_id, v_pk.batch_id, r.room_depot_id, 'issue', v_pk.quantity, NULL, 'material_issue', v_id, a.staff_id, a.role, 'in');
  END LOOP;
  UPDATE public.material_requests SET state = 'issued' WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_issued');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'StockIssued', 'material_request', r.id, jsonb_build_object('request_id', r.id, 'issue_id', v_id));
  RETURN v_id;
END
$function$;
