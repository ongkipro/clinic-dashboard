-- HYG-AUDIT-7 (R3, money; PR-46, BILL-34, DEC-118): a stock receipt outside the purchase-order path reaches the GL.
-- `StockReceived` (stock_receive, stock_receive_costed, supplier_receive) had no rule in ledger_post_event, so GL `inventory`
-- did not equal the stock valuation (stock_costs.value = Σ stock_movement_values.value) and the DEC-118 / T-104 roll-forward
-- could not tie. The PO path (goods_receipt_record → GoodsReceived → ledger_rule_goods_received) is unchanged and excluded here.

-- StockReceived: Dr inventory / Cr counter-account, at the receive movement's own value (stock_movement_values: the receipt's
-- unit cost × quantity in integer rupiah, else the last average, else uncosted at 0 — exactly what the valuation added).
-- Counter-account by receipt kind (docs/spec/11 :91 "Goods receipt … Cr GRNI — always"; :99; :127 opening equity):
--   * a direct supplier receipt (supplier_receipts.source_kind = 'supplier_receipt'): grni — it is invoiceable, and
--     SupplierInvoiceRecorded debits grni at payables_grni(r) = round(quantity × unit_cost), the same amount;
--   * a receipt without a supplier, reason 'stok_awal': opening_balance_equity (as OpeningImportApplied);
--   * a receipt without a supplier, reason 'penerimaan': grni (goods received, no invoice yet; cleared by the accountant).
-- The event carries ids only ({batch_id, reason}), so the rule posts the batch's such receive movements made no earlier than the
-- event's own transaction (occurred_at = now() at the emitter, the movement's created_at = clock_timestamp() after it), each keyed
-- by its own source fact ('stock_receive:<source id>', the ledger_rule_stock key shape): a replay, a duplicate or a second event on
-- the same batch posts nothing twice, and a receipt made into the batch before the ledger era is never posted by a later event
-- (review F1: its outflows never posted either). A zero (uncosted) receipt posts nothing (ledger_post). Posted as draft like every automatic
-- entry (DEC-118 (3)); the stok_awal / penerimaan counter-accounts are PENDING accountant (A-02) with the rest of the map.
CREATE FUNCTION public.ledger_rule_stock_received(p_tenant uuid, p_batch uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  m record;
  v_id uuid;
  v_last uuid;
BEGIN
  FOR m IN
    SELECT x.source_kind, x.source_id, x.branch_id, x.created_at, x.reason, mv.value
      FROM public.stock_movements x JOIN public.stock_movement_values mv ON mv.tenant_id = x.tenant_id AND mv.movement_id = x.id
     WHERE x.tenant_id = p_tenant AND x.batch_id = p_batch AND x.kind = 'receive'
       AND x.created_at >= (SELECT d.occurred_at FROM public.domain_events d WHERE d.tenant_id = p_tenant AND d.id = p_event)
       AND (x.source_kind = 'stock_receipt'
            OR x.source_kind = 'supplier_receipt'
               AND EXISTS (SELECT 1 FROM public.supplier_receipts r WHERE r.tenant_id = p_tenant AND r.id = x.source_id AND r.source_kind = 'supplier_receipt'))
     ORDER BY x.seq
  LOOP
    v_id := public.ledger_post(p_tenant, 'auto', 'stock_receive:' || m.source_id, 'StockReceived', m.source_kind, m.source_id, p_event,
      public.tax_local_date(p_tenant, m.created_at, m.branch_id),
      jsonb_build_array(public.jl('inventory', m.branch_id, m.value, 0),
                        public.jl(CASE WHEN m.source_kind = 'stock_receipt' AND m.reason = 'stok_awal' THEN 'opening_balance_equity' ELSE 'grni' END,
                                  m.branch_id, 0, m.value)),
      NULL, NULL, NULL);
    v_last := coalesce(v_id, v_last);
  END LOOP;
  RETURN v_last;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_stock_received(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ledger_post_event re-created from 0147 (its latest definition) with only the StockReceived branch added. Same SECURITY DEFINER,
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

-- The ledger.posting consumer is subscribed by event type (0123, extended as in 0141 / 0147): add StockReceived.
UPDATE public.event_consumers
   SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['StockReceived']) AS x)
 WHERE name = 'ledger.posting';--> statement-breakpoint

-- Receipts made before this migration (review F1: scoped to the ledger era). The fan-out opened no ledger.posting receipt for their
-- StockReceived events (the consumer was not subscribed), so they would never post. Open the missing receipts the way the fan-out
-- does; the worker then posts each through the same rule and keys as a live event (dated at the movement; a locked period posts into
-- the next open one with original_period kept, as ledger_post does). Chosen over an opening adjustment: per fact, per branch,
-- idempotent, and a direct supplier receipt credits the GRNI its supplier invoice later debits.
-- Boundary, from data: the ledger era starts after the last event of a type ledger.posting subscribed in 0123 that never reached it
-- (the fan-out exists only since 0123, which backfilled nothing; it is synchronous and receipts are never deleted, so every such event
-- since 0123 has one). Every stock outflow rule (StockConsumed, StockWasted, SupplierReturned, StockTransferred, ProductHandedOver) is in
-- that list and StockDisposed has been subscribed since it was first emitted (0147), so after that instant every outflow posted, and
-- up to it none did. Only receipts after it are opened, keeping GL inventory = the ledger-era movements. The literal 0123 list, not
-- the live subscription: types added later (OpeningImport* 0141, StockDisposed 0147, StockReceived here) never move the boundary.
-- Review W4-ledger R1: bounding by the first event ledger.posting received instead would skip ledger-era receipts that came before
-- it (a database whose first post-0123 activity was opening stock, stok_awal). A database with no unreceived event of those types
-- (fresh, or every event after 0123) opens every StockReceived. One instant for the whole database, not per tenant: the
-- subscription is global. Already-posted receipts post nothing (per-fact keys); a re-run opens nothing (ON CONFLICT).
INSERT INTO public.event_receipts (tenant_id, consumer, event_id)
SELECT e.tenant_id, 'ledger.posting', e.id FROM public.domain_events e
 WHERE e.type = 'StockReceived'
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
