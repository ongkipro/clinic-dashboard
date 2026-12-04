-- Wave 18 lane w18-ledger (R3, money; PR-46, BILL-34, DEC-118, DEC-143, DEC-145 (4)).
--
-- HYG-AUDIT-20: a manual receipt without a supplier, reason 'penerimaan' (stock_receive / stock_receive_costed, source
-- 'stock_receipt'), credited GRNI that no supplier invoice can clear (0150). Terima Stok already requires a supplier on screen
-- (DEC-145 (4)); this refuses it in SQL too. stock_receive_into re-created from 0078 (its latest definition) with only that refusal
-- added; supplier receipts (source 'supplier_receipt', 0083) and stok_awal are unchanged. A cash buy is an ordinary supplier row
-- ("Pembelian Tunai", created by the clinic) cleared through its supplier invoice and finance payment. Receipts already posted to
-- GRNI stay as they are (never rewritten); the accountant clears them by manual journal.
CREATE OR REPLACE FUNCTION public.stock_receive_into(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p jsonb, p_source_kind text, p_source uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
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
  IF v_expiry IS NULL THEN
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
$$;--> statement-breakpoint

-- HYG-AUDIT-21: StockAdjusted (stock_count_apply, 0078: one 'adjust' movement per line with a difference, source 'stock_count')
-- had no GL rule, so after an opname with a variance GL inventory differed from the valuation (Σ stock_movement_values.value).
-- Posted to the account the waste rule already uses (waste_expense, "Biaya bahan terbuang": selisih/penyusutan persediaan): no new
-- CoA row, so not blocked on A-02; the accountant may remap it with the rest of the draft map (DEC-143). One entry per count, at the
-- net value of its adjust movements (a count is one branch): net shortage Dr waste_expense / Cr inventory, net surplus Dr inventory /
-- Cr waste_expense; a net zero posts nothing (ledger_post). Keyed 'stock_adjust:<count>': a replayed or duplicate event posts nothing.
-- Draft like every automatic entry (DEC-118 (3)).
CREATE FUNCTION public.ledger_rule_stock_adjusted(p_tenant uuid, p_count uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v bigint;
  v_branch uuid;
  v_at timestamptz;
BEGIN
  SELECT sum(mv.value), min(m.branch_id::text)::uuid, min(m.created_at) INTO v, v_branch, v_at
    FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
   WHERE m.tenant_id = p_tenant AND m.source_kind = 'stock_count' AND m.source_id = p_count AND m.kind = 'adjust';
  IF v IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'stock_adjust:' || p_count, 'StockAdjusted', 'stock_count', p_count, p_event,
    public.tax_local_date(p_tenant, v_at, v_branch),
    jsonb_build_array(public.jl('waste_expense', v_branch, greatest(-v, 0), greatest(v, 0)),
                      public.jl('inventory', v_branch, greatest(v, 0), greatest(-v, 0))),
    NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_stock_adjusted(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ledger_post_event re-created from 0150 (its latest definition) with only the StockAdjusted branch added. Same SECURITY DEFINER,
-- search_path, tenant check and grants.
CREATE OR REPLACE FUNCTION public.ledger_post_event(p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.domain_events;
  p jsonb;
BEGIN
  SELECT * INTO e FROM public.domain_events x WHERE x.id = p_event;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: event' USING ERRCODE = 'P0002';
  END IF;
  -- a bound caller (the consumer binds the event's tenant) may only post its own tenant's events
  IF public.app_tenant_id() IS DISTINCT FROM e.tenant_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: event of another tenant' USING ERRCODE = '42501';
  END IF;
  p := e.payload;
  RETURN CASE e.type
    WHEN 'PaymentAllocated' THEN public.ledger_rule_payment_allocated(e.tenant_id, (p ->> 'allocation_id')::uuid, e.id)
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'ProductHandedOver' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id)
    WHEN 'BalanceToppedUp' THEN public.ledger_rule_balance_topped_up(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'BalanceMoved' THEN public.ledger_rule_balance_moved(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'ReceivableCreated' THEN public.ledger_rule_receivable_created(e.tenant_id, (p ->> 'receivable_id')::uuid, e.id)
    WHEN 'ReceivableCollected' THEN public.ledger_rule_receivable_collected(e.tenant_id, (p ->> 'payment_id')::uuid, e.id)
    WHEN 'ReceivableWrittenOff' THEN public.ledger_rule_receivable_written_off(e.tenant_id, (p ->> 'write_off_id')::uuid, e.id)
    WHEN 'BookingDepositReceived' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'received', e.id)
    WHEN 'BookingDepositApplied' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'applied', e.id)
    WHEN 'BookingDepositForfeited' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'forfeited', e.id)
    WHEN 'BookingDepositRefunded' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'refunded', e.id)
    WHEN 'RefundPaid' THEN public.ledger_rule_refund_paid(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'ProductReturned' THEN public.ledger_rule_product_returned(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'StockConsumed' THEN public.ledger_rule_stock(e.tenant_id, 'material_consumption', (p ->> 'consumption_id')::uuid, 'consume', e.id)
    WHEN 'StockWasted' THEN coalesce(public.ledger_rule_stock(e.tenant_id, 'material_waste', (p ->> 'waste_id')::uuid, 'waste', e.id),
                                     public.ledger_rule_stock(e.tenant_id, 'material_return', (p ->> 'return_id')::uuid, 'waste', e.id))
    -- 0147 (E2-04): a pharmacy disposal, Dr waste_expense / Cr inventory at the value of its `waste` movements.
    WHEN 'StockDisposed' THEN public.ledger_rule_stock(e.tenant_id, 'stock_disposal', (p ->> 'disposal_id')::uuid, 'waste', e.id)
    -- 0150 (HYG-AUDIT-7): a receipt outside the PO path, Dr inventory / Cr grni or opening equity at its movement value.
    WHEN 'StockReceived' THEN public.ledger_rule_stock_received(e.tenant_id, (p ->> 'batch_id')::uuid, e.id)
    -- 0171 (HYG-AUDIT-21): a stock-count variance, net per count: shortage Dr waste_expense / Cr inventory, surplus the reverse.
    WHEN 'StockAdjusted' THEN public.ledger_rule_stock_adjusted(e.tenant_id, (p ->> 'count_id')::uuid, e.id)
    WHEN 'CommissionAccrued' THEN public.ledger_rule_commission(e.tenant_id, 'accrued', (p ->> 'entitlement_id')::uuid, e.id)
    WHEN 'CommissionAdjusted' THEN public.ledger_rule_commission(e.tenant_id, 'adjusted', (p ->> 'adjustment_id')::uuid, e.id)
    WHEN 'CommissionPaid' THEN public.ledger_rule_commission(e.tenant_id, 'paid', (p ->> 'batch_id')::uuid, e.id)
    WHEN 'StockTransferred' THEN public.ledger_rule_stock_transferred(e.tenant_id, (p ->> 'transfer_id')::uuid, p ->> 'state', e.id)
    WHEN 'GoodsReceived' THEN public.ledger_rule_goods_received(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id)
    WHEN 'SupplierInvoiceRecorded' THEN public.ledger_rule_supplier_invoice(e.tenant_id, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'ExpenseRecorded' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, false, e.id)
    WHEN 'ExpenseReversed' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, true, e.id)
    WHEN 'SupplierPaymentAllocated' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, (p ->> 'invoice_id')::uuid, false, e.id)
    WHEN 'SupplierPaymentReversed' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, NULL, true, e.id)
    WHEN 'SupplierReturned' THEN public.ledger_rule_supplier_returned(e.tenant_id, (p ->> 'return_id')::uuid, e.id)
    WHEN 'SupplierCreditApplied' THEN public.ledger_rule_supplier_credit(e.tenant_id, (p ->> 'credit_note_id')::uuid, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'InvoiceVoided' THEN public.ledger_rule_reversal(e.tenant_id, 'InvoiceVoided', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierInvoiceReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierInvoiceReversed', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierCreditReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierCreditReversed', (p ->> 'credit_note_id')::uuid, e.id)
    WHEN 'InvoiceIssued' THEN public.ledger_wake_visit(e.tenant_id,
      (SELECT i.visit_id FROM public.invoices i WHERE i.tenant_id = e.tenant_id AND i.id = (p ->> 'invoice_id')::uuid))
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
      public.ledger_wake_visit(e.tenant_id, (SELECT i.visit_id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                              WHERE l.tenant_id = e.tenant_id AND l.id = (p ->> 'subject_id')::uuid)) END
    WHEN 'OpeningImportApplied' THEN public.ledger_rule_opening_import(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    WHEN 'OpeningImportReversed' THEN public.ledger_rule_opening_import_reversed(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    ELSE NULL END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_post_event(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_post_event(uuid) TO clinic_app;--> statement-breakpoint

-- The ledger.posting consumer is subscribed by event type (as 0150): add StockAdjusted.
UPDATE public.event_consumers
   SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['StockAdjusted']) AS x)
 WHERE name = 'ledger.posting';--> statement-breakpoint

-- Counts applied before this migration: open their missing ledger.posting receipts exactly as 0150 did for StockReceived (same
-- ledger-era boundary, statement copied with only the type changed), so GL inventory ties to the valuation for ledger-era counts too;
-- a count from before the ledger era stays unposted, symmetric with its unposted receipts and outflows. A re-run opens nothing.
INSERT INTO public.event_receipts (tenant_id, consumer, event_id)
SELECT e.tenant_id, 'ledger.posting', e.id FROM public.domain_events e
 WHERE e.type = 'StockAdjusted'
   AND e.occurred_at > coalesce((SELECT max(d.occurred_at) FROM public.domain_events d
                                  WHERE d.type = ANY (ARRAY[
                                    'PaymentAllocated','TreatmentFinished','SessionRedeemed','ConsultationFeeCharged','ProductHandedOver','BalanceToppedUp',
                                    'BalanceMoved','ReceivableCreated','ReceivableCollected','ReceivableWrittenOff','BookingDepositReceived',
                                    'BookingDepositApplied','BookingDepositForfeited','BookingDepositRefunded','RefundPaid','ProductReturned','StockConsumed',
                                    'StockWasted','CommissionAccrued','CommissionAdjusted','CommissionPaid','StockTransferred','GoodsReceived',
                                    'SupplierInvoiceRecorded','ExpenseRecorded','ExpenseReversed','SupplierPaymentAllocated','SupplierPaymentReversed',
                                    'SupplierReturned','SupplierCreditApplied','InvoiceVoided','SupplierInvoiceReversed','SupplierCreditReversed',
                                    'InvoiceIssued','ApprovalDecided'])
                                    AND NOT EXISTS (SELECT 1 FROM public.event_receipts r WHERE r.consumer = 'ledger.posting' AND r.event_id = d.id)),
                                '-infinity'::timestamptz)
ON CONFLICT (consumer, event_id) DO NOTHING;
