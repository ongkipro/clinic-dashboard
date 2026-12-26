-- 0295_outside_review_stock: r-stock. Expand-only: replaced functions only, no row changes, no new rights. Findings of the outside review of stock and purchasing.
-- An invoice with goods the owner has not approved is settled only with the credit note of those goods sent back.
CREATE OR REPLACE FUNCTION public.supplier_credit_apply(p_key text, p_credit_note uuid, p_invoice uuid, p_amount bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['finance'], 'operations', NULL); -- the actor lock first (review 2665ab81 P1-1)
  c public.supplier_credit_notes;
  inv public.supplier_invoices;
  v_take bigint;
  v_why text;
BEGIN
  IF p_amount IS NOT NULL AND NOT (p_amount BETWEEN 1 AND 1000000000000000000) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.supplier_credit_notes x WHERE x.tenant_id = a.tenant_id AND x.id = p_credit_note FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: credit note not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO inv FROM public.supplier_invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF NOT FOUND OR inv.branch_id <> c.branch_id OR inv.supplier_id <> c.supplier_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_why := public.payable_block(inv.tenant_id, inv.id);
  IF v_why IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.supplier_returns x JOIN public.supplier_receipts r ON r.tenant_id = x.tenant_id AND r.batch_id = x.batch_id AND r.supplier_id = x.supplier_id
         JOIN public.supplier_invoice_lines l ON l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed
        WHERE x.tenant_id = c.tenant_id AND x.id = c.return_id AND l.invoice_id = inv.id AND public.receipt_review_block(r.tenant_id, r.source_id) IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', v_why USING ERRCODE = '42501';
  END IF;
  v_take := least(coalesce(p_amount, c.available_amount), CASE WHEN c.state = 'live' THEN c.available_amount ELSE 0 END,
                  CASE WHEN inv.state = 'open' THEN inv.total - inv.paid_amount - inv.credited_amount ELSE 0 END);
  IF v_take <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_to_apply' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.supplier_credit_applications (tenant_id, branch_id, supplier_id, credit_note_id, invoice_id, amount, command_key, applied_by)
    VALUES (c.tenant_id, c.branch_id, c.supplier_id, c.id, inv.id, v_take, p_key, a.staff_id);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an application with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.supplier_invoices SET credited_amount = credited_amount + v_take,
         state = CASE WHEN paid_amount + credited_amount + v_take = total THEN 'paid' ELSE 'open' END
   WHERE tenant_id = inv.tenant_id AND id = inv.id;
  UPDATE public.supplier_credit_notes SET available_amount = available_amount - v_take WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('money_correction', 'supplier_credit_note', c.id, 'success', 'supplier_credit_applied');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (c.branch_id, 'SupplierCreditApplied', 'supplier_credit_note', c.id, jsonb_build_object('credit_note_id', c.id, 'invoice_id', inv.id));
  RETURN v_take;
END
$function$;
--> statement-breakpoint

-- No payment in advance while such goods are still here, also when their invoice is settled.
CREATE OR REPLACE FUNCTION public.supplier_advance_block(p_tenant uuid, p_branch uuid, p_supplier uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- why this supplier gets no money in advance at this branch: goods the owner did not approve are on an open invoice, or still here
  SELECT x.why FROM (
    SELECT public.payable_block(i.tenant_id, i.id) AS why FROM public.supplier_invoices i
     WHERE i.tenant_id = p_tenant AND i.branch_id = p_branch AND i.supplier_id = p_supplier AND i.state = 'open'
    UNION ALL
    SELECT public.receipt_review_block(r.tenant_id, r.source_id) FROM public.goods_receipt_reviews v
      JOIN public.supplier_receipts r ON r.tenant_id = v.tenant_id AND r.source_kind = v.source_kind AND r.source_id = v.source_id
     WHERE v.tenant_id = p_tenant AND v.branch_id = p_branch AND v.supplier_id = p_supplier AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)
       AND public.supplier_batch_open(r.tenant_id, r.branch_id, r.supplier_id, r.batch_id) > 0) x
   WHERE x.why IS NOT NULL ORDER BY x.why = 'owner_review_refused' DESC, x.why LIMIT 1
$function$;
--> statement-breakpoint

-- An invoice is reversed only after the credit note given on it; without a kind nothing is reversed.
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
    IF inv.state <> 'open' OR inv.paid_amount <> 0 OR inv.credited_amount <> 0
       OR EXISTS (SELECT 1 FROM public.supplier_credit_notes x WHERE x.tenant_id = inv.tenant_id AND x.invoice_id = inv.id AND x.state = 'live') THEN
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

-- A tax amount that is no whole rupiah is refused instead of taken as 0.
CREATE OR REPLACE FUNCTION public.supplier_credit_note_record(p_key text, p_branch uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.payables_actor(ARRAY['purchasing','finance'], p_branch);
  v_amount bigint := public.payables_money(p -> 'amount');
  v_tax bigint := CASE WHEN p ? 'tax_amount' THEN CASE WHEN jsonb_typeof(p -> 'tax_amount') = 'number' AND (p ->> 'tax_amount') ~ '^[0-9]{1,18}$'
                                                          THEN (p ->> 'tax_amount')::numeric END ELSE 0 END;
  e public.supplier_credit_expectations;
  v_supplier uuid;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'number' - 'amount' - 'tax_amount' - 'issued_on' - 'return_id' - 'invoice_id' <> '{}'::jsonb
     OR coalesce(p ->> 'number', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' OR v_amount IS NULL OR v_tax IS NULL OR v_tax > v_amount
     OR public.payables_date(p ->> 'issued_on') IS NULL OR (p ? 'return_id') = (p ? 'invoice_id')
     OR coalesce(p ->> 'supplier_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR coalesce(p ->> 'return_id', p ->> 'invoice_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: credit note' USING ERRCODE = '22023';
  END IF;
  v_supplier := (p ->> 'supplier_id')::uuid;
  IF p ? 'return_id' THEN
    SELECT * INTO e FROM public.supplier_credit_expectations x WHERE x.tenant_id = a.tenant_id AND x.return_id = (p ->> 'return_id')::uuid FOR UPDATE;
    IF NOT FOUND OR e.branch_id <> a.branch_id OR e.supplier_id <> v_supplier THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: return not found' USING ERRCODE = 'P0002';
    END IF;
    IF e.state = 'received' OR EXISTS (SELECT 1 FROM public.supplier_credit_notes c WHERE c.tenant_id = a.tenant_id AND c.return_id = e.return_id AND c.state = 'live') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: expectation received' USING ERRCODE = '55000';
    END IF;
    -- 0256: a credit that still came after the write-off is recorded on the same return, by finance; the loss is taken back by its posting
    IF e.state = 'written_off' AND a.role <> 'finance' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: written_off_finance' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = a.tenant_id AND i.id = (p ->> 'invoice_id')::uuid
                     AND i.branch_id = a.branch_id AND i.supplier_id = v_supplier AND i.state <> 'reversed') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  BEGIN
    INSERT INTO public.supplier_credit_notes (tenant_id, branch_id, supplier_id, number, amount, tax_amount, available_amount, source_kind, return_id, invoice_id, issued_on,
                                              command_key, recorded_by, recorded_as)
    VALUES (a.tenant_id, a.branch_id, v_supplier, btrim(p ->> 'number'), v_amount, v_tax, v_amount, CASE WHEN p ? 'return_id' THEN 'return' ELSE 'invoice' END,
            (p ->> 'return_id')::uuid, (p ->> 'invoice_id')::uuid, p ->> 'issued_on', p_key, a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.supplier_credit_notes c WHERE c.tenant_id = a.tenant_id AND c.command_key = p_key) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a credit note with this key exists' USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_credit_note_number' USING ERRCODE = '55000';
  END;
  IF e.id IS NOT NULL AND e.state = 'expected' THEN
    UPDATE public.supplier_credit_expectations SET state = 'received', credit_note_id = v_id, closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp()
     WHERE tenant_id = e.tenant_id AND id = e.id;
  END IF;
  PERFORM public.audit_append('money_correction', 'supplier_credit_note', v_id, 'success', 'supplier_credit_note_recorded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'SupplierCreditNoteRecorded', 'supplier_credit_note', v_id, jsonb_build_object('credit_note_id', v_id));
  RETURN v_id;
END
$function$;
--> statement-breakpoint

-- Lines that together pass the largest number get the plain refusal.
CREATE OR REPLACE FUNCTION public.supplier_invoice_record(p_key text, p_branch uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.payables_actor(ARRAY['purchasing','finance'], p_branch);
  s public.suppliers;
  v_date date := public.payables_date(p ->> 'invoice_date');
  v_due date;
  v_id uuid;
  v_r public.supplier_receipts;
  v_l jsonb;
  v_total numeric := 0;
  v_tax jsonb := p -> 'tax'; -- 0256: {amount, included, number?, date?}; added under the lines unless their prices include it
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'number' - 'invoice_date' - 'due_date' - 'lines' - 'tax' <> '{}'::jsonb
     OR coalesce(p ->> 'number', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' OR v_date IS NULL
     OR p ? 'due_date' AND public.payables_date(p ->> 'due_date') IS NULL
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'receipt_id' - 'amount' <> '{}'::jsonb
                  OR coalesce(x ->> 'receipt_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  OR x ? 'amount' AND (jsonb_typeof(x -> 'amount') <> 'number' OR (x ->> 'amount') !~ '^[0-9]{1,18}$'))
     OR (SELECT count(DISTINCT x ->> 'receipt_id') <> count(*) FROM jsonb_array_elements(p -> 'lines') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invoice' USING ERRCODE = '22023';
  END IF;
  IF v_tax IS NOT NULL AND (jsonb_typeof(v_tax) <> 'object' OR v_tax - 'amount' - 'included' - 'number' - 'date' <> '{}'::jsonb OR jsonb_typeof(v_tax -> 'included') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(v_tax -> 'amount') IS DISTINCT FROM 'number' OR (v_tax ->> 'amount') !~ '^[1-9][0-9]{0,12}$' OR (v_tax ->> 'amount')::bigint > 1000000000000
     OR (v_tax ? 'number') <> (v_tax ? 'date') OR v_tax ? 'number' AND (coalesce(v_tax ->> 'number', '') !~ '^[0-9][0-9.-]{12,29}$' OR public.payables_date(v_tax ->> 'date') IS NULL)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax' USING ERRCODE = '22023';
  END IF;
  BEGIN
    SELECT * INTO s FROM public.suppliers x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'supplier_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier' USING ERRCODE = '22023';
  END;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  v_due := coalesce(public.payables_date(p ->> 'due_date'), v_date + s.payment_terms_days);
  IF v_due < v_date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: due date' USING ERRCODE = '22023';
  END IF;
  -- A duplicate number (per supplier, ignoring case) is refused by supplier_invoices_number_key (handler below).
  -- Lock order: the receipts by id, then the (new) invoice. Lines are validated and totalled before the invoice is
  -- written (its total is frozen once inserted).
  PERFORM 1 FROM public.supplier_receipts r WHERE r.tenant_id = a.tenant_id
     AND r.id IN (SELECT (x ->> 'receipt_id')::uuid FROM jsonb_array_elements(p -> 'lines') x) ORDER BY r.id FOR UPDATE;
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x ORDER BY x ->> 'receipt_id' LOOP
    SELECT * INTO v_r FROM public.supplier_receipts r WHERE r.tenant_id = a.tenant_id AND r.id = (v_l ->> 'receipt_id')::uuid;
    IF v_r.id IS NULL OR v_r.branch_id <> a.branch_id OR v_r.supplier_id <> s.id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = a.tenant_id AND l.receipt_id = v_r.id AND NOT l.reversed) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receipt_already_invoiced' USING ERRCODE = '55000';
    END IF;
    v_total := v_total + coalesce((v_l ->> 'amount')::bigint, public.payables_grni(v_r));
  END LOOP;
  IF v_tax IS NOT NULL THEN
    IF (v_tax ->> 'amount')::bigint >= v_total THEN -- VAT is a part of the goods' price, never as much as it
      RAISE EXCEPTION 'ERR_INVALID_INPUT: tax' USING ERRCODE = '22023';
    END IF;
    v_total := v_total + CASE WHEN (v_tax ->> 'included')::boolean THEN 0 ELSE (v_tax ->> 'amount')::bigint END;
  END IF;
  IF v_total <= 0 OR v_total > 1000000000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: an invoice totals above zero' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.supplier_invoices (tenant_id, branch_id, supplier_id, kind, number, invoice_date, due_date, total, command_key, recorded_by, recorded_as)
    VALUES (a.tenant_id, a.branch_id, s.id, 'purchase', btrim(p ->> 'number'), v_date::text, v_due::text, v_total, p_key, a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = a.tenant_id AND i.command_key = p_key) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an invoice with this key exists' USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_invoice_number' USING ERRCODE = '55000';
  END;
  INSERT INTO public.supplier_invoice_lines (tenant_id, branch_id, invoice_id, receipt_id, grni_amount, amount)
  SELECT a.tenant_id, a.branch_id, v_id, r.id, public.payables_grni(r), coalesce((x ->> 'amount')::bigint, public.payables_grni(r))
    FROM jsonb_array_elements(p -> 'lines') x JOIN public.supplier_receipts r ON r.tenant_id = a.tenant_id AND r.id = (x ->> 'receipt_id')::uuid
   ORDER BY r.id;
  IF v_tax IS NOT NULL THEN
    INSERT INTO public.supplier_invoice_taxes (tenant_id, branch_id, invoice_id, amount, included, tax_invoice_number, tax_invoice_date)
    VALUES (a.tenant_id, a.branch_id, v_id, (v_tax ->> 'amount')::bigint, (v_tax ->> 'included')::boolean, v_tax ->> 'number', (v_tax ->> 'date')::date);
  END IF;
  PERFORM public.audit_append('money_correction', 'supplier_invoice', v_id, 'success', 'supplier_invoice_recorded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'SupplierInvoiceRecorded', 'supplier_invoice', v_id, jsonb_build_object('invoice_id', v_id));
  RETURN v_id;
END
$function$;
--> statement-breakpoint

-- Who sent or received the transfer, and a manager at the owners level, does not refuse the request either.
CREATE OR REPLACE FUNCTION public.transfer_loss_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  d public.depot_transfer_decisions;
BEGIN
  IF NEW.type <> 'transfer_loss' OR NEW.subject_kind <> 'transfer_decision' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO d FROM public.depot_transfer_decisions x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id AND x.state = 'pending_approval' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.state IN ('approved','rejected') THEN
    IF d.level = 'owner' AND NEW.decided_as <> 'owner' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: the owner approves this loss' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.depot_transfers t WHERE t.tenant_id = d.tenant_id AND t.id = d.transfer_id AND NEW.decided_by IN (t.created_by, t.closed_by)) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: transfer_involved' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.state = 'approved' THEN
    UPDATE public.depot_transfer_decisions SET state = 'posted', closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id RETURNING * INTO d;
    PERFORM public.transfer_decision_post(d, NEW.decided_by, NEW.decided_as);
  ELSIF NEW.state IN ('rejected','cancelled') THEN
    UPDATE public.depot_transfer_decisions SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN NULL;
END
$function$;
--> statement-breakpoint

-- A request that was refused or withdrawn can be asked again, also after the owners amount was raised.
CREATE OR REPLACE FUNCTION public.receipt_review_open(p_tenant uuid, p_branch uuid, p_supplier uuid, p_kind text, p_source uuid, p_by uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id uuid := public.uuid_generate_v7();
  v_from bigint := public.po_owner_from(clock_timestamp());
  v_amount bigint := (SELECT coalesce(sum(public.payables_grni(r)), 0) FROM public.supplier_receipts r WHERE r.tenant_id = p_tenant AND r.source_kind = p_kind AND r.source_id = p_source);
BEGIN
  IF EXISTS (SELECT 1 FROM public.goods_receipt_reviews v WHERE v.tenant_id = p_tenant AND v.source_id = p_source) THEN
    v_from := least(v_from, v_amount);
  END IF;
  IF v_amount < v_from THEN
    RETURN;
  END IF;
  INSERT INTO public.goods_receipt_reviews (id, tenant_id, branch_id, supplier_id, source_kind, source_id, amount, owner_from, approval_id, requested_by)
  VALUES (v_id, p_tenant, p_branch, p_supplier, p_kind, p_source, v_amount, v_from,
          public.approval_request('goods_receipt', 'goods_receipt_review', v_id, p_note, p_branch, v_amount), p_by);
END
$function$;
--> statement-breakpoint

-- A line without a price takes the price prepared for its own batch; ids in another writing do not pass by the medicine checks.
CREATE OR REPLACE FUNCTION public.goods_receipt_submit(p_key text, p_branch uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  -- Terima Barang. p: goods_receipt_record's payload + check {checked, temperature, mismatch} + draft_id (the prepared receipt a pharmacist confirms).
  -- Purchasing with medicine, or with an order of their own, only prepares: the pharmacist's confirmation puts it into stock (STOCK-33).
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_body jsonb := p - 'check' - 'draft_id';
  v_check jsonb := coalesce(p -> 'check', '{}'::jsonb);
  v_rules boolean;
  v_med boolean;
  v_cold boolean;
  v_temp numeric;
  v_po uuid;
  d public.goods_receipt_drafts;
  v_id uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR NULLIF(p ->> 'po_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE coalesce(x ->> 'item_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR jsonb_typeof(v_check) <> 'object' OR v_check - 'checked' - 'temperature' - 'mismatch' <> '{}'::jsonb
     OR v_check ? 'checked' AND jsonb_typeof(v_check -> 'checked') <> 'boolean'
     OR v_check ? 'temperature' AND coalesce(v_check ->> 'temperature', '') !~ '^-?[0-9]{1,2}([.][0-9])?$'
     OR v_check ? 'mismatch' AND length(btrim(coalesce(v_check ->> 'mismatch', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_temp := (v_check ->> 'temperature')::numeric;
  IF v_temp NOT BETWEEN -80 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_rules := public.purchasing_rules_on(a.tenant_id, a.branch_id, clock_timestamp());
  SELECT coalesce(bool_or(public.stock_item_medicine(i)), false), coalesce(bool_or(public.stock_item_medicine(i) AND i.storage = 'dingin'), false) INTO v_med, v_cold
    FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id::text IN (SELECT x ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') x);
  v_po := CASE WHEN coalesce(p ->> 'po_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (p ->> 'po_id')::uuid END;
  IF v_rules AND a.role = 'purchasing' AND (v_med OR EXISTS (SELECT 1 FROM public.purchase_orders o WHERE o.tenant_id = a.tenant_id AND o.id = v_po AND o.created_by = a.staff_id)) THEN
    PERFORM public.goods_receipt_prepare_check(a.tenant_id, a.branch_id, v_body, v_po);
    BEGIN
      INSERT INTO public.goods_receipt_drafts (tenant_id, branch_id, supplier_id, po_id, receipt, checks, command_key, prepared_by)
      VALUES (a.tenant_id, a.branch_id, (p ->> 'supplier_id')::uuid, v_po, v_body, v_check, p_key, a.staff_id) RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      IF EXISTS (SELECT 1 FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key) THEN
        RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a prepared receipt with this key exists' USING ERRCODE = '23505';
      END IF;
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_waiting' USING ERRCODE = '55000';
    END;
    PERFORM public.audit_append('settings_change', 'goods_receipt_draft', v_id, 'success', 'goods_receipt_prepared');
    RETURN jsonb_build_object('draft_id', v_id);
  END IF;
  IF v_rules AND v_med THEN
    IF v_check -> 'checked' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: goods_unchecked' USING ERRCODE = '22023';
    END IF;
    IF v_cold AND v_temp IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: arrival_temperature' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p ? 'draft_id' THEN
    SELECT * INTO d FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'draft_id' FOR UPDATE;
    IF NOT FOUND OR a.role <> 'pharmacist' THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: prepared receipt not found' USING ERRCODE = 'P0002';
    END IF;
    IF d.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_closed' USING ERRCODE = '55000';
    END IF;
    IF d.po_id IS DISTINCT FROM v_po OR d.supplier_id::text IS DISTINCT FROM p ->> 'supplier_id' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END IF;
    -- the pharmacist does not see prices: a line without one takes the price that was prepared for its item
    SELECT jsonb_set(v_body, '{lines}', jsonb_agg(CASE WHEN x ? 'unit_cost' OR c.cost IS NULL THEN x ELSE x || jsonb_build_object('unit_cost', c.cost) END ORDER BY i)) INTO v_body
      FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY AS n(x, i)
      LEFT JOIN LATERAL (SELECT y -> 'unit_cost' AS cost FROM jsonb_array_elements(d.receipt -> 'lines') WITH ORDINALITY AS o(y, j)
                          WHERE y ->> 'item_id' = x ->> 'item_id' AND y ? 'unit_cost'
                          ORDER BY (y ->> 'batch_no', y ->> 'expiry') = (x ->> 'batch_no', x ->> 'expiry') DESC, y ->> 'batch_no' = x ->> 'batch_no' DESC, j = i DESC, j LIMIT 1) c ON true;
  END IF;
  IF (SELECT sum(CASE WHEN x ->> 'quantity' ~ '^[0-9]{1,10}([.][0-9]{1,4})?$' AND x ->> 'unit_cost' ~ '^[0-9]{1,10}$' THEN (x ->> 'quantity')::numeric * (x ->> 'unit_cost')::numeric END)
        FROM jsonb_array_elements(v_body -> 'lines') x) > 1000000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt_amount' USING ERRCODE = '22023';
  END IF;
  v_id := public.goods_receipt_record(p_key, p_branch, v_body);
  IF v_check <> '{}'::jsonb THEN
    INSERT INTO public.goods_receipt_checks (tenant_id, branch_id, receipt_id, checked, temperature, mismatch, recorded_by)
    VALUES (a.tenant_id, a.branch_id, v_id, coalesce((v_check ->> 'checked')::boolean, false), v_temp, btrim(v_check ->> 'mismatch'), a.staff_id);
  END IF;
  IF d.id IS NOT NULL THEN
    UPDATE public.goods_receipt_drafts SET receipt_id = v_id, closed_by = a.staff_id, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN jsonb_build_object('receipt_id', v_id);
END
$function$;
--> statement-breakpoint

-- Not the cost of another receipt that was taken back, nor of another line of the same one.
CREATE OR REPLACE FUNCTION public.stock_cost_before_receipt(p_movement uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- the unit cost of the item before the receipt that this correction takes back; null = it had none
  SELECT round(p.value_after::numeric / (p.quantity_after - p.uncosted_after), 4)
    FROM public.stock_movements c JOIN public.stock_movement_values p ON p.tenant_id = c.tenant_id AND p.branch_id = c.branch_id AND p.item_id = c.item_id
   WHERE c.id = p_movement AND c.source_kind = 'receipt_correction' AND p.quantity_after > p.uncosted_after
     AND p.seq < (SELECT min(m.seq) FROM public.stock_movements m WHERE m.tenant_id = c.tenant_id AND m.source_kind = 'supplier_receipt' AND m.item_id = c.item_id
                    AND m.source_id IN (SELECT o.id FROM public.supplier_receipts r JOIN public.supplier_receipts o ON o.tenant_id = r.tenant_id AND o.source_kind = r.source_kind AND o.source_id = r.source_id
                                         WHERE r.tenant_id = c.tenant_id AND r.id = c.source_id))
     AND NOT EXISTS (SELECT 1 FROM public.stock_movements b JOIN public.supplier_receipts r ON r.tenant_id = b.tenant_id AND r.id = b.source_id
                      WHERE b.tenant_id = p.tenant_id AND b.id = p.movement_id AND b.source_kind IN ('supplier_receipt','receipt_correction') AND public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id))
   ORDER BY p.seq DESC LIMIT 1
$function$;
--> statement-breakpoint

-- A batch that never expires is no expiry date.
CREATE OR REPLACE FUNCTION public.stock_receive_into(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p jsonb, p_source_kind text, p_source uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  i public.stock_items;
  v_expiry date;
  v_qty numeric;
  v_reason text := p ->> 'reason';
  v_batch uuid;
  v_depot uuid;
BEGIN
  BEGIN
    v_expiry := (p ->> 'expiry')::date;
    v_qty := (p ->> 'quantity')::numeric;
    v_depot := coalesce(NULLIF(p ->> 'depot_id', '')::uuid, public.depot_default(p_tenant, p_branch));
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: expiry or quantity' USING ERRCODE = '22023';
  END;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.id = v_depot AND d.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = p_tenant AND x.id = NULLIF(p ->> 'item_id', '')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT i.active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the item is inactive' USING ERRCODE = '55000';
  END IF;
  IF v_expiry IS NULL OR NOT isfinite(v_expiry) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a batch without expiry cannot be received' USING ERRCODE = '22023';
  END IF;
  IF v_expiry <= public.stock_local_date(p_tenant, p_branch, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: expired' USING ERRCODE = 'P0422';
  END IF;
  IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 1000000000 AND scale(v_qty) <= 4) OR v_reason NOT IN ('stok_awal','penerimaan') OR v_reason IS NULL
     OR coalesce(p ->> 'batch_no', '') !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batch, quantity or reason' USING ERRCODE = '22023';
  END IF;
  -- 0171 (HYG-AUDIT-20): a Penerimaan always has its supplier (supplier_receive_into, source 'supplier_receipt'); without one only
  -- stok_awal (opening stock, Cr opening equity) is received, so no receipt credits GRNI that no supplier invoice can clear.
  IF v_reason = 'penerimaan' AND p_source_kind = 'stock_receipt' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier_required' USING ERRCODE = '22023';
  END IF;
  SELECT b.id INTO v_batch FROM public.stock_batches b
   WHERE b.tenant_id = p_tenant AND b.branch_id = p_branch AND b.item_id = i.id AND b.batch_no = p ->> 'batch_no' AND b.expiry = v_expiry FOR UPDATE;
  IF FOUND AND (SELECT b.state FROM public.stock_batches b WHERE b.tenant_id = p_tenant AND b.id = v_batch) = 'recalled' THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
  END IF;
  IF v_batch IS NULL THEN
    INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity)
    VALUES (p_tenant, p_branch, i.id, p ->> 'batch_no', v_expiry, 0) RETURNING id INTO v_batch;
  END IF;
  PERFORM public.stock_move_depot(p_tenant, v_batch, v_depot, 'receive', v_qty, v_reason, p_source_kind, p_source, p_staff, p_role, NULL);
  RETURN v_batch;
END
$function$;
--> statement-breakpoint

-- Who only started a blind count and counted nothing sees it when it waits, so that a decision is never taken blind; after a withdrawal it stays closed.
CREATE OR REPLACE FUNCTION public.stock_count_hidden(c stock_counts, p_staff uuid, p_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT c.blind AND (c.state = 'draft' OR c.state IN ('pending_approval','cancelled') AND (
    p_role = 'pharmacist' OR p_staff = c.started_by AND c.state = 'cancelled'
    OR public.stock_count_counter(c.tenant_id, c.id, p_staff)
    OR EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.requested_by = p_staff)))
$function$;
--> statement-breakpoint

-- The approvers note on a line does not tell the counter which line differs.
CREATE OR REPLACE FUNCTION public.stock_count_get(p_count uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_reader();
  c public.stock_counts;
  v_hide boolean;
BEGIN
  SELECT * INTO c FROM public.stock_counts x WHERE x.tenant_id = a.tenant_id AND x.id = p_count;
  IF NOT FOUND OR NOT public.stock_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: count not found' USING ERRCODE = 'P0002';
  END IF;
  v_hide := public.stock_count_hidden(c, a.staff_id, a.role);
  RETURN jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'state', c.state, 'blind', c.blind, 'hidden', v_hide, 'wait_codes', CASE WHEN v_hide THEN NULL ELSE to_jsonb(c.wait_codes) END, 'reason', c.reason,
    'can_note', a.role IN ('pharmacist','manager') AND a.branch_id = c.branch_id AND (c.state = 'draft' OR NOT v_hide AND c.state IN ('pending_approval','applied','rejected')), 'threshold_pct', c.threshold_pct,
    'exceeds', c.exceeds, 'approval_id', c.approval_id, 'started_at', c.started_at, 'started_as', c.started_as, 'submitted_at', c.submitted_at,
    'closed_at', c.closed_at, 'can_count', c.state = 'draft' AND a.role IN ('pharmacist','manager') AND a.branch_id = c.branch_id,
    'can_cancel', a.role IN ('pharmacist','manager') AND a.branch_id = c.branch_id
                  AND (c.state = 'draft' OR c.state = 'pending_approval' AND EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.requested_by = a.staff_id)),
    'lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', lb.name, 'unit', i.unit, 'batch_id', l.batch_id, 'batch_no', b.batch_no,
               'expiry', b.expiry, 'depot', (SELECT d.name FROM public.depots d WHERE d.tenant_id = l.tenant_id AND d.id = l.depot_id),
               'note', n.note, 'note_at', n.at, 'note_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = n.by),
               'system_qty', CASE WHEN v_hide THEN NULL ELSE l.system_qty END, 'counted_qty', l.counted_qty,
               'difference', CASE WHEN v_hide OR l.counted_qty IS NULL THEN NULL ELSE l.counted_qty - l.system_qty END) ORDER BY lb.name, b.expiry, l.id)
        FROM public.stock_count_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
        JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN LATERAL (SELECT x.note, x.at, x.by FROM public.stock_count_line_notes x WHERE x.tenant_id = l.tenant_id AND x.line_id = l.id AND (NOT v_hide OR x.at <= coalesce(c.submitted_at, x.at)) ORDER BY x.at DESC, x.id DESC LIMIT 1) n ON true
       WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id), '[]'::jsonb));
END
$function$;
--> statement-breakpoint

-- A count of the same month that still waits counts for the limit of the month.
CREATE OR REPLACE FUNCTION public.stock_count_submit(p_count uuid, p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  c public.stock_counts := public.stock_count_locked(a.tenant_id, a.branch_id, p_count);
  v_pct numeric;
  v_exceeds boolean;
  v_approval uuid;
  v_wait text[] := '{}';
BEGIN
  IF c.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count submitted' USING ERRCODE = '55000';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_qty IS NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: every line must be counted' USING ERRCODE = '22023';
  END IF;
  -- 0217 (N08): a line that differs has its own reason. A blind count cannot ask for it (it would tell which line differs): it is written after
  -- the decision, and the report shows what is still missing.
  IF NOT c.blind AND EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_qty <> l.system_qty
                                AND NOT EXISTS (SELECT 1 FROM public.stock_count_line_notes n WHERE n.tenant_id = l.tenant_id AND n.line_id = l.id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a line that differs needs a reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.stock_count_check_unmoved(c);
  v_pct := (public.setting_value_at('SET-43', NULL, clock_timestamp()) ->> 'selisih_opname')::numeric;
  -- STOCK-13 (extends DEC-070). What makes a count wait: found stock, one line over the limit, a product over the limit with every count of the
  -- calendar month together (counts applied since 0217, waiting ones included), and any shortage of a toxin or a high-value product.
  SELECT coalesce(array_agg(x.code ORDER BY x.code), '{}') INTO v_wait FROM (
    SELECT DISTINCT unnest(ARRAY[
             CASE WHEN l.system_qty = 0 AND l.counted_qty > 0 THEN 'found' END,
             CASE WHEN l.system_qty > 0 AND abs(l.counted_qty - l.system_qty) * 100 > l.system_qty * v_pct THEN 'line' END,
             CASE WHEN l.counted_qty < l.system_qty AND i.toxin THEN 'toxin' END,
             CASE WHEN l.counted_qty < l.system_qty AND i.high_value THEN 'high_value' END]) AS code
      FROM public.stock_count_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
     WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id
    UNION
    SELECT 'month' FROM (SELECT l.item_id, sum(abs(l.counted_qty - l.system_qty)) AS off, sum(l.system_qty) AS base FROM public.stock_count_lines l
                          WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id GROUP BY l.item_id) t
     WHERE t.off > 0 AND t.base > 0
       AND (t.off + coalesce((SELECT sum(abs(o.counted_qty - o.system_qty)) FROM public.stock_count_lines o JOIN public.stock_counts k ON k.tenant_id = o.tenant_id AND k.id = o.count_id
                               WHERE o.tenant_id = c.tenant_id AND o.item_id = t.item_id AND k.branch_id = c.branch_id AND k.state IN ('applied','pending_approval') AND k.wait_codes IS NOT NULL
                                 AND date_trunc('month', public.stock_local_date(c.tenant_id, c.branch_id, coalesce(k.closed_at, k.submitted_at)))
                                     = date_trunc('month', public.stock_local_date(c.tenant_id, c.branch_id, clock_timestamp()))), 0)) * 100 > t.base * v_pct) x
   WHERE x.code IS NOT NULL;
  v_exceeds := cardinality(v_wait) > 0;
  IF v_exceeds THEN
    v_approval := public.approval_request('stock_adjustment', 'stock_count', c.id, btrim(p_reason), c.branch_id, NULL);
    UPDATE public.stock_counts SET state = 'pending_approval', reason = btrim(p_reason), threshold_pct = v_pct, exceeds = true, wait_codes = v_wait, approval_id = v_approval,
           submitted_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSE
    UPDATE public.stock_counts SET state = 'applied', reason = btrim(p_reason), threshold_pct = v_pct, exceeds = false, wait_codes = v_wait,
           submitted_at = clock_timestamp(), closed_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id RETURNING * INTO c;
    PERFORM public.stock_count_apply(c, a.staff_id, a.role);
  END IF;
  PERFORM public.audit_append('settings_change', 'stock_count', c.id, 'success', CASE WHEN v_exceeds THEN 'stock_count_submitted' ELSE 'stock_count_applied' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (c.branch_id, 'StockCountSubmitted', 'stock_count', c.id, jsonb_build_object('count_id', c.id, 'exceeds', v_exceeds));
  RETURN CASE WHEN v_exceeds THEN 'pending_approval' ELSE 'applied' END;
END
$function$;
--> statement-breakpoint

-- Unknown source holds a batch that was known before too, and only a pharmacist adds it; a batch that moved since the count started is refused here, not at the end.
CREATE OR REPLACE FUNCTION public.stock_count_add_batch(p_count uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  c public.stock_counts := public.stock_count_locked(a.tenant_id, a.branch_id, p_count);
  b public.stock_batches;
  v_item uuid;
  v_depot uuid;
  v_expiry date;
  v_qty numeric;
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_known boolean := coalesce(p ->> 'source_known', '') = 'true';
  v_line uuid;
BEGIN
  IF c.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count submitted' USING ERRCODE = '55000';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'item_id', '')::uuid;
    v_depot := coalesce(NULLIF(p ->> 'depot_id', '')::uuid, public.depot_default(a.tenant_id, a.branch_id));
    v_expiry := NULLIF(p ->> 'expiry', '')::date;
    v_qty := NULLIF(p ->> 'counted', '')::numeric;
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found batch' USING ERRCODE = '22023';
  END;
  IF v_expiry IS NULL OR NOT isfinite(v_expiry) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found stock needs a readable expiry' USING ERRCODE = '22023';
  END IF;
  IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 1000000000 AND scale(v_qty) <= 4) OR coalesce(p ->> 'batch_no', '') !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$'
     OR length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found batch' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id = v_depot AND d.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_known AND a.role <> 'pharmacist' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: only a pharmacist adds a batch of unknown source' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x
   WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.item_id = v_item AND x.batch_no = p ->> 'batch_no' AND x.expiry = v_expiry FOR UPDATE;
  IF FOUND THEN
    IF b.state = 'recalled' THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
    END IF;
    IF EXISTS (SELECT 1 FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.depot_id = v_depot AND h.quantity > 0)
       OR EXISTS (SELECT 1 FROM public.stock_count_lines l JOIN public.stock_counts o ON o.tenant_id = l.tenant_id AND o.id = l.count_id
                   WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.depot_id = v_depot AND o.state IN ('draft','pending_approval')) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the batch is already on the shelf list' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stock_movements m WHERE m.tenant_id = b.tenant_id AND m.batch_id = b.id AND m.depot_id = v_depot AND m.created_at > c.started_at) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the found batch moved' USING ERRCODE = '55000';
    END IF;
  ELSE
    INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity)
    VALUES (a.tenant_id, a.branch_id, v_item, p ->> 'batch_no', v_expiry, 0) RETURNING * INTO b;
  END IF;
  IF NOT v_known AND b.state = 'active' THEN
      INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
      VALUES (b.tenant_id, b.branch_id, b.id, 'active', 'quarantined', 'Asal barang temuan belum diketahui', a.staff_id, a.role);
      UPDATE public.stock_batches SET state = 'quarantined', hold_reason = 'Asal barang temuan belum diketahui', held_by = a.staff_id, held_at = clock_timestamp()
       WHERE tenant_id = b.tenant_id AND id = b.id;
  END IF;
  INSERT INTO public.stock_count_lines (tenant_id, branch_id, count_id, item_id, batch_id, depot_id, system_qty, counted_qty, counted_at, counted_by, counters)
  VALUES (a.tenant_id, a.branch_id, c.id, v_item, b.id, v_depot, 0, v_qty, clock_timestamp(), a.staff_id, ARRAY[a.staff_id]) RETURNING id INTO v_line;
  INSERT INTO public.stock_count_line_notes (tenant_id, branch_id, count_id, line_id, note, by, "as")
  VALUES (a.tenant_id, a.branch_id, c.id, v_line, v_note, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'stock_count', c.id, 'success', 'stock_count_found');
  RETURN v_line;
END
$function$;
--> statement-breakpoint

-- While the medicine rules hold, a pharmacy worker without SIPA or letter does not take medicine out again either.
CREATE OR REPLACE FUNCTION public.goods_receipt_reverse(p_key text, p_receipt uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
  g public.goods_receipts;
  po public.purchase_orders;
  r public.supplier_receipts;
  v_block text;
  v_mov uuid;
  v_value bigint := 0;
  v_grni bigint := 0;
  v_id uuid := public.uuid_generate_v7();
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO g FROM public.goods_receipts x WHERE x.tenant_id = a.tenant_id AND x.id = p_receipt AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (a.role = 'pharmacist' AND public.receiving_confirmer(g.tenant_id, a.staff_id, g.branch_id, public.stock_local_date(g.tenant_id, g.branch_id, clock_timestamp())))
     AND public.purchasing_rules_on(g.tenant_id, g.branch_id, clock_timestamp())
     AND EXISTS (SELECT 1 FROM public.supplier_receipts x JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                  WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id AND public.stock_item_medicine(i)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', CASE WHEN a.role = 'pharmacist' THEN 'confirmer_paper' ELSE 'pharmacist_confirms' END USING ERRCODE = '42501';
  END IF;
  -- lock order of goods_receipt_record: order, its lines, then receipts and batches by id
  IF g.po_id IS NOT NULL THEN
    po := public.po_locked(g.tenant_id, g.branch_id, g.po_id);
    PERFORM 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id ORDER BY l.id FOR UPDATE;
  END IF;
  PERFORM 1 FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id ORDER BY x.id FOR UPDATE;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = g.tenant_id AND b.id IN (SELECT x.batch_id FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_id = g.id) ORDER BY b.id FOR UPDATE;
  v_block := public.goods_receipt_blocker(g);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  FOR r IN SELECT * FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id ORDER BY x.id DESC LOOP
    v_mov := public.stock_move_depot(r.tenant_id, r.batch_id, g.depot_id, 'adjust', -r.quantity, 'Koreksi penerimaan: ' || btrim(p_reason), 'receipt_correction', r.id, a.staff_id, a.role, NULL);
    v_value := v_value - (SELECT mv.value FROM public.stock_movement_values mv WHERE mv.tenant_id = r.tenant_id AND mv.movement_id = v_mov);
    v_grni := v_grni + public.payables_grni(r);
  END LOOP;
  INSERT INTO public.goods_receipt_reversals (id, tenant_id, branch_id, receipt_id, value, grni, reason, command_key, reversed_by, reversed_as)
  VALUES (v_id, g.tenant_id, g.branch_id, g.id, v_value, v_grni, btrim(p_reason), p_key, a.staff_id, a.role);
  IF g.po_id IS NOT NULL THEN
    UPDATE public.purchase_order_lines l SET received_qty = public.po_received(l.tenant_id, l.po_id, l.item_id)
     WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active AND l.received_qty <> public.po_received(l.tenant_id, l.po_id, l.item_id);
    UPDATE public.purchase_orders SET state = CASE WHEN EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.received_qty > 0) THEN 'partially_received' ELSE 'sent' END
     WHERE tenant_id = po.tenant_id AND id = po.id;
  END IF;
  -- a request still waiting for the owner has nothing left to decide
  UPDATE public.approvals SET state = 'cancelled', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp()
   WHERE tenant_id = g.tenant_id AND state = 'pending' AND id IN (SELECT v.approval_id FROM public.goods_receipt_reviews v WHERE v.tenant_id = g.tenant_id AND v.source_id = g.id AND v.state = 'pending');
  PERFORM public.audit_append('settings_change', 'goods_receipt', g.id, 'success', 'goods_receipt_reversed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (g.branch_id, 'GoodsReceiptReversed', 'goods_receipt', g.id, jsonb_build_object('receipt_id', g.id));
  RETURN v_id;
END
$function$;
