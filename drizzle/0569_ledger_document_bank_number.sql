-- 0569_ledger_document_bank_number: qchkoff
-- AU-money-3, repair after the check: ledger_document (0566) gave reference_no of a QRIS/EDC payout, which only counts the attempts, so every
-- payout read "Setoran 1"; now the bank reference. Money moved to the bank or to petty cash without a shift shows the number of its slip.
-- ledger_entry_json (0559): the lines of an entry stand debit first; by id alone (uuid v7, made in one millisecond) their order was chance.
-- Two function bodies only; the rest is 0566 and 0559.
CREATE OR REPLACE FUNCTION public.ledger_document(p_tenant uuid, p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text;
  v uuid;
  n text;
  f record;
BEGIN
  CASE p_kind
    WHEN 'payment_allocation' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.payment_allocations x JOIN public.payments p ON p.tenant_id = x.tenant_id AND p.id = x.payment_id
        JOIN public.receipts r ON r.tenant_id = p.tenant_id AND r.id = p.receipt_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'balance_entry' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.balance_entries x JOIN public.payments p ON p.tenant_id = x.tenant_id AND p.id = x.payment_id
        JOIN public.receipts r ON r.tenant_id = p.tenant_id AND r.id = p.receipt_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'payment_method_correction' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.payment_method_corrections x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'booking_deposit' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.booking_deposits x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'invoice' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = p_id;
    WHEN 'invoice_line' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = p_tenant AND l.id = p_id;
    WHEN 'dispensing' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = p_tenant AND l.dispensing_id = p_id AND i.state = 'issued' ORDER BY i.issued_at DESC LIMIT 1;
      IF v IS NULL THEN -- a product chosen in the visit is billed by its choice
        SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id
          JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE d.tenant_id = p_tenant AND d.id = p_id AND i.state = 'issued' ORDER BY i.issued_at DESC LIMIT 1;
      END IF;
      IF v IS NULL THEN
        SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
          JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE d.tenant_id = p_tenant AND d.id = p_id;
      END IF;
    WHEN 'treatment_execution' THEN -- the bill of its visit; a visit with more than one bill names none
      SELECT 'invoice', min(i.id::text)::uuid, min(i.number) INTO k, v, n FROM public.treatment_executions x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.visit_id = x.visit_id AND i.state = 'issued'
       WHERE x.tenant_id = p_tenant AND x.id = p_id HAVING count(*) = 1;
    WHEN 'material_consumption' THEN -- the bill of the visit the materials went to, by the same rule
      SELECT 'invoice', min(i.id::text)::uuid, min(i.number) INTO k, v, n FROM public.material_consumptions x JOIN public.material_requests q ON q.tenant_id = x.tenant_id AND q.id = x.request_id
        JOIN public.invoices i ON i.tenant_id = q.tenant_id AND i.visit_id = q.visit_id AND i.state = 'issued' WHERE x.tenant_id = p_tenant AND x.id = p_id HAVING count(*) = 1;
    WHEN 'commission_entitlement', 'commission_adjustment' THEN -- what the commission was earned on
      SELECT CASE q.fact_kind WHEN 'allocation' THEN 'payment_allocation' WHEN 'collection' THEN 'payment_allocation' WHEN 'execution' THEN 'treatment_execution'
                              WHEN 'session' THEN 'package_session' WHEN 'deposit' THEN 'booking_deposit' ELSE q.fact_kind END AS kind, q.fact_id INTO f
        FROM (SELECT x.fact_kind, x.fact_id FROM public.commission_entitlements x WHERE p_kind = 'commission_entitlement' AND x.tenant_id = p_tenant AND x.id = p_id
              UNION ALL SELECT x.fact_kind, x.fact_id FROM public.commission_adjustments x WHERE p_kind = 'commission_adjustment' AND x.tenant_id = p_tenant AND x.id = p_id) q;
      RETURN CASE WHEN f.kind IN ('payment_allocation','treatment_execution','package_session','booking_deposit','invoice_line','package','refund','write_off') THEN public.ledger_document(p_tenant, f.kind, f.fact_id) END;
    WHEN 'package' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.packages x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'package_session' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.package_sessions s JOIN public.packages x ON x.tenant_id = s.tenant_id AND x.id = s.package_id
        JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id WHERE s.tenant_id = p_tenant AND s.id = p_id;
    WHEN 'refund' THEN
      SELECT 'refund', x.id INTO k, v FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'receivable' THEN
      SELECT 'receivable', x.id INTO k, v FROM public.receivables x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'write_off' THEN
      SELECT 'receivable', x.receivable_id INTO k, v FROM public.write_offs x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'expense' THEN
      SELECT 'expense', x.id INTO k, v FROM public.expenses x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'goods_receipt' THEN
      SELECT 'goods_receipt', x.id, x.delivery_note INTO k, v, n FROM public.goods_receipts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_invoice' THEN
      SELECT 'supplier_invoice', x.id, x.number INTO k, v, n FROM public.supplier_invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_payment_allocation' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.supplier_payment_allocations x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_credit_application' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.supplier_credit_applications x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'vat_input_credit' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.vat_input_credits x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.supplier_invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'depot_transfer' THEN
      SELECT 'transfer', x.id INTO k, v FROM public.depot_transfers x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'transfer_decision' THEN
      SELECT 'transfer', x.transfer_id INTO k, v FROM public.depot_transfer_decisions x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'transfer_loss_move' THEN
      SELECT 'transfer', x.transfer_id INTO k, v FROM public.depot_transfer_loss_moves x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'stock_count' THEN
      SELECT 'stock_count', x.id INTO k, v FROM public.stock_counts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'payout_batch' THEN
      SELECT 'payout_batch', x.id, x.period_key INTO k, v, n FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'cash_shift_count' THEN
      SELECT 'shift', x.shift_id INTO k, v FROM public.cash_shift_counts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'cash_move' THEN
      SELECT 'shift', x.shift_id, x.reference INTO k, v, n FROM public.cash_moves x WHERE x.tenant_id = p_tenant AND x.id = p_id;
      IF v IS NULL THEN -- to or from the bank or petty cash: the number of its slip
        RETURN CASE WHEN btrim(n) <> '' THEN jsonb_build_object('kind', 'cash_move', 'id', NULL, 'number', btrim(n)) END;
      END IF;
      n := NULL;
    WHEN 'gateway_settlement' THEN -- no page of its own: the reference at the bank, to find it in the bank statement (reference_no only counts attempts)
      SELECT 'settlement', NULL, x.reference INTO k, v, n FROM public.gateway_settlements x WHERE x.tenant_id = p_tenant AND x.id = p_id;
      RETURN CASE WHEN n IS NOT NULL THEN jsonb_build_object('kind', k, 'id', NULL, 'number', n) END;
    ELSE NULL;
  END CASE;
  RETURN CASE WHEN v IS NOT NULL THEN jsonb_build_object('kind', k, 'id', v, 'number', NULLIF(btrim(n), '')) END;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.ledger_entry_json(e public.journal_entries, s public.ledger_activations) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', e.id, 'kind', e.kind, 'event', e.event, 'business_date', e.business_date, 'booked_on', public.ledger_booked_date(e.business_date, e.period, e.original_period),
    'period', e.period, 'original_period', e.original_period, 'map_version', e.map_version, 'memo', e.memo, 'posted_at', e.posted_at,
    'posted_by', (SELECT p.display_name FROM public.staff p WHERE p.tenant_id = e.tenant_id AND p.id = e.posted_by),
    'official', o.official, 'opening', e.source_kind = 'ledger_opening', 'reverses_entry_id', e.reverses_entry_id,
    'reversed_by', r.id, 'reversed_on', r.business_date, 'document', public.ledger_document(e.tenant_id, e.source_kind, e.source_id),
    'reversible', e.kind = 'manual' AND e.event IN ('ManualJournalPosted','LedgerOpeningCorrected') AND e.reverses_entry_id IS NULL AND r.id IS NULL AND (s.id IS NULL OR o.official)
                  AND NOT (e.source_kind = 'ledger_opening' AND EXISTS (SELECT 1 FROM public.ledger_periods p WHERE p.tenant_id = e.tenant_id AND p.period = e.period)),
    'lines', (SELECT jsonb_agg(jsonb_build_object('account', c.key, 'label', c.label, 'branch_id', l.branch_id, 'debit', l.debit, 'credit', l.credit) ORDER BY l.debit = 0, c.key, l.branch_id, l.id)
                FROM public.journal_lines l JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id WHERE l.tenant_id = e.tenant_id AND l.entry_id = e.id))
    FROM (SELECT CASE WHEN s.starts_on IS NOT NULL THEN public.ledger_official(e, s.starts_on, s.activated_at) ELSE s.id IS NOT NULL END AS official) o
    LEFT JOIN public.journal_entries r ON r.tenant_id = e.tenant_id AND r.reverses_entry_id = e.id
$$;
