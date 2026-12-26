-- 0207 (R3, money; PR-25, PR-26; spec 11 posting matrix and roll-forwards): three places where the journal, the sub-ledger and its check disagree.
-- Functions, the ledger.posting subscription and missing receipts only: no table, column or grant changes, and no posted entry is changed.
-- Every entry stays a draft of the preview books (RULEBOOK rule 77).
--
-- (1) ledger_rule_package_closed: a package whose money was used up (a session swapped to a cheaper service keeps its VAT in the package until
--     the close) reversed VAT at its close and posted nothing, because only BalanceMoved posts a close. PackageExpired / PackageCancelled now
--     post that VAT when no money moved: Dr VAT payable / Cr package liability, the two sides 0189 uses inside BalanceMoved.
-- (2) ledger_rule_treatment_finished: a dearer difference (12a, draft split A-02) refunded before its session was still recognised as revenue.
--     The refunds of the line paid up to the finish are subtracted. Entries posted before this migration stay (journals are immutable).
-- (3) subledger_rollforward: the receivables check counted an opening receivable whose import was rolled back as still owed.
-- Newest bodies: ledger_rule_treatment_finished 0123, ledger_post_event 0174, subledger_rollforward 0189.

-- ── (1) a package close without money ──
CREATE FUNCTION public.ledger_rule_package_closed(p_tenant uuid, p_package uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pk public.packages;
  v_vat bigint;
BEGIN
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = p_tenant AND x.id = p_package;
  -- a close that moved money posts whole through its balance entry (ledger_rule_balance_moved)
  IF pk.id IS NULL OR pk.closed_at IS NULL OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'package'
                                                        AND b.source_id = pk.id AND b.kind IN ('from_expiry','from_cancel')) THEN
    RETURN NULL;
  END IF;
  -- the package's own VAT only: a difference line reverses VAT at the close in proportion to the money it moves (package_close_do), so never here
  v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.source_id = pk.id AND v.cause = 'package_close_package'), 0);
  RETURN public.ledger_post(p_tenant, 'auto', 'package_closed:' || pk.id, CASE WHEN pk.state = 'expired' THEN 'PackageExpired' ELSE 'PackageCancelled' END,
    'package', pk.id, p_event, public.tax_local_date(p_tenant, pk.closed_at, pk.sold_branch_id),
    jsonb_build_array(public.jl('vat_payable', pk.sold_branch_id, v_vat, 0), public.jl('liability_packages', pk.sold_branch_id, 0, v_vat)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_package_closed(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The posting entry point, re-created from 0174 with the two package closes added; every other line unchanged.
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
    -- 0174 (HYG-AUDIT-37): Setoran QRIS/EDC, Dr bank (received) + merchant fee expense (fee) / Cr gateway clearing (gross).
    WHEN 'GatewaySettlementReceived' THEN (SELECT public.ledger_rule_gateway_settlement(e.tenant_id, g.id, g.branch_id, g.settled_on, g.gross, g.fee, e.id)
                                             FROM public.gateway_settlements g WHERE g.tenant_id = e.tenant_id AND g.id = (p ->> 'settlement_id')::uuid)
    -- 0207: a package close that moved no money still reverses the VAT of what was never delivered.
    WHEN 'PackageExpired' THEN public.ledger_rule_package_closed(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    WHEN 'PackageCancelled' THEN public.ledger_rule_package_closed(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    ELSE NULL END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_post_event(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_post_event(uuid) TO clinic_app;--> statement-breakpoint

-- The ledger.posting consumer is subscribed by event type (as 0150 / 0171 / 0174): add the two package closes.
UPDATE public.event_consumers
   SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['PackageExpired','PackageCancelled']) AS x)
 WHERE name = 'ledger.posting';--> statement-breakpoint

-- Closes from before this migration that reversed VAT and moved no money: open their missing receipts as 0150 / 0171 did (same ledger-era
-- boundary, 0150's reasons). They post once, on their own day or into the next open period; a re-run opens nothing.
INSERT INTO public.event_receipts (tenant_id, consumer, event_id)
SELECT e.tenant_id, 'ledger.posting', e.id FROM public.domain_events e
 WHERE e.type IN ('PackageExpired','PackageCancelled')
   AND EXISTS (SELECT 1 FROM public.vat_events v WHERE v.tenant_id = e.tenant_id AND v.source_id = e.aggregate_id AND v.cause = 'package_close_package')
   AND NOT EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'package' AND b.source_id = e.aggregate_id
                      AND b.kind IN ('from_expiry','from_cancel'))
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
ON CONFLICT (consumer, event_id) DO NOTHING;--> statement-breakpoint

-- ── (2) a dearer difference refunded before its session: from 0123 ──
CREATE OR REPLACE FUNCTION public.ledger_rule_treatment_finished(p_tenant uuid, p_execution uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  l record;
  v_net bigint;
  v_vat bigint;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  IF e.id IS NULL OR e.state <> 'finished' OR NOT e.counted THEN
    RETURN NULL;
  END IF;
  IF public.package_execution_covered(p_tenant, e.id) THEN
    -- A package session's performance is SessionRedeemed's. Scenario 12a's dearer substitution (fixture S12a-J3, PENDING A-02 — the split is
    -- the fixture's draft proposal): the difference line paid up to the delivery moves from paid-not-delivered to revenue here, so the
    -- session value plus the difference is recognised once. Draft only (G-PENDING).
    v_net := coalesce((SELECT sum(a.amount - a.vat_portion) FROM public.payment_allocations a
                        JOIN public.invoice_lines il ON il.tenant_id = a.tenant_id AND il.id = a.invoice_line_id
                        JOIN public.package_substitutions u ON u.tenant_id = il.tenant_id AND u.id = il.substitution_id
                        JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
                       WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND s.reserved_execution_id = e.id AND s.state = 'redeemed'
                         AND a.created_at <= e.finished_at), 0)
    -- 0207: less what was refunded of that line up to the delivery, net of the VAT each refund reversed (as subledger_movements reads the
    -- redemption, and line_group_state an ordinary line). A later refund is not part of this delivery.
           - coalesce((SELECT sum(r.amount - r.vat_reversed) FROM public.refunds r
                        JOIN public.invoice_lines il ON il.tenant_id = r.tenant_id AND il.id = r.invoice_line_id
                        JOIN public.package_substitutions u ON u.tenant_id = il.tenant_id AND u.id = il.substitution_id
                        JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
                       WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND s.reserved_execution_id = e.id AND s.state = 'redeemed'
                         AND r.paid_at <= e.finished_at), 0);
    IF v_net = 0 THEN
      RETURN NULL;
    END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'treatment_finished:' || e.id, 'TreatmentFinished', 'treatment_execution', e.id, p_event,
      public.tax_local_date(p_tenant, e.finished_at, e.branch_id),
      -- below zero only by the rupiah that VAT rounding of part refunds leaves payable
      jsonb_build_array(public.jl('liability_paid_not_delivered', e.branch_id, greatest(v_net, 0), greatest(-v_net, 0)),
                        public.jl('revenue_treatment', e.branch_id, greatest(-v_net, 0), greatest(v_net, 0))),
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

-- ── (3) the receivables check and a rolled-back opening receivable: from 0189 ──
CREATE OR REPLACE FUNCTION public.subledger_rollforward(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], p_branch);
  v_tz text; -- the tenant's own time zone (its earliest branch, as tax_local_date): rows without a branch, tenant-wide facts
  v_end timestamptz; -- the end of p_to there
  v_ends jsonb; -- the end of p_to at each branch: a row is inside the period by its own branch's local day, like its movement
  v_first timestamptz; -- the earliest and the latest of these ends
  v_last timestamptz;
  v_cut timestamptz;
  v_ledgers jsonb;
  v_checks jsonb;
  v_pkp_ever boolean;
  v_periods jsonb;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  v_tz := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta');
  v_end := ((p_to + 1)::timestamp AT TIME ZONE v_tz);
  SELECT coalesce(jsonb_object_agg(b.id, (p_to + 1)::timestamp AT TIME ZONE b.timezone), '{}'::jsonb),
         least(v_end, min((p_to + 1)::timestamp AT TIME ZONE b.timezone)), greatest(v_end, max((p_to + 1)::timestamp AT TIME ZONE b.timezone))
    INTO v_ends, v_first, v_last FROM public.branches b WHERE b.tenant_id = a.tenant_id;
  v_cut := (SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = a.tenant_id);
  -- 0187: the movements up to p_to summed per (ledger, term, branch, part, object, before / in the period); the object only where a check
  -- below compares one, the part only where it is shown; split_spend: a patient-balance spend between the first and the last branch
  -- midnight of p_to. sl_res: the last pre-cutover residue day of each ledger, of every day.
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.sl_sum (ledger text, term text, branch_id uuid, dim text, object_id uuid, early boolean, split_spend boolean, amount bigint) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.sl_res (ledger text, day date) ON COMMIT DROP;
  TRUNCATE pg_temp.sl_sum;
  TRUNCATE pg_temp.sl_res;
  WITH m AS MATERIALIZED (
         SELECT m.ledger, m.term, m.branch_id, m.day < p_from AS early, m.day <= p_to AS upto, (m.ledger = 'patient_balance' AND m.amount < 0 AND m.term <> 'opening_reversal' AND m.at >= v_first AND m.at < v_last) AS split_spend, sum(m.amount)::bigint AS amount,
                CASE WHEN m.ledger IN ('cash_bank','gateway_clearing','commission_payable') THEN m.dim END AS dim,
                CASE WHEN m.ledger IN ('patient_balance','booking_dp','receivables','package_liability') THEN m.object_id END AS object_id,
                max(m.day) FILTER (WHERE m.source_kind = 'vat_cutover_opening') AS res
           FROM public.subledger_movements(a.tenant_id) m WHERE p_branch IS NULL OR m.branch_id = p_branch
          GROUP BY m.ledger, m.term, m.branch_id, m.day < p_from, m.day <= p_to, (m.ledger = 'patient_balance' AND m.amount < 0 AND m.term <> 'opening_reversal' AND m.at >= v_first AND m.at < v_last),
                   CASE WHEN m.ledger IN ('cash_bank','gateway_clearing','commission_payable') THEN m.dim END,
                   CASE WHEN m.ledger IN ('patient_balance','booking_dp','receivables','package_liability') THEN m.object_id END),
       z AS (INSERT INTO pg_temp.sl_res SELECT m.ledger, max(m.res) FROM m WHERE m.res IS NOT NULL GROUP BY m.ledger)
  INSERT INTO pg_temp.sl_sum SELECT m.ledger, m.term, m.branch_id, m.dim, m.object_id, m.early, m.split_spend, m.amount FROM m WHERE m.upto;
  SELECT coalesce(jsonb_object_agg(l.ledger, jsonb_build_object(
           'opening', l.opening, 'closing', l.closing,
           -- (D-C1 / Panel 2 R1) a ledger whose objects carry a pre-cutover residue claims an opening / closing only once every residue row of
           -- the view is inside it — by each row's OWN local date (its object's branch time zone; Sol r2 #2); without a residue every date is
           -- exact
           'closing_complete', NOT (l.res_last IS NOT NULL AND l.res_last > p_to), 'opening_complete', NOT (l.res_last IS NOT NULL AND l.res_last >= p_from),
           'known_before_cutover', CASE WHEN l.res_last IS NOT NULL AND l.res_last > p_to THEN l.closing END,
           'terms', coalesce((SELECT jsonb_object_agg(t.term, t.amount) FROM (SELECT m.term, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                            WHERE m.ledger = l.ledger AND NOT m.early GROUP BY m.term) t), '{}'::jsonb),
           'by_dim', coalesce((SELECT jsonb_object_agg(t.dim, t.amount) FROM (SELECT m.dim, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                             WHERE m.ledger = l.ledger AND m.dim IS NOT NULL AND l.ledger IN ('cash_bank','gateway_clearing','commission_payable')
                                                                             GROUP BY m.dim) t), '{}'::jsonb),
           'by_branch', coalesce((SELECT jsonb_object_agg(coalesce(t.branch_id::text, '-'), t.amount) FROM (SELECT m.branch_id, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                               WHERE m.ledger = l.ledger GROUP BY m.branch_id) t), '{}'::jsonb))), '{}'::jsonb)
    INTO v_ledgers
    FROM (SELECT x.ledger, coalesce(sum(m.amount) FILTER (WHERE m.early), 0)::bigint opening, coalesce(sum(m.amount), 0)::bigint closing,
                 (SELECT z.day FROM pg_temp.sl_res z WHERE z.ledger = x.ledger) res_last
            FROM unnest(ARRAY['cash_bank','gateway_clearing','paid_not_delivered','receivables','patient_balance','package_liability','inter_branch',
                              'booking_dp','commission_payable','vat']) x(ledger)
            LEFT JOIN pg_temp.sl_sum m ON m.ledger = x.ledger GROUP BY x.ledger) l;
  -- independent checks at p_to (plan r5 §2.5); each comparator returns its mismatches
  v_checks := jsonb_build_object(
    -- stored historical stock: per patient balance_after of the last entry ≤ p_to vs the per-account ledger sum (tenant-wide: a balance has
    -- no stored origin split). Between the first and the last branch midnight only some branches' entries are inside: each is added by its
    -- own branch's day, and a spend by the reader's split (it is dated at the branches its money came from). One time zone: no such entry.
    'patient_balance', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(st.v), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE st.v <> coalesce(lg.v, 0)))
        FROM (SELECT ac.account_id, (coalesce(la.balance_after, 0) + coalesce(wi.v, 0) + coalesce(sp.v, 0))::bigint v
                FROM (SELECT DISTINCT b.account_id FROM public.balance_entries b WHERE b.tenant_id = a.tenant_id AND b.created_at < v_last) ac
                LEFT JOIN (SELECT DISTINCT ON (b.account_id) b.account_id, b.balance_after FROM public.balance_entries b WHERE b.tenant_id = a.tenant_id AND b.created_at < v_first
                            ORDER BY b.account_id, b.seq DESC) la ON la.account_id = ac.account_id
                LEFT JOIN (SELECT b.account_id, sum(b.amount) v FROM public.balance_entries b
                            WHERE b.tenant_id = a.tenant_id AND b.created_at >= v_first AND b.created_at < v_last AND (b.amount > 0 OR b.kind = 'opening_reversal')
                              AND b.created_at < coalesce((v_ends ->> b.branch_id::text)::timestamptz, v_end) GROUP BY b.account_id) wi ON wi.account_id = ac.account_id
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.split_spend GROUP BY m.object_id) sp ON sp.object_id = ac.account_id) st
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'patient_balance' GROUP BY m.object_id) lg ON lg.object_id = st.account_id)
      ELSE jsonb_build_object('level', 'identity') END,
    -- stored historical stock: Σ vat_base of deposits received ≤ p_to and undecided or decided after; per deposit vs the ledger
    'booking_dp', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE (CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END)
                                              <> coalesce(lg.v, 0)))
        FROM public.booking_deposits d LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'booking_dp' GROUP BY m.object_id) lg ON lg.object_id = d.id WHERE d.tenant_id = a.tenant_id AND d.received_at < coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end))
      ELSE jsonb_build_object('level', 'identity') END,
    -- object level: per receivable, amount − collections ≤ p_to − write-offs ≤ p_to vs its ledger movements; plus today's stored columns
    'receivables', (SELECT jsonb_build_object('level', 'object', 'expected', coalesce(sum(o.v), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE o.v <> coalesce(lg.v, 0)),
        'stored_now', CASE WHEN v_first > clock_timestamp() THEN coalesce(sum(o.stored), 0)::bigint END,
        'stored_mismatches', CASE WHEN v_first > clock_timestamp() THEN count(*) FILTER (WHERE o.stored <> o.v) END)
        FROM (SELECT r.id, x.amount - r.collected_amount - r.written_off_amount stored,
                     CASE WHEN r.created_at < coalesce((v_ends ->> r.branch_id::text)::timestamptz, v_end) THEN x.amount ELSE 0 END
                              - coalesce((SELECT sum(c.amount) FROM public.receivable_collections c WHERE c.tenant_id = r.tenant_id AND c.receivable_id = r.id AND c.received_at < coalesce((v_ends ->> c.branch_id::text)::timestamptz, v_end)), 0)
                              - coalesce((SELECT sum(w.amount) FROM public.write_offs w WHERE w.tenant_id = r.tenant_id AND w.receivable_id = r.id AND w.created_at < coalesce((v_ends ->> w.branch_id::text)::timestamptz, v_end)), 0) v
                FROM public.receivables r
               -- 0207: an opening receivable whose import was rolled back is worth nothing from its own day on, as its two movements say
               CROSS JOIN LATERAL (SELECT CASE WHEN r.state = 'opening_reversed' THEN 0 ELSE r.amount END AS amount) x
               WHERE r.tenant_id = a.tenant_id AND r.created_at < v_last AND (p_branch IS NULL OR r.branch_id = p_branch)) o
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'receivables' GROUP BY m.object_id) lg ON lg.object_id = o.id),
    -- object level, every package (open and closed; tenant-wide), against the STORED package state — independent of the seam events and the
    -- movement reader: closed → 0; open → (paid − moved to balance) on the own line, net of the package object's stored VAT position (PKP at
    -- issue: line recognised − package reversed − what redeemed sessions hold), less the allocated value of redeemed sessions, plus every
    -- difference line of an unredeemed session (paid − moved to balance − its stored VAT position). Stored columns are today's state, so the
    -- comparison runs when the report ends today or later (like the receivables' stored check); an incomplete (residue) package is skipped.
    'package_liability', CASE WHEN p_branch IS NOT NULL OR v_first <= clock_timestamp()
      THEN jsonb_build_object('level', 'object', 'ran', false, 'reason', CASE WHEN p_branch IS NOT NULL THEN 'branch_view' ELSE 'historical' END) ELSE
      (SELECT jsonb_build_object('level', 'object', 'ran', true, 'checked', count(*) FILTER (WHERE NOT k.inc), 'mismatches', count(*) FILTER (WHERE NOT k.inc AND k.ledger_v <> k.expect_v),
        'incomplete', count(*) FILTER (WHERE k.inc),
        'mismatched', coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'ledger', k.ledger_v, 'expected', k.expect_v)) FILTER (WHERE NOT k.inc AND k.ledger_v <> k.expect_v), '[]'::jsonb))
        FROM (SELECT p.id,
                     coalesce(lg.v, 0) ledger_v,
                     EXISTS (SELECT 1 FROM public.vat_cutover_openings o WHERE o.tenant_id = p.tenant_id AND (o.object_kind = 'package' AND o.object_id = p.id
                               OR o.object_kind = 'line' AND o.object_id IN (SELECT l2.id FROM public.invoice_lines l2 JOIN public.package_substitutions u2 ON u2.tenant_id = l2.tenant_id AND u2.id = l2.substitution_id WHERE u2.package_id = p.id))) inc,
                     CASE WHEN p.state <> 'active' THEN 0 ELSE
                       public.package_paid(p)
                       - CASE WHEN i.is_pkp_at_issue THEN l.vat_recognised_amount - p.vat_reversed_amount
                                 - coalesce((SELECT sum(ss.vat_recognised_amount) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                              ELSE 0 END
                       - coalesce((SELECT sum(ss.allocated_value) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                       + coalesce((SELECT sum(public.kasir_line_paid(dl.tenant_id, dl.id) - dl.moved_to_balance - (dl.vat_recognised_amount - dl.vat_reversed_amount))
                                     FROM public.invoice_lines dl JOIN public.package_substitutions u ON u.tenant_id = dl.tenant_id AND u.id = dl.substitution_id
                                     JOIN public.package_sessions ss ON ss.tenant_id = u.tenant_id AND ss.id = u.session_id
                                    WHERE u.package_id = p.id AND ss.state <> 'redeemed'), 0) END expect_v
                FROM public.packages p JOIN public.invoice_lines l ON l.tenant_id = p.tenant_id AND l.id = p.invoice_line_id
                JOIN public.invoices i ON i.tenant_id = p.tenant_id AND i.id = p.invoice_id
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'package_liability' GROUP BY m.object_id) lg ON lg.object_id = p.id
               WHERE p.tenant_id = a.tenant_id) k) END,
    -- object level per recipient: the ledger per staff vs Σ entitlements + adjustments − Σ paid lines ≤ p_to; and at each paid batch the
    -- batch line's carry-forward identity (net − carry out = gross + adjustments − carry in) and the carry-in equal to the previous paid
    -- line's carry-out
    'commission_payable', (SELECT jsonb_build_object('level', 'object', 'checked', count(*),
        'mismatches', count(*) FILTER (WHERE r.ledger_v <> r.expect_v),
        'carry_forward_mismatches', (SELECT count(*) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id
              WHERE bl.tenant_id = a.tenant_id AND pb.state = 'paid' AND pb.paid_at < v_end
                AND (bl.net_payable - bl.carry_forward_out <> bl.gross + bl.adjustments - bl.carry_forward_in
                     -- the writer's carry-in (commission_carry_in, 0102): the latest earlier batch line of the staff member, whatever that batch's
                     -- state, unless its remainder had become a staff receivable when this batch was submitted (B-21)
                     OR bl.carry_forward_in <> coalesce((SELECT CASE WHEN EXISTS (SELECT 1 FROM public.staff_commission_receivables sr
                                                                                   WHERE sr.tenant_id = pl.tenant_id AND sr.source_batch_line_id = pl.id
                                                                                     AND sr.created_at <= pb.submitted_at)
                                                                     THEN 0 ELSE pl.carry_forward_out END
                                                          FROM public.payout_batch_lines pl JOIN public.payout_batches pp ON pp.tenant_id = pl.tenant_id AND pp.id = pl.batch_id
                                                          WHERE pl.tenant_id = bl.tenant_id AND pl.staff_id = bl.staff_id AND pp.period_start < pb.period_start
                                                          ORDER BY pp.period_start DESC LIMIT 1), 0))))
        FROM (SELECT st.staff_id,
                     coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger = 'commission_payable' AND m.dim = st.staff_id::text), 0) ledger_v,
                     coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id AND e.staff_id = st.staff_id AND e.accrued_at < coalesce((v_ends ->> e.branch_id::text)::timestamptz, v_end)
                                AND (p_branch IS NULL OR e.branch_id = p_branch)), 0)
                     + coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = st.staff_id AND x.adjusted_at < coalesce((v_ends ->> x.branch_id::text)::timestamptz, v_end)
                                AND (p_branch IS NULL OR x.branch_id = p_branch)), 0)
                     - CASE WHEN p_branch IS NULL THEN coalesce((SELECT sum(bl.net_payable) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id
                                WHERE bl.tenant_id = a.tenant_id AND bl.staff_id = st.staff_id AND pb.state = 'paid' AND pb.paid_at < v_end), 0) ELSE 0 END expect_v
                FROM (SELECT DISTINCT e.staff_id FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id
                      UNION SELECT DISTINCT x.staff_id FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id) st) r),
    -- identity + cross-ledger invariant: every real receipt by method equals its allocations by target plus what is unallocated, and the
    -- inter-branch clearing nets to zero tenant-wide
    'receipts', (SELECT jsonb_build_object('level', 'identity', 'received', coalesce(sum(y.amount), 0)::bigint,
        'allocated', coalesce(sum(coalesce(al.s, 0)), 0)::bigint,
        'unallocated', coalesce(sum(y.amount - coalesce(al.s, 0)), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE coalesce(al.s, 0) > y.amount),
        'ledger_mismatch', coalesce(sum(y.amount) FILTER (WHERE y.method <> 'balance'), 0)
                           <> coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger IN ('cash_bank','gateway_clearing') AND m.term = 'receipt'), 0))
        FROM public.payments y LEFT JOIN (SELECT x.payment_id, sum(x.amount) s FROM public.payment_allocations x WHERE x.tenant_id = a.tenant_id GROUP BY x.payment_id) al ON al.payment_id = y.id
       WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.received_at < coalesce((v_ends ->> y.branch_id::text)::timestamptz, v_end) AND (p_branch IS NULL OR y.branch_id = p_branch)),
    'inter_branch', jsonb_build_object('level', 'identity', 'expected', 0),
    'cash_bank', jsonb_build_object('level', 'identity'), 'gateway_clearing', jsonb_build_object('level', 'identity'),
    'paid_not_delivered', jsonb_build_object('level', 'identity'), 'vat', jsonb_build_object('level', 'identity'));
  -- VAT state: PKP at any time up to p_to, completeness against the cutover, and the D-A facts recorded per PKP month of the period
  v_pkp_ever := EXISTS (SELECT 1 FROM public.tax_profile_changes c WHERE c.tenant_id = a.tenant_id AND c.is_pkp AND c.changed_at < v_end);
  SELECT coalesce(jsonb_agg(jsonb_build_object('period', m.p, 'pkp', public.tax_pkp_at(a.tenant_id, least(v_end, ((m.p || '-01')::date + interval '1 month')::timestamp AT TIME ZONE v_tz) - interval '1 microsecond', NULL),
            'input_recorded', EXISTS (SELECT 1 FROM public.vat_input_credits c WHERE c.tenant_id = a.tenant_id AND c.tax_period = m.p),
            'paid_recorded', EXISTS (SELECT 1 FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.tax_period = m.p)) ORDER BY m.p), '[]'::jsonb)
    INTO v_periods
    FROM (SELECT DISTINCT to_char(g, 'YYYY-MM') p FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) m;
  RETURN jsonb_build_object('role', a.role, 'from', p_from, 'to', p_to, 'branch_id', p_branch, 'can_record_vat', a.role = 'finance',
    'can_export', a.role IN ('owner','finance'),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code) ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb),
    'ledgers', v_ledgers, 'checks', v_checks,
    'vat', jsonb_build_object('pkp_ever', v_pkp_ever, 'cutover_at', v_cut,
      -- the VAT closing / opening is claimed only when it includes no undatable pre-cutover movement (per-object residue rule, Panel 2 R1)
      'closing_complete', (v_ledgers -> 'vat' ->> 'closing_complete')::boolean, 'opening_complete', (v_ledgers -> 'vat' ->> 'opening_complete')::boolean,
      'periods', v_periods,
      'input_credits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'period', c.tax_period, 'amount', c.amount, 'effective_on', c.effective_on,
                                   'evidence_ref', c.evidence_ref, 'reason', c.reason, 'recorded_at', c.recorded_at) ORDER BY c.recorded_at DESC)
                                 FROM public.vat_input_credits c WHERE c.tenant_id = a.tenant_id AND c.effective_on BETWEEN p_from AND p_to), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'period', x.tax_period, 'amount', x.amount, 'paid_on', x.paid_on,
                              'ntpn', x.ntpn, 'reason', x.reason, 'recorded_at', x.recorded_at) ORDER BY x.recorded_at DESC)
                            FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.paid_on BETWEEN p_from AND p_to), '[]'::jsonb)),
    'staff', coalesce((SELECT jsonb_object_agg(s.id, s.display_name) FROM public.staff s WHERE s.tenant_id = a.tenant_id
                         AND s.id::text IN (SELECT m.dim FROM pg_temp.sl_sum m WHERE m.ledger = 'commission_payable')), '{}'::jsonb),
    'aging', CASE WHEN v_end > clock_timestamp() THEN (SELECT jsonb_build_object(
        'd0_30', coalesce(sum(o) FILTER (WHERE age <= 30), 0), 'd31_60', coalesce(sum(o) FILTER (WHERE age BETWEEN 31 AND 60), 0),
        'd61_90', coalesce(sum(o) FILTER (WHERE age BETWEEN 61 AND 90), 0), 'd90', coalesce(sum(o) FILTER (WHERE age > 90), 0))
        FROM (SELECT r.amount - r.collected_amount - r.written_off_amount o, (p_to - public.tax_local_date(r.tenant_id, r.created_at, r.branch_id)) age
                FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.state = 'open' AND (p_branch IS NULL OR r.branch_id = p_branch)) x) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.subledger_rollforward(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.subledger_rollforward(date, date, uuid) TO clinic_app;
